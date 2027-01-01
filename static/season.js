/* Seasonal touches: snow and drifts on the cards in winter, blossom petals in spring, fireflies in summer, falling leaves in autumn.
   It follows the calendar on its own, and the menu can pick a season by hand (handy for trying them, or for the southern hemisphere).
   One small canvas, sprites pre-drawn once, paused while the tab is hidden, still under the system's reduced-motion setting
   (the winter drifts stay, the falling stops). */
(() => {
  const KEY = "encoreSeason";
  const store = { get: () => { try { return localStorage.getItem(KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(KEY, v); } catch {} } };
  const SEASONS = ["winter", "spring", "summer", "autumn"];
  const byDate = (d = new Date()) => { const m = d.getMonth(); return m === 11 || m < 2 ? "winter" : m < 5 ? "spring" : m < 8 ? "summer" : "autumn"; };
  const choice = () => { const v = store.get(); return v === "off" || SEASONS.includes(v) ? v : "auto"; };
  const current = () => { const c = choice(); return c === "auto" ? byDate() : c === "off" ? null : c; };
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cv = null, ctx = null, parts = [], raf = 0, last = 0, sprites = [], W = 0, H = 0, dpr = 1, live = null;

  const sprite = (size, paint) => { const c = document.createElement("canvas"); c.width = c.height = size; paint(c.getContext("2d"), size / 2); return c; };
  const glow = (r, stops) => sprite(r * 2, (g, m) => { const gr = g.createRadialGradient(m, m, 0, m, m, m); stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, m * 2, m * 2); });
  const leaf = (col, vein) => sprite(40, (g, m) => {
    g.translate(m, m); g.fillStyle = col; g.beginPath(); g.moveTo(0, -16); g.bezierCurveTo(14, -10, 14, 8, 0, 16); g.bezierCurveTo(-14, 8, -14, -10, 0, -16); g.fill();
    g.strokeStyle = vein; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -14); g.lineTo(0, 17); g.stroke();
  });
  const petal = (col) => sprite(32, (g, m) => { g.translate(m, m); g.fillStyle = col; g.beginPath(); g.moveTo(0, -12); g.bezierCurveTo(11, -6, 9, 9, 0, 12); g.bezierCurveTo(-9, 9, -11, -6, 0, -12); g.fill(); });
  // per season: sprites, how many per 1000 px of width, size range, fall speed (negative rises), sideways sway, spin
  const KINDS = {
    winter: { make: () => [glow(16, [[0, "rgba(255,255,255,1)"], [.45, "rgba(235,245,255,.85)"], [1, "rgba(235,245,255,0)"]])], per: 60, r: [2, 6.5], v: [22, 60], sway: [10, 32], spin: 0, a: [.35, .9] },
    spring: { make: () => ["#ffd1e0", "#ffb8d0", "#fff0f5"].map(petal), per: 34, r: [5, 9], v: [26, 52], sway: [20, 46], spin: 1.4, a: [.6, .95] },
    summer: { make: () => [glow(20, [[0, "rgba(255,245,170,1)"], [.3, "rgba(255,225,110,.55)"], [1, "rgba(255,210,80,0)"]])], per: 22, r: [4, 9], v: [-18, -6], sway: [16, 40], spin: 0, a: [.3, 1], flicker: true },
    autumn: { make: () => [["#e0822b", "#a85a14"], ["#c9452a", "#8a2b18"], ["#e8b339", "#a87a12"], ["#b5651d", "#7a4210"]].map(([a, b]) => leaf(a, b)), per: 26, r: [7, 12], v: [32, 70], sway: [22, 54], spin: 2.2, a: [.75, 1] },
  };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const spawn = (any) => {
    const k = live, v = rnd(...k.v);
    return { x: Math.random() * W, y: any ? Math.random() * H : v < 0 ? H + 20 : -20, r: rnd(...k.r), v, ph: Math.random() * 6.28, sw: rnd(...k.sway), a: rnd(...k.a), s: sprites[Math.floor(Math.random() * sprites.length)], rot: Math.random() * 6.28, vr: (Math.random() - .5) * k.spin, fl: Math.random() * 6.28 };
  };
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    const want = Math.min(110, Math.max(14, Math.floor((W / 1000) * live.per)));
    while (parts.length < want) parts.push(spawn(true));
    parts.length = want;
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.05, (t - last) / 1000 || 0); last = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.y += p.v * dt; p.ph += dt * .9; p.rot += p.vr * dt; p.fl += dt * 3;
      const x = p.x + Math.sin(p.ph) * p.sw;
      if (p.v > 0 ? p.y > H + 24 : p.y < -24) Object.assign(p, spawn(false));
      ctx.globalAlpha = live.flicker ? p.a * (.55 + .45 * Math.sin(p.fl)) : p.a;
      if (live.spin) { ctx.setTransform(dpr, 0, 0, dpr, x * dpr, p.y * dpr); ctx.rotate(p.rot); ctx.drawImage(p.s, -p.r, -p.r, p.r * 2, p.r * 2); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
      else ctx.drawImage(p.s, x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }
  }
  const run = () => { if (!raf && cv && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  function stop() { halt(); if (cv) cv.remove(); cv = ctx = null; parts = []; live = null; }
  function start(season) {
    stop();
    if (calm()) return;
    live = KINDS[season]; sprites = live.make();
    cv = document.createElement("canvas"); cv.id = "season"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv);
    ctx = cv.getContext("2d"); size(); run();
  }
  const label = () => { const c = choice(); return c === "off" ? "Season: off" : c === "auto" ? `Season: auto (${byDate()})` : `Season: ${c}`; };
  function apply() {
    const s = current();
    for (const x of SEASONS) document.body.classList.toggle("season-" + x, s === x);
    document.body.classList.toggle("snowy", s === "winter");   // drifts on the cards
    s ? start(s) : stop();
    const b = document.querySelector('#menu [data-act="season"]'); if (b) b.textContent = label();
  }
  window.EncoreSeason = {
    current, label,
    next() { const order = ["auto", "winter", "spring", "summer", "autumn", "off"]; store.set(order[(order.indexOf(choice()) + 1) % order.length]); apply(); },
  };
  addEventListener("resize", () => { if (cv) size(); });
  document.addEventListener("visibilitychange", () => (document.hidden ? halt() : run()));
  document.addEventListener("DOMContentLoaded", apply);
})();
