require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const supabase = require("./supabase");
const path = require("path");

const app = express();
const db = new Database(path.join(__dirname, "kibby.sqlite"));
const PORT = Number(process.env.PORT || 3000);
const MOCK = String(process.env.MOCK_MODE || "true").toLowerCase() === "true";
const SESSION_SECRET = process.env.SESSION_SECRET || "development-only-change-me";

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 120 }));

db.exec(`
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, name TEXT NOT NULL,
 price INTEGER NOT NULL, sku TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, game TEXT NOT NULL, product_name TEXT NOT NULL, sku TEXT NOT NULL,
 player_id TEXT NOT NULL, server_id TEXT DEFAULT '', customer_contact TEXT DEFAULT '',
 amount INTEGER NOT NULL, payment_method TEXT NOT NULL, status TEXT NOT NULL,
 supplier_ref TEXT DEFAULT '', created_at TEXT NOT NULL
);
`);
const count = db.prepare("SELECT COUNT(*) n FROM products").get().n;
if (!count) {
 const insert = db.prepare("INSERT INTO products(game,name,price,sku) VALUES(?,?,?,?)");
 [
  ["Free Fire","70 Diamonds",10000,"FF-70"],["Free Fire","140 Diamonds",20000,"FF-140"],
  ["Free Fire","355 Diamonds",50000,"FF-355"],["Mobile Legends","86 Diamonds",20000,"ML-86"],
  ["Mobile Legends","172 Diamonds",40000,"ML-172"],["Mobile Legends","257 Diamonds",60000,"ML-257"],
  ["Roblox","100 Robux (cek ketersediaan)",25000,"RB-100"],["Roblox","400 Robux (cek ketersediaan)",95000,"RB-400"]
 ].forEach(x=>insert.run(...x));
}

function sign(payload) {
 const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
 const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
 return body + "." + sig;
}
function verify(token) {
 try {
  const [body,sig] = String(token || "").split(".");
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest();
  const actual = Buffer.from(sig, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  const data = JSON.parse(Buffer.from(body,"base64url").toString());
  return data.exp > Date.now() ? data : null;
 } catch { return null; }
}
function adminOnly(req,res,next) {
 const token = (req.headers.authorization || "").replace(/^Bearer\s+/i,"");
 const session = verify(token);
 if (!session || session.role !== "admin") return res.status(401).json({error:"Login admin diperlukan."});
 next();
}
function safeText(v,max=80) { return String(v || "").trim().slice(0,max); }
function rupiah(n) { return new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(n); }

app.get("/api/config", (req,res)=>res.json({store:"KIBBY STORE",mockMode:MOCK}));
app.get("/api/products", (req,res)=>res.json(db.prepare("SELECT id,game,name,price,sku FROM products WHERE active=1 ORDER BY game,price").all()));
app.post("/api/orders", async (req,res)=>{
 try {
  const product = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(Number(req.body.productId));
  if (!product) return res.status(400).json({error:"Produk tidak ditemukan."});
  const playerId = safeText(req.body.playerId,40);
  const serverId = safeText(req.body.serverId,30);
  const contact = safeText(req.body.contact,100);
  const method = safeText(req.body.paymentMethod,30);
  if (!playerId || !["qris","dana","gopay","ovo","bank_transfer"].includes(method))
   return res.status(400).json({error:"ID pemain dan metode pembayaran wajib diisi."});
  if (product.game === "Mobile Legends" && !serverId)
   return res.status(400).json({error:"Server ID diperlukan untuk Mobile Legends."});
  const id = "KIB-" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase();
  let status = "PENDING_PAYMENT", payment = null;
  if (MOCK) {
   payment = {mode:"demo",message:"Mode demo: pembayaran tidak diproses sungguhan. Admin dapat mengubah status pesanan."};
  } else {
   // PAYMENT INTEGRATION POINT:
   // Create a real payment transaction with your chosen gateway here.
   // Never trust browser payment status. Verify signed gateway webhooks server-side.
   return res.status(503).json({error:"Payment gateway belum dikonfigurasi. Isi adapter gateway resmi terlebih dahulu."});
  }
  db.prepare(`INSERT INTO orders(id,game,product_name,sku,player_id,server_id,customer_contact,amount,payment_method,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,product.game,product.name,product.sku,playerId,serverId,contact,product.price,method,status,new Date().toISOString());
  res.json({orderId:id,amount:product.price,status,payment});
 } catch(e) { console.error(e); res.status(500).json({error:"Tidak dapat membuat pesanan."}); }
});
app.get("/api/orders/:id", (req,res)=>{
 const o = db.prepare("SELECT id,game,product_name,player_id,server_id,amount,payment_method,status,created_at FROM orders WHERE id=?").get(safeText(req.params.id,60));
 if (!o) return res.status(404).json({error:"Pesanan tidak ditemukan."});
 res.json(o);
});
app.post("/api/admin/login", (req,res)=>{
 const u = process.env.ADMIN_USERNAME || "admin";
 const p = process.env.ADMIN_PASSWORD || "change-this-password-now";
 if (safeText(req.body.username,100)!==u || String(req.body.password||"")!==p) return res.status(401).json({error:"Username atau password salah."});
 res.json({token:sign({role:"admin",exp:Date.now()+8*60*60*1000})});
});
app.get("/api/admin/orders",adminOnly,(req,res)=>{
 res.json(db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 300").all());
});
app.patch("/api/admin/orders/:id",adminOnly,(req,res)=>{
 const allowed=["PENDING_PAYMENT","PAID","PROCESSING","SUCCESS","FAILED","CANCELLED"];
 const status=safeText(req.body.status,30);
 if (!allowed.includes(status)) return res.status(400).json({error:"Status tidak valid."});
 const result=db.prepare("UPDATE orders SET status=? WHERE id=?").run(status,safeText(req.params.id,60));
 if (!result.changes) return res.status(404).json({error:"Pesanan tidak ditemukan."});
 // SUPPLIER INTEGRATION POINT:
 // When verified payment reaches PAID, call supplier API from the server,
 // save supplier reference, and update PROCESSING/SUCCESS/FAILED.
 res.json({ok:true});
});
app.post("/api/webhooks/payment", (req,res)=>{
 // Implement signature verification from your payment provider's official docs.
 // Do not activate this endpoint for production until verification is implemented.
 if (!MOCK) return res.status(501).json({error:"Webhook adapter belum diimplementasikan."});
 res.json({received:true});
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`KIBBY STORE berjalan di http://localhost:${PORT} | MOCK_MODE=${MOCK}`));
