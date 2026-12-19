# Lulamoon Store — paket Vercel

Isi:
- index.html : halaman toko (angka total terjual, stok, Top Buyer, ulasan diedit di bagian <script id="state"> di index.html)
- api/roblox.js : ambil foto profil Roblox dari username
- api/order.js : kirim notifikasi pesanan & pembayaran ke Telegram seller

Cara pasang:
1. Upload folder ini ke GitHub (atau Vercel CLI), lalu Import di vercel.com.
2. Notifikasi Telegram: buat bot di @BotFather (dapat token), kirim /start ke bot, lalu cek chat id lewat @userinfobot.
3. Di Vercel > Settings > Environment Variables isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID, lalu Redeploy.

Alur order: pilih nominal > Lanjut Bayar (DANA) > Saya Sudah Bayar > WhatsApp Bisnis terbuka otomatis. Nomor DANA diubah di konstanta DANA_NUM / DANA_NAME di index.html.
