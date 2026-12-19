// Panel seller: verifikasi password & simpan data. Env: ADMIN_PASSWORD
const crypto = require("crypto");
const db = require("./_db");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || !same(req.headers["x-admin-key"] || "", pw)) return res.status(401).json({ ok: false });
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  if (b.action === "verify") return res.status(200).json({ ok: true });
  const s = b.state;
  if (b.action !== "save" || !s || !Array.isArray(s.board) || !Array.isArray(s.reviews) || !Array.isArray(s.log)) return res.status(400).json({ ok: false });
  const clean = { sold: +s.sold || 0, orders: +s.orders || 0, stock: +s.stock || 0, board: s.board, reviews: s.reviews, log: s.log.slice(-60) };
  const str = JSON.stringify(clean);
  if (str.length > 100000 || !db.ready()) return res.status(500).json({ ok: false });
  try { await db.set(str); return res.status(200).json({ ok: true }); } catch (e) { return res.status(500).json({ ok: false }); }
};
