// Vercel serverless: /api/review  (Upstash Redis REST / Vercel KV)
// Env: KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD (password seller)
// Ulasan yang dihapus seller TIDAK hilang: masuk "trash" dan bisa dikembalikan (action "restore").
const crypto = require("crypto");
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "lm:reviews", OKEY = "lm:orders", CFGK = "lm:cfg", TRASH_MAX = 100, OID = /^LM-[A-Z0-9]{3,8}$/;
const redis = async (cmd) => {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: "Bearer " + TOKEN }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
};

// Kunci sederhana (Redis SET NX) supaya dua request tidak saling menimpa data
const lockRun = async (name, fn) => {
  const k = "lock:" + name, t = Math.random().toString(36).slice(2);
  let got = false;
  try { for (let i = 0; i < 30 && !got; i++) { got = (await redis(["SET", k, t, "NX", "PX", 8000])) === "OK"; if (!got) await new Promise((r) => setTimeout(r, 200)); } } catch (e) {}
  try { return await fn(); }
  finally { if (got) { try { if ((await redis(["GET", k])) === t) await redis(["DEL", k]); } catch (e) {} } }
};
// Kalau database error, lempar error (JANGAN dianggap kosong, supaya data lama tidak tertimpa)
const load = async () => {
  const raw = await redis(["GET", KEY]);
  if (raw == null) return { pending: [], approved: [], trash: [] };
  const s = JSON.parse(raw), a = (x) => (Array.isArray(x) ? x : []);
  return { pending: a(s.pending), approved: a(s.approved), trash: a(s.trash) };
};
const save = (s) => redis(["SET", KEY, JSON.stringify(s)]);
const same = (a, b) => { a = Buffer.from(String(a || "")); b = Buffer.from(String(b || "")); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const ipOf = (req) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
const adminAuth = async (req) => { // 200 benar, 401 salah, 429 terlalu banyak salah (maks 8 / 15 menit / IP)
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return 401;
  const ok = same(req.headers["x-admin-key"], pw), key = "rl:adm:" + ipOf(req);
  try {
    const n = +(await redis(["GET", key])) || 0;
    if (n >= 8) return 429;
    if (ok) { if (n) await redis(["DEL", key]); return 200; }
    const c = await redis(["INCR", key]); if (c === 1) await redis(["EXPIRE", key, 900]);
    return 401;
  } catch (e) { return ok ? 200 : 401; }
};
const nm = (x) => String(x || "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim().toLowerCase();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const rbx = (x) => Math.min(1000000, Math.max(0, Math.round(+x) || 0));

const handler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const s = await load();
      return res.status(200).json({ reviews: s.approved.map(({ id, name, rating, text, ts, robux, v }) => ({ id, name, rating, text, ts, robux: robux || 0, v: !!v })) });
    }
    if (req.method !== "POST") return res.status(405).end();
    const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

    if (b.action) { // ---- khusus seller
      const st = await adminAuth(req); if (st !== 200) return res.status(st).json({ ok: false });
      const s = await load(), i = s.pending.findIndex((x) => x.id === b.id), j = s.approved.findIndex((x) => x.id === b.id), k = s.trash.findIndex((x) => x.id === b.id);
      const toTrash = (r, from) => { s.trash.unshift({ ...r, from, deleted: Date.now() }); s.trash = s.trash.slice(0, TRASH_MAX); };
      if (b.action === "approve" && i > -1) s.approved.unshift({ ...s.pending.splice(i, 1)[0], ts: Date.now() });
      else if (b.action === "reject" && i > -1) toTrash(s.pending.splice(i, 1)[0], "pending");
      else if (b.action === "remove" && j > -1) toTrash(s.approved.splice(j, 1)[0], "approved");
      else if (b.action === "restore" && k > -1) { const { from, deleted, ...r } = s.trash.splice(k, 1)[0]; s.pending.unshift(r); } // kembali ke antrean untuk dipertimbangkan lagi
      else if (b.action === "add") {
        const name = String(b.name || "").trim().slice(0, 30), text = String(b.text || "").trim().slice(0, 1500), rating = Math.round(+b.rating);
        if (!name || !text || !(rating >= 1 && rating <= 5)) return res.status(400).json({ ok: false });
        s.approved.unshift({ id: newId(), name, rating, text, order: "", robux: rbx(b.robux), v: false, ts: Date.now() });
      }
      else if (["approve", "reject", "remove", "restore"].includes(b.action)) { /* id sudah tidak ada: abaikan */ }
      else if (b.action !== "list") return res.status(400).json({ ok: false });
      if (b.action !== "list") await save(s);
      return res.status(200).json({ ok: true, pending: s.pending, approved: s.approved, trash: s.trash });
    }

    // ---- pembeli mengirim ulasan
    const name = String(b.name || "").trim().slice(0, 30), text = String(b.text || "").trim(), rating = Math.round(+b.rating);
    const words = (text.match(/\S+/g) || []).length, orderId = String(b.order || "").trim().toUpperCase().slice(0, 12);
    if (!name || !(rating >= 1 && rating <= 5) || words < 3 || words > 150 || text.length > 1500) return res.status(400).json({ ok: false });
    try { // batas spam: maks 5 kiriman / 10 menit / IP
      const key = "rl:rv:" + ipOf(req), n = await redis(["INCR", key]); if (n === 1) await redis(["EXPIRE", key, 600]);
      if (n > 5) return res.status(429).json({ ok: false });
    } catch (e) {}
    const s = await load();
    if (s.pending.length >= 100) return res.status(429).json({ ok: false });
    let o = null;
    if (OID.test(orderId)) {
      if (s.pending.concat(s.approved).some((x) => x.order === orderId)) return res.status(409).json({ ok: false }); // 1 pesanan = 1 ulasan
      try { const a = JSON.parse(await redis(["GET", OKEY])); o = (Array.isArray(a) ? a : []).find((x) => x.id === orderId) || null; } catch (e) {}
    }
    // terverifikasi = ID cocok, sudah Terkirim, dan nama sama dengan username di pesanan (ID saja tidak cukup)
    const verified = !!(o && o.s === "Terkirim" && nm(o.u) && nm(o.u) === nm(name));
    let auto = false; try { auto = (JSON.parse(await redis(["GET", CFGK])) || {}).rv === "auto"; } catch (e) {}
    const r = { id: newId(), name, rating, text, order: o ? orderId : "", robux: verified ? rbx(o.r) : rbx(b.robux), v: verified, ts: Date.now() };
    if (verified && auto) s.approved.unshift(r); else s.pending.push(r);
    await save(s);
    return res.status(200).json({ ok: true, status: verified && auto ? "tayang" : "menunggu" });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
};

module.exports = (req, res) => (req.method === "POST" && URL_ && TOKEN ? lockRun("rv", () => handler(req, res)) : handler(req, res));
