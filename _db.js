// Penyimpanan ke Upstash Redis (REST). Env diisi otomatis saat database dihubungkan di Vercel.
const U = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const K = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function cmd(args) {
  const r = await fetch(U(), { method: "POST", headers: { Authorization: "Bearer " + K(), "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error("db");
  return (await r.json()).result;
}
module.exports = { ready: () => !!(U() && K()), get: () => cmd(["GET", "lm_state"]), set: (v) => cmd(["SET", "lm_state", v]) };
