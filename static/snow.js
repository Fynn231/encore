/* A little snow for the holidays: a soft fall of flakes over the page, and drifts sitting on the tops of the cards.
   One small canvas, flakes drawn from a single pre-made sprite, paused whenever the tab is hidden. Off in the menu, or by
   the system's reduced-motion setting (the drifts stay, the falling stops). */
(() => {
  const KEY = "encoreSnow";
  const store = { get: () => { try { return localStorage.getItem(KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(KEY, v); } catch {} } };
  const enabled = () => store.get() !== "off";
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cv = null, ctx = null, flakes = [], raf = 0, last = 0, sprite = null, W = 0, H = 0, dpr = 1;

  function makeSprite() {
    const c = document.createElement("canvas"); c.width = c.height = 32;
    const g = c.getContext("2d"), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, "rgba(255,255,255,1)"); grad.addColorStop(.45, "rgba(235,245,255,.85)"); grad.addColorStop(1, "rgba(235,245,255,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
    return c;
  }
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    const want = Math.min(90, Math.max(28, Math.floor(W / 16)));
    while (flakes.length < want) flakes.push(spawn(true));
    flakes.length = want;
  }
  const spawn = (anywhere) => ({ x: Math.random() * W, y: anywhere ? Math.random() * H : -12, r: 2 + Math.random() * 4.5, v: 22 + Math.random() * 38, ph: Math.random() * 6.28, sw: 10 + Math.random() * 22, a: .35 + Math.random() * .55 });
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.05, (t - last) / 1000 || 0); last = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.v * dt; f.ph += dt * .9;
      const x = f.x + Math.sin(f.ph) * f.sw;
      if (f.y > H + 12) Object.assign(f, spawn(false));
      ctx.globalAlpha = f.a; ctx.drawImage(sprite, x - f.r, f.y - f.r, f.r * 2, f.r * 2);
    }
  }
  function run() { if (!raf && cv && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function halt() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  function start() {
    if (cv || calm()) return;
    cv = document.createElement("canvas"); cv.id = "snow"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv);
    ctx = cv.getContext("2d"); sprite = makeSprite(); size(); run();
  }
  function stop() { halt(); if (cv) cv.remove(); cv = ctx = null; flakes = []; }
  function apply() {
    const on = enabled();
    document.body.classList.toggle("snowy", on);
    on ? start() : stop();
    const b = document.querySelector('#menu [data-act="snow"]'); if (b) b.textContent = on ? "Snow: on" : "Snow: off";
  }
  window.EncoreSnow = { on: enabled, toggle() { store.set(enabled() ? "off" : "on"); apply(); } };
  addEventListener("resize", () => { if (cv) size(); });
  document.addEventListener("visibilitychange", () => (document.hidden ? halt() : run()));
  document.addEventListener("DOMContentLoaded", apply);
})();
