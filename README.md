# KIBBY STORE

Starter website top-up game dengan Node.js + Express + SQLite. Termasuk katalog, checkout, tracking order, dan admin panel.

## Menjalankan secara lokal
1. Install Node.js 18 atau lebih baru.
2. Ekstrak ZIP, lalu buka terminal pada folder proyek.
3. Jalankan `npm install`.
4. Salin `.env.example` menjadi `.env`.
5. Ganti `ADMIN_PASSWORD` dan `SESSION_SECRET` di `.env`.
6. Jalankan `npm start`.
7. Buka `http://localhost:3000`; admin di `http://localhost:3000/admin.html`.

## Mode demo
`MOCK_MODE=true` adalah nilai awal. Order tercatat di SQLite tetapi pembayaran tidak sungguhan dan produk tidak dikirim. Admin dapat mengubah status secara manual untuk menguji alur.

## Sebelum menerima pembayaran sungguhan
Starter ini sengaja TIDAK mengklaim integrasi payment gateway/supplier sudah aktif. Untuk produksi:
- Pilih gateway resmi (mis. Midtrans/Xendit), buat transaksi dari backend, dan verifikasi signature webhook sesuai dokumentasi provider.
- Implementasikan adapter supplier berdasarkan dokumentasi API resmi supplier. Trigger pemenuhan hanya setelah status pembayaran diverifikasi server.
- Validasi callback, gunakan HTTPS, batasi akses admin, gunakan password kuat dan secret acak, backup database, serta tambahkan logging dan monitoring.
- Pastikan supplier punya hak distribusi untuk game/produk yang dijual. Ketersediaan Robux dan metode pengiriman harus sesuai program resmi Roblox.
- Jangan pernah meminta password akun game pelanggan.

Titik integrasi tersedia di `server.js`: handler `POST /api/orders`, `POST /api/webhooks/payment`, dan komentar `SUPPLIER INTEGRATION POINT` di endpoint admin. Jangan mengubah status menjadi PAID berdasarkan input browser.
