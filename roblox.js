// Cek username Roblox -> foto profil (headshot). Dipanggil dari halaman: /api/roblox?u=USERNAME
module.exports = async (req, res) => {
  const u = String(req.query.u || "").trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) return res.status(400).json({ ok: false });
  try {
    const r = await fetch("https://users.roblox.com/v1/usernames/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernames: [u], excludeBannedUsers: true }),
    });
    const j = await r.json();
    const user = j.data && j.data[0];
    if (!user) return res.status(404).json({ ok: false });
    let img = null;
    for (let i = 0; i < 3 && !img; i++) {
      const t = await fetch(
        `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${user.id}&size=150x150&format=Png&isCircular=true`
      );
      const tj = await t.json();
      const d = tj.data && tj.data[0];
      if (d && d.state === "Completed" && d.imageUrl) img = d.imageUrl;
      else await new Promise((r) => setTimeout(r, 500));
    }
    if (img) res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    // hanya kirim foto & nama; username disensor di sisi halaman
    return res.status(200).json({ ok: true, name: user.name, img: img || null });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
};
