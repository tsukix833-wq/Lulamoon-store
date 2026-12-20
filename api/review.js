// Vercel serverless: /api/review  (Upstash Redis REST / Vercel KV)
// Env: KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD (password seller)
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "lm:reviews";
const limited = async (ip) => { // maks 5 ulasan/jam per IP (jika KV tidak aktif, dilewati)
  try { const k = "rl:rv:" + ip, n = await redis(["INCR", k]); if (n === 1) await redis(["EXPIRE", k, 3600]); return n > 5; } catch (e) { return false; }
};
const notify = async (r, status) => { // kabari seller di Telegram
  const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID;
  if (!T || !C) return;
  const text = `🩷 ULASAN BARU ${r.v ? "✅ TERVERIFIKASI " : ""}(${status === "tayang" ? "tayang otomatis" : "menunggu persetujuan"})\n${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}  ${r.name}${r.robux ? " · " + r.robux + " Robux" : ""}${r.order ? " · " + r.order : ""}\n\n${r.text.slice(0, 300)}${status === "tayang" ? "" : "\n\nSetujui di " + SITE + "/#admin"}`;
  try { await fetch(`https://api.telegram.org/bot${T}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: C, text }) }); } catch (e) {}
};
const rb = (v) => { v = Math.round(+v) || 0; return v >= 50 && v <= 100000 ? v : 0; };
const redis = async (cmd) => {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: "Bearer " + TOKEN }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
};
// --- keamanan panel seller: batas percobaan salah + perbandingan aman
const crypto = require("crypto");
const SITE = (process.env.SITE_URL || "https://lulamoon-store.vercel.app").replace(/\/$/, ""); // alamat cadangan untuk link admin di notifikasi
const same = (a, b) => { a = Buffer.from(String(a || "")); b = Buffer.from(String(b || "")); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const adminAuth = async (req) => { // 200 = benar, 401 = salah, 429 = terlalu banyak percobaan salah
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return 401;
  const ok = same(req.headers["x-admin-key"], pw);
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x", key = "rl:adm:" + ip;
  try {
    if (!(URL_ && TOKEN)) return ok ? 200 : 401;
    const n = +(await redis(["GET", key])) || 0;
    if (n >= 8) return 429; // maks 8 salah per 15 menit per IP
    if (ok) { if (n) await redis(["DEL", key]); return 200; }
    const c = await redis(["INCR", key]); if (c === 1) await redis(["EXPIRE", key, 900]);
    return 401;
  } catch (e) { return ok ? 200 : 401; }
};
// --- verifikasi ulasan berdasarkan pesanan yang sudah Terkirim
const OID = /^LM-[A-Z0-9]{3,8}$/, OKEY = "lm:orders";
const mk = (n) => { n = String(n || ""); if (n.includes("@")) n = n.split("@")[0]; return n.length <= 5 ? n.slice(0, 1) + "•••" : n.slice(0, 3) + "•••" + n.slice(-2); };
const loadOrders = async () => { try { const a = JSON.parse(await redis(["GET", OKEY])); if (Array.isArray(a)) return a; } catch (e) {} return []; };
const rvMode = async () => { try { const c = JSON.parse(await redis(["GET", "lm:cfg"])) || {}; return c.rv === "auto" ? "auto" : "approve"; } catch (e) { return "approve"; } };
const load = async () => {
  try { const s = JSON.parse(await redis(["GET", KEY])); if (s) return s; } catch (e) {}
  return { pending: [], approved: [] };
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const s = await load();
    if (req.method === "GET") {
      return res.status(200).json({ reviews: s.approved.map(({ id, name, rating, text, robux, ts, v }) => ({ id, name, rating, text, robux, ts, v: !!v })) });
    }
    if (req.method !== "POST") return res.status(405).end();
    const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

    if (b.action) { // ---- seller only
      { const st = await adminAuth(req); if (st !== 200) return res.status(st).json({ ok: false }); }
      const i = s.pending.findIndex((x) => x.id === b.id);
      if (b.action === "approve" && i > -1) s.approved.unshift({ ...s.pending.splice(i, 1)[0], ts: Date.now() });
      else if (b.action === "reject" && i > -1) s.pending.splice(i, 1);
      else if (b.action === "remove") s.approved = s.approved.filter((x) => x.id !== b.id);
      else if (b.action === "add") {
        const name = String(b.name || "").trim().slice(0, 30), text = String(b.text || "").trim().slice(0, 1500), rating = Math.round(+b.rating);
        if (!name || !text || !(rating >= 1 && rating <= 5)) return res.status(400).json({ ok: false });
        s.approved.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, rating, text, robux: rb(b.robux), order: "", ts: Date.now() });
      }
      else if (b.action !== "list") return res.status(400).json({ ok: false });
      if (b.action !== "list") await redis(["SET", KEY, JSON.stringify(s)]);
      return res.status(200).json({ ok: true, pending: s.pending, approved: s.approved });
    }

    // ---- buyer submit: terverifikasi (lewat ID pesanan Terkirim) atau biasa (masuk antrean)
    const text = String(b.text || "").trim();
    const rating = Math.round(+b.rating);
    const words = (text.match(/\S+/g) || []).length;
    if (!(rating >= 1 && rating <= 5) || words < 3 || words > 150 || text.length > 1500) return res.status(400).json({ ok: false });
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
    if (await limited(ip)) return res.status(429).json({ ok: false });
    const oid = String(b.order || "").trim().toUpperCase().slice(0, 12);
    let verified = null, orders = null;
    if (OID.test(oid)) {
      orders = await loadOrders();
      const o = orders.find((x) => x.id === oid);
      if (o && o.s === "Terkirim") {
        if (o.rv) return res.status(409).json({ ok: false, reason: "done" }); // satu pesanan = satu ulasan
        verified = o;
      }
    }
    let name = String(b.name || "").trim().slice(0, 30), robux = rb(b.robux);
    if (verified) { name = verified.mt === "VIA LOGIN" ? mk(verified.u) : String(verified.u || "").slice(0, 30); robux = rb(verified.r); }
    if (!name) return res.status(400).json({ ok: false });
    const mode = await rvMode(), id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec = { id, name, rating, text, robux, order: oid, v: !!verified, ts: Date.now() };
    let status = "menunggu";
    if (verified && mode === "auto") { s.approved.unshift(rec); status = "tayang"; }
    else { if (s.pending.length >= 100) return res.status(429).json({ ok: false }); s.pending.push(rec); }
    await redis(["SET", KEY, JSON.stringify(s)]);
    if (verified) { verified.rv = true; try { await redis(["SET", OKEY, JSON.stringify(orders)]); } catch (e) {} }
    await notify(rec, status);
    return res.status(200).json({ ok: true, status, verified: !!verified });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
};
