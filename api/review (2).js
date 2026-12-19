// Vercel serverless: /api/review  (Upstash Redis REST / Vercel KV)
// Env: KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD (password seller)
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "lm:reviews";
const rb = (v) => { v = Math.round(+v) || 0; return v >= 50 && v <= 100000 ? v : 0; };
const redis = async (cmd) => {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: "Bearer " + TOKEN }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
};
const load = async () => {
  try { const s = JSON.parse(await redis(["GET", KEY])); if (s) return s; } catch (e) {}
  return { pending: [], approved: [] };
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const s = await load();
    if (req.method === "GET") {
      return res.status(200).json({ reviews: s.approved.map(({ id, name, rating, text, robux, ts }) => ({ id, name, rating, text, robux, ts })) });
    }
    if (req.method !== "POST") return res.status(405).end();
    const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};

    if (b.action) { // ---- seller only
      if (!process.env.ADMIN_PASSWORD || req.headers["x-admin-key"] !== process.env.ADMIN_PASSWORD) return res.status(401).json({ ok: false });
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

    // ---- buyer submit (masuk antrean, belum tayang)
    const name = String(b.name || "").trim().slice(0, 30);
    const text = String(b.text || "").trim();
    const rating = Math.round(+b.rating);
    const words = (text.match(/\S+/g) || []).length;
    if (!name || !(rating >= 1 && rating <= 5) || words < 3 || words > 150 || text.length > 1500) return res.status(400).json({ ok: false });
    if (s.pending.length >= 100) return res.status(429).json({ ok: false });
    s.pending.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, rating, text, robux: rb(b.robux), order: String(b.order || "").trim().toUpperCase().slice(0, 12), ts: Date.now() });
    await redis(["SET", KEY, JSON.stringify(s)]);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
};
