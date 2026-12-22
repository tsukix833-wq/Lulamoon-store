// /api/order: notifikasi Telegram + status pesanan (Upstash Redis / Vercel KV)
// Env Vercel: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_PASSWORD
const KU = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KT = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "lm:orders", ID = /^LM-[A-Z0-9]{3,8}$/, RANK = { "Menunggu bayar": 0, Diproses: 1, Terkirim: 2, Dibatalkan: 2 };
const redis = async (c) => (await (await fetch(KU, { method: "POST", headers: { Authorization: "Bearer " + KT }, body: JSON.stringify(c) })).json()).result;

// Kunci sederhana (Redis SET NX) supaya dua request tidak saling menimpa data
const lockRun = async (name, fn) => {
  const k = "lock:" + name, t = Math.random().toString(36).slice(2);
  let got = false;
  try { for (let i = 0; i < 30 && !got; i++) { got = (await redis(["SET", k, t, "NX", "PX", 8000])) === "OK"; if (!got) await new Promise((r) => setTimeout(r, 200)); } } catch (e) {}
  try { return await fn(); }
  finally { if (got) { try { if ((await redis(["GET", k])) === t) await redis(["DEL", k]); } catch (e) {} } }
};
const load = async () => { try { const a = JSON.parse(await redis(["GET", KEY])); if (Array.isArray(a)) return a; } catch (e) {} return []; };
const save = (a) => redis(["SET", KEY, JSON.stringify(a.slice(0, 500))]);
const mask = (n) => { n = String(n || ""); return n.length <= 5 ? n.slice(0, 1) + "•••" : n.slice(0, 3) + "•••" + n.slice(-2); };
const dt = (t) => new Date(t).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
// --- Top Buyer otomatis & pengaturan (disimpan di Redis)
// Reset per orang = server mencatat waktu reset; sinkron hanya menghitung pesanan yang dikirim SETELAH waktu itu.
const CFGK = "lm:cfg", RSK = "lm:tbreset", BLK = "lm:tbblock", TBK = (m) => "lm:tb:" + (m === "login" ? "login" : "user");
const ZW = /[\u200B-\u200D\u2060\uFEFF]/g, nm = (x) => String(x || "").replace(ZW, "").trim().toLowerCase().slice(0, 40), mk = (m) => (m === "login" ? "login" : "user");
const getCfg = async () => { try { const c = JSON.parse(await redis(["GET", CFGK])) || {}; return { tb: ["auto", "manual", "both"].includes(c.tb) ? c.tb : "both", rv: c.rv === "auto" ? "auto" : "approve" }; } catch (e) { return { tb: "both", rv: "approve" }; } };
const maskTb = (u) => { u = String(u || ""); if (u.includes("@")) u = u.split("@")[0]; return mask(u); };
// Nama untuk publik: username asli dikirim (supaya avatar Roblox tampil, web yang menyamarkan tulisannya). Email tidak pernah dikirim utuh.
const pubName = (u) => { u = String(u || ""); return u.includes("@") ? maskTb(u) : u; };
const tbMaps = async () => {
  const reset = {}, block = new Set();
  try { const r = (await redis(["HGETALL", RSK])) || []; if (Array.isArray(r)) { for (let i = 0; i + 1 < r.length; i += 2) reset[r[i]] = +r[i + 1] || 0; } else Object.keys(r).forEach((k) => { reset[k] = +r[k] || 0; }); } catch (e) {}
  try { ((await redis(["SMEMBERS", BLK])) || []).forEach((x) => block.add(x)); } catch (e) {}
  return { reset, block };
};
const tbAdd = async (o) => { // dipanggil sekali saat pesanan pertama kali jadi Terkirim
  try { const m = o.mt === "VIA LOGIN" ? "login" : "user", name = nm(o.u), r = +o.r || 0; if (!name || r <= 0) return;
    const { block } = await tbMaps(); if (block.has(m + "|" + name)) return;
    await redis(["ZINCRBY", TBK(m), r, name]); } catch (e) {}
};
const tbList = async (m, pub, lim) => { // [[nama, robux], ...] urut terbanyak
  try { const { block } = await tbMaps(), a = (await redis(["ZREVRANGE", TBK(m), 0, 59, "WITHSCORES"])) || [], out = [];
    for (let i = 0; i + 1 < a.length; i += 2) { if (block.has(m + "|" + a[i])) continue; const sc = Math.round(+a[i + 1]) || 0; if (sc <= 0) continue; out.push([pub ? pubName(a[i]) : a[i], sc]); }
    return out.slice(0, lim || 10); } catch (e) { return []; }
};
const tbSync = async () => { // hitung ulang dari pesanan Terkirim. Pesanan sebelum waktu reset TIDAK dihitung. Skor = max(skor lama, total) -> aman dijalankan berulang
  const a = await load(), { reset, block } = await tbMaps(), agg = { user: {}, login: {} };
  a.forEach((o) => { if (o.s !== "Terkirim") return; const n = nm(o.u), r = +o.r || 0; if (!n || r <= 0) return; const m = o.mt === "VIA LOGIN" ? "login" : "user", k = m + "|" + n;
    if (block.has(k) || (o.td || o.ts || 0) <= (reset[k] || 0)) return; agg[m][n] = (agg[m][n] || 0) + r; });
  for (const m of ["user", "login"]) {
    const cur = (await redis(["ZREVRANGE", TBK(m), 0, -1, "WITHSCORES"])) || [], have = {}, args = [];
    for (let i = 0; i + 1 < cur.length; i += 2) have[cur[i]] = +cur[i + 1] || 0;
    Object.keys(agg[m]).forEach((n) => { if (agg[m][n] > (have[n] || 0)) args.push(agg[m][n], n); });
    if (args.length) await redis(["ZADD", TBK(m), ...args]);
  }
};
const tbOut = async (c) => { const { reset, block } = await tbMaps(); return { ok: true, cfg: c, user: await tbList("user", false, 50), login: await tbList("login", false, 50), resets: Object.keys(reset).map((k) => ({ k, ts: reset[k] })), blocks: [...block] }; };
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

const handler = async (req, res) => {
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
        .map((o) => ({ id: o.id, u: pubName(o.u), r: o.r, s: "Terkirim", d: dt(o.td || o.ts) }));
      return res.status(200).json({ recent });
    } catch (e) { return res.status(200).json({ recent: [], orders: {} }); }
  }
  if (req.method !== "POST") return res.status(405).end();
  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }

  if (b.action) { // khusus seller: list | approve (ceklis) | remove (hapus/sembunyikan)
    { const st = await adminAuth(req); if (st !== 200) return res.status(st).json({ ok: false }); }
    const TBA = ["cfg", "tbdel", "tbsync", "tbreset", "tbunreset", "tbblock", "tbunblock"];
    if (TBA.includes(b.action)) { // seller: pengaturan otomatis & kelola Top Buyer otomatis
      if (!(KU && KT)) return res.status(500).json({ ok: false });
      try {
        let c = await getCfg();
        if (b.action === "cfg") { if (["auto", "manual", "both"].includes(b.tb)) c.tb = b.tb; if (["auto", "approve"].includes(b.rv)) c.rv = b.rv; await redis(["SET", CFGK, JSON.stringify(c)]); }
        else if (b.action === "tbsync") await tbSync();
        else if (b.action === "tbunreset") { const k = String(b.key || "").replace(ZW, "").trim().toLowerCase().slice(0, 60); if (k) { await redis(["HDEL", RSK, k]); await tbSync(); } }
        else if (b.action === "tbunblock") { const k = String(b.key || "").replace(ZW, "").trim().toLowerCase().slice(0, 60); if (k) { await redis(["SREM", BLK, k]); await tbSync(); } }
        else { const m = mk(b.mode), n = nm(b.name), k = m + "|" + n;
          if (n) {
            if (b.action === "tbreset") await redis(["HSET", RSK, k, String(Date.now())]);
            else if (b.action === "tbblock") await redis(["SADD", BLK, k]);
            await redis(["ZREM", TBK(m), n]);
          } }
        return res.status(200).json(await tbOut(c));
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
      else if (b.action === "unhideall") { a.forEach((x) => { if (x.s === "Terkirim") x.show = true; }); }
      else if (b.action === "unhide" && o) { if (o.s === "Terkirim") o.show = true; }
      else if (b.action === "remove" && o) { if (o.s === "Terkirim") o.show = false; else o.s = "Dibatalkan"; }
      else if (b.action !== "list") return res.status(400).json({ ok: false });
      if (b.action !== "list") await save(a);
      return res.status(200).json({ ok: true, added, r,
        waiting: a.filter((x) => x.s === "Menunggu bayar").sort((x, y) => y.ts - x.ts).slice(0, 20).map(full),
        pending: a.filter((x) => x.s === "Diproses").sort((x, y) => y.ts - x.ts).map(full),
        shown: a.filter((x) => x.s === "Terkirim" && x.show).sort((x, y) => (y.td || 0) - (x.td || 0)).slice(0, 30).map(full),
        hidden: a.filter((x) => x.s === "Terkirim" && !x.show).sort((x, y) => (y.td || y.ts || 0) - (x.td || x.ts || 0)).slice(0, 30).map(full) });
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

module.exports = (req, res) => (req.method === "POST" && KU && KT ? lockRun("ord", () => handler(req, res)) : handler(req, res));
