// /api/testi: testimoni screenshot (Upstash Redis). Publik: GET daftar & gambar. Seller: add | del | list
// Env: KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD
const crypto = require("crypto");
const KU = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KT = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const LK = "lm:testi:list", IK = (id) => "lm:testi:i:" + id, MAX = 30, IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const redis = async (c) => (await (await fetch(KU, { method: "POST", headers: { Authorization: "Bearer " + KT }, body: JSON.stringify(c) })).json()).result;
const list = async () => { try { const a = JSON.parse(await redis(["GET", LK])); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const same = (a, b) => { a = Buffer.from(String(a || "")); b = Buffer.from(String(b || "")); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const auth = async (req) => { // 200 benar, 401 salah, 429 terlalu banyak salah (maks 8 / 15 menit / IP)
  const pw = process.env.ADMIN_PASSWORD; if (!pw) return 401;
  const ok = same(req.headers["x-admin-key"], pw), key = "rl:adm:" + (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x");
  try { const n = +(await redis(["GET", key])) || 0; if (n >= 8) return 429; if (ok) { if (n) await redis(["DEL", key]); return 200; }
    const c = await redis(["INCR", key]); if (c === 1) await redis(["EXPIRE", key, 900]); return 401; } catch (e) { return ok ? 200 : 401; }
};
const pub = (a) => a.map(({ id, cap }) => ({ id, cap: cap || "" }));
module.exports = async (req, res) => {
  if (!(KU && KT)) return res.status(200).json({ items: [] });
  if (req.method === "GET") {
    const id = String((req.query && req.query.img) || "");
    if (id) { // gambar
      if (!/^[a-z0-9]{4,20}$/.test(id)) return res.status(400).end();
      try { const v = String((await redis(["GET", IK(id)])) || ""); const m = v.match(/^data:(image\/[a-z]+);base64,(.+)$/);
        if (!m) return res.status(404).end();
        res.setHeader("Content-Type", m[1]); res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return res.status(200).send(Buffer.from(m[2], "base64")); } catch (e) { return res.status(500).end(); }
    }
    res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=120");
    return res.status(200).json({ items: pub(await list()) });
  }
  if (req.method !== "POST") return res.status(405).end();
  const st = await auth(req); if (st !== 200) return res.status(st).json({ ok: false });
  let b = req.body || {}; if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  try {
    const a = await list();
    if (b.action === "add") {
      const img = String(b.img || ""); if (!IMG.test(img) || img.length > 450000 || a.length >= MAX) return res.status(400).json({ ok: false });
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      await redis(["SET", IK(id), img]); a.unshift({ id, cap: String(b.cap || "").slice(0, 40), ts: Date.now() });
      await redis(["SET", LK, JSON.stringify(a)]);
    } else if (b.action === "del") {
      const id = String(b.id || ""), i = a.findIndex((x) => x.id === id);
      if (i > -1) { a.splice(i, 1); await redis(["SET", LK, JSON.stringify(a)]); await redis(["DEL", IK(id)]); }
    } else if (b.action !== "list") return res.status(400).json({ ok: false });
    return res.status(200).json({ ok: true, items: pub(a) });
  } catch (e) { return res.status(500).json({ ok: false }); }
};
