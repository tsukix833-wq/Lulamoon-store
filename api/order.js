// Notifikasi pesanan ke Telegram seller (format seperti notifikasi toko).
// Env Vercel: TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID;
  if (!T || !C) return res.status(500).json({ ok: false });
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  const s = (x, n) => String(x == null ? "" : x).slice(0, n);
  const paid = b.type === "paid";
  const head = paid ? "Pembayaran masuk \u{1F4B8}" : "Pesanan baru masuk \u{1F6CE}\uFE0F";
  const text =
    `${head} ${s(b.id, 20)}\nfrom Lulamoon Store!\n` +
    `${s(b.user, 30)} \u2022 ${s(b.total, 20)}\n${s(b.item, 80)}\n` +
    (paid ? `Pembeli klik "Sudah Bayar" (${s(b.pay, 10)}). Cek mutasi DANA lalu konfirmasi di WhatsApp.`
          : `Status: menunggu pembayaran ${s(b.pay, 10)}`);
  try {
    const r = await fetch(`https://api.telegram.org/bot${T}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: C, text }),
    });
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
};
