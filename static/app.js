"use strict";
/* encore — dashboard front-end. No build step, no dependencies. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = new Intl.NumberFormat();
const fmt = (n) => nf.format(Math.round(n || 0));
const mins = (ms) => (ms || 0) / 60000;
const fmtMin = (ms) => fmt(mins(ms));
const fmtDur = (ms) => { const s = Math.floor((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
// under an hour, show seconds too ("13m 42s"), so a few songs of listening is visible; an hour or more stays in minutes
const durTxt = (ms) => { const t = Math.max(0, Math.round((ms || 0) / 1000)); return t < 3600 ? `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, "0")}s` : fmt(Math.round(t / 60)) + " min"; };
const fmtHours = (ms) => { const h = (ms || 0) / 3.6e6; return h >= 100 ? fmt(h) + " h" : h >= 1 ? h.toFixed(1) + " h" : durTxt(ms); };
const dateFmt = (ts, o = { month: "short", day: "numeric", year: "numeric" }) => new Date(ts * 1000).toLocaleDateString(undefined, o);
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hourLabel = (h) => (h % 12 || 12) + (h < 12 ? " AM" : " PM");

function ago(ts) {
  const s = Date.now() / 1000 - ts;
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  if (s < 86400 * 7) return Math.floor(s / 86400) + "d ago";
  return dateFmt(ts, { month: "short", day: "numeric" });
}

let MODE = "server";  // "server" = encore running on your Mac; "local" = friends version, all in the browser
async function detectMode() {
  try {
    const r = await fetch("/api/status", { cache: "no-store" });
    const j = await r.json();
    if (r.ok && j && j.counts) return "server";
  } catch {}
  return "local";
}
async function api(path, opts) {
  if (MODE === "local") return Local.handle(path, opts || {});
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

/* ── state ── */
const S = {
  range: (() => { const r = localStorage.getItem("range") || "4w", m = r.match(/^year:(\d+)$/); return m && !wrapOpen(+m[1]) ? "4w" : r; })(),
  sort: { artists: "plays", tracks: "plays" },
  expanded: { artists: false, tracks: false },
  metric: "ms",
  calYear: "rolling",
  status: null,
  now: null,
  recentSeen: new Set(),
  lastTs: null,
  data: {},
};
const q = () => "range=" + encodeURIComponent(S.range);

/* ── artwork & color ── */
function hashHue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }
function initials(s) { return String(s || "?").replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "♪"; }
function placeholderBg(name) {
  const h = hashHue(name);
  return `linear-gradient(135deg, oklch(0.55 0.14 ${h}), oklch(0.32 0.1 ${(h + 50) % 360}))`;
}
function artStyle(url, name) { return url ? `background-image:url('${esc(url)}')` : `background:${placeholderBg(name)}`; }
function art(url, name, cls = "") {
  return `<div class="art ${cls}" style="${artStyle(url, name)}">${url ? "" : esc(initials(name))}</div>`;
}

const tintCache = new Map();
/* ── app icon picker: pick a style, see it in your theme, save it or put it on the Mac app ── */
function openIconPicker() {
  let el = $("#iconDlg");
  if (!el) { el = document.createElement("div"); el.id = "iconDlg"; el.className = "palette"; document.body.appendChild(el); el.addEventListener("click", (e) => { if (e.target === el) el.hidden = true; }); }
  const paint = () => {
    const cur = EncoreTheme.getIcon(), th = EncoreTheme.get();
    el.innerHTML = `<div class="palette-box sync-box"><h2>App icon</h2>
      <p class="sub">Pick a look. It follows your theme, so changing the theme recolours it. The icon on this page and the one your browser uses for "Add to Home Screen" change right away.</p>
      <div class="icon-grid">${EncoreTheme.icons.map(([id, name]) => `<button class="icon-opt${id === cur ? " on" : ""}" data-icon="${id}" aria-pressed="${id === cur}"><img alt="" src="${EncoreTheme.iconURL(id, th, 128)}"><span>${name}</span></button>`).join("")}</div>
      ${MODE === "server" ? `<div class="shape-row"><span class="sub">Mac app shape</span><button class="btn${EncoreTheme.getShape() === "disc" ? " primary" : ""}" data-shape="disc">Round disc</button><button class="btn${EncoreTheme.getShape() === "tile" ? " primary" : ""}" data-shape="tile">Rounded tile</button></div>` : ""}
      <div class="off-btns"><button class="btn primary" data-i="save">Save icon (PNG)</button>${MODE === "server" ? `<button class="btn" data-i="mac">Use on my Mac app</button>` : ""}<button class="btn" data-i="close">Done</button></div>
      <p class="sub" id="iconNote">${MODE === "server" ? "Your Mac app's icon changes in Finder straight away; the Dock may need a moment or a relaunch." : "Apps you've already installed keep the icon they had. Reinstall, or set the saved PNG as the icon yourself (on a Mac: Get Info, then paste it onto the icon at the top)."}</p></div>`;
    el.hidden = false;
    el.querySelectorAll("[data-icon]").forEach((b) => (b.onclick = () => { EncoreTheme.setIcon(b.dataset.icon); paint(); }));
    el.querySelectorAll("[data-shape]").forEach((b) => (b.onclick = () => { EncoreTheme.setShape(b.dataset.shape); paint(); }));
    el.querySelector("[data-i=save]").onclick = () => EncoreTheme.download();
    el.querySelector("[data-i=close]").onclick = () => (el.hidden = true);
    const mac = el.querySelector("[data-i=mac]");
    if (mac) mac.onclick = async () => {
      mac.disabled = true;
      try { await api("/api/icon/mac", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ png: EncoreTheme.macIcon() }) }); toast("Mac app icon updated."); }
      catch (e) { $("#iconNote").textContent = e.message; EncoreTheme.download(); }   // fall back to a saved PNG you can paste in Get Info
      mac.disabled = false;
    };
  };
  paint();
}
document.addEventListener("encore:theme", () => { const d = $("#iconDlg"); if (d && !d.hidden) openIconPicker(); });

/* Mac version: theme + icon live on the local server (so the background sync can carry them) */
async function syncPrefsWithServer() {
  if (MODE !== "server") return;
  try {
    const { prefs } = await api("/api/prefs"), mine = EncoreTheme.prefs();
    if (prefs && prefs.at > mine.at) EncoreTheme.applyPrefs(prefs);
    else if (mine.at > ((prefs && prefs.at) || 0)) await api("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mine) });
  } catch {}
}
const pushPrefs = () => { if (MODE === "server") syncPrefsWithServer(); };
document.addEventListener("encore:theme", pushPrefs); document.addEventListener("encore:icon", pushPrefs);

function fillSwatches() {
  const box = $("#menu .swatches");
  if (!box) return;
  const now = EncoreTheme.get();
  box.innerHTML = `<span>Theme</span>` + EncoreTheme.list.map(([id, name, c]) => `<button class="sw${id === now ? " on" : ""}" data-theme="${id}" style="--c:${c}" title="${name}" aria-label="${name} theme" aria-pressed="${id === now}"></button>`).join("");
}
const themeTint = () => getComputedStyle(document.documentElement).getPropertyValue("--tint-theme").trim() || "198, 244, 50";
document.addEventListener("encore:theme", () => { if (!S.now || !S.now.playing) document.documentElement.style.setProperty("--tint", themeTint()); });
function setTint(url) {
  const apply = (rgb) => document.documentElement.style.setProperty("--tint", rgb);
  if (!url) return apply(themeTint());
  if (tintCache.has(url)) return apply(tintCache.get(url));
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas"); c.width = c.height = 24;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data;
      let best = null, bestScore = -1;
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0, lum = mx / 255;
        const score = sat * 1.4 + lum * (lum < 0.92 ? 1 : 0.2);
        if (score > bestScore) { bestScore = score; best = [r, g, b]; }
      }
      const rgb = best ? best.join(", ") : themeTint();
      tintCache.set(url, rgb); apply(rgb);
    } catch { apply(themeTint()); }
  };
  img.onerror = () => apply(themeTint());
  img.src = url;
}

/* ── tooltip ── */
const tip = $("#tip");
function showTip(html, e) {
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 12;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y < 8) y = e.clientY + 18;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
const hideTip = () => (tip.hidden = true);
function toast(msg, ms = 3500) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

/* ── charts ── */
function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function bucketLabel(k, bucket, long) {
  const d = new Date(k + "T00:00:00");
  if (bucket === "month") return d.toLocaleDateString(undefined, long ? { month: "long", year: "numeric" } : { month: "short", year: "2-digit" });
  if (bucket === "week") return (long ? "Week of " : "") + d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(long ? { year: "numeric" } : {}) });
  return d.toLocaleDateString(undefined, long ? { weekday: "short", month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });
}

function areaChart(el, series, { metric = "ms", id = "g", onPick = null } = {}) {
  const pts = series.points, bucket = series.bucket;
  const W = el.clientWidth || 600, H = el.clientHeight || 220;
  const m = { l: 44, r: 10, t: 12, b: 26 };
  const iw = Math.max(1, W - m.l - m.r), ih = Math.max(1, H - m.t - m.b);
  const val = (p) => (metric === "ms" ? mins(p.ms) : p.plays);
  const max = niceMax(Math.max(1, ...pts.map(val)));
  const x = (i) => m.l + (pts.length <= 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (v) => m.t + ih - (v / max) * ih;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(val(p)).toFixed(1)}`).join("");
  const area = pts.length ? `${line}L${x(pts.length - 1)},${m.t + ih}L${x(0)},${m.t + ih}Z` : "";
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const nLabels = Math.min(pts.length, Math.max(2, Math.floor(iw / 90)));
  const labelIdx = new Set(Array.from({ length: nLabels }, (_, i) => Math.round((i / Math.max(1, nLabels - 1)) * (pts.length - 1))));
  const unit = metric === "ms" ? "min" : "streams";
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Listening over time">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="var(--accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
    <g class="grid">${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>
    <g class="axis">${ticks.map((t) => `<text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${t >= 1000 ? fmt(t / 1000) + "k" : fmt(t)}</text>`).join("")}
      ${[...labelIdx].map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}">${esc(bucketLabel(pts[i].k, bucket))}</text>`).join("")}</g>
    <path d="${area}" fill="url(#${id})"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <line class="xh" y1="${m.t}" y2="${m.t + ih}" stroke="var(--line-2)" stroke-width="1" visibility="hidden"/>
    <circle class="xd" r="5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
    <rect x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent" class="hit"/>
  </svg>`;
  const svg = $("svg", el), xh = $(".xh", svg), xd = $(".xd", svg);
  $(".hit", svg).addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / iw) * (pts.length - 1))));
    const p = pts[i];
    xh.setAttribute("x1", x(i)); xh.setAttribute("x2", x(i)); xh.setAttribute("visibility", "visible");
    xd.setAttribute("cx", x(i)); xd.setAttribute("cy", y(val(p))); xd.setAttribute("visibility", "visible");
    showTip(`<b>${fmt(val(p))} ${unit}</b><span>${esc(bucketLabel(p.k, bucket, true))}</span><br><span>${metric === "ms" ? fmt(p.plays) + " streams" : fmtMin(p.ms) + " min"}</span>`, e);
  });
  if (onPick) {
    $(".hit", svg).style.cursor = "pointer";
    $(".hit", svg).addEventListener("click", (e) => {
      const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
      onPick(pts[Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / iw) * (pts.length - 1))))]);
    });
  }
  $(".hit", svg).addEventListener("mouseleave", () => { hideTip(); xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); });
}

const ramp = (f) => `color-mix(in oklab, var(--accent) ${Math.round(8 + Math.pow(f, 0.75) * 92)}%, var(--surface-2))`;

/* ── renderers ── */
// encore's yearly wrap opens on Dec 31 and covers the whole year. Before that a year only has its day, week and
// month wraps, so the current year's wrap (and its year button) stays closed until then.
function wrapOpen(y) { const n = new Date(), cy = n.getFullYear(); return y < cy || (y === cy && n.getMonth() === 11 && n.getDate() === 31); }
const wrappedYear = () => { const cy = new Date().getFullYear(); return wrapOpen(cy) ? cy : cy - 1; };
const wrappedRange = () => "wrapped:" + wrappedYear();
const daysToWrap = () => { const n = new Date(); return Math.max(0, Math.round((new Date(n.getFullYear(), 11, 31) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5)); };
function renderRanges(years) {
  const fixed = [["24h", "24h"], ["7d", "7 days"], ["4w", "4 weeks"], ["6m", "6 months"], ["1y", "Year"], ["all", "Lifetime"], [wrappedRange(), "Wrapped " + wrappedYear()]];
  const el = $("#ranges");
  el.innerHTML = fixed.map(([v, l]) => `<button data-v="${v}"${v.startsWith("wrapped:") ? ` class="wrapped-btn" title="Jan 1 to Dec 31, ${wrappedYear()}: your whole year, wrapped"` : ""}>${l}</button>`).join("") +
    (years.some((y) => wrapOpen(y.year)) ? `<span class="sep"></span>` + years.filter((y) => wrapOpen(y.year)).reverse().map((y) => `<button data-v="year:${y.year}">${y.year}</button>`).join("") : "");
  $$("button", el).forEach((b) => b.classList.toggle("on", b.dataset.v === S.range));
}

function delta(cur, prev, label = "vs previous period") {
  if (!prev) return `<div class="delta">${S.range === "all" ? "all time" : "no earlier data"}</div>`;
  const pct = ((cur - prev) / prev) * 100;
  const cls = pct > 0.5 ? "up" : pct < -0.5 ? "down" : "";
  return `<div class="delta ${cls}">${pct > 0 ? "▲" : pct < 0 ? "▼" : ""} ${Math.abs(pct).toFixed(0)}% <span style="color:var(--faint)">${label}</span></div>`;
}

let countedRange = null;
function countUp() {   // numbers roll up once per range change (never on the periodic refresh, never with reduced motion)
  if (countedRange === S.range || matchMedia("(prefers-reduced-motion: reduce)").matches) { countedRange = S.range; return; }
  countedRange = S.range;
  $$("#stats .value").forEach((el) => {
    const n = el.firstChild;
    if (!n || n.nodeType !== 3) return;
    const txt = n.textContent, to = parseFloat(txt.replace(/,/g, "")), dec = (txt.split(".")[1] || "").length;
    if (!isFinite(to) || to < 20) return;
    const t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / 650), v = to * (1 - Math.pow(1 - k, 3)); n.textContent = v.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec }); if (k < 1) requestAnimationFrame(step); else n.textContent = txt; };
    requestAnimationFrame(step);
  });
}

function renderStats({ current: c, previous: p }) {
  const showDelta = !S.range.startsWith("year:") && !S.range.startsWith("wrapped:") && S.range !== "all";
  const d = (a, b) => (showDelta ? delta(a, b) : "");
  const perDay = mins(c.ms) / Math.max(1, c.span_days);
  $("#stats").innerHTML = `
    <div class="stat big">
      <div><div class="label">Minutes listened</div><div class="value">${fmtMin(c.ms)}<span class="unit">min</span></div>${d(c.ms, p.ms)}</div>
      <div class="side"><div class="label">That's</div><div class="value" style="font-size:22px">${fmt(c.ms / 3.6e6)} h</div><div class="delta">${c.offline_ms ? `includes ${hm(c.offline_ms / 1000)} offline` : `${(c.ms / 8.64e7).toFixed(1)} full days`}</div></div>
    </div>
    <div class="stat"><div class="label">Streams</div><div class="value">${fmt(c.streams)}</div>${d(c.streams, p.streams)}</div>
    <div class="stat"><div class="label">Tracks</div><div class="value">${fmt(c.tracks)}</div>${d(c.tracks, p.tracks)}</div>
    <div class="stat"><div class="label">Artists</div><div class="value">${fmt(c.artists)}</div>${d(c.artists, p.artists)}</div>
    <div class="stat"><div class="label">Daily average</div><div class="value">${fmt(perDay)}<span class="unit">min</span></div><div class="delta">${fmt(Math.min(c.days, c.span_days))} of ${fmt(c.span_days)} days active</div></div>
    <div class="stat"><div class="label">Current streak</div><div class="value">${fmt(c.current_streak)}<span class="unit">days</span></div><div class="delta">${c.current_streak && c.current_streak >= c.best_streak ? "your longest ever" : `longest ever: ${fmt(c.best_streak)} ${c.best_streak === 1 ? "day" : "days"}`}</div></div>
    <div class="stat"><div class="label">Skip rate</div><div class="value">${c.skip_base ? Math.round((c.skips / c.skip_base) * 100) + "<span class='unit'>%</span>" : "—"}</div><div class="delta">${c.skip_base ? "of " + fmt(c.skip_base) + " plays" : "needs extended history"}</div></div>`;
  countUp();
}

let nowTimer = null;
function renderNow() {
  const n = S.now, el = $("#now");
  const recent = (S.data.recent || [])[0];
  const item = n && n.track_name ? n : recent ? { ...recent, last: true } : null;
  document.body.classList.toggle("playing", !!(n && n.playing));
  if (!item) {
    el.innerHTML = `<div class="now-inner"><div class="now-meta"><div class="eyebrow">Nothing yet</div><div class="now-title">Connect Spotify or import your history</div></div></div>`;
    setTint(null); return;
  }
  const img = item.image_lg || item.image;
  const key = [item.track_id, item.track_name, img, !!item.last, n && n.playing].join("|");
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    setTint(img);
    const eyebrow = item.last ? `Last played · ${ago(item.ts)}` : n.playing ? `<span class="eq"><i></i><i></i><i></i></span> Now playing` : "Paused";
    el.innerHTML = `
      <div class="now-bg" style="${img ? `background-image:url('${esc(img)}')` : `background:${placeholderBg(item.artist_name)}`}"></div>
      <div class="now-inner">
        <div class="now-art art" style="${artStyle(img, item.album_name || item.track_name)}">${img ? "" : `<span style="font-size:48px">${esc(initials(item.artist_name))}</span>`}</div>
        <div class="now-meta">
          <div class="eyebrow">${eyebrow}</div>
          <div class="now-title" data-track="${esc(item.track_id || "")}" data-name="${esc(item.track_name)}" data-artist="${esc(item.artist_name)}">${esc(item.track_name)}</div>
          <div class="now-artist" data-artist-open="${esc((item.artist_name || "").split(", ")[0])}">${esc(item.artist_name)}</div>
          ${item.last ? "" : `<div class="progress"><div class="bar"><i id="pbar"></i></div><div class="times num"><span id="pcur">0:00</span><span>${fmtDur(n.duration_ms)}</span></div></div>`}
          <div class="now-foot">
            ${item.album_name ? `<span class="chip">${esc(item.album_name)}</span>` : ""}
            ${!item.last && n.device ? `<span class="chip">on ${esc(n.device)}</span>` : ""}
            ${!item.last && n.your_plays != null ? `<span class="chip">${fmt(n.your_plays)} plays by you</span>` : ""}
          </div>
        </div>
      </div>`;
  }
  cancelAnimationFrame(nowTimer);
  if (!item.last) {
    const t0 = S.nowAt || performance.now(), base = n.progress_ms;   // measured from when the reading arrived, so re-renders don't reset the bar
    const tick = () => {
      const p = Math.min(n.duration_ms, base + (n.playing ? performance.now() - t0 : 0));
      const bar = $("#pbar"); if (!bar) return;
      bar.style.transform = `scaleX(${p / n.duration_ms})`;   // a transform, not width: no layout work on every frame
      if (n.playing && p >= n.duration_ms - 200 && !S.endKick) { S.endKick = true; [0, 700, 1500, 2500, 4000].forEach((ms) => setTimeout(pollNow, ms)); setTimeout(() => (S.endKick = false), 9000); }   // the song is over: ask for the next one right away, don't wait out the 3 s poll
      const txt = fmtDur(p), cur = $("#pcur"); if (cur.textContent !== txt) cur.textContent = txt;
      if (n.playing) nowTimer = requestAnimationFrame(tick);
    };
    tick();
  }
}

function moveBadge(i, prev) {
  if (S.range === "all" || S.range.startsWith("year:") || S.range.startsWith("wrapped:")) return "";
  if (!prev) return `<span class="move new" title="New in your top this period">NEW</span>`;
  const d = prev - (i + 1);
  return d > 0 ? `<span class="move up">▲${d}</span>` : d < 0 ? `<span class="move down">▼${-d}</span>` : "";
}

/* ── live rankings: rows slide to their new place when plays land, and whatever is playing right now is marked ── */
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function animateList(el, tag, render) {
  const keep = el.dataset.tag === tag && !calm();   // only refreshes of the same view animate, not a new range or sort
  const before = new Map();
  if (keep) el.querySelectorAll("[data-k]").forEach((n, i) => before.set(n.dataset.k, { top: n.getBoundingClientRect().top, rank: i, m: (n.querySelector(".m1") || {}).textContent }));
  render(); el.dataset.tag = tag;
  if (keep && before.size) el.querySelectorAll("[data-k]").forEach((n, i) => {
    const o = before.get(n.dataset.k);
    if (!o) { n.classList.add("rk-new"); setTimeout(() => n.classList.remove("rk-new"), 2600); return; }
    const d = o.top - n.getBoundingClientRect().top, moved = o.rank - i, m = n.querySelector(".m1");
    if (Math.abs(d) > 2) n.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" });
    if (moved && n.querySelector(".t1")) { const b = document.createElement("span"); b.className = "mvlive " + (moved > 0 ? "up" : "down"); b.textContent = (moved > 0 ? "▲" : "▼") + Math.abs(moved); n.querySelector(".t1").appendChild(b); setTimeout(() => b.remove(), 3500); }
    if (m && o.m !== m.textContent) { n.classList.add("rk-bump"); setTimeout(() => n.classList.remove("rk-bump"), 1800); }
  });
  markLive();
}
function markLive() {
  document.querySelectorAll(".live-row").forEach((x) => x.classList.remove("live-row"));
  const n = S.now;
  if (!n || !n.playing || !n.track_name) return;
  const names = new Set(((n.artists && n.artists.length ? n.artists : (n.artist_name || "").split(", "))).map((x) => "a:" + x)), t = `t:${n.track_name}|${n.artist_name}`;
  document.querySelectorAll("#topArtists [data-k], #topTracks [data-k]").forEach((x) => { if (names.has(x.dataset.k) || x.dataset.k === t) x.classList.add("live-row"); });   // every artist on the song is playing now, features too
  tickLive();
}

// The song playing right now isn't in the totals until it finishes, so the playing row shows its running time next to the total.
function tickLive() {
  const c = S.clk, on = c && S.now && S.now.playing, txt = on ? `+${mmss(Math.min(S.now.duration_ms || 1e9, c.pos + performance.now() - c.at))} playing now` : "";
  document.querySelectorAll(".live-row .metric").forEach((m) => { if (txt) { if (m.dataset.live !== txt) m.dataset.live = txt; } else delete m.dataset.live; });
  document.querySelectorAll("[data-live]:not(.live-row .metric)").forEach((m) => delete m.dataset.live);
}
setInterval(tickLive, 1000);

function renderTopArtists(items) {
  const el = $("#topArtists");
  if (!items.length) return (el.innerHTML = `<div class="empty">No listening in this range.</div>`);
  animateList(el, `${S.range}|${S.sort.artists}|${S.expanded.artists}`, () => drawTopArtists(el, items));
}
const featTxt = (a) => (a.feat ? `(+${fmt(a.feat)} featured)` : "");
const featN = (n) => `<small class="fparen">(${n})</small>`;   // featured plays: in parentheses and smaller, so they don't read as lead-artist streams
function drawTopArtists(el, items) {
  const val = (a) => (a.score != null ? a.score : a[S.sort.artists]), max = val(items[0]) || 1;
  const [a0, ...rest] = items;
  const shown = S.expanded.artists ? rest : rest.slice(0, 9);
  el.innerHTML = `
    <div class="spot" data-k="a:${esc(a0.artist_name)}" data-artist-open="${esc(a0.artist_name)}">
      <div class="spot-bg" style="${a0.image ? `background-image:url('${esc(a0.image)}')` : `background:${placeholderBg(a0.artist_name)}`}"></div>
      <div class="rank-big">1</div>
      <div><h3>${esc(a0.artist_name)}</h3><p>${fmt(a0.plays)} streams${a0.feat ? " " + featTxt(a0) : ""} · ${fmtMin(a0.ms)} min · ${fmt(a0.tracks)} tracks${a0.genres && a0.genres.length ? " · " + esc(a0.genres.slice(0, 2).join(", ")) : ""}</p></div>
    </div>
    ${shown.map((a, j) => `
      <div class="row" data-k="a:${esc(a.artist_name)}" data-artist-open="${esc(a.artist_name)}">
        <div class="rank">${j + 2}</div>${art(a.image, a.artist_name, "round")}
        <div style="min-width:0"><div class="t1">${esc(a.artist_name)}${moveBadge(j + 1, a.prev_rank)}</div>
          <div class="share"><i style="width:${(val(a) / max) * 100}%"></i></div></div>
        ${a.plays === 0 && a.feat ? `<div class="metric"><div class="m1">${S.sort.artists === "ms" ? featN(durTxt(a.feat_ms)) : featN(fmt(a.feat))}</div><div class="m2">featured ${S.sort.artists === "ms" ? featN(fmt(a.feat)) : featN(durTxt(a.feat_ms))}</div></div>`
          : `<div class="metric"><div class="m1">${S.sort.artists === "ms" ? durTxt(a.ms) + (a.feat ? " " + featN("+" + durTxt(a.feat_ms)) : "") : fmt(a.plays) + (a.feat ? " " + featN("+" + fmt(a.feat)) : "")}</div><div class="m2">${S.sort.artists === "ms" ? fmt(a.plays) + " streams" + (a.feat ? " " + featN("+" + fmt(a.feat)) : "") : durTxt(a.ms) + (a.feat ? " " + featN("+" + durTxt(a.feat_ms)) : "")}</div></div>`}
      </div>`).join("")}`;
}

function renderTopTracks(items) {
  const el = $("#topTracks");
  if (!items.length) return (el.innerHTML = `<div class="empty">No listening in this range.</div>`);
  animateList(el, `${S.range}|${S.sort.tracks}|${S.expanded.tracks}`, () => drawTopTracks(el, items));
}
function drawTopTracks(el, items) {
  const shown = S.expanded.tracks ? items : items.slice(0, 10);
  const max = items[0][S.sort.tracks];
  el.innerHTML = shown.map((t, i) => `
    <div class="row" data-k="t:${esc(t.track_name)}|${esc(t.artist_name)}" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}">
      <div class="rank">${i + 1}</div>${art(t.image, t.album_name || t.track_name)}
      <div style="min-width:0"><div class="t1">${esc(t.track_name)}${moveBadge(i, t.prev_rank)}</div><div class="t2">${esc(t.artist_name)}</div>
        <div class="share"><i style="width:${(t[S.sort.tracks] / max) * 100}%"></i></div></div>
      <div class="metric"><div class="m1">${S.sort.tracks === "ms" ? durTxt(t.ms) : fmt(t.plays)}</div><div class="m2">${S.sort.tracks === "ms" ? fmt(t.plays) + " streams" : durTxt(t.ms)}</div></div>
    </div>`).join("");
}

function renderAlbums(items) {
  $("#topAlbums").innerHTML = items.length ? items.map((a, i) => `
    <div class="album" data-artist-open="${esc(a.artist_name)}" title="${esc(a.album_name)}">
      <div class="cover" style="${artStyle(a.image_lg || a.image, a.album_name)}">${a.image ? "" : esc(initials(a.album_name))}<span class="badge">#${i + 1}</span></div>
      <div class="t1">${esc(a.album_name)}</div><div class="t2">${esc(a.artist_name)} · ${fmt(a.plays)} streams</div>
    </div>`).join("") : `<div class="empty">No albums with two or more songs played in this range.</div>`;
}

function renderClock(grid) {
  const flat = grid.flat(), max = Math.max(1, ...flat);
  let best = [0, 0];
  grid.forEach((r, d) => r.forEach((v, h) => { if (v > grid[best[0]][best[1]]) best = [d, h]; }));
  const total = flat.reduce((a, b) => a + b, 0);
  $("#clockSub").textContent = total ? `You listen most on ${DAY[best[0]]}s around ${hourLabel(best[1])}` : "";
  let html = `<div class="heat"><div></div>${Array.from({ length: 24 }, (_, h) => `<div class="hl">${h % 3 === 0 ? (h % 12 || 12) + (h < 12 ? "a" : "p") : ""}</div>`).join("")}`;
  grid.forEach((row, d) => {
    html += `<div class="lab">${DAY[d]}</div>` + row.map((v, h) =>
      `<div class="cell" data-tip="<b>${fmtMin(v)} min</b><span>${DAY[d]} · ${hourLabel(h)}</span>" style="${v ? `background:${ramp(v / max)}` : ""}"></div>`).join("");
  });
  html += `</div><div class="legend-ramp">less ${[0, .25, .5, .75, 1].map((f) => `<i style="background:${ramp(f)}"></i>`).join("")} more</div>`;
  $("#clock").innerHTML = html;
}

function renderSide(ins) {
  const pl = ins.platforms, tot = pl.reduce((a, b) => a + b.ms, 0);
  $("#platforms").innerHTML = pl.length ? pl.slice(0, 5).map((p) => `
    <div class="hbar"><div class="hbar-top"><span>${esc(p.name)}</span><span>${Math.round((p.ms / tot) * 100)}% · ${fmtHours(p.ms)}</span></div>
    <div class="track"><i style="width:${(p.ms / pl[0].ms) * 100}%"></i></div></div>`).join("")
    : `<div class="empty">Devices come from Spotify's Extended streaming history. Import it to see this.</div>`;
  const list = (rows) => rows.length ? rows.map((r) => `<div class="skiprow" data-artist-open="${esc(r.artist_name)}"><span>${esc(r.artist_name)}</span><span>${Math.round(r.rate * 100)}%</span></div>`).join("") : `<div class="empty" style="padding:4px 0">—</div>`;
  $("#skips").innerHTML = ins.never_skip.length || ins.most_skipped.length
    ? `<div class="skipgrid"><div><h4>Rarely skipped</h4>${list(ins.never_skip)}</div><div><h4>Often skipped</h4>${list(ins.most_skipped)}</div></div>`
    : `<div class="empty">Skips come from Spotify's Extended streaming history.</div>`;
}

function renderCalendar(series) {
  const pts = series.points, max = Math.max(1, ...pts.map((p) => p.ms));
  const active = pts.filter((p) => p.ms > 0);
  const best = active.reduce((a, b) => (b.ms > (a?.ms || 0) ? b : a), null);
  $("#calSub").textContent = active.length ? `${fmt(active.length)} days with music · biggest day ${bucketLabel(best.k, "day", true)} (${fmtMin(best.ms)} min)` : "No listening in this period";
  const first = new Date(pts[0].k + "T00:00:00");
  const pad = (first.getDay() + 6) % 7;
  const cells = Array(pad).fill(null).concat(pts);
  let html = `<div class="cal-wrap"><div class="cal">`, lastMonth = -1;
  for (let w = 0; w < cells.length; w += 7) {
    const week = cells.slice(w, w + 7);
    const firstReal = week.find(Boolean);
    const mo = firstReal ? new Date(firstReal.k + "T00:00:00").getMonth() : lastMonth;
    html += `<div class="mo">${mo !== lastMonth ? new Date(2000, mo, 1).toLocaleDateString(undefined, { month: "short" }) : ""}</div>`;
    lastMonth = mo;
    for (let i = 0; i < 7; i++) {
      const p = week[i];
      html += p ? `<div class="d" data-day="${p.k}" data-tip="<b>${fmtMin(p.ms)} min</b><span>${esc(bucketLabel(p.k, "day", true))} · ${fmt(p.plays)} streams</span>" style="${p.ms ? `background:${ramp(p.ms / max)}` : ""}"></div>` : `<div class="d out"></div>`;
    }
  }
  $("#calendar").innerHTML = html + `</div></div><div class="legend-ramp">less ${[0, .25, .5, .75, 1].map((f) => `<i style="background:${ramp(f)}"></i>`).join("")} more</div>`;
}

function renderCalYears(years) {
  const el = $("#calYears");
  el.innerHTML = `<button data-v="rolling">Last 365 days</button>` + years.slice(-4).reverse().map((y) => `<button data-v="${y.year}">${y.year}</button>`).join("");
  $$("button", el).forEach((b) => b.classList.toggle("on", b.dataset.v === String(S.calYear)));
}

function renderInsights(ins) {
  const card = (icon, title, sub, rows) => `<div class="card ins"><h2><span class="icon">${icon}</span>${title}</h2><p class="sub">${sub}</p>${rows || `<div class="empty">Nothing here yet.</div>`}</div>`;
  const artistRow = (a, right) => `<div class="row" data-artist-open="${esc(a.artist_name)}">${art(a.image, a.artist_name, "round sm")}<div style="min-width:0"><div class="t1">${esc(a.artist_name)}</div><div class="t2">${right[0]}</div></div><div class="metric"><div class="m1">${right[1]}</div></div></div>`;
  const trackRow = (t, sub, val) => `<div class="row" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}">${art(t.image, t.track_name, "sm")}<div style="min-width:0"><div class="t1">${esc(t.track_name)}</div><div class="t2">${sub}</div></div><div class="metric"><div class="m1">${val}</div></div></div>`;
  $("#insights").innerHTML =
    card("✦", "Discoveries", "Artists you heard for the first time in this range",
      ins.discoveries.slice(0, 5).map((a) => artistRow(a, [`first heard ${dateFmt(a.first_ts, { month: "short", day: "numeric", year: "numeric" })}`, fmt(a.plays)])).join("")) +
    card("↻", "On repeat", "Most plays of one song in a single week",
      ins.obsessions.slice(0, 5).map((t) => trackRow(t, `${esc(t.artist_name)} · wk of ${dateFmt(t.start_ts, { month: "short", day: "numeric" })}`, `${t.peak}×`)).join("")) +
    card("◷", "Forgotten favorites", "Songs you loved but haven't played in 6+ months",
      ins.forgotten.slice(0, 5).map((t) => trackRow(t, `${esc(t.artist_name)} · last ${dateFmt(t.last_ts, { month: "short", year: "numeric" })}`, fmt(t.plays))).join("")) +
    card("♥", "Ride or die", "Artists you've come back to in the most months",
      ins.loyal.slice(0, 5).map((a) => artistRow(a, [`since ${dateFmt(a.first_ts, { month: "short", year: "numeric" })}`, `${a.months} mo`])).join(""));
}

function renderRecent(items) {
  const isFirst = S.recentSeen.size === 0;
  $("#recent").innerHTML = items.slice(0, 30).map((t) => {
    const key = t.ts + (t.track_id || t.track_name);
    const fresh = !isFirst && !S.recentSeen.has(key);
    S.recentSeen.add(key);
    return `<div class="row ${fresh ? "new" : ""}" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}">
      ${art(t.image, t.track_name, "sm")}
      <div style="min-width:0"><div class="t1">${esc(t.track_name)}${t.skipped ? `<span class="tag">skipped</span>` : ""}</div><div class="t2">${esc(t.artist_name)}</div></div>
      <div class="when" title="${new Date(t.ts * 1000).toLocaleString()}">${ago(t.ts)}</div></div>`;
  }).join("") || `<div class="empty">No plays yet.</div>`;
}

function renderTimeline() {
  const tl = S.data.timeline; if (!tl) return;
  areaChart($("#timeline"), tl, { metric: S.metric, id: "tlg", onPick: tl.bucket === "day" ? (p) => { hideTip(); openDay(p.k); } : null });
  const per = { day: "per day", week: "per week", month: "per month" }[tl.bucket];
  const vals = tl.points.map((p) => (S.metric === "ms" ? mins(p.ms) : p.plays));
  const peak = tl.points[vals.indexOf(Math.max(...vals))];
  $("#timelineSub").textContent = peak && Math.max(...vals) > 0 ? `${S.metric === "ms" ? "Minutes" : "Streams"} ${per} · peak ${bucketLabel(peak.k, tl.bucket, true)}${tl.bucket === "day" ? " · tap a day to open it" : ""}` : "";
}

/* ── fresh pressings: today's Single, this week's EP, On this day ── */
async function loadFresh() {
  try {
    const r = await api("/api/play/releases");
    const el = $("#fresh"), d0 = r.days[0], w0 = r.weeks[0], m1 = r.months[1] || r.months[0];
    if (!d0) { el.hidden = true; return; }
    const tile = (go, kicker, title, sub, img, seed) => `<button class="fresh-tile" ${go}>
      <div class="art" style="${artStyle(img, seed)}">${img ? "" : esc(initials(seed))}</div>
      <div style="min-width:0"><div class="fk">${kicker}</div><div class="t1">${esc(title)}</div><div class="t2">${esc(sub)}</div></div><span class="go">▶</span></button>`;
    el.innerHTML = `<div class="fresh-head"><h2>Your latest releases</h2><span class="sub">Today's single, this week's EP and what you played on this day</span></div><div class="fresh-row">
      ${tile(`data-fresh="single" data-date="${d0.date}"`, d0.date === r.today ? "Today's single" : "Latest single", (d0.top || {}).track_name || d0.label, `${d0.label} · ${fmtMin(d0.ms)} min`, (d0.top || {}).image, (d0.top || {}).track_name || "single")}
      ${w0 ? tile(`data-fresh="ep" data-date="${w0.date}"`, "This week's EP", w0.label, `${w0.album ? "Built around " + w0.album + " · " : ""}${fmtMin(w0.ms)} min so far`, (w0.top || {}).image, w0.label) : ""}
      ${r.on_this_day_years.length ? tile(`data-fresh="otd"`, "On this day", `${r.on_this_day_years.length} year${r.on_this_day_years.length > 1 ? "s" : ""} of ${new Date().toLocaleDateString(undefined, { month: "long", day: "numeric" })}`, `What you played in ${r.on_this_day_years.slice(0, 2).join(" & ")}`, null, "On this day")
        : m1 ? tile(`data-fresh="lp" data-from="${m1.from}" data-to="${m1.to}" data-label="${esc(m1.label)}"`, "Monthly LP", m1.label, `${m1.album ? "Built around " + m1.album + " · " : ""}${fmtMin(m1.ms)} min`, (m1.top || {}).image, m1.label) : ""}
    </div>`;
    el.hidden = false;
  } catch { $("#fresh").hidden = true; }
}

/* ── Spotify's ranking of you (friends version, connected) ── */
let spRange = "short_term";
async function loadSpTop() {
  const el = $("#spTop");
  if (MODE !== "local" || !(S.status && S.status.connected)) { el.hidden = true; return; }
  try {
    const t = await api(`/api/local/top?range=${spRange}`);
    if (!t.tracks.length && !t.artists.length) { el.hidden = true; return; }
    const lab = { short_term: "4 weeks", medium_term: "6 months", long_term: "About a year" };
    el.innerHTML = `<div class="card-head"><div><h2>Spotify's ranking of you</h2><p class="sub">Straight from Spotify, ranked without play counts. Your export adds the full history.</p></div>
      <div class="seg small" id="spRange">${Object.entries(lab).map(([k, v]) => `<button data-sp="${k}" class="${k === spRange ? "on" : ""}">${v}</button>`).join("")}</div></div>
      <div class="grid-2" style="gap:28px"><div>${t.artists.slice(0, 10).map((a, i) => `<div class="row" data-artist-open="${esc(a.artist_name)}"><div class="rank">${i + 1}</div>${art(a.image, a.artist_name, "round")}<div style="min-width:0"><div class="t1">${esc(a.artist_name)}</div><div class="t2">${esc((a.genres || []).join(", "))}</div></div><div></div></div>`).join("")}</div>
      <div>${t.tracks.slice(0, 10).map((x, i) => `<div class="row" data-track="${esc(x.track_id)}" data-name="${esc(x.track_name)}" data-artist="${esc(x.artist_name)}"><div class="rank">${i + 1}</div>${art(x.image, x.track_name)}<div style="min-width:0"><div class="t1">${esc(x.track_name)}</div><div class="t2">${esc(x.artist_name)}</div></div><div></div></div>`).join("")}</div></div>`;
    el.hidden = false;
    $$("[data-sp]", el).forEach((b) => (b.onclick = () => { spRange = b.dataset.sp; loadSpTop(); }));
  } catch { el.hidden = true; }
}

/* ── Going offline: logs listening time Spotify doesn't report live ── */
const offStart = () => +localStorage.getItem("encoreOfflineSince") || 0;
const hm = (secs) => { const m = Math.max(0, Math.round(secs / 60)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
const at = (ts) => new Date(ts * 1000).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
const forInput = (ts) => { const d = new Date(ts * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
let offForm = null;   // { start, end, live } while the form is open
async function loadOffline() {
  const el = $("#offline");
  if (offForm) return;   // don't redraw over something being typed
  const { sessions } = await api("/api/offline"), since = offStart();
  el.classList.toggle("active", !!since);   // while a session is running the card rides up to the top, under the now-playing hero
  const back = since && S.now && S.now.playing && S.now.track_name;
  el.innerHTML = `<div class="off-bar"><div><b>${back ? "Looks like you're back online" : since ? `Offline since ${at(since)}` : "Listening offline?"}</b>
      <p class="sub">${back ? `Spotify sees you playing “${esc(S.now.track_name)}” right now. Tap “I'm back” to close the offline session (started ${esc(at(since))}).`
        : since ? `<span id="offTimer">${hm(Date.now() / 1000 - since)}</span> so far. You can close encore; it keeps counting. Spotify reporting a live play again ends it for you.` : "Spotify doesn't share offline plays live. Tap when you start and encore counts the time."}</p></div>
    <div class="off-btns">${since ? `<button class="btn" data-off="cancel">Cancel</button><button class="btn primary" data-off="back">I'm back</button>`
      : `<button class="btn" data-off="past">Add a past session</button><button class="btn primary" data-off="go">Going offline</button>`}</div></div>
    ${sessions.length ? `<details class="off-list"><summary>${sessions.length} offline session${sessions.length > 1 ? "s" : ""}</summary>${sessions.slice().reverse().map((s) => `
      <div><span>${esc(dateFmt(s.start))}, ${esc(at(s.start))}</span><span>${s.replaced ? "replaced by your export" : hm(s.counted_ms / 1000) + " counted"}</span><button data-off="del" data-id="${s.id}" aria-label="Remove session">✕</button></div>`).join("")}</details>` : ""}`;
}
function showOffForm(start, end, live) {
  offForm = { live };
  $("#offline").innerHTML = `<b>${live ? "Welcome back" : "Add a past offline session"}</b>
    <p class="sub">Songs stay unknown until your Spotify export arrives. Until then, only the time counts.</p>
    <div class="off-form"><label>Started<input type="datetime-local" id="offS" value="${forInput(start)}"></label>
      <label>Stopped<input type="datetime-local" id="offE" value="${forInput(end)}"></label>
      <label>Minutes actually listening<input type="number" inputmode="numeric" min="1" id="offM" value="${Math.max(1, Math.round((end - start) / 60))}"></label>
      <label>How much of that was music?<select id="offShare"><option value="1">All of it</option><option value=".75">About ¾</option><option value=".5">About half</option><option value=".25">About ¼</option></select></label></div>
    <p class="sub" id="offKnown"></p>
    <div class="err" id="offErr"></div>
    <div class="off-btns"><button class="btn" data-off="close">${live ? "Not yet" : "Cancel"}</button><button class="btn primary" data-off="save">Save</button></div>`;
  const secs = () => (new Date($("#offE").value) - new Date($("#offS").value)) / 1000;
  const span = () => { const m = Math.round(secs() * +$("#offShare").value / 60); if (m > 0) $("#offM").value = m; known(); };
  // plays encore already has inside the window are subtracted by the server, so say so instead of letting people wonder
  const known = async () => {
    const f = Math.floor(new Date($("#offS").value) / 1000), t = Math.floor(new Date($("#offE").value) / 1000);
    try {
      const { items } = await api("/api/recent?limit=200"), got = items.filter((p) => p.ts > f && p.ts <= t);
      const el = $("#offKnown"); if (!el) return;
      const ms = got.reduce((n, p) => n + (p.ms_played || 0), 0);
      el.textContent = got.length ? `encore already saw ${got.length} play${got.length > 1 ? "s" : ""} in this window (${hm(ms / 1000)}). That's counted once, so only the rest is added.` : "";
    } catch {}
  };
  $("#offS").onchange = span; $("#offE").onchange = span; $("#offShare").onchange = span; known();
}
$("#offline").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-off]");
  if (!b) return;
  const a = b.dataset.off, n = Math.floor(Date.now() / 1000), json = (o) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) });
  if (a === "go") { localStorage.setItem("encoreOfflineSince", n); toast("Counting. Tap “I'm back” when you're done."); }
  if (a === "cancel") { if (!confirm("Stop without saving this session?")) return; localStorage.removeItem("encoreOfflineSince"); }
  if (a === "back") return showOffForm(Math.max(offStart(), n - 86400), n, true);
  if (a === "past") return showOffForm(n - 7200, n, false);
  if (a === "close") offForm = null;
  if (a === "save") {
    const ts = (id) => Math.floor(new Date($(id).value) / 1000);
    try { await api("/api/offline", json({ start: ts("#offS"), end: ts("#offE"), ms: Math.round(+$("#offM").value * 60000) })); }
    catch (err) { $("#offErr").textContent = err.message; return; }
    if (offForm.live) localStorage.removeItem("encoreOfflineSince");
    offForm = null; toast("Offline time added."); loadAll(); dispatchEvent(new Event("encore:changed"));
  }
  if (a === "del") { if (!confirm("Remove this offline session?")) return; await api("/api/offline/delete", json({ id: +b.dataset.id })); loadAll(); dispatchEvent(new Event("encore:changed")); }
  loadOffline();
});
setInterval(() => { const t = $("#offTimer"); if (t) t.textContent = hm(Date.now() / 1000 - offStart()); }, 30000);

/* ── data loading ── */
async function loadCalendar() {
  const cal = await api(`/api/calendar?year=${S.calYear}`);
  renderCalendar(cal);
}

let loadedRange = null;
async function loadAll() {   // cards dim only when the range changes, never on live refreshes
  const dim = loadedRange !== null && loadedRange !== S.range;
  loadedRange = S.range;
  if (dim) document.body.classList.add("busy");
  try { await loadAllInner(); } finally { document.body.classList.remove("busy"); }
}
async function loadAllInner() {
  const lim = (k) => (S.expanded[k] ? 50 : 10);
  const [ov, tl, ta, tt, al, clock, ins, rec, yrs] = await Promise.all([
    api(`/api/overview?${q()}`), api(`/api/timeline?${q()}`),
    api(`/api/top?kind=artists&feats=1&limit=${lim("artists")}&sort=${S.sort.artists}&${q()}`),
    api(`/api/top?kind=tracks&limit=${lim("tracks")}&sort=${S.sort.tracks}&${q()}`),
    api(`/api/top?kind=albums&limit=20&${q()}`), api(`/api/clock?${q()}`),
    api(`/api/insights?${q()}`), api(`/api/recent?limit=30`), api(`/api/years`),
  ]);
  Object.assign(S.data, { timeline: tl, recent: rec.items, years: yrs.years });
  renderRanges(yrs.years); renderStats(ov); renderTimeline();
  renderTopArtists(ta.items); renderTopTracks(tt.items); renderAlbums(al.items);
  renderClock(clock.grid); renderSide(ins); renderInsights(ins); renderRecent(rec.items);
  renderCalYears(yrs.years); renderNow();
  loadFresh(); loadSpTop(); loadOffline(); loadVibe(); loadRewind(); loadGenres();
  loadCalendar();
}

/* ── genres: sourced from MusicBrainz or by you, otherwise guessed from who an artist is credited and played with ── */
async function loadGenres() {
  const el = $("#genres"), range = S.range;
  try {
    const g = await api(`/api/genres?${q()}`);
    if (range !== S.range) return;
    const cov = g.coverage || {}, pct = (x) => Math.round((x || 0) * 100);
    if (!g.families.length) {
      el.innerHTML = g.lookup === "off"
        ? `<p class="sub">Spotify doesn't share genres with apps like this any more, so encore looks them up on MusicBrainz, a public music database. That sends your artists' names there, one at a time, in the background.</p><div class="p-actions"><button class="btn" data-gn="lookup">Look up my genres</button></div>`
        : `<p class="sub">Looking up your artists on MusicBrainz in the background${g.waiting ? ` · ${fmt(g.waiting)} to go` : ""}. Genres show up here as they come in.</p>`;
      $("#genresSub").textContent = "";
      return;
    }
    $("#genresSub").textContent = `${pct((cov.mb || 0) + (cov.manual || 0))}% from MusicBrainz or you · ${pct(cov.inferred)}% guessed from who you hear them with · ${pct(cov.unknown)}% unknown`;
    const top = g.families.slice(0, 8), max = top[0].share || 1;
    el.innerHTML = `<div class="gfams">${top.map((f) => `<div class="gfam"><div class="gn">${esc(f.name)}${f.inferred > 0.5 ? ` <span class="guess" title="Mostly guessed from the artists they're credited or played with">guessed</span>` : ""}</div>
        <div class="share"><i style="width:${(f.share / max) * 100}%"></i></div><div class="gp">${Math.round(f.share * 100)}%</div>
        <div class="gs">${f.artists.map(esc).join(" · ")}</div></div>`).join("")}</div>
      <div class="gchips">${g.genres.slice(0, 14).map((x) => `<span>${esc(x.name)}</span>`).join("")}</div>
      ${g.waiting ? `<p class="sub" style="margin-top:10px">Still looking up ${fmt(g.waiting)} more artists.</p>` : ""}`;
  } catch { el.innerHTML = ""; }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("[data-gn]");
  if (!b) return;
  if (b.dataset.gn === "lookup") { await api("/api/genres", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lookup: true }) }); toast("Looking up your genres in the background."); loadGenres(); }
  if (b.dataset.gn === "fix") {
    const name = b.dataset.name, cur = b.dataset.cur || "";
    const v = prompt(`Genres for ${name}, separated by commas. Leave it empty to go back to the automatic ones.`, cur);
    if (v == null) return;
    await api("/api/genres", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artist: name, genres: v.split(",") }) });
    toast(v.trim() ? "Genres saved." : "Back to the automatic genres.");
    openArtist(name); loadGenres();
  }
});

async function refreshList(kind) {
  const r = await api(`/api/top?kind=${kind}${kind === "artists" ? "&feats=1" : ""}&limit=${S.expanded[kind] ? 50 : 10}&sort=${S.sort[kind]}&${q()}`);
  kind === "artists" ? renderTopArtists(r.items) : renderTopTracks(r.items);
}

async function pollNow() {
  try {
    const t0 = performance.now(), n = await api("/api/now");
    // Spotify's position was read some time ago (cache age) and the reply took time to arrive: add both so the bar matches the music
    if (n && n.playing) n.progress_ms += (n.age_ms || 0) + (performance.now() - t0) / 2;
    // Each reading is a little noisy (cache age, network). Re-anchoring to every one makes the bar jump about, so when it's the same
    // song and close to where the clock already says, only nudge toward it. A seek or a new song snaps straight away.
    const key = n && n.playing ? n.track_id || n.track_name : null, tNow = performance.now(), c = S.clk;
    if (key && c && c.key === key) {
      const pred = c.pos + (tNow - c.at), err = n.progress_ms - pred;
      if (Math.abs(err) < 2500) n.progress_ms = pred + err * 0.2;
    }
    S.clk = key ? { key, pos: n.progress_ms, at: tNow } : null;
    S.now = n; S.nowAt = tNow; renderNow();
    const nk = n && n.playing ? n.track_id || n.track_name : null;
    if (nk !== S.nowKey) { const was = S.nowKey; S.nowKey = nk; markLive(); if (was) [2500, 7000, 15000].forEach((ms) => setTimeout(() => { if (MODE === "local") api("/api/sync", { method: "POST" }).catch(() => {}).then(pollStatus); else pollStatus(); }, ms)); }   // the browser-only version asks Spotify for the finished song itself instead of waiting for its 2-minute check   // a song just ended: it lands in your history within seconds
    if (offStart() && !offForm && !!(n && n.playing) !== S.offBack) { S.offBack = !!(n && n.playing); loadOffline(); }   // live play again: offer to close the offline session
  } catch {}
}

async function pollStatus() {
  try {
    const st = await api("/api/status");
    const first = !S.status;
    S.status = st;
    syncPrefsWithServer();
    renderSync(st);
    if (first) maybeSetup(st);
    const lt = st.counts.last_ts;
    if (S.lastTs !== null && lt !== S.lastTs) loadAll();  // new plays arrived
    S.lastTs = lt;
  } catch { $("#sync").className = "sync err"; $(".sync-label").textContent = "encore server offline"; }
}

function renderSync(st) {
  const el = $("#sync"), lab = $(".sync-label", el);
  const ls = st.last_sync;
  if (st.local) {
    const sp = $("#menu [data-act=spconnect]");
    if (sp) { sp.hidden = !st.can_connect; sp.textContent = st.connected ? "Disconnect Spotify" : "Connect Spotify (invite only)…"; sp.classList.toggle("danger", st.connected); }
    const lbi = $("#menu [data-act=lb]");
    if (lbi) { lbi.textContent = st.lb_user ? `Disconnect ListenBrainz (${st.lb_user})` : "Connect ListenBrainz (free, no limit)…"; lbi.classList.toggle("danger", !!st.lb_user); }
    const lbs = st.lb_sync;
    if (st.lb_user && !st.connected) {
      if (lbs && lbs.error) { el.className = "sync err"; lab.textContent = "ListenBrainz issue"; el.title = lbs.error; }
      else { el.className = "sync live"; lab.textContent = lbs ? `Live via ListenBrainz · ${ago(lbs.at)}` : "Live via ListenBrainz"; el.title = `Syncing ${st.lb_user}'s ListenBrainz listens while encore is open`; }
    } else if (st.connected && ls && ls.error) { el.className = "sync err"; lab.textContent = "Sync issue"; el.title = ls.error; }
    else if (st.connected) { el.className = "sync live"; lab.textContent = ls ? `Live · synced ${ago(ls.at)}` : "Live · syncing…"; el.title = "Pulls your recent plays from Spotify while encore is open"; }
    else { el.className = "sync live"; lab.textContent = st.demo ? "Demo data" : "On this device"; el.title = "Your listening history stays in this browser"; }
  }
  else if (st.demo) { el.className = "sync live"; lab.textContent = "Demo data"; }
  else if (!st.connected) { el.className = "sync"; lab.textContent = "Not connected"; }
  else if (st.disk_free_mb != null && st.disk_free_mb < 500) { el.className = "sync err"; lab.textContent = "Disk almost full"; el.title = `Only ${st.disk_free_mb} MB is free on this Mac, so encore can't save new plays. Free some space and it will catch up by itself.`; }
  else if (ls && ls.error) { el.className = "sync err"; lab.textContent = "Sync issue"; el.title = ls.error; }
  else if (ls && Date.now() / 1000 - ls.at > 900) { el.className = "sync err"; lab.textContent = `Not syncing · last ${ago(ls.at)}`; el.title = "encore hasn't pulled new plays for a while. Is the Mac asleep, offline, or low on disk space?"; }
  else { el.className = "sync live"; lab.textContent = ls ? `Live · synced ${ago(ls.at)}` : "Live · syncing…"; el.title = `Pulls new plays from Spotify every ${st.poll_seconds / 60} min`; }
  if (!st.local) {
    const lbi = $("#menu [data-act=lb]");
    if (lbi) { lbi.textContent = st.lb_user ? `Disconnect ListenBrainz (${st.lb_user})` : "Connect ListenBrainz (fills gaps when your Mac is off)…"; lbi.classList.toggle("danger", !!st.lb_user); }
  }
  const av = $("#avatarBtn"), u = st.user;
  av.style.backgroundImage = u && u.image ? `url('${u.image}')` : "";
  av.textContent = u && !u.image ? initials(u.name) : "";
  const c = st.counts;
  if (st.local) { $("#foot").innerHTML = c.plays ? `${fmt(c.plays)} plays stored on this device${c.first_ts ? ` · since ${dateFmt(c.first_ts)}` : ""}` : ""; return; }
  $("#foot").innerHTML = c.plays ? `${fmt(c.plays)} plays stored locally${c.first_ts ? ` · since ${dateFmt(c.first_ts)}` : ""} · ${fmt(c.export_plays || 0)} from your export, ${fmt(c.api_plays || 0)} from live sync` : "";
}

/* ── drawer ── */
function openDrawer(html) {
  $("#drawerBody").innerHTML = html;
  document.body.classList.add("drawer-open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawer").scrollTop = 0;
}
function closeDrawer() { document.body.classList.remove("drawer-open"); $("#drawer").setAttribute("aria-hidden", "true"); }

async function openArtist(name) {
  openDrawer(`<div class="d-hero"><div class="bg skeleton"></div></div><div class="d-body"><div class="skeleton" style="height:200px"></div></div>`);
  const a = await api(`/api/artist?name=${encodeURIComponent(name)}&${q()}`);
  const daysAgo = a.first ? Math.floor((Date.now() / 1000 - a.first.ts) / 86400) : 0;
  openDrawer(`
    <div class="d-hero"><div class="bg" style="${a.image ? `background-image:url('${esc(a.image)}')` : `background:${placeholderBg(a.name)}`}"></div>
      <div><div class="eyebrow">Artist · #${fmt(a.rank)} all time</div><h1>${esc(a.name)}</h1>${a.genres && a.genres.length ? `<p>${esc(a.genres.slice(0, 4).join(" · "))}</p>` : ""}</div></div>
    <div class="d-body">
      <div class="kpis">
        <div class="kpi"><div class="label">Lifetime streams</div><div class="value">${fmt(a.total.plays)}</div></div>
        <div class="kpi"><div class="label">Lifetime listening</div><div class="value">${fmtHours(a.total.ms)}</div></div>
        <div class="kpi"><div class="label">In this range</div><div class="value">${fmt(a.in_range.plays)}</div></div>
      </div>
      ${a.first ? `<div class="firstlisten">${!a.first.sure ? `You were already playing <b>${esc(a.name)}</b> when your history here begins. Last played ${ago(a.total.last_ts)}.` : `You first heard <b>${esc(a.name)}</b> on <b>${dateFmt(a.first.ts, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</b> with “${esc(a.first.track_name)}”, ${fmt(daysAgo)} days ago. Last played ${ago(a.total.last_ts)}.`}</div>` : ""}
      ${a.genre && a.genre.genres.length ? `<div class="gchips">${a.genre.genres.map((x) => `<span>${esc(x)}</span>`).join("")}${a.genre.src === "inferred" ? `<em class="guess" title="Guessed from the artists they're credited or played with">guessed</em>` : ""}</div>` : ""}
      <div class="fixrow"><button class="btn ghost" data-cr="aka" data-name="${esc(a.name)}">Also known as…</button> <button class="btn ghost" data-gn="fix" data-name="${esc(a.name)}" data-cur="${esc(a.genre && a.genre.src === "manual" ? a.genre.genres.join(", ") : "")}">Fix genres…</button></div>
      <div><h3>Your history with ${esc(a.name)}</h3><div class="d-chart" id="dchart"></div></div>
      ${a.featured && a.featured.plays ? `<div class="featnote">Also on <b>${fmt(a.featured.plays)}</b> ${a.featured.plays === 1 ? "stream" : "streams"} of other artists' songs (${fmt(a.featured.tracks)} ${a.featured.tracks === 1 ? "song" : "songs"}). In rankings each counts as half a stream: Spotify says lead artists get more weight than features, but doesn't publish the ratio.</div>` : ""}
      <div><h3>Your top tracks · ${fmt(a.total.tracks)} played</h3>
        ${a.tracks.map((t, i) => `<div class="row" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}"><div class="rank">${i + 1}</div>${art(t.image, t.track_name)}<div style="min-width:0"><div class="t1">${esc(t.track_name)}</div><div class="t2">since ${dateFmt(t.first_ts, { month: "short", year: "numeric" })}</div></div><div class="metric"><div class="m1">${fmt(t.plays)}</div><div class="m2">${fmtMin(t.ms)} min</div></div></div>`).join("")}
      </div>
      ${a.featured && a.featured.items.length ? `<div><h3>Featured on</h3>
        ${a.featured.items.map((t, i) => `<div class="row" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}"><div class="rank">${i + 1}</div>${art(t.image, t.track_name)}<div style="min-width:0"><div class="t1">${esc(t.track_name)}</div><div class="t2">with ${esc(t.artist_name)}</div></div><div class="metric"><div class="m1">${fmt(t.plays)}</div><div class="m2">${fmtMin(t.ms)} min</div></div></div>`).join("")}</div>` : ""}
    </div>`);
  areaChart($("#dchart"), a.history, { metric: "plays", id: "dg" });
}

async function openTrack(id, name, artist) {
  openDrawer(`<div class="d-hero"><div class="bg skeleton"></div></div><div class="d-body"><div class="skeleton" style="height:200px"></div></div>`);
  const t = await api(id ? `/api/track?id=${encodeURIComponent(id)}` : `/api/track?name=${encodeURIComponent(name)}&artist=${encodeURIComponent(artist)}`);
  if (t.error) return openDrawer(`<div class="d-body" style="padding-top:60px"><div class="empty">Track not found in your history.</div></div>`);
  const img = t.image_lg || t.image;
  openDrawer(`
    <div class="d-hero"><div class="bg" style="${img ? `background-image:url('${esc(img)}')` : `background:${placeholderBg(t.track_name)}`}"></div>
      <div><div class="eyebrow">Track · #${fmt(t.rank)} all time</div><h1>${esc(t.track_name)}</h1><p><a href="#" data-artist-open="${esc(t.artist_name)}" style="color:inherit">${esc(t.artist_name)}</a>${t.album_name ? " · " + esc(t.album_name) : ""}</p></div></div>
    <div class="d-body">
      <div class="kpis">
        <div class="kpi"><div class="label">Streams</div><div class="value">${fmt(t.plays)}</div></div>
        <div class="kpi"><div class="label">Time listened</div><div class="value">${fmtHours(t.ms)}</div></div>
        <div class="kpi"><div class="label">Skip rate</div><div class="value">${t.skip_rate == null ? "—" : Math.round(t.skip_rate * 100) + "%"}</div></div>
      </div>
      <div class="firstlisten">${t.first_sure ? `First played <b>${dateFmt(t.first_ts, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</b>.` : "Already in rotation when your history here begins."} Most recently ${ago(t.last_ts)}.</div>
      <div id="dmoment"></div>
      <div><h3>Plays over time</h3><div class="d-chart" id="dchart"></div></div>
      <div class="fixrow"><button class="btn ghost" data-cr="wrong" data-id="${esc(t.track_id || "")}" data-title="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}">Wrong artist?</button></div>
      ${t.track_id && !t.track_id.startsWith("demo") ? `<a class="btn" href="https://open.spotify.com/track/${esc(t.track_id)}" target="_blank" rel="noopener">Open in Spotify ↗</a>` : ""}
    </div>`);
  areaChart($("#dchart"), t.history, { metric: "plays", id: "dg" });
  if (t.track_id) api(`/api/play/moments?track=${encodeURIComponent(t.track_id)}`).then((m) => {
    const x = (m.moments || [])[0], box = $("#dmoment");
    if (x && box) box.innerHTML = `<div class="firstlisten">Your replayed moment: <b>${mmss(x.start_ms)} to ${mmss(x.end_ms)}</b>, jumped back to ${fmt(x.count)} ${x.count === 1 ? "time" : "times"}.</div>`;
  }).catch(() => {});
}

/* ── rewind: songs you kept restarting, and the moments you replayed inside a song ── */
const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
async function loadRewind() {
  const el = $("#rewind"), range = S.range;
  try {
    const [rw, mo] = await Promise.all([api(`/api/play/rewind?${q()}`), api(`/api/play/moments`)]);
    if (range !== S.range) return;
    if (!rw.songs.length && !(mo.moments || []).length) { el.hidden = true; return; }
    const row = (t, sub, val, unit, i) => `<div class="row" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}"><div class="rank">${i + 1}</div>${art(t.image, t.track_name, "sm")}<div style="min-width:0"><div class="t1">${esc(t.track_name)}</div><div class="t2">${esc(t.artist_name)} · ${sub}</div></div><div class="metric"><div class="m1">${val}</div><div class="m2">${unit}</div></div></div>`;
    const moments = mo.moments || [];
    el.innerHTML = `<div class="card-head"><div><h2>Rewind</h2><p class="sub">Songs you kept going back to the start of${rw.restarts ? ` · ${fmt(rw.restarts)} restarts across ${fmt(rw.total_songs)} ${rw.total_songs === 1 ? "song" : "songs"}` : ""}</p></div></div>
      <div class="rewind-grid"><div>${rw.songs.length ? rw.songs.slice(0, 5).map((t, i) => row(t, t.longest_run >= 3 ? `${fmt(t.longest_run)} in a row at best` : `${fmt(t.runs)} ${t.runs === 1 ? "session" : "sessions"}`, fmt(t.restarts), "restarts", i)).join("") : `<div class="empty">No restarts in this range.</div>`}</div>
      <div><h3 class="rw-h">Moments you replayed</h3>${moments.length
        ? moments.slice(0, 5).map((m, i) => row(m, `${mmss(m.start_ms)} to ${mmss(m.end_ms)}`, fmt(m.count), "rewinds", i)).join("")
        : `<p class="sub">${mo.supported ? "encore on your Mac is now watching for the moments you jump back to inside a song. They'll appear here after you've replayed a few." : "Exact moments are recorded by the Mac app, which can see your playback position while you listen."}</p>`}</div></div>`;
    el.hidden = false;
  } catch { el.hidden = true; }
}

/* ── the vibe: what the selected range felt like, month by month, and what's changing ── */
const vibeHTML = (v) => `<h2 class="vibe-title">${esc(v.title)}</h2><p class="vibe-tag">${esc(v.tagline)}</p>
  ${v.tags.length ? `<div class="vibe-chips">${v.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
  <div class="vibe-lines">${v.lines.map((l) => `<div><span>${esc(l.k)}</span><p>${esc(l.t)}</p></div>`).join("")}</div>`;
const monthRange = (label) => { const [y, m] = label.split("-").map(Number); return [new Date(y, m - 1, 1) / 1000, new Date(y, m, 1) / 1000]; };
async function loadVibe() {
  const el = $("#vibe"), range = S.range;
  if (el.hidden && !el.dataset.tried) { el.dataset.tried = 1; el.hidden = false; el.innerHTML = `<div class="skeleton" style="height:420px"></div>`; }   // hold its space so the page doesn't jump
  try {
    const [f, mo] = await Promise.all([api(`/api/play/period?${q()}`), api(`/api/play/months?n=12`)]);
    if (range !== S.range) return;
    const nm = Vibes.norm(mo.months), v = Vibes.read(f, f.span_days >= 20 && f.span_days <= 40 ? nm : null);
    if (v.empty) { el.hidden = true; return; }
    S.months = mo.months;
    const label = ($("#ranges .on") || {}).textContent || "";
    const months = mo.months.slice(-12), mx = Math.max(1, ...months.map((m) => m.per_day)), tr = Vibes.trends(mo.months);
    el.innerHTML = `<div class="eyebrow">The vibe${label ? " · " + esc(label) : ""}</div>${vibeHTML(v).replace('class="vibe-lines"', 'class="vibe-lines clamp"')}
      ${v.lines.length > 4 ? `<button class="btn vibe-more" id="vibeMore">Read the full vibe</button>` : ""}
      ${months.length > 1 ? `<div class="card-head tight"><div><h2>Month by month</h2><p class="sub">Each month's mood. Tap one for its full story.</p></div></div>
      <div class="vibe-months">${months.map((m) => { const r = Vibes.read(m, nm), a = (m.top_artists || [])[0]; return `<button class="vm" data-month="${m.label}">
        <span class="vm-m">${Vibes.monthName(m.label, true)} ${m.label.slice(2, 4)}</span><b>${esc(r.title)}</b><span class="vm-s">${fmtHours(m.ms)}${a ? " · " + esc(a.artist_name) : ""}</span>
        <i style="transform:scaleX(${(m.per_day / mx).toFixed(3)})"></i></button>`; }).join("")}</div>` : ""}
      ${tr.length ? `<div class="vibe-trends"><h3>What's changing</h3><ul>${tr.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}`;
    el.hidden = false;
    const more = $("#vibeMore");
    if (more) more.onclick = () => { $(".vibe-lines.clamp", el).classList.remove("clamp"); more.remove(); };
  } catch (e) { el.hidden = true; }
}
async function openMonth(label) {
  const m = (S.months || []).find((x) => x.label === label);
  if (!m) return;
  const [f, t] = monthRange(label), r = `range=custom&from=${Math.floor(f)}&to=${Math.floor(t)}`;
  openDrawer(`<div class="d-body" style="padding-top:60px"><div class="skeleton" style="height:240px"></div></div>`);
  const [ta, tt] = await Promise.all([api(`/api/top?kind=artists&limit=5&${r}`), api(`/api/top?kind=tracks&limit=8&${r}`)]);
  const v = Vibes.read(m, Vibes.norm(S.months)), A = ta.items[0], name = new Date(f * 1000).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  openDrawer(`<div class="d-hero"><div class="bg" style="${A && A.image ? `background-image:url('${esc(A.image)}')` : `background:${placeholderBg(name)}`}"></div>
      <div><div class="eyebrow">${esc(name)}</div><h1>${esc(v.title)}</h1><p>${esc(v.tagline)}</p></div></div>
    <div class="d-body">
      ${v.tags.length ? `<div class="vibe-chips">${v.tags.map((x) => `<span>${esc(x)}</span>`).join("")}</div>` : ""}
      <div class="vibe-lines one">${v.lines.map((l) => `<div><span>${esc(l.k)}</span><p>${esc(l.t)}</p></div>`).join("")}</div>
      <div><h3>Top songs</h3>${tt.items.map((x, i) => `<div class="row" data-track="${esc(x.track_id || "")}" data-name="${esc(x.track_name)}" data-artist="${esc(x.artist_name)}"><div class="rank">${i + 1}</div>${art(x.image, x.track_name)}<div style="min-width:0"><div class="t1">${esc(x.track_name)}</div><div class="t2">${esc(x.artist_name)}</div></div><div class="metric"><div class="m1">${fmt(x.plays)}</div></div></div>`).join("")}</div>
      <div><h3>Top artists</h3>${ta.items.map((x, i) => `<div class="row" data-artist-open="${esc(x.artist_name)}"><div class="rank">${i + 1}</div>${art(x.image, x.artist_name, "round")}<div style="min-width:0"><div class="t1">${esc(x.artist_name)}</div></div><div class="metric"><div class="m1">${fmt(x.plays)}</div></div></div>`).join("")}</div>
    </div>`);
}

/* ── pick any day ── */
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayStep = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return isoDay(d); };
async function openDay(iso) {
  openDrawer(`<div class="d-body" style="padding-top:60px"><div class="skeleton" style="height:240px"></div></div>`);
  const dayFrom = Math.floor(new Date(iso + "T00:00:00") / 1000), dayTo = Math.floor(new Date(dayStep(iso, 1) + "T00:00:00") / 1000);
  const [w, day, pf] = await Promise.all([api(`/api/play/wrap?kind=day&date=${iso}`), api(`/api/day?date=${iso}`), api(`/api/play/period?range=custom&from=${dayFrom}&to=${dayTo}`)]);
  const vibe = Vibes.read(pf), sess = Vibes.sessions(day.plays);
  const date = new Date(iso + "T12:00:00"), today = isoDay(new Date());
  const nav = `<div class="day-nav"><button class="btn" data-day="${dayStep(iso, -1)}">←</button><input type="date" id="dayPick" value="${iso}" max="${today}" aria-label="Choose a day"><button class="btn" data-day="${dayStep(iso, 1)}" ${iso >= today ? "disabled" : ""}>→</button></div>`;
  const title = date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const A = w.a_side, img = A && (A.image_lg || A.image);
  const mx = w.empty ? 1 : Math.max(1, ...w.hours), time = (ts) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  openDrawer(w.empty ? `<div class="d-body" style="padding-top:64px">${nav}<h2>${esc(title)}</h2><div class="empty">Nothing played that day.</div></div>` : `
    <div class="d-hero"><div class="bg" style="${img ? `background-image:url('${esc(img)}')` : `background:${placeholderBg(A.track_name)}`}"></div>
      <div><div class="eyebrow">${esc(title)}</div><h1>${esc(A.track_name)}</h1><p>${esc(A.artist_name)} · your top song that day, ${fmt(A.plays)}×</p></div></div>
    <div class="d-body">${nav}
      <div class="kpis"><div class="kpi"><div class="label">Listening</div><div class="value">${fmtHours(w.ms)}</div></div><div class="kpi"><div class="label">Streams</div><div class="value">${fmt(w.plays)}</div></div><div class="kpi"><div class="label">Artists</div><div class="value">${fmt(w.artists)}</div></div></div>
      <div><h3>Hour by hour</h3><div class="daybars">${w.hours.map((v, h) => `<i data-tip="<b>${fmtMin(v)} min</b><span>${hourLabel(h)}</span>" style="height:${Math.max(2, (v / mx) * 100)}%"></i>`).join("")}</div><div class="daybars-l"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div></div>
      ${vibe.empty ? "" : `<div class="vibe-day"><div class="eyebrow">The vibe</div><h2 class="vibe-title">${esc(vibe.title)}</h2><p class="vibe-tag">${esc(vibe.tagline)}</p>
        <div class="vibe-lines one">${vibe.lines.filter((l) => l.k !== "Sessions").map((l) => `<div><span>${esc(l.k)}</span><p>${esc(l.t)}</p></div>`).join("")}</div></div>`}
      <div><h3>${fmt(sess.length)} ${sess.length === 1 ? "session" : "sessions"} · ${fmt(day.plays.length)} plays</h3>${sess.map((s) => `<div class="sess"><b>${esc(s.name)}</b><span>${time(s.start)} to ${time(s.end)} · ${esc(s.line)}</span></div>` + day.plays.filter((t) => t.ts >= s.start && t.ts <= s.end).map((t) => `
        <div class="row" data-track="${esc(t.track_id || "")}" data-name="${esc(t.track_name)}" data-artist="${esc(t.artist_name)}"><div class="rank">${time(t.ts).replace(" ", "")}</div>${art(t.image, t.track_name)}<div style="min-width:0"><div class="t1">${esc(t.track_name)}</div><div class="t2">${esc(t.artist_name)}</div></div><div class="metric"><div class="m2">${t.ms_played < 30000 ? "skipped" : fmtDur(t.ms_played)}</div></div></div>`).join("")).join("")}</div>
    </div>`);
  $("#dayPick").onchange = (e) => e.target.value && openDay(e.target.value);
}

/* ── search palette ── */
let palSel = 0, palItems = [];
function openPalette() { $("#palette").hidden = false; const i = $("#paletteInput"); i.value = ""; $("#paletteResults").innerHTML = `<div class="empty" style="padding:14px">Type to search everything you've ever played.</div>`; i.focus(); }
function closePalette() { $("#palette").hidden = true; }
let palT;
$("#paletteInput").addEventListener("input", (e) => {
  clearTimeout(palT);
  palT = setTimeout(async () => {
    const r = await api(`/api/search?q=${encodeURIComponent(e.target.value)}`);
    palItems = [...r.artists.map((a) => ({ type: "artist", ...a })), ...r.tracks.map((t) => ({ type: "track", ...t }))];
    palSel = 0; renderPalette(r);
  }, 120);
});
function renderPalette(r) {
  let i = 0;
  const row = (it) => `<div class="row ${i === palSel ? "sel" : ""}" data-pi="${i++}">${art(it.image, it.type === "artist" ? it.artist_name : it.track_name, it.type === "artist" ? "round sm" : "sm")}<div style="min-width:0"><div class="t1">${esc(it.type === "artist" ? it.artist_name : it.track_name)}</div><div class="t2">${it.type === "artist" ? "Artist" : esc(it.artist_name)}</div></div><div class="metric"><div class="m2">${fmt(it.plays)} streams</div></div></div>`;
  const arts = palItems.filter((x) => x.type === "artist"), trs = palItems.filter((x) => x.type === "track");
  $("#paletteResults").innerHTML = (arts.length ? `<div class="pgroup">Artists</div>` + arts.map(row).join("") : "") + (trs.length ? `<div class="pgroup">Tracks</div>` + trs.map(row).join("") : "") || `<div class="empty" style="padding:14px">No matches.</div>`;
}
function choosePalette(i) {
  const it = palItems[i]; if (!it) return;
  closePalette();
  it.type === "artist" ? openArtist(it.artist_name) : openTrack(it.track_id, it.track_name, it.artist_name);
}
$("#paletteInput").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault(); palSel = (palSel + (e.key === "ArrowDown" ? 1 : -1) + palItems.length) % Math.max(1, palItems.length);
    $$("#paletteResults .row").forEach((r) => r.classList.toggle("sel", +r.dataset.pi === palSel));
  } else if (e.key === "Enter") choosePalette(palSel);
});

/* ── ListenBrainz (friends version) ── */
addEventListener("encore:lbprogress", (e) => toast(`Pulling your ListenBrainz history… ${fmt(e.detail)} plays so far`, 4000));
async function connectListenBrainz(user, errEl) {
  if (errEl) errEl.textContent = "";
  toast("Checking ListenBrainz…", 4000);
  try {
    const r = MODE === "server"
      ? await api("/api/lb/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user }) })
      : await api(`/api/local/lb/connect?user=${encodeURIComponent(user || "")}`);
    toast(r.background ? `Connected ${r.user}. Downloading ${fmt(r.count)} ListenBrainz plays in the background; they'll appear as they arrive.`
      : r.count ? `Connected ${r.user}: added ${fmt(r.added)} plays from ListenBrainz.`
      : `Connected ${r.user}. ListenBrainz has no plays yet; make sure Spotify is connected in its settings, then check back in a few minutes.`, 9000);
    $("#setup").hidden = true;
    await pollStatus(); loadAll();
    return true;
  } catch (e) { if (errEl) errEl.textContent = e.message; else toast(e.message, 7000); return false; }
}

/* ── guided ListenBrainz join: three short steps, then the history comes down with a progress bar ── */
function showLBJoin(startAt = 1) {
  const el = $("#lbjoin") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "lbjoin", className: "setup" });
  const steps = [
    ["Make a free account", `Sign up at <a href="https://listenbrainz.org/login/" target="_blank" rel="noopener">listenbrainz.org</a>. Use the "Sign in with MusicBrainz" option and create an account there if you don't have one. Remember your username.`, "https://listenbrainz.org/login/", "Open ListenBrainz"],
    ["Link Spotify to it", `In ListenBrainz open <b>Settings → Connect services → Spotify</b>, press <b>Connect</b>, then turn on <b>Record listens</b>. From then on it saves every song you play, even with encore closed.`, "https://listenbrainz.org/settings/music-services/details/", "Open the Spotify setting"],
    ["Tell encore your username", `Type the username you picked. encore pulls in everything ListenBrainz has so far and keeps up from here.`, null, null],
  ];
  let at = startAt;
  const draw = () => {
    const [h, body, url, label] = steps[at - 1];
    el.innerHTML = `<div class="setup-box"><div class="brand"><span class="disc"></span>encore</div>
      <div class="lbdots">${steps.map((_, k) => `<i class="${k + 1 <= at ? "on" : ""}"></i>`).join("")}</div>
      <p class="lede" style="margin:18px 0 4px">Step ${at} of 3</p>
      <h1 style="font-size:32px;margin:0 0 10px">${h}</h1>
      <p class="lede">${body}</p>
      ${at === 3 ? `<div class="field"><input id="lbUser2" placeholder="Your ListenBrainz username" autocomplete="off" spellcheck="false"><button class="btn primary" id="lbGo2">Connect</button></div><div class="err" id="lbErr2"></div>
        <div class="lbbar" id="lbBar" hidden><i></i></div><p class="sub" id="lbMsg"></p>`
      : `<a class="btn primary" href="${url}" target="_blank" rel="noopener">${label} ↗</a>`}
      <div class="lbnav">${at > 1 ? `<button class="btn" id="lbBack">Back</button>` : ""}${at < 3 ? `<button class="btn" id="lbNext">I've done this</button>` : ""}<button class="btn" id="lbClose" style="margin-left:auto">Not now</button></div>
    </div>`;
    el.hidden = false;
    $("#lbClose").onclick = () => { el.hidden = true; };
    if ($("#lbBack")) $("#lbBack").onclick = () => { at--; draw(); };
    if ($("#lbNext")) $("#lbNext").onclick = () => { at++; draw(); };
    if ($("#lbGo2")) {
      const go = async () => {
        const user = $("#lbUser2").value.trim().replace(/^.*listenbrainz\.org\/user\//, "").replace(/\/.*$/, "");
        if (!user) { $("#lbErr2").textContent = "Enter your username first."; return; }
        $("#lbGo2").disabled = true; $("#lbErr2").textContent = ""; $("#lbBar").hidden = false; $("#lbMsg").textContent = "Checking ListenBrainz…";
        const onp = (e) => { $("#lbMsg").textContent = `${fmt(e.detail)} plays downloaded…`; $("#lbBar").classList.add("busy"); };
        addEventListener("encore:lbprogress", onp);
        try {
          if (await connectListenBrainz(user, $("#lbErr2"))) el.hidden = true;
        } finally { removeEventListener("encore:lbprogress", onp); $("#lbGo2") && ($("#lbGo2").disabled = false); $("#lbBar").hidden = true; }
      };
      $("#lbGo2").onclick = go; $("#lbUser2").onkeydown = (e) => { if (e.key === "Enter") go(); };
      $("#lbUser2").focus();
    }
  };
  draw();
}

/* ── backup: a file you can import into encore anywhere (another browser, your phone, the Mac version) ── */
async function backupData() {
  const b = await api("/api/backup");
  if (!b.plays || !b.plays.length) return toast("Nothing to back up yet.");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: "application/json" }));
  a.download = `encore-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  toast(`Saved ${fmt(b.plays.length)} plays. Import the file into encore on any device to bring them along.`, 7000);
}

/* ── the old address: forward newcomers, and help anyone with data there move it ── */
function movedNotice() {
  if (location.hostname !== "fynn231.github.io") return;
  const next = (window.ENCORE_CONFIG || {}).publicUrl;
  if (S.status && !S.status.counts.plays) return location.replace(next + location.hash);
  const el = document.createElement("section");
  el.className = "card moved";
  el.innerHTML = `<h2>encore has moved to a more private address</h2>
    <p class="sub">Your data here doesn't move by itself. <b>1.</b> Back it up. <b>2.</b> Open the new encore and import that file. <b>3.</b> Come back and choose <i>Delete my data from this device</i> in the menu.</p>
    <div class="off-btns"><button class="btn primary" data-moved="backup">1. Back up my data</button><a class="btn" href="${esc(next)}" target="_blank" rel="noopener">2. Open the new encore</a></div>`;
  el.querySelector("[data-moved]").onclick = backupData;
  $("#app").prepend(el);
}

/* ── install as an app ── */
let installEvt = null;
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
addEventListener("appinstalled", () => { installEvt = null; toast("encore is installed. Open it from your home screen, Dock or app list."); });
function installHelp() {
  if (isInstalled()) return toast("You're already using the installed encore app.");
  if (installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => (installEvt = null)); return; }
  const ua = navigator.userAgent;
  const msg = /iPhone|iPad|iPod/.test(ua) ? "On iPhone: open encore in Safari, tap the Share button, then “Add to Home Screen”."
    : /Android/.test(ua) ? "On Android: open the browser menu (⋮) and tap “Install app” or “Add to Home screen”."
    : /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua) ? "In Safari on Mac: choose File → Add to Dock in the menu bar."
    : /Firefox/.test(ua) ? "Firefox can't install sites as apps. Open encore in Chrome, Edge or Safari to install it."
    : "Look for the install icon at the right end of the address bar, or open the browser menu and choose “Install encore”.";
  toast(msg, 10000);
}

/* ── setup & import ── */
function showLocalSetup(st = S.status || {}) {
  const el = $("#setup");
  el.innerHTML = `<div class="setup-box">
    <div class="brand"><span class="disc"></span>encore</div>
    <h1>Your whole Spotify history, finally worth looking at.</h1>
    <p class="lede">Stats, a story about your year, and games made from everything you've ever played. It all runs in your browser, so <b>your listening history stays private to you</b>. <a href="about">What is encore?</a></p>
    ${(window.ENCORE_CONFIG || {}).syncUrl ? `<div class="step"><div class="n">⇄</div><div>
      <h3>Already use encore on another device?</h3>
      <p>Turn on device sync there, then paste its code here to bring everything over.</p>
      <button class="btn" id="setupSync">I have a sync code</button>
    </div></div>` : ""}
    <div class="step"><div class="n">1</div><div>
      <h3>Ask Spotify for your data</h3>
      <p>On your <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noopener">Spotify privacy page</a>, tick <b>Extended streaming history</b> and confirm the email. Spotify emails you a download link, usually within a few weeks (up to 30 days).</p>
    </div></div>
    <div class="step"><div class="n">2</div><div>
      <h3>Drop the zip in here</h3>
      <p>Download <b>my_spotify_data.zip</b> from that email and add it. No need to unzip it.</p>
      <button class="btn primary" id="setupImport">Choose file…</button>
    </div></div>
    <div class="step"><div class="n">∞</div><div>
      <h3>Go live with ListenBrainz</h3>
      <p>Free, no invite and no limit. It takes about two minutes and keeps your stats updating even when encore is closed.</p>
      <button class="btn primary" id="lbJoin">Set it up with me</button>
    </div></div>
    ${st.can_connect ? `<div class="step"><div class="n">★</div><div>
      <h3>Got an invite? Connect Spotify now</h3>
      <p>If the person who shared encore added your Spotify email to their invite list, you'll see your real top artists and tracks straight away, and your recent plays are saved each time you open encore.</p>
      <button class="btn" id="setupConnect">Connect Spotify</button>
    </div></div>` : ""}
    <div class="step"><div class="n">✎</div><div>
      <h3>Your name, for your record covers</h3>
      <div class="field"><input id="lname" placeholder="e.g. Sam" maxlength="30" value="${esc(localStorage.getItem("encoreName") || "")}"><button class="btn" id="saveName">Save</button></div>
    </div></div>
    <div class="step"><div class="n">♪</div><div>
      <h3>Still waiting on Spotify?</h3>
      <p>Look around with made-up demo listening. Your real export replaces it when you add it.</p>
      <button class="btn" id="tryDemo">Try the demo</button>
    </div></div>
    <div class="step"><div class="n">⤓</div><div>
      <h3>Get the app</h3>
      <p>Install encore on your phone or computer. It opens full-screen like any app and works offline. Free, no app store needed.</p>
      <button class="btn" id="setupInstall">Install encore</button>
    </div></div>
  </div>`;
  el.hidden = false;
  $("#setupImport").onclick = () => $("#fileInput").click();
  $("#setupInstall").onclick = installHelp;
  if ($("#setupSync")) $("#setupSync").onclick = () => window.openDeviceSync && openDeviceSync();
  $("#lbJoin").onclick = showLBJoin;
  if ($("#setupConnect")) $("#setupConnect").onclick = async () => (location.href = (await api("/api/local/spotify/login")).url);
  $("#saveName").onclick = () => { localStorage.setItem("encoreName", $("#lname").value.trim()); toast("Saved"); pollStatus(); };
  $("#tryDemo").onclick = async () => { $("#tryDemo").textContent = "Generating…"; await api("/api/local/demo", { method: "POST" }); el.hidden = true; await pollStatus(); loadAll(); };
}

function maybeSetup(st) {
  const p = new URLSearchParams(location.search);
  if (p.get("connected")) toast("Connected to Spotify — pulling your recent plays now.");
  if (p.get("auth_error")) toast("Spotify login didn't complete: " + p.get("auth_error"), 6000);
  if (p.toString()) history.replaceState(null, "", location.pathname);
  if (st.local) { if (!st.counts.plays && !st.connected && !st.lb_user) showLocalSetup(st); return; }
  if (st.demo) return;
  if (!st.connected && !(st.counts.plays > 0 && localStorage.getItem("setupSkipped"))) showSetup(st);
}

function showSetup(st) {
  const el = $("#setup");
  const done1 = st.configured, done2 = st.connected, done3 = (st.counts.export_plays || 0) > 0;
  el.innerHTML = `<div class="setup-box">
    <div class="brand"><span class="disc"></span>encore</div>
    <h1>Your listening, all of it, live.</h1>
    <p class="lede">encore runs on your Mac, keeps every play in a local database, and pulls new plays from Spotify every couple of minutes. Three steps:</p>
    <div class="step ${done1 ? "done" : ""}"><div class="n">${done1 ? "✓" : 1}</div><div>
      <h3>Create a Spotify developer app</h3>
      <p>Open the <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">Spotify developer dashboard</a> → <b>Create app</b>. Any name works. Tick <b>Web API</b>, and add this exact Redirect URI:</p>
      <div class="copy"><span>${esc(st.redirect_uri)}</span><button class="btn" data-copy="${esc(st.redirect_uri)}">Copy</button></div>
    </div></div>
    <div class="step ${done1 ? "done" : ""}"><div class="n">${done1 ? "✓" : 2}</div><div>
      <h3>Paste the app's Client ID</h3>
      <p>It's on the app's settings page. No client secret needed — encore uses PKCE.</p>
      <div class="field"><input id="cid" placeholder="e.g. 1a2b3c4d5e6f…" spellcheck="false"><button class="btn ${done1 ? "" : "primary"}" id="saveCid">${done1 ? "Update" : "Save"}</button></div>
      <div class="err" id="cidErr"></div>
    </div></div>
    <div class="step ${done2 ? "done" : ""}"><div class="n">${done2 ? "✓" : 3}</div><div>
      <h3>Connect your Spotify account</h3>
      <p>Read-only access to recently played, top items and what's playing now.</p>
      <a class="btn ${done1 && !done2 ? "primary" : ""}" href="/login" ${done1 ? "" : `style="pointer-events:none;opacity:.45"`}>${done2 ? "Reconnect" : "Connect Spotify"}</a>
    </div></div>
    <div class="step ${done3 ? "done" : ""}"><div class="n">${done3 ? "✓" : "+"}</div><div>
      <h3>Optional: bring your whole history</h3>
      <p>Spotify only exposes your last 50 plays live. For everything since day one, request <b>Extended streaming history</b> on your <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noopener">privacy page</a> (it arrives by email in a few weeks), then drop the .zip here.</p>
      <button class="btn" id="setupImport">Import export…</button>
    </div></div>
    <button class="skip" id="skipSetup">${st.counts.plays ? "Go to dashboard" : "Skip for now"}</button>
  </div>`;
  el.hidden = false;
  $("#saveCid").onclick = async () => {
    try { await api("/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: $("#cid").value }) }); showSetup(await api("/api/status")); }
    catch (e) { $("#cidErr").textContent = e.message; }
  };
  $("#setupImport").onclick = () => $("#fileInput").click();
  $("#skipSetup").onclick = () => { localStorage.setItem("setupSkipped", "1"); el.hidden = true; };
}

async function importFiles(files) {
  files = [...files].filter((f) => /\.(zip|json|csv)$/i.test(f.name));
  if (!files.length) return toast("Drop a Spotify or Apple Music .zip, .json or .csv file");
  let tot = { added: 0, merged: 0, dup: 0, files: 0, filled: 0 };
  // history first, then the library and playlists that fill in its albums and covers
  const late = (f) => /^(YourLibrary|Playlist\d*)\.json$/.test(f.name);
  files.sort((a, b) => late(a) - late(b));
  for (const [i, f] of files.entries()) {
    toast(`Importing ${f.name} (${i + 1}/${files.length})…`, 60000);
    try {
      const r = await api(`/api/import?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
      for (const k in tot) tot[k] += r[k] || 0;
    } catch (e) { toast(`${f.name}: ${e.message}`, 6000); return; }
  }
  toast(tot.files ? `Imported ${fmt(tot.added)} new plays from ${tot.files} file(s)` + (tot.merged ? `, upgraded ${fmt(tot.merged)} live plays` : "") + (tot.dup ? `, skipped ${fmt(tot.dup)} duplicates` : "") + (tot.filled ? `, matched albums and covers for ${fmt(tot.filled)} plays` : "") : "No Spotify or Apple Music listening history found in that file", 7000);
  $("#setup").hidden = true;
  loadAll(); await pollStatus();
  if (tot.files) dispatchEvent(new Event("encore:changed"));
  const pend = localStorage.getItem("encorePendingDuet");
  if (pend && tot.files) openPlay("duet", { code: pend });
}

/* ── events ── */
document.addEventListener("click", (e) => {
  const t = e.target;
  const rb = t.closest("#ranges button");
  if (rb) { S.range = rb.dataset.v; localStorage.setItem("range", S.range); loadAll(); return; }
  const tm = t.closest("#timelineMetric button");
  if (tm) { S.metric = tm.dataset.v; $$("#timelineMetric button").forEach((b) => b.classList.toggle("on", b === tm)); renderTimeline(); return; }
  const sb = t.closest("[data-sort] button");
  if (sb) { const k = sb.parentElement.dataset.sort; S.sort[k] = sb.dataset.v; $$("button", sb.parentElement).forEach((b) => b.classList.toggle("on", b === sb)); refreshList(k); return; }
  const mb = t.closest("[data-more]");
  if (mb) { const k = mb.dataset.more; S.expanded[k] = !S.expanded[k]; mb.textContent = S.expanded[k] ? "Show top 10" : "Show top 50"; refreshList(k); return; }
  const cy = t.closest("#calYears button");
  if (cy) { S.calYear = cy.dataset.v; $$("#calYears button").forEach((b) => b.classList.toggle("on", b === cy)); loadCalendar(); return; }
  const vm = t.closest("[data-month]");
  if (vm) return openMonth(vm.dataset.month);
  const dy = t.closest("[data-day]");
  if (dy) { hideTip(); return openDay(dy.dataset.day); }
  const cr = t.closest("[data-cr]");
  if (cr) return creditClick(cr);
  const ao = t.closest("[data-artist-open]");
  if (ao) { e.preventDefault(); return openArtist(ao.dataset.artistOpen); }
  const tr = t.closest("[data-track]");
  if (tr) return openTrack(tr.dataset.track, tr.dataset.name, tr.dataset.artist);
  const fr = t.closest("[data-fresh]");
  if (fr) { const k = fr.dataset.fresh; openPlay(k === "lp" ? "liner" : k, k === "lp" ? { range: { from: +fr.dataset.from, to: +fr.dataset.to }, label: fr.dataset.label } : { date: fr.dataset.date }); return; }
  const pi = t.closest("[data-pi]");
  if (pi) return choosePalette(+pi.dataset.pi);
  const cp = t.closest("[data-copy]");
  if (cp) { navigator.clipboard.writeText(cp.dataset.copy); cp.textContent = "Copied"; setTimeout(() => (cp.textContent = "Copy"), 1500); return; }
  if (t.closest("#avatarBtn")) { $("#menu").hidden = !$("#menu").hidden; return; }
  const sw = t.closest("#menu .sw");
  if (sw) { EncoreTheme.set(sw.dataset.theme); fillSwatches(); return; }   // picking a colour leaves the menu open so you can compare
  const act = t.closest("#menu button");
  if (act) {
    $("#menu").hidden = true;
    const a = act.dataset.act;
    if (a === "install") installHelp();
    if (a === "about") { location.href = "about"; return; }
    if (a === "icon") { openIconPicker(); return; }
    if (a === "credits") { openCredits(); return; }
    if (a === "season") { EncoreSeason.next(); return; }
    if (a === "backup") backupData();
    if (a === "devsync" && window.openDeviceSync) openDeviceSync();
    if (a === "lb") {
      if (S.status && S.status.lb_user) { if (confirm("Disconnect ListenBrainz? Plays already saved stay on this device.")) api(MODE === "server" ? "/api/lb/disconnect" : "/api/local/lb/disconnect", { method: "POST" }).then(() => pollStatus()); }
      else if (MODE === "local") showLBJoin(); else { const u = prompt("Your ListenBrainz username:"); if (u) connectListenBrainz(u); }
    }
    if (a === "spconnect") {
      if (S.status && S.status.connected) { if (confirm("Disconnect Spotify? Plays already saved stay on this device.")) api("/api/local/spotify/disconnect", { method: "POST" }).then(() => location.reload()); }
      else api("/api/local/spotify/login").then((r) => (location.href = r.url));
    }
    if (a === "demo") api("/api/local/demo", { method: "POST" }).then(() => { pollStatus(); loadAll(); });
    if (a === "name") { const n = prompt("Name for your record covers:", localStorage.getItem("encoreName") || ""); if (n != null) { localStorage.setItem("encoreName", n.trim()); pollStatus(); } }
    if (a === "wipe" && confirm("Delete all your listening data from this device? You can import your export again any time.")) api("/api/local/wipe", { method: "POST" }).then(() => location.reload());
    if (a === "sync") api("/api/sync", { method: "POST" }).then(() => { toast("Syncing with Spotify…"); setTimeout(pollStatus, 3000); });
    if (a === "import") $("#fileInput").click();
    if (a === "setup") api("/api/status").then(showSetup);
    if (a === "logout" && confirm("Disconnect Spotify? Your stored history stays on this Mac.")) api("/api/logout", { method: "POST" }).then(() => location.reload());
    return;
  }
  if (!t.closest("#menu")) $("#menu").hidden = true;
  if (t.closest("#palette") && !t.closest(".palette-box")) closePalette();
});
$("#searchBtn").onclick = openPalette;
$("#drawerClose").onclick = closeDrawer;
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#palette").hidden ? openPalette() : closePalette(); }
  if (e.key === "Escape") { closePalette(); closeDrawer(); }
  if (e.key === "/" && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); openPalette(); }
});
document.addEventListener("mouseover", (e) => { const c = e.target.closest("[data-tip]"); if (c) showTip(c.dataset.tip, e); });
document.addEventListener("mousemove", (e) => { const c = e.target.closest("[data-tip]"); if (c) showTip(c.dataset.tip, e); });
document.addEventListener("mouseout", (e) => { if (e.target.closest("[data-tip]")) hideTip(); });
$("#fileInput").onchange = (e) => { importFiles(e.target.files); e.target.value = ""; };
let dragN = 0;
addEventListener("dragenter", (e) => { if (e.dataTransfer.types.includes("Files")) { dragN++; $("#dropzone").hidden = false; } });
addEventListener("dragleave", () => { if (--dragN <= 0) { dragN = 0; $("#dropzone").hidden = true; } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); dragN = 0; $("#dropzone").hidden = true; importFiles(e.dataTransfer.files); });
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(renderTimeline, 120); });

/* ── boot ── */
addEventListener("encore:art", () => { clearTimeout(window._artT); window._artT = setTimeout(() => loadAll(), 300); });
(async function boot() {
  MODE = await detectMode();
  if (MODE === "local") {
    document.body.classList.add("local");
    $("#menu").innerHTML = `<button data-act="about">About encore</button><div class="swatches" role="group" aria-label="Colour theme"><span>Theme</span></div>`+`<button data-act="spconnect" hidden>Connect Spotify (invite only)…</button><button data-act="import">Import Spotify export…</button><button data-act="lb">Connect ListenBrainz (free, no limit)…</button><button data-act="name">Name on your covers…</button><button data-act="install">Install encore as an app…</button><button data-act="devsync" hidden>Sync my devices…</button><button data-act="icon">App icon…</button><button data-act="credits">Fix artist names…</button><button data-act="backup">Back up my data…</button>
      <button data-act="demo">Load demo data</button><button data-act="wipe" class="danger">Delete my data from this device</button>`;
    if ("serviceWorker" in navigator) {
      // when an updated version takes over, reload once so old and new files never mix (skipped on a first-ever visit)
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !window._swReloaded) { window._swReloaded = true; location.reload(); } });
      // an installed app can stay open for days and only checks for a new version when it loads: look again whenever it's brought back and every 20 minutes
      navigator.serviceWorker.register("sw.js").then((reg) => {
        const look = () => reg.update().catch(() => {});
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") look(); });
        setInterval(look, 20 * 60000);
      }).catch(() => {});
    }
    const msg = await Local.callback();
    if (msg) toast(msg, 7000);
  }
  await pollStatus();
  if (MODE === "local") Local.startSync();
  movedNotice();
  await Promise.all([loadAll(), pollNow()]);
  fillSwatches();
  setInterval(pollNow, 3000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { pollNow(); pollStatus(); } });   // a backgrounded window throttles timers; catch up the moment it's back
  addEventListener("focus", () => { pollNow(); });
  setInterval(pollStatus, 20000);
  setInterval(() => api("/api/recent?limit=30").then((r) => { S.data.recent = r.items; renderRecent(r.items); }), 60000);
})();


/* ── fix artist names: a renamed artist counts as one, and a song can be credited to the right artist ── */
const crNo = () => new Set(JSON.parse(localStorage.getItem("encoreCreditNo") || "[]"));
async function creditDo(o, msg) {
  try {
    const r = await api("/api/credits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) });
    toast(msg + (r.changed ? ` · ${fmt(r.changed)} plays updated` : ""));
    loadAll();
    return r;
  } catch (e) { toast(e.message); }
}
async function openCredits() {
  const c = await api("/api/credits"), no = crNo(), sug = c.suggestions.filter((x) => !no.has(x.from + "\n" + x.to));
  window.__cr = { sug };
  openDrawer(`<div class="d-body" style="padding-top:28px"><h1>Fix artist names</h1>
    <p class="sub">Spotify files some music under an old name or the wrong artist. Fixes here count everywhere, and every one can be undone.</p>
    ${sug.length ? `<h3>Looks like the same artist</h3>` + sug.map((x, i) => `<div class="crow"><div><b>${esc(x.from)}</b> → <b>${esc(x.to)}</b><small>${fmt(x.tracks)} shared ${x.tracks === 1 ? "song" : "songs"}, like ${esc((x.example || []).join(", "))}. ${fmt(x.plays_from)} plays under the old name.</small></div>
      <div class="cbtns"><button class="btn" data-cr="merge" data-i="${i}">Merge</button><button class="btn ghost" data-cr="no" data-i="${i}">Not the same</button></div></div>`).join("") : ""}
    <h3>Your fixes</h3>
    ${c.aliases.length || c.tracks.length ? c.aliases.map((x) => `<div class="crow"><div><b>${esc(x.from)}</b> counts as <b>${esc(x.to)}</b><small>${fmt(x.plays)} plays moved</small></div><div class="cbtns"><button class="btn ghost" data-cr="undo-alias" data-from="${esc(x.from)}">Undo</button></div></div>`).join("") +
      c.tracks.map((x) => `<div class="crow"><div><b>${esc(x.title)}</b> belongs to <b>${esc(x.artist)}</b><small>Spotify says ${esc(x.was)}</small></div><div class="cbtns"><button class="btn ghost" data-cr="undo-track" data-id="${esc(x.track_id || "")}" data-title="${esc(x.title)}" data-was="${esc(x.was)}">Undo</button></div></div>`).join("") : `<div class="empty">No fixes yet.</div>`}
    <h3>Merge two names by hand</h3>
    <div class="crow"><div class="crform"><input id="crFrom" placeholder="Old name (e.g. THEME)" autocomplete="off"><input id="crTo" placeholder="Name to count it as (e.g. Trent Mason)" autocomplete="off"></div>
      <div class="cbtns"><button class="btn" data-cr="manual">Merge</button></div></div>
  </div>`);
}
async function creditClick(b) {
  const k = b.dataset.cr, x = k === "merge" || k === "no" ? (window.__cr.sug || [])[+b.dataset.i] : null;
  if (k === "merge") { if (await creditDo({ op: "alias", from: x.from, to: x.to }, `${x.from} now counts as ${x.to}`)) openCredits(); }
  else if (k === "no") { const no = crNo(); no.add(x.from + "\n" + x.to); localStorage.setItem("encoreCreditNo", JSON.stringify([...no])); openCredits(); }
  else if (k === "undo-alias") { if (await creditDo({ op: "remove_alias", from: b.dataset.from }, "Fix undone")) openCredits(); }
  else if (k === "undo-track") { if (await creditDo({ op: "remove_track", track_id: b.dataset.id, title: b.dataset.title, was: b.dataset.was }, "Fix undone")) openCredits(); }
  else if (k === "manual") {
    const f = $("#crFrom").value.trim(), t = $("#crTo").value.trim();
    if (f && t && (await creditDo({ op: "alias", from: f, to: t }, `${f} now counts as ${t}`))) openCredits();
  } else if (k === "aka") {
    const other = (prompt(`Is ${b.dataset.name} also known by another name? Type the other name exactly as it appears in your stats:`) || "").trim();
    if (!other) return;
    const newer = confirm(`Count ${other} as ${b.dataset.name}?\n\nOK: ${other} becomes ${b.dataset.name}.\nCancel: ${b.dataset.name} becomes ${other}.`);
    const r = await creditDo(newer ? { op: "alias", from: other, to: b.dataset.name } : { op: "alias", from: b.dataset.name, to: other }, "Names merged");
    if (r) openArtist(newer ? b.dataset.name : other);
  } else if (k === "wrong") {
    const right = (prompt(`Who is ${b.dataset.title} really by? Spotify says ${b.dataset.artist}.`) || "").trim();
    if (!right || right === b.dataset.artist) return;
    const r = await creditDo({ op: "track", track_id: b.dataset.id, title: b.dataset.title, was: b.dataset.artist, artist: right }, `${b.dataset.title} now belongs to ${right}`);
    if (r) openArtist(right);
  }
}
