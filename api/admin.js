// Panel seller: verifikasi password & simpan data. Env: ADMIN_PASSWORD
const crypto = require("crypto");
const db = require("./_db");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// batas percobaan password salah: maks 8 / 15 menit / IP (sama dengan order.js & review.js)
const KU = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KT = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = async (c) => (await (await fetch(KU, { method: "POST", headers: { Authorization: "Bearer " + KT }, body: JSON.stringify(c) })).json()).result;
const auth = async (req, pw) => {
  const ok = !!pw && same(req.headers["x-admin-key"] || "", pw);
  const key = "rl:adm:" + (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x");
  try {
    if (!(KU && KT)) return ok ? 200 : 401;
    const n = +(await redis(["GET", key])) || 0;
    if (n >= 8) return 429;
    if (ok) { if (n) await redis(["DEL", key]); return 200; }
    const c = await redis(["INCR", key]); if (c === 1) await redis(["EXPIRE", key, 900]);
    return 401;
  } catch (e) { return ok ? 200 : 401; }
};
const stored = async () => { try { const v = await db.get(); return v ? JSON.parse(v) : {}; } catch (e) { return {}; } };
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  const pw = process.env.ADMIN_PASSWORD;
  const st = await auth(req, pw);
  if (st !== 200) return res.status(st).json({ ok: false });
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  if (b.action === "verify") return res.status(200).json({ ok: true });
  if (b.action === "get") { // seller: data yang tidak ditampilkan ke publik (sampah ulasan)
    if (!db.ready()) return res.status(500).json({ ok: false });
    const p = await stored(); return res.status(200).json({ ok: true, rvTrash: Array.isArray(p.rvTrash) ? p.rvTrash : [] });
  }
  const s = b.state;
  if (b.action !== "save" || !s || !Array.isArray(s.board) || !Array.isArray(s.reviews) || !Array.isArray(s.log)) return res.status(400).json({ ok: false });
  if (!db.ready()) return res.status(500).json({ ok: false });
  // rvTrash hanya diganti kalau halaman mengirimnya; kalau tidak, yang tersimpan dipertahankan
  const trash = Array.isArray(s.rvTrash) ? s.rvTrash.filter(Array.isArray).slice(-50) : (await stored()).rvTrash || [];
  const clean = { sold: +s.sold || 0, orders: +s.orders || 0, stock: +s.stock || 0, board: s.board, reviews: s.reviews, log: s.log.slice(-60), rvTrash: trash };
  const str = JSON.stringify(clean);
  if (str.length > 400000) return res.status(500).json({ ok: false });
  try { await db.set(str); return res.status(200).json({ ok: true }); } catch (e) { return res.status(500).json({ ok: false }); }
};
