
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");
const supabase = require("./supabase");

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 3000);
const MOCK = String(process.env.MOCK_MODE || "true").toLowerCase() === "true";
const SESSION_SECRET = process.env.SESSION_SECRET || "development-only-change-me";

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 120 }));

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}

function verify(token) {
  try {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig) return null;

    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest();
    const actual = Buffer.from(sig, "base64url");

    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;

    const data = JSON.parse(Buffer.from(body, "base64url").toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function adminOnly(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const session = verify(token);

  if (!session || session.role !== "admin") {
    return res.status(401).json({ error: "Login admin diperlukan." });
  }

  next();
}

function safeText(v, max = 80) {
  return String(v || "").trim().slice(0, max);
}

app.get("/api/config", (req, res) => {
  res.json({ store: "KIBBY STORE", mockMode: MOCK });
});

// Daftar produk
app.get("/api/products", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("id,game,name,price,sku")
      .eq("active", true)
      .order("game")
      .order("price");

    if (error) throw error;
    res.json(data);
  } catch (e) {
    console.error("Gagal mengambil produk:", e.message);
    res.status(500).json({ error: "Tidak dapat mengambil produk." });
  }
});

// Membuat pesanan
app.post("/api/orders", async (req, res) => {
  try {
    const productId = Number(req.body.productId);

    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).json({ error: "Produk tidak valid." });
    }

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("*")
      .eq("id", productId)
      .eq("active", true)
      .maybeSingle();

    if (productError) throw productError;
    if (!product) {
      return res.status(400).json({ error: "Produk tidak ditemukan." });
    }

    const playerId = safeText(req.body.playerId, 40);
    const serverId = safeText(req.body.serverId, 30);
    const contact = safeText(req.body.contact, 100);
    const method = safeText(req.body.paymentMethod, 30);

    if (!playerId || !["qris", "dana", "gopay", "ovo", "bank_transfer"].includes(method)) {
      return res.status(400).json({ error: "ID pemain dan metode pembayaran wajib diisi." });
    }

    if (product.game === "Mobile Legends" && !serverId) {
      return res.status(400).json({ error: "Server ID diperlukan untuk Mobile Legends." });
    }

    if (!MOCK) {
      return res.status(503).json({
        error: "Payment gateway belum dikonfigurasi."
      });
    }

    const id = "KIB-" + Date.now().toString(36).toUpperCase() +
      crypto.randomBytes(3).toString("hex").toUpperCase();

    const order = {
      id,
      game: product.game,
      product_name: product.name,
      sku: product.sku,
      player_id: playerId,
      server_id: serverId,
      customer_contact: contact,
      amount: product.price,
      payment_method: method,
      status: "PENDING_PAYMENT"
    };

    const { error } = await supabase.from("orders").insert(order);
    if (error) throw error;

    res.json({
      orderId: id,
      amount: product.price,
      status: "PENDING_PAYMENT",
      payment: {
        mode: "demo",
        message: "Mode demo: pembayaran belum diproses sungguhan."
      }
    });
  } catch (e) {
    console.error("Gagal membuat pesanan:", e.message);
    res.status(500).json({ error: "Tidak dapat membuat pesanan." });
  }
});

// Melihat pesanan
app.get("/api/orders/:id", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("id,game,product_name,player_id,server_id,amount,payment_method,status,created_at")
      .eq("id", safeText(req.params.id, 60))
      .maybeSingle();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Pesanan tidak ditemukan." });

    res.json(data);
  } catch (e) {
    console.error("Gagal mengambil pesanan:", e.message);
    res.status(500).json({ error: "Tidak dapat mengambil pesanan." });
  }
});

// Login admin
app.post("/api/admin/login", (req, res) => {
  const u = process.env.ADMIN_USERNAME || "admin";
  const p = process.env.ADMIN_PASSWORD || "change-this-password-now";

  if (
    safeText(req.body.username, 100) !== u ||
    String(req.body.password || "") !== p
  ) {
    return res.status(401).json({ error: "Username atau password salah." });
  }

  res.json({
    token: sign({
      role: "admin",
      exp: Date.now() + 8 * 60 * 60 * 1000
    })
  });
});

// Daftar pesanan admin
app.get("/api/admin/orders", adminOnly, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(300);

    if (error) throw error;
    res.json(data);
  } catch (e) {
    console.error("Gagal mengambil daftar pesanan:", e.message);
    res.status(500).json({ error: "Tidak dapat mengambil pesanan admin." });
  }
});

// Mengubah status pesanan admin
app.patch("/api/admin/orders/:id", adminOnly, async (req, res) => {
  try {
    const allowed = [
      "PENDING_PAYMENT",
      "PAID",
      "PROCESSING",
      "SUCCESS",
      "FAILED",
      "CANCELLED"
    ];

    const status = safeText(req.body.status, 30);
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: "Status tidak valid." });
    }

    const { data, error } = await supabase
      .from("orders")
      .update({ status })
      .eq("id", safeText(req.params.id, 60))
      .select("id")
      .maybeSingle();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Pesanan tidak ditemukan." });

    res.json({ ok: true });
  } catch (e) {
    console.error("Gagal mengubah status:", e.message);
    res.status(500).json({ error: "Tidak dapat mengubah status pesanan." });
  }
});

// Webhook pembayaran belum diaktifkan
app.post("/api/webhooks/payment", (req, res) => {
  if (!MOCK) {
    return res.status(501).json({ error: "Webhook pembayaran belum dikonfigurasi." });
  }

  res.json({ received: true });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Vercel menggunakan handler serverless; lokal menggunakan app.listen.
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`KIBBY STORE berjalan di port ${PORT}`);
  });
}

module.exports = app;
