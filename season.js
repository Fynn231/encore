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
  // a real six-armed snow crystal, each arm with two pairs of little branches
  const crystal = (variant) => sprite(64, (g, m) => {
    g.translate(m, m); g.strokeStyle = "rgba(255,255,255,.95)"; g.lineCap = "round"; g.shadowColor = "rgba(190,225,255,.9)"; g.shadowBlur = 5;
    for (let i = 0; i < 6; i++) {
      g.save(); g.rotate((i * Math.PI) / 3); g.lineWidth = 2.6; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -26); g.stroke();
      g.lineWidth = 1.8;
      for (const [y, l] of variant ? [[-10, 8], [-18, 6]] : [[-13, 9], [-20, 5]]) { g.beginPath(); g.moveTo(0, y); g.lineTo(l, y - l * .8); g.moveTo(0, y); g.lineTo(-l, y - l * .8); g.stroke(); }
      g.restore();
    }
  });
  const crystals = (...v) => v.map((x) => { const c = crystal(x); c.big = true; return c; });
  const bokeh = () => glow(32, [[0, "rgba(235,245,255,.55)"], [.7, "rgba(235,245,255,.32)"], [1, "rgba(235,245,255,0)"]]);
  // per season, by depth: far (small, slow), mid, near (big, soft, quick). Sizes are in px at full depth.
  const KINDS = {
    winter: { make: () => { const dot = glow(16, [[0, "rgba(255,255,255,1)"], [.45, "rgba(235,245,255,.85)"], [1, "rgba(235,245,255,0)"]]); return { far: [dot], mid: [dot, ...crystals(0, 1)], near: [bokeh()] }; }, per: 62, r: [2.2, 7], v: [24, 64], spin: .35, a: [.5, .95], bank: true, wind: 16 },
    spring: { make: () => { const p = ["#ffd1e0", "#ffb8d0", "#fff0f5"].map(petal); return { far: p, mid: p, near: p }; }, per: 34, r: [5, 10], v: [26, 56], spin: 1.6, a: [.6, .95], wind: 22 },
    summer: { make: () => { const f = glow(20, [[0, "rgba(255,245,170,1)"], [.3, "rgba(255,225,110,.55)"], [1, "rgba(255,210,80,0)"]]); return { far: [f], mid: [f], near: [f] }; }, per: 26, r: [4, 10], v: [-20, -6], spin: 0, a: [.4, 1], flicker: true, wind: 8 },
    autumn: { make: () => { const l = [["#e0822b", "#a85a14"], ["#c9452a", "#8a2b18"], ["#e8b339", "#a87a12"], ["#b5651d", "#7a4210"]].map(([a, b]) => leaf(a, b)); return { far: l, mid: l, near: l }; }, per: 26, r: [7, 13], v: [34, 74], spin: 2.4, a: [.75, 1], wind: 30 },
  };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const wind = { x: 0, y: 0 }, ptr = { x: -999, y: -999, vx: 0, vy: 0, at: 0, on: false };
  function spawn(any) {
    const k = live, z = .35 + Math.random() * .65, layer = z < .55 ? "far" : z > .88 ? "near" : "mid", v = rnd(...k.v) * (.55 + z * .6);
    const near = layer === "near" && k === KINDS.winter;
    const sp = pick(sprites[layer]);
    const pt = { x: Math.random() * W, y: any ? Math.random() * H : v < 0 ? H + 24 : -24, z, r: near ? rnd(11, 19) : null, v, vx: 0, vy: v, ph: Math.random() * 6.28, a: near ? .55 : rnd(...k.a) * (.55 + z * .45), s: sp, rot: Math.random() * 6.28, vr: (Math.random() - .5) * k.spin, fl: Math.random() * 6.28 };
    if (pt.r == null) pt.r = sp.big ? rnd(8, 13) * (.6 + z * .4) : rnd(...k.r) * (.5 + z * .6);
    return pt;
  }
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    const want = Math.min(120, Math.max(16, Math.floor((W / 1000) * live.per)));
    while (parts.length < want) parts.push(spawn(true));
    parts.length = want;
  }
  // Move the cursor (or a finger) through the snow and it swirls out of the way; click or tap for a gust.
  const R = 150;
  function poke(x, y, vx, vy, k) {
    for (const p of parts) {
      const dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy;
      if (d2 > R * R) continue;
      const d = Math.sqrt(d2) || 1, f = (1 - d / R) * k * (.4 + p.z * .6);
      p.vx += (dx / d) * f * 90 + vx * f * .22; p.vy += (dy / d) * f * 60 + vy * f * .25;
    }
  }
  function onMove(e) {
    const t = performance.now(), dt = Math.max(8, t - ptr.at) / 1000;
    const vx = ptr.on ? Math.max(-2500, Math.min(2500, (e.clientX - ptr.x) / dt)) : 0, vy = ptr.on ? Math.max(-2500, Math.min(2500, (e.clientY - ptr.y) / dt)) : 0;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.at = t; ptr.on = true;
    if (cv && (vx || vy)) poke(ptr.x, ptr.y, vx, vy, Math.min(1.2, Math.hypot(vx, vy) / 1400));
  }
  const onDown = (e) => { if (cv) poke(e.clientX, e.clientY, 0, 0, 3.2); };
  const onLeave = () => { ptr.on = false; };
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.05, (t - last) / 1000 || 0); last = t;
    const T = t / 1000, k = live;
    wind.x = Math.sin(T * .23) * k.wind + Math.sin(T * .71 + 1.3) * k.wind * .55;   // slow breeze with gusts on top
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.ph += dt * (.8 + p.z * .6); p.rot += p.vr * dt; p.fl += dt * 3;
      const turb = Math.sin(p.ph) * 14 * (.4 + p.z) + wind.x * (.4 + p.z);   // each piece drifts on its own little eddy
      p.vx += (turb - p.vx) * Math.min(1, dt * 1.6);
      p.vy += (p.v - p.vy) * Math.min(1, dt * 1.3);
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < -40) p.x = W + 40; else if (p.x > W + 40) p.x = -40;
      if (p.v > 0 ? p.y > H + 30 : p.y < -30) Object.assign(p, spawn(false));
      ctx.globalAlpha = k.flicker ? p.a * (.55 + .45 * Math.sin(p.fl)) : p.a;
      const r = p.r, tilt = p.vx * .0035;   // lean into the wind a little
      if (k.spin) { ctx.setTransform(dpr, 0, 0, dpr, p.x * dpr, p.y * dpr); ctx.rotate(p.rot + tilt); ctx.drawImage(p.s, -r, -r, r * 2, r * 2); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
      else ctx.drawImage(p.s, p.x - r, p.y - r, r * 2, r * 2);
    }
    if (k.bank) {   // a soft drift settled along the bottom of the window
      ctx.globalAlpha = .9; const g = ctx.createLinearGradient(0, H - 16, 0, H); g.addColorStop(0, "rgba(238,245,253,0)"); g.addColorStop(.35, "rgba(238,245,253,.55)"); g.addColorStop(1, "rgba(246,250,255,.95)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 24) ctx.lineTo(x, H - 7 - Math.sin(x * .013) * 3 - Math.sin(x * .041 + 2) * 2);
      ctx.lineTo(W, H); ctx.fill();
    }
  }
  const run = () => { if (!raf && cv && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const halt = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  function stop() { halt(); removeEventListener("pointermove", onMove); removeEventListener("pointerdown", onDown); document.removeEventListener("pointerleave", onLeave); if (cv) cv.remove(); cv = ctx = null; parts = []; live = null; }
  function start(season) {
    stop();
    if (calm()) return;
    live = KINDS[season]; sprites = live.make();
    cv = document.createElement("canvas"); cv.id = "season"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv);
    ctx = cv.getContext("2d"); size(); run();
    addEventListener("pointermove", onMove, { passive: true }); addEventListener("pointerdown", onDown, { passive: true }); document.addEventListener("pointerleave", onLeave);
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
    current, label, _parts: () => parts,
    next() { const order = ["auto", "winter", "spring", "summer", "autumn", "off"]; store.set(order[(order.indexOf(choice()) + 1) % order.length]); apply(); },
  };
  addEventListener("resize", () => { if (cv) size(); });
  document.addEventListener("visibilitychange", () => (document.hidden ? halt() : run()));
  document.addEventListener("DOMContentLoaded", apply);
})();
