// Notifikasi pesanan ke Telegram seller. Env Vercel: TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID;
  if (!T || !C) return res.status(500).json({ ok: false });
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  const s = (x, n) => String(x == null ? "" : x).slice(0, n);
  const paid = b.type === "paid", login = b.mt === "VIA LOGIN";
  const text =
    `🩷 PESANAN BARU\nID: ${s(b.id, 20)}\n${paid ? "✓ SUDAH BAYAR" : "⏳ MENUNGGU PEMBAYARAN"}\n` +
    `Metode: ${login ? "Via Login" : "Via Username"}\nNominal: ${s(b.nominal, 12)} Robux\n` +
    `${login ? "Username/Email Roblox" : "Username Roblox"}: ${s(b.user, 40)}\n` +
    (b.par ? "Parent admin: Ya (+Rp5.000)\n" : "") +
    `Total: ${s(b.total, 20)}\nBayar via: ${s(b.pay, 10)}` +
    (paid ? "\n\nCek mutasi pembayaran (QRIS/DANA) lalu konfirmasi di WhatsApp." : "");
  try {
    const r = await fetch(`https://api.telegram.org/bot${T}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: C, text }),
    });
    if (!r.ok) console.error("Telegram:", await r.text());
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) { return res.status(500).json({ ok: false }); }
};
