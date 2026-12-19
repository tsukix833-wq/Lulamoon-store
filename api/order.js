// Notifikasi pesanan ke Telegram seller. Env Vercel: TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  try { // batas spam: maks 20 request / 10 menit per IP (dilewati jika KV tidak aktif)
    const KU = process.env.KV_REST_API_URL, KT = process.env.KV_REST_API_TOKEN;
    if (KU && KT) {
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x", key = "rl:ord:" + ip;
      const call = async (c) => (await (await fetch(KU, { method: "POST", headers: { Authorization: "Bearer " + KT }, body: JSON.stringify(c) })).json()).result;
      const n = await call(["INCR", key]); if (n === 1) await call(["EXPIRE", key, 600]);
      if (n > 20) return res.status(429).json({ ok: false });
    }
  } catch (e) {}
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
