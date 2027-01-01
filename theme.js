/* Applies the saved colour theme and app-icon style before the page paints (loaded in <head>).
   Both are "prefs": {theme, icon, at}. `at` is when they were last changed, so synced devices keep the newest. */
(function () {
  const THEMES = [["lime", "Lime", "#c6f432"], ["violet", "Violet", "#9d8cff"], ["rose", "Rose", "#ff5d8f"], ["ice", "Ice", "#4cc9ff"], ["ember", "Ember", "#ff7a45"]];
  const ICONS = [["vinyl", "Vinyl"], ["ring", "Ring"], ["bars", "Bars"], ["mono", "Monogram"], ["solid", "Solid"]];
  const COLORS = {   // [background, surface, accent] per theme, for drawing icons without needing the stylesheet
    lime: ["#07090d", "#11151c", "#c6f432"], violet: ["#090812", "#14122a", "#9d8cff"], rose: ["#0c0709", "#1e1318", "#ff5d8f"],
    ice: ["#060a0f", "#101a25", "#4cc9ff"], ember: ["#0a0a0d", "#1a1a21", "#ff7a45"],
  };
  const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const getTheme = () => { const t = read("encoreTheme"); return THEMES.some((x) => x[0] === t) ? t : "lime"; };
  const getIcon = () => { const t = read("encoreIcon"); return ICONS.some((x) => x[0] === t) ? t : "vinyl"; };

  function draw(style, themeId, size) {
    const [bg, sf, ac] = COLORS[themeId] || COLORS.lime, c = document.createElement("canvas");
    c.width = c.height = size;
    const x = c.getContext("2d"), u = size / 512, mid = size / 2;
    const disc = (r, col) => { x.fillStyle = col; x.beginPath(); x.arc(mid, mid, r * u, 0, 7); x.fill(); };
    x.fillStyle = style === "solid" ? ac : bg; x.fillRect(0, 0, size, size);
    if (style === "vinyl") {
      disc(196, sf); x.strokeStyle = "rgba(255,255,255,.08)"; x.lineWidth = 3 * u;
      for (const r of [196, 150]) { x.beginPath(); x.arc(mid, mid, r * u, 0, 7); x.stroke(); }
      disc(104, ac); disc(20, bg);
    } else if (style === "ring") {
      x.strokeStyle = ac; x.lineWidth = 62 * u; x.beginPath(); x.arc(mid, mid, 150 * u, 0, 7); x.stroke(); disc(52, ac);
    } else if (style === "bars") {
      [[-110, 170], [-37, 260], [37, 200], [110, 120]].forEach(([dx, h]) => { x.fillStyle = ac; x.beginPath(); x.roundRect(mid + (dx - 26) * u, mid + (150 - h) * u - 20 * u, 52 * u, h * u, 26 * u); x.fill(); });
    } else if (style === "mono") {
      x.fillStyle = ac; x.font = `italic 600 ${400 * u}px "New York", "Iowan Old Style", Georgia, serif`; x.textAlign = "center"; x.textBaseline = "alphabetic";
      x.fillText("e", mid, mid + 130 * u);
    } else {   // solid: accent field with a dark vinyl
      disc(190, bg); disc(84, ac); disc(18, bg);
    }
    return c;
  }
  // The Mac app icon: macOS doesn't round or pad custom icons, so a full-bleed square looks like a slab. Shape it here:
  // "disc" is just the round record, "tile" is the usual rounded square. Both sit inside a transparent margin with a soft shadow.
  const getShape = () => (read("encoreMacShape") === "tile" ? "tile" : "disc");
  function macIcon(style = getIcon(), themeId = getTheme(), shape = getShape()) {
    const N = 1024, c = document.createElement("canvas"); c.width = c.height = N;
    const x = c.getContext("2d"), [bg] = COLORS[themeId] || COLORS.lime;
    const path = () => {
      x.beginPath();
      if (shape === "disc") { x.arc(N / 2, N / 2, 396, 0, 7); return; }
      const a = 100, b = 924, r = 185;   // 824 px body, the size macOS uses
      x.moveTo(a + r, a); x.arcTo(b, a, b, b, r); x.arcTo(b, b, a, b, r); x.arcTo(a, b, a, a, r); x.arcTo(a, a, b, a, r); x.closePath();
    };
    x.save(); x.shadowColor = "rgba(0,0,0,.38)"; x.shadowBlur = 30; x.shadowOffsetY = 14; x.fillStyle = bg; path(); x.fill(); x.restore();
    x.save(); path(); x.clip();
    if (shape === "disc") x.drawImage(draw(style, themeId, N), 0, 0);
    else x.drawImage(draw(style, themeId, 824), 100, 100);
    x.restore();
    return c.toDataURL("image/png");
  }
  const iconURL = (style = getIcon(), themeId = getTheme(), size = 192) => draw(style, themeId, size).toDataURL("image/png");

  function paintIcons() {
    const t = getTheme(), i = getIcon(), stock = t === "lime" && i === "vinyl";
    const set = (rel, href) => { let l = document.querySelector(`link[rel="${rel}"]`); if (!l) { l = document.createElement("link"); l.rel = rel; document.head.appendChild(l); } l.href = href; };
    if (stock) { set("apple-touch-icon", "icon-180.png"); set("icon", "icon-192.png"); return; }
    try { set("apple-touch-icon", iconURL(i, t, 180)); set("icon", iconURL(i, t, 64)); } catch {}
  }
  const apply = () => {
    const t = getTheme();
    document.documentElement.dataset.theme = t;
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = COLORS[t][0];
    paintIcons();
    document.dispatchEvent(new CustomEvent("encore:theme", { detail: t }));
  };
  const stamp = () => store("encorePrefsAt", String(Math.floor(Date.now() / 1000)));
  window.EncoreTheme = {
    list: THEMES, icons: ICONS, get: getTheme, getIcon, iconURL, macIcon, getShape,
    setShape(v) { store("encoreMacShape", v === "tile" ? "tile" : "disc"); },
    set(t) { store("encoreTheme", t); stamp(); apply(); },
    setIcon(i) { store("encoreIcon", i); stamp(); paintIcons(); document.dispatchEvent(new CustomEvent("encore:icon", { detail: i })); },
    prefs() { return { theme: getTheme(), icon: getIcon(), at: +read("encorePrefsAt") || 0 }; },
    // a newer copy arrived from another device: take it as-is (keeps its timestamp, so it isn't sent back as a change)
    applyPrefs(p) {
      if (!p || !(p.at > (+read("encorePrefsAt") || 0))) return false;
      if (THEMES.some((x) => x[0] === p.theme)) store("encoreTheme", p.theme);
      if (ICONS.some((x) => x[0] === p.icon)) store("encoreIcon", p.icon);
      store("encorePrefsAt", String(p.at));
      apply(); document.dispatchEvent(new CustomEvent("encore:icon", { detail: getIcon() }));
      return true;
    },
    download(style = getIcon(), themeId = getTheme()) {
      const a = document.createElement("a");
      a.href = macIcon(style, themeId); a.download = `encore-icon-${themeId}-${style}.png`; a.click();
    },
  };
  document.documentElement.dataset.theme = getTheme();
  document.addEventListener("DOMContentLoaded", apply);
})();
