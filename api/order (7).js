// /api/order: notifikasi Telegram + status pesanan (Upstash Redis / Vercel KV)
// Env Vercel: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD
const KU = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KT = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "lm:orders", ID = /^LM-[A-Z0-9]{3,8}$/, RANK = { "Menunggu bayar": 0, Diproses: 1, Terkirim: 2, Dibatalkan: 2 };
const redis = async (c) => (await (await fetch(KU, { method: "POST", headers: { Authorization: "Bearer " + KT }, body: JSON.stringify(c) })).json()).result;
const load = async () => { try { const a = JSON.parse(await redis(["GET", KEY])); if (Array.isArray(a)) return a; } catch (e) {} return []; };
const save = (a) => redis(["SET", KEY, JSON.stringify(a.slice(0, 150))]);
const mask = (n) => { n = String(n || ""); return n.length <= 5 ? n.slice(0, 1) + "•••" : n.slice(0, 3) + "•••" + n.slice(-2); };
const dt = (t) => new Date(t).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
// --- Top Buyer otomatis & pengaturan (disimpan di Redis)
const CFGK = "lm:cfg", TBK = (m) => "lm:tb:" + (m === "login" ? "login" : "user");
const getCfg = async () => { try { const c = JSON.parse(await redis(["GET", CFGK])) || {}; return { tb: ["auto", "manual", "both"].includes(c.tb) ? c.tb : "both", rv: c.rv === "auto" ? "auto" : "approve" }; } catch (e) { return { tb: "both", rv: "approve" }; } };
const maskTb = (u) => { u = String(u || ""); if (u.includes("@")) u = u.split("@")[0]; return mask(u); };
const tbAdd = async (o) => { // dipanggil sekali saat pesanan pertama kali jadi Terkirim
  try { const name = String(o.u || "").trim().toLowerCase().slice(0, 40), r = +o.r || 0; if (!name || r <= 0) return;
    await redis(["ZINCRBY", TBK(o.mt === "VIA LOGIN" ? "login" : "user"), r, name]); } catch (e) {}
};
const tbList = async (m, pub) => { // [[nama, robux], ...] urut terbanyak
  try { const a = await redis(["ZREVRANGE", TBK(m), 0, 9, "WITHSCORES"]) || [], out = [];
    for (let i = 0; i + 1 < a.length; i += 2) out.push([pub && m === "login" ? maskTb(a[i]) : a[i], Math.round(+a[i + 1]) || 0]);
    return out; } catch (e) { return []; }
};
const tbSync = async () => { // gabungkan semua pesanan Terkirim (termasuk sebelum update). Skor = max(skor lama, total dari pesanan) -> aman dijalankan berulang
  const a = await load(), agg = { user: {}, login: {} };
  a.forEach((o) => { if (o.s !== "Terkirim") return; const n = String(o.u || "").trim().toLowerCase().slice(0, 40), r = +o.r || 0; if (!n || r <= 0) return; const m = o.mt === "VIA LOGIN" ? "login" : "user"; agg[m][n] = (agg[m][n] || 0) + r; });
  for (const m of ["user", "login"]) {
    const cur = (await redis(["ZREVRANGE", TBK(m), 0, -1, "WITHSCORES"])) || [], have = {}, args = [];
    for (let i = 0; i + 1 < cur.length; i += 2) have[cur[i]] = +cur[i + 1] || 0;
    Object.keys(agg[m]).forEach((n) => { if (agg[m][n] > (have[n] || 0)) args.push(agg[m][n], n); });
    if (args.length) await redis(["ZADD", TBK(m), ...args]);
  }
};
const full = (o) => ({ id: o.id, u: o.u, r: o.r, mt: o.mt, tot: o.tot, pay: o.pay, par: o.par, d: dt(o.ts) });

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
    if (!(KU && KT)) return ok ? 200 : 401;
    const n = +(await redis(["GET", key])) || 0;
    if (n >= 8) return 429; // maks 8 salah per 15 menit per IP
    if (ok) { if (n) await redis(["DEL", key]); return 200; }
    const c = await redis(["INCR", key]); if (c === 1) await redis(["EXPIRE", key, 900]);
    return 401;
  } catch (e) { return ok ? 200 : 401; }
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") { // publik: status pesanan milik pembeli & daftar Pesanan Terbaru
    if (req.query && req.query.top) { // publik: Top Buyer otomatis
      try { try { if ((await redis(["GET", "lm:tbv"])) !== "1") { await tbSync(); await redis(["SET", "lm:tbv", "1"]); } } catch (e) {} const c = await getCfg(); return res.status(200).json({ tb: c.tb, user: await tbList("user", true), login: await tbList("login", true) }); } catch (e) { return res.status(200).json({ tb: "manual", user: [], login: [] }); }
    }
    if (req.query && req.query.gift) { // publik: status stok Gift In Game
      try { return res.status(200).json({ gift: (await redis(["GET", "lm:gift"])) === "habis" ? "habis" : "ada" }); } catch (e) { return res.status(200).json({ gift: "ada" }); }
    }
    try {
      const a = await load(), ids = String(req.query.ids || "").split(",").map((x) => x.trim().toUpperCase()).filter((x) => ID.test(x)).slice(0, 5);
      if (ids.length) { const orders = {}; a.forEach((o) => { if (ids.includes(o.id)) orders[o.id] = { s: o.s, r: o.r, rv: !!o.rv }; }); return res.status(200).json({ orders }); }
      const recent = a.filter((o) => o.s === "Terkirim" && o.show).sort((x, y) => (y.td || 0) - (x.td || 0)).slice(0, 5)
        .map((o) => ({ id: o.id, u: o.mt === "VIA LOGIN" ? mask(o.u) : o.u, r: o.r, s: "Terkirim", d: dt(o.td || o.ts) }));
      return res.status(200).json({ recent });
    } catch (e) { return res.status(200).json({ recent: [], orders: {} }); }
  }
  if (req.method !== "POST") return res.status(405).end();
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }

  if (b.action) { // khusus seller: list | approve (ceklis) | remove (hapus/sembunyikan)
    { const st = await adminAuth(req); if (st !== 200) return res.status(st).json({ ok: false }); }
    if (b.action === "cfg" || b.action === "tbdel" || b.action === "tbsync") { // seller: pengaturan otomatis & kelola Top Buyer otomatis
      if (!(KU && KT)) return res.status(500).json({ ok: false });
      try {
        let c = await getCfg();
        if (b.action === "cfg") { if (["auto", "manual", "both"].includes(b.tb)) c.tb = b.tb; if (["auto", "approve"].includes(b.rv)) c.rv = b.rv; await redis(["SET", CFGK, JSON.stringify(c)]); }
        else if (b.action === "tbsync") await tbSync();
        else { const m = b.mode === "login" ? "login" : "user", n = String(b.name || "").trim().toLowerCase().slice(0, 40); if (n) await redis(["ZREM", TBK(m), n]); }
        return res.status(200).json({ ok: true, cfg: c, user: await tbList("user", false), login: await tbList("login", false) });
      } catch (e) { return res.status(500).json({ ok: false }); }
    }
    if (b.action === "gift") { // seller: atur stok Gift In Game (ada / habis)
      if (!(KU && KT)) return res.status(500).json({ ok: false });
      try { const v = b.value === "habis" ? "habis" : "ada"; await redis(["SET", "lm:gift", v]); return res.status(200).json({ ok: true, gift: v }); } catch (e) { return res.status(500).json({ ok: false }); }
    }
    try {
      const a = await load(), o = a.find((x) => x.id === b.id);
      let added = false, r = 0;
      if (b.action === "approve" && o) { if (o.s !== "Terkirim") { added = true; r = o.r; } o.s = "Terkirim"; o.show = true; o.td = o.td || Date.now(); if (added) await tbAdd(o); }
      else if (b.action === "paid" && o) { if (o.s === "Menunggu bayar") o.s = "Diproses"; }
      else if (b.action === "remove" && o) { if (o.s === "Terkirim") o.show = false; else o.s = "Dibatalkan"; }
      else if (b.action !== "list") return res.status(400).json({ ok: false });
      if (b.action !== "list") await save(a);
      return res.status(200).json({ ok: true, added, r,
        waiting: a.filter((x) => x.s === "Menunggu bayar").sort((x, y) => y.ts - x.ts).slice(0, 20).map(full),
        pending: a.filter((x) => x.s === "Diproses").sort((x, y) => y.ts - x.ts).map(full),
        shown: a.filter((x) => x.s === "Terkirim" && x.show).sort((x, y) => (y.td || 0) - (x.td || 0)).slice(0, 30).map(full) });
    } catch (e) { return res.status(500).json({ ok: false }); }
  }

  try { // batas spam: maks 20 request / 10 menit per IP (dilewati jika KV tidak aktif)
    if (KU && KT) {
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x", key = "rl:ord:" + ip;
      const n = await redis(["INCR", key]); if (n === 1) await redis(["EXPIRE", key, 600]);
      if (n > 20) return res.status(429).json({ ok: false });
    }
  } catch (e) {}
  const s = (x, n) => String(x == null ? "" : x).slice(0, n);
  const paid = b.type === "paid", login = b.mt === "VIA LOGIN", id = s(b.id, 20).toUpperCase();
  if (b.type === "cancel") { // pembeli membatalkan (hanya jika belum konfirmasi bayar)
    if (!(KU && KT && ID.test(id))) return res.status(400).json({ ok: false });
    try {
      const a = await load(), o = a.find((x) => x.id === id);
      if (!o || o.s !== "Menunggu bayar") return res.status(409).json({ ok: false });
      o.s = "Dibatalkan"; await save(a);
      const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID;
      if (T && C) await fetch(`https://api.telegram.org/bot${T}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: C, text: `❌ PESANAN DIBATALKAN PEMBELI\nID: ${id}\nNominal: ${o.r} Robux` }) }).catch(() => {});
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ ok: false }); }
  }
  if (KU && KT && ID.test(id)) { // simpan status: baru = Menunggu bayar, sudah bayar = Diproses
    try {
      const a = await load(), o = a.find((x) => x.id === id), st = paid ? "Diproses" : "Menunggu bayar";
      if (!o) a.unshift({ id, u: s(b.user, 40), r: +String(b.nominal || "").replace(/\D/g, "") || 0, mt: login ? "VIA LOGIN" : "VIA USERNAME", tot: s(b.total, 20), pay: s(b.pay, 10), par: !!b.par, s: st, ts: Date.now(), show: false });
      else if (RANK[st] > RANK[o.s]) o.s = st;
      await save(a);
    } catch (e) {}
  }
  const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID;
  if (!T || !C) return res.status(500).json({ ok: false });
  const text =
    `🩷 PESANAN BARU\nID: ${s(b.id, 20)}\n${paid ? "✓ SUDAH BAYAR" : "⏳ MENUNGGU PEMBAYARAN"}\n` +
    `Metode: ${login ? "Via Login" : "Via Username"}\nNominal: ${s(b.nominal, 12)} Robux\n` +
    `${login ? "Username/Email Roblox" : "Username Roblox"}: ${s(b.user, 40)}\n` +
    (b.par ? "Parent admin: Ya (+Rp5.000)\n" : "") +
    `Total: ${s(b.total, 20)}\nBayar via: ${s(b.pay, 10)}` +
    (paid ? `\n\nCek mutasi pembayaran (QRIS/DANA) lalu ceklis di ${SITE}/#admin` : "");
  try {
    const r = await fetch(`https://api.telegram.org/bot${T}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: C, text }) });
    if (!r.ok) console.error("Telegram:", await r.text());
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) { return res.status(500).json({ ok: false }); }
};
