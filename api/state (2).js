// Data toko untuk halaman (ulasan, stok, status pesanan). Publik, hanya baca.
const db = require("./_db");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!db.ready()) return res.status(200).json({ state: null });
  try { const v = await db.get(); const st = v ? JSON.parse(v) : null; if (st) delete st.rvTrash; return res.status(200).json({ state: st }); }
  catch (e) { return res.status(200).json({ state: null }); }
};
