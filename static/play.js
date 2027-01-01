"use strict";
/* colours for cards and posters follow the chosen theme (read at draw time, refreshed when the theme changes) */
const themeVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let CREAM = "#eef2e6", INK = "#0b100a", BG0 = "#07090d", CRGB = "238, 242, 230";
const refreshPal = () => { CREAM = themeVar("--cream") || CREAM; INK = themeVar("--ink") || INK; BG0 = themeVar("--play-bg") || BG0; CRGB = themeVar("--cream-rgb") || CRGB; };
const mixHex = (a, b, t) => { const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)); const A = h(a), B = h(b); return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join(""); };
refreshPal(); document.addEventListener("encore:theme", refreshPal);
/* encore · Play mode — Liner Notes, Discography, Head to Head, Time Machine, Listener Card.
   Relies on helpers from app.js ($, api, esc, fmt, art, S, …). */

const P = { range: null, years: [], view: "hub" };
const PLAY = $("#play");
const STAGE = () => $("#pStage");
const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MONTH = (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { month: "short", year: "numeric" });

function rng(seed) {
  let s = [...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function pal(seed) {
  const h = hashHue(seed);
  return { h, a: `hsl(${h},72%,60%)`, b: `hsl(${(h + 35) % 360},60%,30%)`, c: `hsl(${(h + 180) % 360},55%,72%)`,
           d: `hsl(${(h + 15) % 360},35%,11%)`, cream: CREAM, ink: INK };
}
function wrap(str, max) {
  const words = String(str).split(/\s+/), lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}
const DAYFULL = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const SERIF = "New York, Iowan Old Style, Georgia, serif";
const SANS = "-apple-system, Helvetica Neue, Helvetica, Arial, sans-serif";

/* ── generative record covers (pure SVG so they export cleanly to PNG) ── */
function coverSVG(seed, { title = "", subtitle = "", data = null, imgs = [], size = 600, cls = "cover" } = {}) {
  const r = rng(seed), p = pal(seed), S0 = 600;
  const style = Math.floor(r() * 4);
  let art = "";
  if (style === 0) { // offset rings
    const cx = 180 + r() * 240, cy = 140 + r() * 200;
    art += `<rect width="600" height="600" fill="${p.b}"/>`;
    for (let i = 14; i > 0; i--) {
      const v = data ? data[i % data.length] / Math.max(...data) : r();
      art += `<circle cx="${cx}" cy="${cy}" r="${i * 34}" fill="${i % 2 ? p.a : p.b}" opacity="${0.35 + v * 0.65}"/>`;
    }
    art += `<circle cx="${cx}" cy="${cy}" r="26" fill="${p.cream}"/>`;
  } else if (style === 1) { // bauhaus tiles
    art += `<rect width="600" height="600" fill="${p.d}"/>`;
    const cols = [p.a, p.c, p.cream, p.b];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const k = Math.floor(r() * 5), c = cols[Math.floor(r() * 4)], X = x * 150, Y = y * 150;
      if (k === 0) art += `<path d="M${X},${Y + 150} A150,150 0 0 1 ${X + 150},${Y} L${X + 150},${Y + 150}Z" fill="${c}"/>`;
      else if (k === 1) art += `<circle cx="${X + 75}" cy="${Y + 75}" r="60" fill="${c}"/>`;
      else if (k === 2) art += `<rect x="${X + 20}" y="${Y + 20}" width="110" height="110" fill="${c}" opacity=".85"/>`;
      else if (k === 3) art += `<path d="M${X},${Y} L${X + 150},${Y + 150} L${X},${Y + 150}Z" fill="${c}"/>`;
    }
  } else if (style === 2) { // radial burst (uses listening-clock data when given)
    art += `<rect width="600" height="600" fill="${p.cream}"/>`;
    const n = data ? data.length : 48, mx = data ? Math.max(1, ...data) : 1;
    for (let i = 0; i < n; i++) {
      const v = data ? data[i] / mx : 0.2 + r() * 0.8, a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const r0 = 70, r1 = r0 + 40 + v * 200;
      art += `<line x1="${300 + Math.cos(a) * r0}" y1="${280 + Math.sin(a) * r0}" x2="${300 + Math.cos(a) * r1}" y2="${280 + Math.sin(a) * r1}" stroke="${v > 0.85 ? p.a : p.ink}" stroke-width="${data ? 9 : 5}" stroke-linecap="round"/>`;
    }
    art += `<circle cx="300" cy="280" r="46" fill="${p.a}"/>`;
  } else { // diagonal bands + sun
    art += `<rect width="600" height="600" fill="${p.c}"/>`;
    art += `<circle cx="${200 + r() * 200}" cy="${150 + r() * 120}" r="${110 + r() * 60}" fill="${p.cream}"/>`;
    let x = -600;
    while (x < 600) { const w = 30 + r() * 90; art += `<path d="M${x},600 L${x + 600},0 L${x + 600 + w},0 L${x + w},600Z" fill="${r() > 0.5 ? p.b : p.a}" opacity=".9"/>`; x += w + 20 + r() * 80; }
  }
  imgs = [...new Set(imgs.filter(Boolean))];
  const photo = imgs.length > 0, n = imgs.length >= 4 ? 2 : 1, sz = 600 / n;
  art += imgs.slice(0, n * n).map((u, i) => `<image href="${esc(u)}" x="${(i % n) * sz}" y="${Math.floor(i / n) * sz}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid slice"/>`).join("");
  const gid = "vg" + hashHue(seed) + style + (photo ? "p" : "");
  const lines = wrap(title, 17), dark = style === 2 && !photo;
  const tc = dark ? p.ink : p.cream;
  const ty = 600 - 44 - (lines.length - 1) * 50;
  const text = lines.map((l, i) => `<tspan x="40" y="${ty + i * 50}">${esc(l)}</tspan>`).join("");
  return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${S0} ${S0}">
    ${art}
    <rect width="600" height="600" fill="url(#${gid})"/>
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="${photo ? 0.6 : 0}"/><stop offset=".2" stop-color="#000" stop-opacity="0"/><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? 0 : photo ? 0.88 : 0.45}"/></linearGradient></defs>
    <text x="40" y="56" font-family="${SANS}" font-size="15" font-weight="700" letter-spacing="4" fill="${tc}" opacity=".85">${esc(String(subtitle).toUpperCase())}</text>
    <text font-family="${SERIF}" font-size="48" font-weight="500" letter-spacing="-1.5" fill="${tc}">${text}</text>
    <text x="560" y="56" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="20" fill="${tc}" opacity=".8">encore</text>
  </svg>`;
}

function vinylHTML(img, seed, cls = "") {
  const bg = img ? `background-image:url('${esc(img)}')` : `background:${pal(seed).a}`;
  return `<div class="vinyl ${cls}"><div class="label" style="${bg}"></div></div>`;
}

/* Saved images can't load pictures from the web, so real covers are copied into the drawing first. One that can't be
   copied is left out, and the drawn artwork underneath shows instead. */
const inlined = new Map();
async function inlineCovers(svg) {
  const urls = [...new Set([...svg.matchAll(/<image href="(https?:[^"]+)"/g)].map((m) => m[1]))];
  await Promise.all(urls.map(async (u) => {
    if (inlined.has(u)) return;
    try {
      const img = new Image(); img.crossOrigin = "anonymous";
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; setTimeout(bad, 8000); img.src = u.replace(/&amp;/g, "&"); });
      const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      inlined.set(u, c.toDataURL("image/jpeg", 0.92));
    } catch {}
  }));
  return svg.replace(/<image href="(https?:[^"]+)"[^>]*\/>/g, (tag, u) => (inlined.has(u) ? tag.replace(u, inlined.get(u)) : ""));
}
async function svgToPng(svg, w, h) {
  const full = await inlineCovers(svg.replace(/<svg class="[^"]*"/, "<svg"));
  const url = URL.createObjectURL(new Blob([full], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("drawing failed")); img.src = url; });
    const c = document.createElement("canvas"), x = c.getContext("2d"); c.width = w; c.height = h;
    x.drawImage(img, 0, 0, w, h);
    if (full.includes("data:image/jpeg")) { await sleep(250); x.drawImage(img, 0, 0, w, h); }   // Safari paints embedded pictures a moment late
    return await new Promise((ok) => c.toBlob(ok, "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
async function downloadSVG(svg, w, h, name) {
  toast("Making your image…", 15000);
  try {
    const blob = await svgToPng(svg, w, h), file = new File([blob], name, { type: "image/png" });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare && navigator.canShare({ files: [file] })) {   // phones: Save Image, Instagram, Messages…
      try { await navigator.share({ files: [file] }); toast("Done"); return; } catch (e) { if (e.name === "AbortError") return toast("Cancelled"); }
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    toast("Saved " + name);
  } catch (e) { toast("Couldn't export the image: " + e.message); }
}
const downloads = {};  // id -> [svg, w, h, filename]
function dlButton(id, label) { return `<button class="p-cta ghost" data-dl="${id}">↓ ${label}</button>`; }

/* ── sound: everything synthesized live with Web Audio (no audio files) ── */
const Snd = (() => {
  let ctx = null, master = null, crackle = null;
  let on = localStorage.getItem("encoreSound") !== "off";
  function ensure() {
    if (!on) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  function noiseBuffer(secs, pops) {
    const n = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) {
      d[i] = (Math.random() * 2 - 1) * 0.035;                                      // surface hiss
      if (pops && Math.random() < pops) d[i] += (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.6);  // dust pops
    }
    return b;
  }
  function tone(freq, start, dur, { type = "sine", gain = 0.18, attack = 0.02, detune = 0 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq; o.detune.value = detune;
    g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g); g.connect(master); o.start(start); o.stop(start + dur + 0.05);
  }
  const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
  return {
    get on() { return on; },
    toggle() { on = !on; localStorage.setItem("encoreSound", on ? "on" : "off"); if (!on) this.crackleStop(); else ensure(); return on; },
    needle() {   // needle touching vinyl: a soft thump and a brush of noise
      if (!ensure()) return;
      const t = ctx.currentTime, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noiseBuffer(0.35, 0.002); f.type = "lowpass"; f.frequency.value = 1800;
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      src.connect(f); f.connect(g); g.connect(master); src.start(t);
      tone(70, t, 0.25, { gain: 0.35, attack: 0.005 });
    },
    crackleStart() {
      if (!ensure() || crackle) return;
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noiseBuffer(4, 0.00035); src.loop = true;
      f.type = "bandpass"; f.frequency.value = 2400; f.Q.value = 0.6; g.gain.value = 0;
      g.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 1.2);
      src.connect(f); f.connect(g); g.connect(master); src.start();
      crackle = { src, g };
    },
    crackleStop() {
      if (!crackle || !ctx) return;
      const c = crackle; crackle = null;
      c.g.gain.cancelScheduledValues(ctx.currentTime); c.g.gain.setValueAtTime(c.g.gain.value, ctx.currentTime);
      c.g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6); c.src.stop(ctx.currentTime + 0.7);
    },
    tick() { if (!ensure()) return; tone(1400, ctx.currentTime, 0.05, { type: "triangle", gain: 0.05, attack: 0.002 }); },
    reveal(seed = "") {   // a warm rolled chord; the key comes from the record's seed so each one sounds a little different
      if (!ensure()) return;
      const root = 50 + (hashHue(String(seed)) % 7), t = ctx.currentTime;
      [0, 7, 12, 16, 19, 24].forEach((iv, i) => {
        tone(hz(root + iv), t + i * 0.07, 2.4 - i * 0.15, { type: i < 2 ? "triangle" : "sine", gain: 0.11, attack: 0.03, detune: (i % 2 ? 4 : -4) });
      });
      tone(hz(root + 31), t + 0.5, 1.2, { gain: 0.04 });   // a little sparkle on top
    },
    win() { if (!ensure()) return; const t = ctx.currentTime; tone(hz(72), t, 0.25, { type: "triangle", gain: 0.14 }); tone(hz(79), t + 0.1, 0.45, { type: "triangle", gain: 0.14 }); },
    miss() { if (!ensure()) return; const t = ctx.currentTime; tone(hz(64), t, 0.3, { type: "sawtooth", gain: 0.05 }); tone(hz(58), t + 0.14, 0.5, { type: "sawtooth", gain: 0.05 }); },
    chime(k) { if (!ensure()) return; const t = ctx.currentTime, n = 60 + Math.round(k * 19); tone(hz(n), t, 0.9, { gain: 0.12 }); tone(hz(n + 7), t + 0.08, 1.1, { gain: 0.08 }); },
  };
})();

/* ── shell ── */
const rangeQS = (r) => (typeof r === "string" ? "range=" + encodeURIComponent(r) : `range=custom&from=${r.from}&to=${r.to}`);
function rangeLabel(r) {
  if (typeof r !== "string") return r.label || "Era";
  if (r === "all") return "Lifetime";
  if (r.startsWith("wrapped:")) return "Wrapped " + r.slice(8);
  if (r.startsWith("year:")) return r.slice(5);
  return { "1y": "Past Year", "6m": "Past 6 Months", "4w": "Past 4 Weeks" }[r] || r;
}
function rangeChips() {
  const opts = [wrappedRange(), ...P.years.filter((y) => wrapOpen(y.year)).reverse().map((y) => "year:" + y.year), "1y", "6m", "all"];
  return `<div class="p-ranges">${opts.map((o) => `<button data-prange="${o}" class="${o === P.range ? "on" : ""}">${rangeLabel(o)}</button>`).join("")}</div>`;
}
const loading = (msg) => `<div class="p-loading">${vinylHTML(null, "load", "spin")}<div>${esc(msg)}</div></div>`;
const userName = () => (S.status && S.status.user && S.status.user.name) || "you";

async function openPlay(view = "hub", opts) {
  PLAY.hidden = false;
  document.body.style.overflow = "hidden";
  if (!P.years.length) P.years = (await api("/api/years")).years;
  if (!P.range) {
    const open = P.years.filter((y) => wrapOpen(y.year));
    P.range = open.length ? "year:" + open[open.length - 1].year : "all";
  }
  if (location.hash !== "#play") history.replaceState(null, "", "#play");
  show(view, opts);
}
function closePlay() {
  Snd.crackleStop(); stopRace();
  stopStory();
  PLAY.hidden = true;
  document.body.style.overflow = "";
  history.replaceState(null, "", location.pathname);
}
function show(view, opts) {
  stopStory(); stopRace();
  P.view = view;
  $("#pBack").hidden = view === "hub";
  STAGE().scrollTop = 0;
  ({ hub: renderHub, rel: renderRel, single: renderSingle, ep: renderEP, otd: renderOTD, liner: renderLiner, battle: renderBattle, trivia: renderTrivia, disco: renderDisco, h2h: renderH2H, tm: renderTM, card: renderCard, duet: renderDuet, ug: renderUG, box: renderBox, mix: renderMix, race: renderRace })[view](opts);
}

/* ── hub ── */
const GAMES = [
  { id: "box", title: "Year in Review", sub: "Your whole year as a story you can watch, with a poster to share." },
  { id: "mix", title: "Make a Playlist", sub: "Turn an era, a month or your forgotten favourites into a Spotify playlist." },
  { id: "battle", title: "Artist Battler", sub: "Your top artists as cards. Build a deck, cast spells your listening unlocked, duel the crate." },
  { id: "trivia", title: "Artist Trivia", sub: "Guess who it is from the numbers your listening left behind. Fewer clues, more points." },
  { id: "race", title: "Chart Race", sub: "Your top artists climbing through the year. Save it as a video." },
  { id: "rel", title: "Singles, EPs & LPs", sub: "Each day pressed as a single, each week as an EP, each month as an LP, plus what you played on this day." },
  { id: "liner", title: "Period Recap", sub: "Your top songs and artists for the period, pressed to vinyl one track at a time." },
  { id: "disco", title: "Your Eras", sub: "Each phase of your listening history, shelved as an album." },
  { id: "h2h", title: "Head to Head", sub: "Two songs, one crossfader. Which got more of your ears?" },
  { id: "tm", title: "Time Machine", sub: "Drop the needle on the day you first heard it." },
  { id: "card", title: "Listener Card", sub: "Your collectible card: archetype, rarity, signature move." },
  { id: "ug", title: "How Mainstream Are You?", sub: "Your favourite artists measured against how many people listen to them." },
  { id: "duet", title: "Taste Match", sub: "Send a friend your code and see how closely your taste lines up." },
];
async function renderHub() {
  const mine = uniq((await api(`/api/top?kind=tracks&limit=40&${rangeQS(P.range)}`)).items.map(big));
  if (P.view !== "hub") return;
  const at = (i) => (mine.length > GAMES.length ? mine[i] : null);
  STAGE().innerHTML = `<div class="hub">
    <div class="p-kicker">encore · play</div>
    <h1>Put a <em>record</em> on.</h1>
    <p class="lede">Your listening history, turned into things to flip through, play and share. Pick the period to press, then pull a record from the crate.</p>
    ${rangeChips()}
    ${wrapOpen(new Date().getFullYear()) ? `<button class="wrap-ready" data-game="box"><b>Your ${new Date().getFullYear()} Wrapped is ready</b><span>The whole year, pressed. Tap to open it.</span></button>` : `<div class="crate-head"><b>Build-up to ${new Date().getFullYear()} Wrapped</b><span>Dec 31</span></div>${wrapLadder()}`}
    ${[["GAME", "Games", "You play these"], ["STORY", "Stories", "Press play and watch"], ["SHARE", "Send it on", "Made to pass around"]].map(([tag, head, note]) => `
    <div class="crate-head"><b>${head}</b><span>${note}</span></div>
    <div class="crate">${GAMES.map((g, i) => [g, i]).filter(([g]) => GAME_TAG[g.id] === tag).map(([g, i]) => `
      <button class="sleeve" data-game="${g.id}">
        <div class="sl">${vinylHTML(at(i), g.id)}${gameCover(g.id, g.id === "box" ? mine.slice(0, 4) : g.id === "h2h" || g.id === "battle" || g.id === "rel" ? mine.slice(i, i + 2).filter(Boolean) : [at(i)].filter(Boolean))}</div>
        <h3>${g.title}</h3><p>${g.sub}</p>
      </button>`).join("")}</div>`).join("")}
  </div>`;
  bindLadder(STAGE());
}

/* ── story engine ── */
let story = null;
function stopStory() { if (story) { clearTimeout(story.t); story = null; } Snd.crackleStop(); }
function runStory(scenes) {
  const root = STAGE();
  root.innerHTML = `<div class="story"><div class="grooves">${scenes.map(() => "<i></i>").join("")}</div>
    <div class="scene" id="scene"></div><div class="tap-hint">tap right to continue · tap left to go back</div></div>`;
  let i = 0;
  const go = (n) => {
    if (!story || n < 0 || n >= scenes.length) return;
    i = n;
    $$(".grooves i", root).forEach((el, k) => {
      el.className = k < i || (k === i && i === scenes.length - 1) ? "done" : k === i ? "cur" : "";
      el.style.animationDuration = (scenes[i].dur || 9000) + "ms";
    });
    const sc = $("#scene");
    sc.innerHTML = `<div class="scene-inner">${scenes[i].html}</div>`;
    scenes[i].after && scenes[i].after(sc);
    if (scenes[i].sound === "reveal") Snd.reveal(scenes[i].seed || i); else if (i > 0) Snd.tick();
    clearTimeout(story.t);
    if (i < scenes.length - 1) story.t = setTimeout(() => go(i + 1), scenes[i].dur || 9000);
  };
  story = { t: null, step: (d) => go(i + d) };
  $("#scene").addEventListener("click", (e) => {
    if (e.target.closest("button, a")) return;
    const r = e.currentTarget.getBoundingClientRect();
    go(e.clientX < r.left + r.width * 0.3 ? i - 1 : i + 1);
  });
  Snd.needle(); setTimeout(() => story && Snd.crackleStart(), 250);
  go(0);
}
function countUp(el, to, ms = 1600) {
  const t0 = performance.now();
  const f = (t) => { if (!el || !el.isConnected) return; const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(to * e); if (k < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}

function clockSVG(hours, accentSeed) {
  const mx = Math.max(1, ...hours), p = pal(accentSeed);
  const peak = hours.indexOf(Math.max(...hours));
  let s = `<svg viewBox="0 0 400 400" class="clock-vinyl"><circle cx="200" cy="200" r="118" fill="${mixHex(BG0, CREAM, .07)}"/>`;
  for (let k = 0; k < 9; k++) s += `<circle cx="200" cy="200" r="${54 + k * 7}" fill="none" stroke="${mixHex(BG0, CREAM, .14)}" stroke-width="1"/>`;
  s += `<circle cx="200" cy="200" r="40" fill="${p.a}"/><circle cx="200" cy="200" r="4" fill="${BG0}"/>`;
  hours.forEach((v, h) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2, r0 = 128, r1 = r0 + 6 + (v / mx) * 62;
    s += `<line x1="${200 + Math.cos(a) * r0}" y1="${200 + Math.sin(a) * r0}" x2="${200 + Math.cos(a) * r1}" y2="${200 + Math.sin(a) * r1}" stroke="${h === peak ? "var(--accent)" : CREAM}" stroke-opacity="${h === peak ? 1 : 0.35 + (v / mx) * 0.55}" stroke-width="7" stroke-linecap="round"><title>${hourLabel(h)}: ${fmtMin(v)} min</title></line>`;
  });
  [[0, "12a"], [6, "6a"], [12, "12p"], [18, "6p"]].forEach(([h, l]) => {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    s += `<text x="${200 + Math.cos(a) * 108}" y="${204 + Math.sin(a) * 108}" text-anchor="middle" font-size="11" fill="${CREAM}" opacity=".45" font-family="${SANS}">${l}</text>`;
  });
  return s + "</svg>";
}

function backSVG({ label, title, tracks, artists, hours, user }) {
  const p = pal(title);
  const row = (t, i, y) => `<text x="${i < 6 ? 44 : 316}" y="${y}" font-family="${SANS}" font-size="13.5" fill="${p.ink}"><tspan font-weight="700" fill-opacity=".45">${String(i + 1).padStart(2, "0")}</tspan>  ${esc(trunc(t.track_name, 23))}</text>
    <text x="${i < 6 ? 284 : 556}" y="${y}" text-anchor="end" font-family="Menlo, monospace" font-size="12" fill="${p.ink}" fill-opacity=".6">×${t.plays}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
    <rect width="600" height="600" fill="${CREAM}"/>
    <rect x="16" y="16" width="568" height="568" fill="none" stroke="${p.ink}" stroke-opacity=".15"/>
    <text x="44" y="70" font-family="${SERIF}" font-size="30" font-style="italic" fill="${p.ink}">${esc(trunc(title, 34))}</text>
    <text x="44" y="96" font-family="${SANS}" font-size="12" letter-spacing="3" font-weight="700" fill="${p.ink}" fill-opacity=".55">${esc(label.toUpperCase())} · A RECORD BY ${esc(trunc(user, 24).toUpperCase())}</text>
    <line x1="44" x2="556" y1="122" y2="122" stroke="${p.ink}" stroke-opacity=".2"/>
    <text x="44" y="156" font-family="${SANS}" font-size="12" letter-spacing="4" font-weight="800" fill="${p.a}">SIDE A</text>
    ${tracks.length > 6 ? `<text x="316" y="156" font-family="${SANS}" font-size="12" letter-spacing="4" font-weight="800" fill="${p.a}">SIDE B</text>` : ""}
    ${tracks.slice(0, 12).map((t, i) => row(t, i, 188 + (i % 6) * 34)).join("")}
    <line x1="44" x2="556" y1="410" y2="410" stroke="${p.ink}" stroke-opacity=".2"/>
    <text font-family="${SERIF}" font-size="15" fill="${p.ink}" fill-opacity=".8">
      ${wrap("Featuring " + artists.slice(0, 5).map((a) => a.artist_name).join(", "), 64).map((l, i) => `<tspan x="44" y="${442 + i * 22}">${esc(l)}</tspan>`).join("")}
    </text>
    <text x="44" y="540" font-family="${SANS}" font-size="12" letter-spacing="2" fill="${p.ink}" fill-opacity=".55">TOTAL RUNTIME ${fmt(hours)} HOURS · ×N = TIMES PLAYED</text>
    <text x="556" y="556" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="20" fill="${p.ink}">encore</text>
    <circle cx="534" cy="70" r="22" fill="none" stroke="${p.ink}" stroke-opacity=".3"/><circle cx="534" cy="70" r="7" fill="${p.a}"/>
  </svg>`;
}

/* ── Liner Notes ── */
const ROLES = ["lead vocals", "harmonies", "rhythm section", "strings & keys", "special thanks"];
async function renderLiner(opts = {}) {
  const range = opts.range || P.range, label = rangeLabel(opts.range ? { label: opts.label } : range), rq = rangeQS(range);
  STAGE().innerHTML = loading("Pressing your record…");
  const [ov, tt, ta, ins, clock] = await settle(() => Promise.all([
    api(`/api/overview?${rq}`), api(`/api/top?kind=tracks&limit=12&${rq}`), api(`/api/top?kind=artists&limit=6&${rq}`),
    api(`/api/insights?${rq}`), api(`/api/clock?${rq}`),
  ]), (d) => d[1].items.slice(0, 6));
  const c = ov.current, t1 = tt.items[0], a1 = ta.items[0];
  if (!t1) { STAGE().innerHTML = `<div class="p-empty">No listening in this period yet. Pick another one in the crate.</div>`; return; }
  const t1d = await api(t1.track_id ? `/api/track?id=${encodeURIComponent(t1.track_id)}` : `/api/track?name=${encodeURIComponent(t1.track_name)}&artist=${encodeURIComponent(t1.artist_name)}`);
  const hours = c.ms / 3.6e6, lps = Math.max(1, Math.round((c.ms / 60000) / 45));
  const hoursByHour = Array.from({ length: 24 }, (_, h) => clock.grid.reduce((s, row) => s + row[h], 0));
  const byDay = clock.grid.map((row) => row.reduce((a, b) => a + b, 0));
  // every day / hour within a minute of the top counts as tied for it (indexOf alone silently kept the first one)
  const tops = (a) => { const m = Math.max(...a); return a.map((v, i) => [v, i]).filter(([v]) => v > 0 && v >= m - 60000).map(([, i]) => i).slice(0, 3); };
  const say = (ix, f) => { const l = ix.map(f); return l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l[l.length - 1] : l[0]; };
  const peakDs = tops(byDay), peakHs = tops(hoursByHour);
  const peakD = peakDs[0];
  const tieNote = (d, h) => {
    const n = Math.max(d, h), word = { 2: ["two", "both"], 3: ["three", "all three"] }[n];
    if (n < 2) return "That's when most of this record was made.";
    if (d > 1 && h > 1) return `The days tied and the hours tied, so ${d === 2 && h === 2 ? "all four" : "every one"} count.`;
    return `Those ${word[0]} ${d > 1 ? "days" : "hours"} tied for the most, so ${word[1]} count.`;
  };
  const seed = "liner" + JSON.stringify(range);
  const titles = [`“${trunc(t1.track_name, 22)}” and Other Songs`, `${fmt(hours)} Hours with ${trunc(a1.artist_name, 18)}`,
                  `Music for ${DAYFULL[peakD].slice(0, -1)} Nights`, `The ${label} Sessions`, `Songs I Couldn't Skip`];
  const title = titles[Math.floor(rng(seed)() * titles.length)];
  const cover = coverSVG(seed, { title, subtitle: label, data: hoursByHour, imgs: tt.items.map(big) });
  const back = backSVG({ label, title, tracks: tt.items, artists: ta.items, hours, user: userName() });
  downloads.front = [cover, 1200, 1200, `encore-${label}-front.png`.replace(/\s+/g, "-")];
  downloads.back = [back, 1200, 1200, `encore-${label}-back.png`.replace(/\s+/g, "-")];
  const showPrev = typeof range === "string" && range !== "all" && !range.startsWith("year:") && !range.startsWith("wrapped:") && ov.previous.ms;
  const pct = showPrev ? Math.round(((c.ms - ov.previous.ms) / ov.previous.ms) * 100) : null;
  const perLp = lps > 120 ? Math.ceil(lps / 120) : 1;
  const obs = ins.obsessions.find((o) => (o.track_id && o.track_id === t1.track_id) || o.track_name === t1.track_name);
  const plats = ins.platforms, platTot = plats.reduce((a, b) => a + b.ms, 0);

  const scenes = [
    { dur: 3000, html: `<div class="pressing">${vinylHTML(t1.image_lg || t1.image, seed, "spin")}<div class="p-kicker">Pressing your ${esc(label)} record</div></div>` },
    { sound: "reveal", seed, html: `<div class="cover-reveal"><div class="sl">${vinylHTML(t1.image_lg || t1.image, seed, "spin")}${cover}</div>
        <div><div class="p-kicker">${esc(label)} · a record by ${esc(userName())}</div><h2 class="big">${esc(title)}</h2>
        <div class="say">${fmt(c.streams)} streams across ${fmt(c.tracks)} songs and ${fmt(c.artists)} artists. Let's play it from the top.</div></div></div>` },
    { html: `<div class="p-kicker">Total runtime</div><div class="counter"><span id="cnt">0</span><small>minutes</small></div>
        <div class="say" style="margin-top:14px">That's <b>${fmt(hours)} hours</b>, or <b>${fmt(lps)} vinyl LPs</b> played back to back${pct != null ? `, <b>${pct >= 0 ? pct + "% more" : -pct + "% less"}</b> than the period before` : ""}.</div>
        <div class="lp-row">${Array.from({ length: Math.min(120, Math.ceil(lps / perLp)) }, (_, k) => `<i style="animation-delay:${k * 12}ms"></i>`).join("")}</div>
        ${perLp > 1 ? `<div class="say" style="font-size:13px;margin-top:8px;opacity:.6">each record = ${perLp} LPs</div>` : ""}`,
      after: (sc) => countUp($("#cnt", sc), c.ms / 60000) },
    { html: `<div class="track-one">${vinylHTML(t1.image_lg || t1.image, t1.track_name, "spin")}
        <div><div class="p-kicker">Side A · Track 1</div><h2 class="big">${esc(t1.track_name)}</h2>
        <div class="say">by <b>${esc(t1.artist_name)}</b>. You played it <b>${fmt(t1.plays)} times</b>, ${fmtHours(t1.ms)} of one song.
        ${t1d.first_ts && t1d.first_sure ? `You first heard it on <b>${dateFmt(t1d.first_ts, { month: "long", day: "numeric", year: "numeric" })}</b>.` : ""}
        ${obs && obs.peak > 4 ? ` In one week alone it got <b>${obs.peak} plays</b>.` : ""}</div></div></div>` },
    { html: `<div class="p-kicker">Featuring</div><div class="credits" style="margin-top:18px">${ta.items.slice(0, 5).map((a, i) => `
        <div class="credit" style="animation-delay:${i * 180}ms"><span>${esc(a.artist_name)}</span><span class="dots"></span><span class="role">${ROLES[i]}</span><small>${fmt(a.plays)} streams</small></div>`).join("")}</div>` },
    { html: `<div class="two"><div>${clockSVG(hoursByHour, seed)}</div><div><div class="p-kicker">Recorded at</div>
        <h2 class="big" style="font-size:clamp(34px,4.6vw,64px)">${say(peakDs, (d) => DAYFULL[d])}, around <em>${say(peakHs, hourLabel)}</em></h2>
        <div class="say">${tieNote(peakDs.length, peakHs.length)}</div>
        ${plats.length ? `<div class="studios">${plats.slice(0, 4).map((p) => `<div class="studio"><span>${esc(p.name)}</span><span class="b"><i style="width:${(p.ms / plats[0].ms) * 100}%"></i></span><span>${Math.round((p.ms / platTot) * 100)}%</span></div>`).join("")}</div>` : ""}
        </div></div>` },
  ];
  if (ins.discoveries.length) scenes.push({ html: `<div class="p-kicker">New signings</div>
      <h2 class="big">You signed <em>${ins.discoveries.length}${ins.discoveries.length >= 8 ? "+" : ""}</em> new artist${ins.discoveries.length > 1 ? "s" : ""}.</h2>
      <div class="say">Heard for the very first time in this period, and they stuck around.</div>
      <div class="signings">${ins.discoveries.slice(0, 6).map((a, i) => `<div class="signing" style="animation-delay:${i * 120}ms">${art(a.image, a.artist_name, "round")}<b>${esc(a.artist_name)}</b><span>signed ${dateFmt(a.first_ts, { month: "short", day: "numeric" })} · ${fmt(a.plays)} plays</span></div>`).join("")}</div>` });
  const hid = ins.forgotten[0];
  if (hid) scenes.push({ html: `<div class="hidden-track"><div class="p-kicker">Hidden track</div><h2 class="big">Every good record has one.</h2>
      ${art(hid.image, hid.track_name)}
      <div class="say"><b>${esc(hid.track_name)}</b> by ${esc(hid.artist_name)}. You played it <b>${fmt(hid.plays)} times</b>, then it went quiet after ${MONTH(hid.last_ts)}. Maybe tonight's the night.</div></div>` });
  scenes.push({ html: `<div class="backcover"><div>${cover}</div><div>${back}</div></div>
      <div class="p-actions">${dlButton("front", "Front cover")}${dlButton("back", "Back cover")}
      <button class="p-cta" data-replay>↺ Play it again</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div>` });
  scenes[scenes.length - 1].after = (sc) => { const b = $("[data-replay]", sc); b.onclick = () => renderLiner(opts); };
  runStory(scenes);
}

/* ── Discography ── */
async function renderDisco() {
  STAGE().innerHTML = loading("Shelving your eras…");
  const { eras } = await settle(() => api("/api/play/eras"), (d) => d.eras.map((e) => e.anthem));
  if (!eras.length) { STAGE().innerHTML = `<div class="p-empty">Not enough history for eras yet. Your export will fill this shelf.</div>`; return; }
  const total = eras.reduce((s, e) => s + (e.to - e.from), 0);
  const yrs = (e) => { const a = MONTH(e.from), b = MONTH(e.to - 1); return a === b ? a : `${a} – ${b}`; };
  STAGE().innerHTML = `<div class="disco">
    <div class="p-kicker">Your Eras</div><h1>${eras.length} eras of you</h1>
    <p class="say" style="color:rgba(${CRGB},.6);margin:0">Each record is a stretch of time defined by the artist you leaned on hardest compared with your usual mix.</p>
    <div class="shelf" id="shelf">${eras.map((e, i) => `
      <button class="sleeve" data-era="${i}"><div class="sl">${vinylHTML(e.anthem && e.anthem.image, e.artist)}${coverSVG("era" + e.artist + e.from, { title: e.title, imgs: [big(e.anthem)], subtitle: new Date(e.from * 1000).getFullYear() + " · " + e.season })}</div>
      <div class="yr">${yrs(e)}</div><h3>${esc(e.title)}</h3></button>`).join("")}</div>
    <div class="ribbon">${eras.map((e, i) => `<div data-era="${i}" title="${esc(e.title)}" style="flex:${e.to - e.from};background:${pal("era" + e.artist + e.from).a}"></div>`).join("")}</div>
    <div id="eraDetail"></div></div>`;
  const pick = (i) => {
    const e = eras[i];
    $$("[data-era]").forEach((el) => el.classList.toggle("on", +el.dataset.era === i));
    $("#eraDetail").innerHTML = `<div class="era-detail"><div>
      <div class="p-kicker">${yrs(e)} · ${Math.round(((e.to - e.from) / total) * 100)}% of your history</div><h2>${esc(e.title)}</h2>
      <div class="say">You played <b>${esc(e.artist)}</b> ${fmt(e.lead_plays)} times${e.lift >= 1.5 ? `, <b>${e.lift >= 10 ? fmt(e.lift) : e.lift.toFixed(1)}×</b> your usual amount` : `, ${Math.round(e.share * 100)}% of everything`}.${e.anthem ? ` The anthem: <b>${esc(e.anthem.track_name)}</b>.` : ""}</div>
      <div class="era-stats"><div><b>${fmt(e.plays)}</b><span>streams</span></div><div><b>${fmt(e.ms / 3.6e6)}</b><span>hours</span></div><div><b>${e.artists.length}</b><span>main artists</span></div></div>
      <div class="say" style="font-size:14px">Also on this record: ${e.artists.filter((a) => a.artist_name !== e.artist).map((a) => esc(a.artist_name)).join(", ") || "nobody else"}.</div>
      <div class="p-actions"><button class="p-cta" data-press="${i}">▶ Play this era as a recap</button></div>
    </div><div><div class="p-kicker" style="margin-bottom:8px">Defining tracks</div>${e.tracks.map((t, k) => `
      <div class="p-row"><span class="n">${k + 1}</span>${art(t.image, t.track_name)}<div style="min-width:0;text-align:left"><div class="t1">${esc(t.track_name)}</div><div class="t2">${esc(t.artist_name)}</div></div><span class="t2">${fmt(t.plays)}</span></div>`).join("")}
    </div></div>`;
    $("[data-press]").onclick = () => show("liner", { range: { from: e.from, to: e.to }, label: e.title });
  };
  STAGE().onclick = null;
  $$("[data-era]").forEach((el) => (el.onclick = () => pick(+el.dataset.era)));
  pick(eras.length - 1);
  $("#shelf").scrollLeft = 1e6;
}

/* ── Head to Head ── */
const WIN = ["Your ears don't lie.", "Called it.", "You know yourself.", "Certified.", "Correct, and smug about it."];
const MISS = ["Plot twist.", "Your ears lied to you.", "The data begs to differ.", "Not this time."];
let H = null;
async function renderH2H() {
  STAGE().innerHTML = loading("Cueing up both decks…");
  const [tr, ar] = await Promise.all([api("/api/top?kind=tracks&limit=150&range=all"), api("/api/top?kind=artists&limit=60&range=all")]);
  H = { tracks: tr.items.filter((t) => t.plays > 0), artists: ar.items.filter((a) => a.plays > 1), streak: 0, lives: 3, right: 0, total: 0,
        best: +localStorage.getItem("h2hBest") || 0, locked: false };
  h2hRound();
}
function h2hRound() {
  const kind = H.artists.length > 4 && Math.random() < 0.35 ? "artist" : "track";
  const pool = kind === "artist" ? H.artists : H.tracks;
  const maxRatio = Math.max(1.12, 4 - H.streak * 0.3);
  let a, b, tries = 0;
  do {
    a = pool[Math.floor(Math.random() * pool.length)];
    const cands = pool.filter((x) => x !== a && x.plays !== a.plays && Math.max(x.plays, a.plays) / Math.min(x.plays, a.plays) <= maxRatio);
    b = cands[Math.floor(Math.random() * cands.length)];
  } while (!b && ++tries < 40);
  if (!b) b = pool.find((x) => x !== a && x.plays !== a.plays);
  H.pair = Math.random() < 0.5 ? [a, b] : [b, a];
  H.kind = kind;
  H.locked = false;
  const card = (x, i) => `<div class="duel" data-pick="${i}"><span class="kind">${kind}</span>
      ${kind === "artist" ? art(x.image, x.artist_name, "round") : art(x.image_lg || x.image, x.track_name)}
      <h3>${esc(kind === "artist" ? x.artist_name : x.track_name)}</h3><p>${kind === "artist" ? fmt(x.tracks) + " songs played" : esc(x.artist_name)}</p>
      <div class="reveal"><b data-n="${i}">?</b><div class="meter"><i data-m="${i}"></i></div></div></div>`;
  STAGE().innerHTML = `<div class="game"><div class="p-kicker">Head to Head</div><h1>Which got more of your ears?</h1>
    <p class="sub2">All-time streams. Click a side or use ← →.</p>
    <div class="scorebar"><div><b>${H.streak}</b>streak</div><div class="lives">${[0, 1, 2].map((k) => `<i class="${k >= H.lives ? "lost" : ""}"></i>`).join("")}</div><div><b>${H.best}</b>best</div></div>
    <div class="h2h" id="h2h">${card(H.pair[0], 0)}${card(H.pair[1], 1)}</div>
    <div class="fader"><div class="rail"></div><div class="knob" id="knob"></div></div><div class="fader-labels"><span>deck A</span><span>deck B</span></div>
    <div class="verdict" id="verdict"></div></div>`;
  $$("[data-pick]").forEach((el) => (el.onclick = () => h2hPick(+el.dataset.pick)));
}
async function h2hPick(i) {
  if (H.locked) return;
  H.locked = true;
  $("#h2h").classList.add("locked");
  $("#knob").style.left = i === 0 ? "0px" : "calc(100% - 44px)";
  const [x, y] = H.pair, mx = Math.max(x.plays, y.plays), winner = x.plays > y.plays ? 0 : 1, ok = i === winner;
  H.pair.forEach((p, k) => { countUp($(`[data-n="${k}"]`), p.plays, 900); setTimeout(() => ($(`[data-m="${k}"]`).style.width = (p.plays / mx) * 100 + "%"), 30); });
  $$(".duel").forEach((el, k) => el.classList.add(k === winner ? "win" : "lose"));
  H.total++;
  ok ? Snd.win() : Snd.miss();
  if (ok) { H.streak++; H.right++; if (H.streak > H.best) { H.best = H.streak; localStorage.setItem("h2hBest", H.best); } }
  else H.lives--;
  const pool = ok ? WIN : MISS;
  $("#verdict").textContent = pool[Math.floor(Math.random() * pool.length)] + (ok ? "" : ` ${fmt(Math.max(x.plays, y.plays))} vs ${fmt(Math.min(x.plays, y.plays))}.`);
  await sleep(1900);
  if (P.view !== "h2h") return;
  if (H.lives <= 0) return h2hOver();
  h2hRound();
}
function h2hOver() {
  STAGE().scrollTop = 0;
  STAGE().innerHTML = `<div class="game" style="padding-top:8vh"><div class="p-kicker">Side over</div>
    <h1 style="font-size:clamp(48px,7vw,96px)">Streak of ${H.streak > 0 ? H.streak : H.right}.</h1>
    <p class="sub2" style="font-size:18px">You knew your own taste <b>${Math.round((H.right / H.total) * 100)}%</b> of the time across ${H.total} rounds. Best ever: <b>${H.best}</b>.</p>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" data-game="h2h">↺ Flip it over, play again</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`;
}

/* ── Time Machine ── */
let T = null;
async function renderTM() {
  STAGE().innerHTML = loading("Warming up the time machine…");
  const [f, tl] = await Promise.all([api("/api/play/firsts?n=5"), api("/api/timeline?range=all&bucket=month")]);
  if (!f.rounds.length) { STAGE().innerHTML = `<div class="p-empty">Not enough history yet. Your export will unlock this.</div>`; return; }
  T = { rounds: f.rounds, min: f.min_ts, max: f.max_ts, tl: tl.points, i: 0, score: 0, results: [] };
  tmRound();
}
function tmRound() {
  const r = T.rounds[T.i];
  T.guess = (T.min + T.max) / 2;
  T.locked = false;
  STAGE().innerHTML = `<div class="game"><div class="p-kicker">Time Machine · round ${T.i + 1} of ${T.rounds.length}</div>
    <h1>When did you first hear it?</h1><p class="sub2">Drag the needle across your listening history, then lock it in.</p>
    <div class="tm-song">${art(r.image_lg || r.image, r.track_name)}<div><h3>${esc(r.track_name)}</h3><p>${esc(r.artist_name)} · ${fmt(r.plays)} plays since</p></div></div>
    <div class="scrub" id="scrub"></div>
    <div class="tm-context" id="tmctx"></div>
    <div class="p-actions" style="justify-content:center" id="tmact"><button class="p-cta" id="lock">Drop the needle</button></div>
    <div class="scorebar" style="margin-top:20px"><div><b id="tmscore">${fmt(T.score)}</b>points</div></div></div>`;
  STAGE().scrollTop = 0;
  tmDraw();
  const sc = $("#scrub");
  const setFromEvent = (e) => {
    if (T.locked) return;
    const rc = sc.getBoundingClientRect(), k = Math.max(0, Math.min(1, (e.clientX - rc.left - 12) / (rc.width - 24)));
    T.guess = T.min + k * (T.max - T.min);
    tmDraw();
  };
  sc.addEventListener("pointerdown", (e) => { sc.setPointerCapture(e.pointerId); setFromEvent(e); });
  sc.addEventListener("pointermove", (e) => { if (e.buttons) setFromEvent(e); });
  $("#lock").onclick = tmLock;
}
function tmDraw() {
  const sc = $("#scrub"), W = sc.clientWidth || 900, Hh = sc.clientHeight || 230, pad = 12, top = 34, base = Hh - 30;
  const x = (ts) => pad + ((ts - T.min) / (T.max - T.min)) * (W - pad * 2);
  const pts = T.tl, mx = Math.max(1, ...pts.map((p) => p.ms));
  const px = (i) => pad + (pts.length < 2 ? 0 : (i / (pts.length - 1)) * (W - pad * 2));
  const line = pts.map((p, i) => `${i ? "L" : "M"}${px(i)},${base - (p.ms / mx) * (base - top)}`).join("");
  const yrs = [];
  for (let y = new Date(T.min * 1000).getFullYear() + 1; y <= new Date(T.max * 1000).getFullYear(); y++) yrs.push(y);
  const r = T.rounds[T.i], gx = x(T.guess), tx = x(r.first_ts);
  sc.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}">
    <path d="${line}L${px(pts.length - 1)},${base}L${pad},${base}Z" fill="rgba(${CRGB},.08)"/>
    <path d="${line}" fill="none" stroke="rgba(${CRGB},.35)" stroke-width="1.5"/>
    <line x1="${pad}" x2="${W - pad}" y1="${base}" y2="${base}" stroke="rgba(${CRGB},.2)"/>
    ${yrs.map((y) => { const xx = x(new Date(y, 0, 1) / 1000); return `<line x1="${xx}" x2="${xx}" y1="${base}" y2="${base + 6}" stroke="rgba(${CRGB},.3)"/><text x="${xx}" y="${base + 20}" text-anchor="middle" font-size="11" fill="rgba(${CRGB},.45)">${y}</text>`; }).join("")}
    ${T.locked ? `<rect x="${Math.min(gx, tx)}" y="${top}" width="${Math.abs(gx - tx)}" height="${base - top}" fill="var(--accent)" fill-opacity=".14"/>
      <line x1="${tx}" x2="${tx}" y1="${top - 4}" y2="${base}" stroke="var(--good)" stroke-width="2.5"/>` : ""}
    <line x1="${gx}" x2="${gx}" y1="${top - 4}" y2="${base}" stroke="var(--cream)" stroke-width="2.5"/>
    <circle cx="${gx}" cy="${base}" r="9" fill="var(--cream)" stroke="${BG0}" stroke-width="3"/>
  </svg>
  <div class="when-label" style="left:${gx}px">${MONTH(T.guess)}</div>
  ${T.locked ? `<div class="when-label truth" style="left:${tx}px">${dateFmt(r.first_ts, { month: "short", day: "numeric", year: "numeric" })}</div>` : ""}`;
}
function tmLock() {
  if (T.locked) return;
  T.locked = true;
  const r = T.rounds[T.i], days = Math.abs(T.guess - r.first_ts) / 86400;
  const spanDays = (T.max - T.min) / 86400;
  const pts = Math.round(1000 * Math.exp(-days / Math.max(30, spanDays * 0.15)));
  T.score += pts;
  Snd.chime(pts / 1000);
  T.results.push({ r, days, pts });
  tmDraw();
  countUp($("#tmscore"), T.score, 700);
  const d = new Date(r.first_ts * 1000);
  const off = days < 1.5 ? "Same day. Unreal." : days < 45 ? `${Math.round(days)} days off.` : days < 500 ? `${(days / 30.4).toFixed(1)} months off.` : `${(days / 365).toFixed(1)} years off.`;
  $("#tmctx").innerHTML = `<div class="points">+${fmt(pts)}</div><div>${off} You first heard it on <b>${d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</b> at <b>${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</b>${r.before ? `, right after <b>${esc(r.before.track_name)}</b> by ${esc(r.before.artist_name)}` : ""}.</div>`;
  const last = T.i === T.rounds.length - 1;
  $("#tmact").innerHTML = `<button class="p-cta" id="tmnext">${last ? "See your score" : "Next song →"}</button>`;
  $("#tmnext").onclick = () => { if (last) tmOver(); else { T.i++; tmRound(); } };
}
function tmOver() {
  STAGE().scrollTop = 0;
  const max = T.rounds.length * 1000, k = T.score / max;
  const rank = k > 0.85 ? "Human scrobbler" : k > 0.6 ? "Sharp memory" : k > 0.35 ? "Rough idea" : "Living in the moment";
  const best = +localStorage.getItem("tmBest") || 0;
  if (T.score > best) localStorage.setItem("tmBest", T.score);
  STAGE().innerHTML = `<div class="game" style="padding-top:5vh"><div class="p-kicker">Time Machine · final score</div>
    <h1 style="font-size:clamp(56px,8vw,110px)">${fmt(T.score)}<span style="font-size:.35em;opacity:.5"> / ${fmt(max)}</span></h1>
    <p class="sub2" style="font-size:20px;font-family:var(--serif);font-style:italic">${rank}${T.score > best ? " · new best" : best ? ` · best ${fmt(best)}` : ""}</p>
    <div style="max-width:620px;margin:0 auto 24px;text-align:left">${T.results.map((x, i) => `
      <div class="p-row"><span class="n">${i + 1}</span>${art(x.r.image, x.r.track_name)}<div style="min-width:0"><div class="t1">${esc(x.r.track_name)}</div><div class="t2">first heard ${dateFmt(x.r.first_ts)} · ${x.days < 45 ? Math.round(x.days) + " days" : (x.days / 30.4).toFixed(1) + " months"} off</div></div><b>+${fmt(x.pts)}</b></div>`).join("")}</div>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" data-game="tm">↺ New songs</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`;
}

/* ── Listener Card ── */
const AXES = [["night", "Night owl"], ["loyal", "Loyalty"], ["explore", "Exploration"], ["repeat", "Repeat"], ["patient", "Patience"], ["weekend", "Weekends"]];
function smoothPath(pts) {
  const n = pts.length;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  return d + "Z";
}
function cardSVG(p, label) {
  const seed = p.name + label, c = pal(seed), cx = 375, cy = 480, R = 150;
  const num = String(hashHue(seed + "n") * 27 % 9999).padStart(4, "0");
  const rar = { Common: "#9aa0a6", Uncommon: "#4fd18b", Rare: "#59a8ff", Epic: "#c77dff", Legendary: "#ffb636" }[p.rarity];
  const ang = (i) => (i / AXES.length) * Math.PI * 2 - Math.PI / 2;
  const blob = AXES.map(([k], i) => { const v = p.axes[k] == null ? 0.3 : Math.max(0.1, p.axes[k]); return [cx + Math.cos(ang(i)) * R * v, cy + Math.sin(ang(i)) * R * v]; });
  const ring = (f) => AXES.map((_, i) => `${cx + Math.cos(ang(i)) * R * f},${cy + Math.sin(ang(i)) * R * f}`).join(" ");
  const nameLines = wrap(p.name, 15);
  const stat = (x, lab, val) => `<g transform="translate(${x},752)"><rect width="150" height="78" rx="14" fill="#fff" fill-opacity=".06"/>
      <text x="16" y="30" font-family="${SANS}" font-size="12" letter-spacing="1.5" fill="${c.cream}" fill-opacity=".55">${lab}</text>
      <text x="16" y="62" font-family="${SERIF}" font-size="28" fill="${c.cream}">${esc(val)}</text></g>`;
  const obs = p.obsession ? `“${trunc(p.obsession.track_name, 24)}” ×${p.obsession.n} in one week` : "—";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="750" height="1050" viewBox="0 0 750 1050">
    <defs>
      <linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.b}"/><stop offset=".6" stop-color="${c.d}"/><stop offset="1" stop-color="${BG0}"/></linearGradient>
      <linearGradient id="holo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8ad8"/><stop offset=".25" stop-color="#ffd76e"/><stop offset=".5" stop-color="#7cf0ff"/><stop offset=".75" stop-color="#b28bff"/><stop offset="1" stop-color="#ff8ad8"/></linearGradient>
      <radialGradient id="glow" cx=".5" cy=".46" r=".45"><stop offset="0" stop-color="${c.a}" stop-opacity=".35"/><stop offset="1" stop-color="${c.a}" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="750" height="1050" rx="40" fill="url(#holo)"/>
    <rect x="14" y="14" width="722" height="1022" rx="30" fill="url(#cbg)"/>
    <rect x="14" y="14" width="722" height="1022" rx="30" fill="url(#glow)"/>
    <text x="54" y="78" font-family="${SANS}" font-size="13" font-weight="700" letter-spacing="3.5" fill="${c.cream}" fill-opacity=".6">LISTENER CARD · ${esc(label.toUpperCase())}</text>
    <rect x="${696 - (p.rarity.length * 11 + 34)}" y="54" width="${p.rarity.length * 11 + 34}" height="34" rx="17" fill="${rar}" fill-opacity=".18" stroke="${rar}"/>
    <text x="${696 - (p.rarity.length * 11 + 34) / 2}" y="77" text-anchor="middle" font-family="${SANS}" font-size="13" font-weight="800" letter-spacing="2" fill="${rar}">${p.rarity.toUpperCase()}</text>
    <text font-family="${SERIF}" font-size="62" letter-spacing="-2" fill="${c.cream}">${nameLines.map((l, i) => `<tspan x="54" y="${158 + i * 64}">${esc(l)}</tspan>`).join("")}</text>
    <text x="54" y="${158 + nameLines.length * 64 - 14}" font-family="${SERIF}" font-style="italic" font-size="22" fill="${c.cream}" fill-opacity=".7">${esc(p.blurb)}</text>
    ${[0.33, 0.66, 1].map((f) => `<polygon points="${ring(f)}" fill="none" stroke="${c.cream}" stroke-opacity="${f === 1 ? 0.25 : 0.12}"/>`).join("")}
    ${AXES.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${cx + Math.cos(ang(i)) * R}" y2="${cy + Math.sin(ang(i)) * R}" stroke="${c.cream}" stroke-opacity=".12"/>`).join("")}
    <path d="${smoothPath(blob)}" fill="${c.a}" fill-opacity=".55" stroke="${c.cream}" stroke-width="2.5"/>
    ${AXES.map(([k, lab], i) => { const lx = cx + Math.cos(ang(i)) * (R + 34), ly = cy + Math.sin(ang(i)) * (R + 34) + 5; return `<text x="${lx}" y="${ly}" text-anchor="middle" font-family="${SANS}" font-size="14" font-weight="${k === p.primary ? 800 : 500}" fill="${k === p.primary ? c.a : c.cream}" fill-opacity="${k === p.primary ? 1 : 0.65}">${lab}${p.axes[k] == null ? "?" : ""}</text>`; }).join("")}
    ${stat(54, "RUNTIME", fmt(p.hours) + " h")}${stat(220, "STREAMS", fmt(p.plays))}${stat(386, "ARTISTS", fmt(p.artists))}${stat(552, "PEAK HOUR", p.peak_hour == null ? "—" : hourLabel(p.peak_hour))}
    <text x="54" y="882" font-family="${SANS}" font-size="12" letter-spacing="2" fill="${c.cream}" fill-opacity=".5">SIGNATURE ARTIST</text>
    <text x="54" y="910" font-family="${SERIF}" font-size="24" fill="${c.cream}">${esc(trunc(p.top_artist || "—", 30))}</text>
    ${p.move ? `<image href="${esc(p.move)}" x="586" y="866" width="110" height="110" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <text x="54" y="950" font-family="${SANS}" font-size="12" letter-spacing="2" fill="${c.cream}" fill-opacity=".5">SIGNATURE MOVE</text>
    <text x="54" y="978" font-family="${SERIF}" font-size="24" fill="${c.cream}">${esc(obs)}</text>
    <text x="696" y="1006" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="22" fill="${c.cream}" fill-opacity=".8">encore</text>
    <text x="54" y="1006" font-family="Menlo, monospace" font-size="13" fill="${c.cream}" fill-opacity=".45">No. ${num} · ${esc(trunc(userName(), 22))}</text>
  </svg>`;
}
async function renderCard() {
  STAGE().innerHTML = loading("Printing your card…");
  const p = await api(`/api/play/profile?${rangeQS(P.range)}`);
  if (p.empty) { STAGE().innerHTML = `<div class="p-empty">No listening in this period. ${rangeChips()}</div>`; return; }
  const label = rangeLabel(P.range);
  if (p.obsession) { const q = new URLSearchParams({ name: p.obsession.track_name, artist: p.obsession.artist_name }); p.move = big(await settle(() => api("/api/track?" + q), (d) => [d])); }
  const svg = cardSVG(p, label);
  setTimeout(() => Snd.reveal(p.name), 150);
  downloads.card = [svg, 1500, 2100, `encore-listener-card-${label}.png`.replace(/\s+/g, "-")];
  const rows = AXES.filter(([k]) => p.axes[k] != null).sort((a, b) => p.axes[b[0]] - p.axes[a[0]]);
  STAGE().innerHTML = `<div class="lc-wrap"><div class="lc" id="lc">${svg}<div class="holo"></div><div class="glare"></div></div>
    <div class="lc-info"><div class="p-kicker">Your listener card · ${esc(label)}</div><h1>${esc(p.name)}</h1>
      <div class="say" style="color:rgba(${CRGB},.7);font-size:17px">${esc(p.blurb)} Rarity is based on hours listened: <b>${p.rarity}</b> at ${fmt(p.hours)} h.</div>
      <div class="axes-list">${rows.map(([k, lab], i) => `<div class="axis-row ${i === 0 ? "lead" : ""}"><span>${lab}</span><span class="b"><i style="width:${p.axes[k] * 100}%"></i></span><span>${Math.round(p.axes[k] * 100)}</span></div>`).join("")}
      ${p.axes.patient == null ? `<div class="say" style="font-size:12.5px;opacity:.55">Patience unlocks with Spotify's Extended streaming history (it has skip data).</div>` : ""}</div>
      ${rangeChips()}
      <div class="p-actions">${dlButton("card", "Save card")}<button class="p-cta ghost" data-game="hub">Back to the crate</button></div>
    </div></div>`;
  const lc = $("#lc");
  lc.addEventListener("pointermove", (e) => {
    const r = lc.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    lc.style.transform = `perspective(900px) rotateY(${(x - 0.5) * 18}deg) rotateX(${(0.5 - y) * 18}deg)`;
    lc.style.setProperty("--hx", x * 100 + "%"); lc.style.setProperty("--hy", y * 100 + "%");
    lc.style.setProperty("--gx", x * 100 + "%"); lc.style.setProperty("--gy", y * 100 + "%");
  });
  lc.addEventListener("pointerleave", () => (lc.style.transform = ""));
}

/* ── New Releases: daily Singles, weekly EPs, monthly LPs, On this day ── */
const dayName = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { weekday: "long" });
const clockTime = (ts) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const durText = (secs) => { const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60); return h ? `${h}h ${m}m` : `${m} min`; };
const shiftDate = (iso, kind, n) => { const d = new Date(iso + "T00:00:00"); if (kind === "month") d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + n * (kind === "week" ? 7 : 1)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const pctVs = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);

/* 7-inch single sleeve: paper sleeve with a die-cut hole showing the record label */
function singleSVG(seed, { date = "", a = "", b = "", artist = "", img = null, size = 600, cls = "cover" } = {}) {
  const p = pal(seed), r = rng(seed);
  const paper = [CREAM, mixHex(CREAM, BG0, .06), mixHex(CREAM, BG0, .03)][Math.floor(r() * 3)];
  const stripes = Array.from({ length: 7 }, (_, i) => `<rect x="0" y="${40 + i * 14}" width="600" height="6" fill="${p.a}" opacity="${0.9 - i * 0.11}"/>`).join("");
  const aLines = wrap(a, 18).slice(0, 2), bLines = wrap(b, 22).slice(0, 1);
  return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 600 600">
    <defs><clipPath id="hole${hashHue(seed)}"><circle cx="300" cy="330" r="150"/></clipPath></defs>
    <rect width="600" height="600" fill="${paper}"/>${stripes}
    <text x="40" y="178" font-family="${SANS}" font-size="14" font-weight="800" letter-spacing="4" fill="${p.ink}" opacity=".7">${esc(String(date).toUpperCase())}</text>
    <text x="560" y="178" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="20" fill="${p.ink}">encore</text>
    <circle cx="300" cy="330" r="150" fill="${mixHex(BG0, CREAM, .07)}"/>
    <g clip-path="url(#hole${hashHue(seed)})">
      ${Array.from({ length: 12 }, (_, i) => `<circle cx="300" cy="330" r="${150 - i * 4}" fill="none" stroke="${mixHex(BG0, CREAM, .16)}" stroke-width="1"/>`).join("")}
      <circle cx="300" cy="330" r="100" fill="${p.a}"/>
      <circle cx="300" cy="330" r="100" fill="none" stroke="${p.ink}" stroke-opacity=".25" stroke-width="2"/>
      ${img ? `<clipPath id="lab${hashHue(seed)}"><circle cx="300" cy="330" r="118"/></clipPath><g clip-path="url(#lab${hashHue(seed)})"><image href="${esc(img)}" x="182" y="212" width="236" height="236" preserveAspectRatio="xMidYMid slice"/></g><circle cx="300" cy="330" r="17" fill="${paper}"/>` : `<text text-anchor="middle" font-family="${SERIF}" font-size="20" fill="${p.ink}">${aLines.map((l, i) => `<tspan x="300" y="${(aLines.length > 1 ? 272 : 292) + i * 22}">${esc(l)}</tspan>`).join("")}</text>
      <text x="300" y="376" text-anchor="middle" font-family="${SANS}" font-size="11" letter-spacing="1.5" fill="${p.ink}" opacity=".75">${esc(trunc(artist, 26).toUpperCase())}</text>
      <circle cx="300" cy="330" r="17" fill="${paper}"/>
      <text x="300" y="400" text-anchor="middle" font-family="${SANS}" font-size="10" font-weight="800" letter-spacing="2" fill="${p.ink}" opacity=".6">A · 45 RPM</text>`}
    </g>
    <text x="40" y="${b ? 524 : 572}" font-family="${SERIF}" font-size="22" fill="${p.ink}">${esc(trunc(a, 30))}</text>
    ${b ? `<text x="40" y="548" font-family="${SANS}" font-size="11" font-weight="700" letter-spacing="3" fill="${p.ink}" opacity=".55">B-SIDE</text>
    <text x="40" y="572" font-family="${SERIF}" font-size="20" fill="${p.ink}">${esc(bLines[0] || "—")}</text>` : ""}
    <text x="560" y="572" text-anchor="end" font-family="${SANS}" font-size="12" font-weight="800" letter-spacing="3" fill="${p.ink}" opacity=".55">DAILY SINGLE</text>
  </svg>`;
}

async function renderRel() {
  STAGE().innerHTML = loading("Checking the new releases wall…");
  const r = await api("/api/play/releases");
  if (!r.days.length && !r.months.length) { STAGE().innerHTML = `<div class="p-empty">No releases yet. Listen to something and check back.</div>`; return; }
  const day0 = r.days[0], wk0 = r.weeks[0];
  const isToday = day0 && day0.date === r.today;
  const sleeve = (kind, x) => {
    const seed = kind + x.date, top = x.top || {};
    const svg = kind === "day" ? singleSVG(seed, { date: x.label, a: top.track_name || "", artist: top.artist_name || "", b: "", img: big(top) })
      : coverSVG(seed, { title: kind === "week" ? x.label.replace("Week of ", "Week of ") : x.label, subtitle: kind === "week" ? "EP" : "LP", imgs: [big(top)] });
    return `<button class="sleeve rel-${kind}" data-rel="${kind}" data-date="${x.date}" data-from="${x.from}" data-to="${x.to}" data-label="${esc(x.label)}">
      <div class="sl">${vinylHTML(top.image, seed)}${svg}</div>
      <div class="yr">${fmtMin(x.ms)} min · ${fmt(x.plays)} streams</div><h3>${esc(kind === "day" ? x.label.split(",")[0] + (x.date === r.today ? " (today)" : "") : x.label)}</h3>
      <p>${top.track_name ? esc(trunc(top.track_name, 30)) : ""}</p></button>`;
  };
  STAGE().innerHTML = `<div class="disco rel">
    <div class="p-kicker">Singles, EPs & LPs</div><h1>Your listening, released.</h1>
    <p class="say" style="color:rgba(${CRGB},.6);margin:0 0 26px">Every day you listen gets pressed as a Single, every week as an EP, every month as an LP.</p>
    <div class="featured">
      ${day0 ? `<button class="feat" data-rel="day" data-date="${day0.date}"><div class="feat-art">${singleSVG("day" + day0.date, { date: day0.label, a: (day0.top || {}).track_name || "", artist: (day0.top || {}).artist_name || "", img: big(day0.top) })}</div>
        <div><div class="p-kicker">${isToday ? "Today's single" : "Latest single"}</div><h2>${esc((day0.top || {}).track_name || day0.label)}</h2><p>${esc(day0.label)} · ${fmtMin(day0.ms)} min</p></div></button>` : ""}
      ${wk0 ? `<button class="feat" data-rel="week" data-date="${wk0.date}"><div class="feat-art">${coverSVG("week" + wk0.date, { title: wk0.label, subtitle: "EP", imgs: [big(wk0.top)] })}</div>
        <div><div class="p-kicker">This week's EP</div><h2>${esc(wk0.label)}</h2><p>${fmtMin(wk0.ms)} min so far</p></div></button>` : ""}
      ${r.on_this_day_years.length ? `<button class="feat otd" data-rel="otd"><div class="feat-art otd-stack">${r.on_this_day_years.slice(0, 3).map((y, i) => `<div class="vinyl" style="transform:translateX(${i * 18}%) rotate(${i * 25}deg)"><div class="label" style="background:${pal("otd" + y).a}"></div></div>`).join("")}</div>
        <div><div class="p-kicker">On this day</div><h2>${new Date().toLocaleDateString(undefined, { month: "long", day: "numeric" })}, ${r.on_this_day_years.length} year${r.on_this_day_years.length > 1 ? "s" : ""} back</h2><p>What you were playing in ${r.on_this_day_years.slice(0, 3).join(", ")}</p></div></button>` : ""}
    </div>
    <h2 class="shelf-title">Singles</h2><div class="shelf small">${r.days.map((x) => sleeve("day", x)).join("")}</div>
    <h2 class="shelf-title">EPs</h2><div class="shelf small">${r.weeks.map((x) => sleeve("week", x)).join("")}</div>
    <h2 class="shelf-title">LPs</h2><div class="shelf small">${r.months.map((x) => sleeve("month", x)).join("")}</div>
  </div>`;
  $$("[data-rel]", STAGE()).forEach((el) => (el.onclick = () => {
    const k = el.dataset.rel;
    if (k === "otd") return show("otd");
    if (k === "month") return show("liner", { range: { from: +el.dataset.from, to: +el.dataset.to }, label: el.dataset.label });
    show(k === "day" ? "single" : "ep", { date: el.dataset.date });
  }));
}

function navButtons(kind, date) {
  return `<button class="p-cta ghost" data-wnav="${kind}" data-date="${shiftDate(date, kind, -1)}">← Previous ${kind}</button>
    <button class="p-cta ghost" data-wnav="${kind}" data-date="${shiftDate(date, kind, 1)}">Next ${kind} →</button>
    <button class="p-cta ghost" data-game="rel">All releases</button>`;
}
function bindNav(sc) {
  $$("[data-wnav]", sc).forEach((b) => (b.onclick = () => show(b.dataset.wnav === "day" ? "single" : "ep", { date: b.dataset.date })));
}

async function renderSingle(opts = {}) {
  STAGE().innerHTML = loading("Cutting your single…");
  const w = await settle(() => api(`/api/play/wrap?kind=day${opts.date ? "&date=" + opts.date : ""}`), (d) => [d.a_side, d.b_side]);
  if (w.empty) {
    STAGE().innerHTML = `<div class="p-empty"><div class="p-kicker">${esc(w.label)}</div><h2 class="serif" style="font-size:40px;font-weight:500;margin:10px 0">Silence. A rest is music too.</h2>
      <div class="p-actions" style="justify-content:center">${navButtons("day", w.date)}</div></div>`;
    bindNav(STAGE()); return;
  }
  const A = w.a_side, B = w.b_side, seed = "day" + w.date, vs = pctVs(w.ms, w.prev.ms);
  const svg = singleSVG(seed, { date: w.label, a: A.track_name, artist: A.artist_name, b: B ? B.track_name : "", img: big(A) });
  downloads.single = [svg, 1200, 1200, `encore-single-${w.date}.png`];
  const hourBars = w.hours.map((v) => `<i style="height:${Math.max(2, (v / Math.max(...w.hours)) * 100)}%"></i>`).join("");
  const scenes = [
    { dur: 3200, html: `<div class="pressing">${vinylHTML(A.image_lg || A.image, seed, "spin seven")}<div class="p-kicker">${esc(w.label)} · pressing at 45 RPM</div></div>` },
    { sound: "reveal", seed, html: `<div class="track-one">${vinylHTML(A.image_lg || A.image, A.track_name, "spin")}<div><div class="p-kicker">Side A</div><h2 class="big">${esc(A.track_name)}</h2>
      <div class="say">by <b>${esc(A.artist_name)}</b>. Played <b>${fmt(A.plays)} time${A.plays === 1 ? "" : "s"}</b> today, ${fmtHours(A.ms)} in all.
      ${w.first.track_name === A.track_name ? ` It opened your day at <b>${clockTime(w.first.ts)}</b>.` : ` First up today was <b>${esc(w.first.track_name)}</b> at ${clockTime(w.first.ts)}.`}</div></div></div>` },
  ];
  if (B) scenes.push({ html: `<div class="track-one flip">${vinylHTML(B.image_lg || B.image, B.track_name, "spin")}<div><div class="p-kicker">Side B${w.b_side_new ? " · fresh pressing" : ""}</div><h2 class="big">${esc(B.track_name)}</h2>
      <div class="say">by <b>${esc(B.artist_name)}</b>. ${w.b_side_new ? `The first time you'd <b>ever</b> heard it, and you went back ${B.plays > 1 ? `<b>${B.plays} times</b>` : "for it"}.` : `The runner-up, with <b>${fmt(B.plays)} plays</b>.`}</div></div></div>` });
  scenes.push({ html: `<div class="p-kicker">The day in grooves</div><div class="counter"><span id="cnt">0</span><small>minutes</small></div>
      <div class="say" style="margin-top:12px"><b>${fmt(w.plays)}</b> songs from <b>${fmt(w.artists)}</b> artists${vs != null ? `, ${vs >= 0 ? `<b>${vs}% more</b> than` : `<b>${-vs}% less</b> than`} yesterday` : ""}.
      Longest session: <b>${durText(w.session.secs)}</b>${w.session.start ? ` from ${clockTime(w.session.start)}` : ""}.</div>
      <div class="daybars">${hourBars}</div><div class="daybars-l"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div>`,
    after: (sc) => countUp($("#cnt", sc), w.ms / 60000) });
  scenes.push({ html: `<div class="backcover"><div>${svg}</div><div><div class="p-kicker">Run-out groove</div>
      <h2 class="big" style="font-size:clamp(32px,4vw,56px)">Signed off with “${esc(trunc(w.last.track_name, 34))}”</h2>
      <div class="say">by ${esc(w.last.artist_name)}, at ${clockTime(w.last.ts)}.${w.new_artist_count ? ` New today: ${w.new_artists.slice(0, 3).map(esc).join(", ")}.` : ""}</div>
      <div class="p-actions">${dlButton("single", "Save single")}${navButtons("day", w.date)}</div></div></div>`, after: bindNav });
  runStory(scenes);
}

function epTitle(w) {
  // only a record with several different songs played can name the EP; one song carrying it doesn't
  const c = w.centerpiece, a = w.top_artists[0].artist_name;
  const opts = [...(c ? [`“${trunc(c.album_name, 22)}” EP`, `“${trunc(c.album_name, 22)}” EP`] : []), `${trunc(a, 20)} Week`, `Seven Days of ${trunc(a, 18)}`, `The ${dayName(w.days.reduce((x, y) => (y.ms > x.ms ? y : x)).d)} Sessions`];
  return opts[Math.floor(rng("ep" + w.date)() * opts.length)];
}
async function renderEP(opts = {}) {
  STAGE().innerHTML = loading("Pressing your EP…");
  const w = await settle(() => api(`/api/play/wrap?kind=week${opts.date ? "&date=" + opts.date : ""}`), (d) => d.top_tracks || []);
  if (w.empty) {
    STAGE().innerHTML = `<div class="p-empty"><div class="p-kicker">${esc(w.label)}</div><h2 class="serif" style="font-size:40px;font-weight:500;margin:10px 0">A quiet week. Nothing pressed.</h2>
      <div class="p-actions" style="justify-content:center">${navButtons("week", w.date)}</div></div>`;
    bindNav(STAGE()); return;
  }
  const seed = "week" + w.date, title = epTitle(w), vs = pctVs(w.ms, w.prev.ms), head = w.top_artists[0];
  const cover = coverSVG(seed, { title, subtitle: "EP · " + w.label.replace("Week of ", ""), imgs: (w.centerpiece ? [w.centerpiece, ...w.top_tracks] : w.top_tracks).map(big) });
  const back = backSVG({ label: w.label, title, tracks: w.top_tracks.slice(0, 5), artists: w.top_artists, hours: w.ms / 3.6e6, user: userName() });
  downloads.epf = [cover, 1200, 1200, `encore-ep-${w.date}-front.png`];
  downloads.epb = [back, 1200, 1200, `encore-ep-${w.date}-back.png`];
  const start = new Date(w.date + "T00:00:00");
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return { k, ms: (w.days.find((x) => x.d === k) || {}).ms || 0 }; });
  const mx = Math.max(1, ...week.map((x) => x.ms)), bestDay = week.reduce((x, y) => (y.ms > x.ms ? y : x));
  const scenes = [
    { sound: "reveal", seed, html: `<div class="cover-reveal"><div class="sl">${vinylHTML((w.centerpiece || w.a_side).image_lg || (w.centerpiece || w.a_side).image, seed, "spin")}${cover}</div>
      <div><div class="p-kicker">This week's EP · ${esc(w.label)}</div><h2 class="big">${esc(title)}</h2><div class="say">${w.centerpiece ? `Built around <b>${esc(w.centerpiece.album_name)}</b>: ${w.centerpiece.songs} of its songs on repeat. ` : ""}Five tracks, pressed from ${fmt(w.plays)} streams.</div></div></div>` },
    { html: `<div class="p-kicker">Runtime</div><div class="counter"><span id="cnt">0</span><small>minutes</small></div>
      <div class="say" style="margin-top:12px">${vs != null ? `${vs >= 0 ? `<b>${vs}% more</b>` : `<b>${-vs}% less</b>`} than last week. ` : ""}Your heaviest day was <b>${dayName(bestDay.k)}</b> with ${fmtMin(bestDay.ms)} minutes.</div>
      <div class="weekbars">${week.map((d, i) => `<div><i style="height:${Math.max(3, (d.ms / mx) * 100)}%" class="${d === bestDay ? "best" : ""}"></i><span>${DAY[i]}</span></div>`).join("")}</div>`,
      after: (sc) => countUp($("#cnt", sc), w.ms / 60000) },
    { html: `<div class="p-kicker">Tracklist</div><h2 class="big" style="font-size:clamp(34px,4.4vw,60px)">Five tracks, worn in.</h2><div class="ep-list">${w.top_tracks.slice(0, 5).map((t, i) => `
      <div class="p-row" style="animation:sceneIn .5s ${i * 120}ms backwards"><span class="n">A${i + 1}</span>${art(t.image, t.track_name)}<div style="min-width:0;text-align:left"><div class="t1">${esc(t.track_name)}</div><div class="t2">${esc(t.artist_name)}</div></div><span class="t2">×${t.plays}</span></div>`).join("")}</div>` },
    { html: `<div class="two"><div>${art(head.image, head.artist_name, "round headliner")}</div><div><div class="p-kicker">Headliner</div><h2 class="big">${esc(head.artist_name)}</h2>
      <div class="say"><b>${fmt(head.plays)} streams</b>, ${Math.round((head.plays / Math.max(1, w.plays)) * 100)}% of your week.</div></div></div>` },
    { html: `<div class="p-kicker">New signings</div><h2 class="big">${w.new_artist_count ? `<em>${w.new_artist_count}</em> new artist${w.new_artist_count > 1 ? "s" : ""} this week.` : "No new artists. A creature of habit."}</h2>
      <div class="say">${fmt(w.new_tracks)} song${w.new_tracks === 1 ? "" : "s"} you'd never played before${w.new_artist_count ? `, including music from ${w.new_artists.slice(0, 4).map((a) => `<b>${esc(a)}</b>`).join(", ")}` : ""}.</div>` },
    { html: `<div class="backcover"><div>${cover}</div><div>${back}</div></div>
      <div class="p-actions">${dlButton("epf", "Front")}${dlButton("epb", "Back")}${navButtons("week", w.date)}</div>`, after: bindNav },
  ];
  runStory(scenes);
}

async function renderOTD() {
  STAGE().innerHTML = loading("Digging through the archive…");
  const r = await api("/api/play/onthisday");
  const d = new Date(r.date + "T00:00:00").toLocaleDateString(undefined, { month: "long", day: "numeric" });
  if (!r.years.length) { STAGE().innerHTML = `<div class="p-empty">Nothing from ${d} in earlier years yet. Your export will fill this in.</div>`; return; }
  STAGE().innerHTML = `<div class="disco"><div class="p-kicker">On this day</div><h1>${d}, through the years</h1>
    <div class="otd-list">${r.years.map((y, i) => { const t = y.tracks[0]; return `
      <div class="otd-year" style="animation:sceneIn .6s ${i * 150}ms backwards">
        <div class="otd-when"><b>${y.years_ago}</b><span>year${y.years_ago > 1 ? "s" : ""} ago</span><em>${y.year}</em></div>
        ${vinylHTML(t.image, t.track_name + y.year, "otd-vinyl")}
        <div class="otd-body"><h2>${esc(t.track_name)}</h2><p class="t2">${esc(t.artist_name)} · your top song that day</p>
          <div class="say">${fmtMin(y.ms)} minutes that day.${y.week_obsession && y.week_obsession.n > 3 ? ` That week you were obsessed with <b>${esc(y.week_obsession.track_name)}</b> (${y.week_obsession.n} plays).` : ""}
          ${y.still_playing ? ` You've still played it <b>${y.still_playing} time${y.still_playing > 1 ? "s" : ""}</b> this month.` : ` You haven't played it in the last month. Maybe today?`}</div>
          ${y.tracks.length > 1 ? `<p class="t2" style="margin-top:8px">Also: ${y.tracks.slice(1).map((x) => esc(x.track_name)).join(" · ")}</p>` : ""}</div>
      </div>`; }).join("")}</div>
    <div class="p-actions" style="margin-top:26px"><button class="p-cta ghost" data-game="rel">All releases</button></div></div>`;
}

/* ── Split Single: compare taste with a friend through a link ──
   Your "listening code" is a compressed summary (top artists, top songs, listener traits, name) carried
   in the link's #fragment, which browsers never send to the website. No history or timestamps. */
async function packCode(obj) {
  const bytes = new Uint8Array(await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  let bin = ""; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function unpackCode(code) { return cleanCode(await unpackRaw(code)); }
async function unpackRaw(code) {   // any pack: checked by whoever uses it
  if (code.length > 6000) throw new Error("code too long");
  const bin = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  // read at most 64 KB of decompressed data, so a malicious "zip bomb" code can't freeze the page
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 65536) { reader.cancel(); throw new Error("code too large"); }
    chunks.push(value);
  }
  return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
}
function cleanCode(o) {  // keep only well-formed fields, with sane lengths and types
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const num = (v, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
  if (!o || typeof o !== "object" || !Array.isArray(o.a) || !Array.isArray(o.t)) throw new Error("bad code");
  const axes = {};
  for (const k of ["night", "loyal", "explore", "repeat", "patient", "weekend"]) axes[k] = o.x && typeof o.x[k] === "number" ? num(o.x[k], 0, 100) : null;
  return { v: 1, n: str(o.n, 40) || "A friend", h: num(o.h, 0, 1e6), p: str(o.p, 60),
    a: o.a.filter((e) => Array.isArray(e) && typeof e[0] === "string").slice(0, 60).map((e) => [str(e[0], 120), num(e[1], 0, 1000)]),
    t: o.t.filter((e) => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string").slice(0, 40).map((e) => [str(e[0], 160), str(e[1], 120)]),
    x: axes };
}
async function mySummary() {
  let range = "1y";
  let ar = await api("/api/top?kind=artists&limit=40&range=1y");
  if (ar.items.length < 5) { range = "all"; ar = await api("/api/top?kind=artists&limit=40&range=all"); }
  const [tr, prof] = await Promise.all([api(`/api/top?kind=tracks&limit=25&range=${range}`), api(`/api/play/profile?range=${range}`)]);
  const tot = ar.items.reduce((s, a) => s + a.plays, 0) || 1;
  return { v: 1, n: userName(), h: Math.round(prof.hours || 0), p: prof.name || "",
    a: ar.items.map((a) => [a.artist_name, Math.round((a.plays / tot) * 1000)]),
    t: tr.items.map((t) => [t.track_name, t.artist_name]),
    x: prof.axes ? Object.fromEntries(Object.entries(prof.axes).map(([k, v]) => [k, v == null ? null : Math.round(v * 100)])) : {} };
}
function compare(me, them, myAll) {
  const norm = (s) => s.toLowerCase().trim();
  const mA = new Map(me.a.map(([n, w]) => [norm(n), w])), tA = new Map(them.a.map(([n, w]) => [norm(n), w]));
  let dot = 0, m2 = 0, t2 = 0;
  for (const [, w] of mA) m2 += w * w;
  for (const [k, w] of tA) { t2 += w * w; if (mA.has(k)) dot += w * mA.get(k); }
  const cos = dot / (Math.sqrt(m2 * t2) || 1);
  const mT = new Set(me.t.map(([n, a]) => norm(n + "|" + a))), shared = them.t.filter(([n, a]) => mT.has(norm(n + "|" + a)));
  const tOverlap = shared.length / Math.max(1, Math.min(me.t.length, them.t.length));
  const ax = Object.keys(me.x || {}).filter((k) => me.x[k] != null && them.x && them.x[k] != null);
  const axSim = ax.length ? 1 - ax.reduce((s, k) => s + Math.abs(me.x[k] - them.x[k]), 0) / (ax.length * 100) : 0.5;
  const score = Math.round(100 * Math.min(1, 0.6 * Math.sqrt(cos) + 0.2 * Math.min(1, tOverlap * 3) + 0.2 * axSim));
  const both = them.a.filter(([n]) => mA.has(norm(n))).map(([n, w]) => [n, w + mA.get(norm(n))]).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const known = new Set((myAll || []).map(norm));
  const forYou = them.a.filter(([n]) => !known.has(norm(n)) && !mA.has(norm(n))).slice(0, 4).map(([n]) => n);
  const forThem = me.a.filter(([n]) => !tA.has(norm(n))).slice(0, 4).map(([n]) => n);
  const label = score >= 80 ? "Same record, different sleeves" : score >= 60 ? "Great B-sides together" : score >= 40 ? "An interesting crossfade" : "Opposite ends of the record store";
  return { score, label, both, shared, forYou, forThem, cos };
}
function splitSVG(me, them, c) {
  const pa = pal("duet" + me.n), h2 = (pa.h + 150) % 360, pb = { a: `hsl(${h2},72%,60%)`, b: `hsl(${(h2 + 35) % 360},60%,30%)` };
  const list = (arr, x, anchor) => arr.slice(0, 3).map((n, i) => `<text x="${x}" y="${470 + i * 26}" text-anchor="${anchor}" font-family="${SERIF}" font-size="19" fill="${CREAM}">${esc(trunc(n, 22))}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
    <rect width="600" height="600" fill="${BG0}"/>
    <path d="M300,40 A260,260 0 0 0 300,560 Z" fill="${pa.b}"/><path d="M300,40 A260,260 0 0 1 300,560 Z" fill="${pb.b}"/>
    ${Array.from({ length: 16 }, (_, i) => `<circle cx="300" cy="300" r="${250 - i * 9}" fill="none" stroke="#000" stroke-opacity=".18"/>`).join("")}
    <path d="M300,190 A110,110 0 0 0 300,410 Z" fill="${pa.a}"/><path d="M300,190 A110,110 0 0 1 300,410 Z" fill="${pb.a}"/>
    <circle cx="300" cy="303" r="7" fill="${BG0}"/>
    <text x="300" y="278" text-anchor="middle" font-family="${SERIF}" font-size="58" fill="${INK}">${c.score}%</text>
    <text x="300" y="338" text-anchor="middle" font-family="${SANS}" font-size="11" font-weight="800" letter-spacing="3" fill="${INK}" opacity=".7">IN SYNC</text>
    <text x="40" y="70" font-family="${SANS}" font-size="13" font-weight="800" letter-spacing="3" fill="${CREAM}" opacity=".75">SIDE A · ${esc(trunc(me.n, 16).toUpperCase())}</text>
    <text x="560" y="70" text-anchor="end" font-family="${SANS}" font-size="13" font-weight="800" letter-spacing="3" fill="${CREAM}" opacity=".75">SIDE B · ${esc(trunc(them.n, 16).toUpperCase())}</text>
    ${c.both.length ? `<text x="300" y="440" text-anchor="middle" font-family="${SANS}" font-size="11" font-weight="800" letter-spacing="3" fill="${CREAM}" opacity=".6">YOU BOTH PLAY</text>${list(c.both, 300, "middle")}` : ""}
    <text x="300" y="575" text-anchor="middle" font-family="${SERIF}" font-style="italic" font-size="22" fill="${CREAM}">${esc(c.label)}</text>
    <text x="560" y="575" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="16" fill="${CREAM}" opacity=".6">encore</text>
  </svg>`;
}
async function renderDuet(opts = {}) {
  STAGE().innerHTML = loading(opts.code ? "Cueing up both sides…" : "Writing your listening code…");
  const st = S.status || {};
  const hasData = st.counts && st.counts.plays > 0;
  const base = MODE === "local" ? location.origin + location.pathname.replace(/index\.html$/, "") : (window.ENCORE_CONFIG || {}).publicUrl || location.origin + "/";
  let them = null;
  if (opts.code) { try { them = await unpackCode(opts.code); } catch { them = null; } }
  if (opts.code && !them) { STAGE().innerHTML = `<div class="p-empty">That listening code didn't come through in one piece. Ask your friend to send it again.</div>`; return; }
  if (them && !hasData) {
    STAGE().innerHTML = `<div class="game" style="padding-top:6vh"><div class="p-kicker">Taste Match</div><h1>${esc(them.n)} sent you their side.</h1>
      <p class="sub2" style="font-size:17px">${esc(them.n)} is a <b>${esc(them.p || "listener")}</b> with ${fmt(them.h)} hours played. Top artists: ${them.a.slice(0, 5).map(([n]) => esc(n)).join(", ")}.</p>
      <p class="sub2">Add your own Spotify listening to press your side and see how in sync you are.</p>
      <div class="p-actions" style="justify-content:center"><button class="p-cta" id="duetImport">Add my Spotify data</button><button class="p-cta ghost" data-game="hub">Look around first</button></div></div>`;
    localStorage.setItem("encorePendingDuet", opts.code);
    $("#duetImport").onclick = () => { closePlay(); showLocalSetup(); };
    return;
  }
  const me = await mySummary();
  const code = await packCode(me), link = base + "#duet=" + code;
  if (!them) {
    STAGE().innerHTML = `<div class="game" style="padding-top:4vh"><div class="p-kicker">Taste Match</div><h1>Press a record for two.</h1>
      <p class="sub2" style="font-size:17px;max-width:620px;margin:0 auto 26px">Send a friend your listening code. When they open it with their own listening loaded, you both get a two-sided record of how your taste lines up.</p>
      <div class="duet-code"><input readonly value="${esc(link)}" id="duetLink"><button class="p-cta" id="duetShare">${navigator.share ? "Share link" : "Copy link"}</button></div>
      <p class="sub2" style="font-size:13px;margin-top:14px">Includes your name, top ${me.a.length} artists, top ${me.t.length} songs and listener traits. No history, no timestamps, nothing else.</p>
      <div style="margin-top:34px"><div class="p-kicker" style="margin-bottom:10px">Got a friend's link?</div>
      <div class="duet-code"><input id="duetPaste" placeholder="Paste their encore link here"><button class="p-cta ghost" id="duetGo">Compare</button></div></div></div>`;
    $("#duetShare").onclick = async () => {
      if (navigator.share) { try { await navigator.share({ title: "My encore listening code", text: "See how our music taste lines up on encore:", url: link }); } catch {} }
      else { await navigator.clipboard.writeText(link); toast("Link copied. Send it to a friend."); }
    };
    $("#duetGo").onclick = () => { const m = $("#duetPaste").value.match(/duet=([A-Za-z0-9_-]+)/); if (m) show("duet", { code: m[1] }); else toast("That doesn't look like an encore link."); };
    return;
  }
  const myAll = (await api("/api/top?kind=artists&limit=200&range=all")).items.map((a) => a.artist_name);
  const c = compare(me, them, myAll), svg = splitSVG(me, them, c);
  setTimeout(() => Snd.reveal(them.n + me.n), 150);
  downloads.duet = [svg, 1200, 1200, `encore-split-single-${trunc(them.n, 20).replace(/\W+/g, "-")}.png`];
  localStorage.removeItem("encorePendingDuet");
  STAGE().innerHTML = `<div class="lc-wrap duet-result"><div class="duet-svg">${svg}</div>
    <div class="lc-info"><div class="p-kicker">Taste Match · you × ${esc(them.n)}</div><h1>${c.score}% in sync</h1>
      <div class="say" style="color:rgba(${CRGB},.75);font-size:17px"><i class="serif">${esc(c.label)}.</i> ${c.both.length ? `You both lean on <b>${c.both.slice(0, 3).map(esc).join("</b>, <b>")}</b>.` : "Not a single artist in common. Wild."}</div>
      ${c.shared.length ? `<div class="say" style="margin-top:12px;color:rgba(${CRGB},.75)">Your shared anthem${c.shared.length > 1 ? "s" : ""}: ${c.shared.slice(0, 3).map(([n, a]) => `<b>${esc(n)}</b> (${esc(a)})`).join(", ")}.</div>` : ""}
      <div class="duet-cols">
        <div><div class="p-kicker">${esc(them.n)} could put you onto</div>${c.forYou.length ? c.forYou.map((n) => `<div class="duet-item">${esc(n)}</div>`).join("") : `<div class="duet-item dim">You already know all their favorites</div>`}</div>
        <div><div class="p-kicker">You could put them onto</div>${c.forThem.length ? c.forThem.map((n) => `<div class="duet-item">${esc(n)}</div>`).join("") : `<div class="duet-item dim">They know all of yours</div>`}</div>
      </div>
      <div class="p-actions">${dlButton("duet", "Save record")}<button class="p-cta ghost" id="duetBack">Send them yours</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div>
    </div></div>`;
  $("#duetBack").onclick = async () => {
    if (navigator.share) { try { await navigator.share({ title: "My encore listening code", url: link }); } catch {} }
    else { await navigator.clipboard.writeText(link); toast("Your link is copied. Send it back so they see the match too."); }
  };
}

/* ── Underground Index: how mainstream your favourite artists are, by listener counts on ListenBrainz ──
   Artists are identified on MusicBrainz by their most-played song (names alone are ambiguous), then one
   ListenBrainz request gets listener counts for all of them. Only artist and song names are sent; results are cached. */
// Tiers fit ListenBrainz's scale (Radiohead ≈ 460k listeners, Rick Astley ≈ 88k, a chart rapper ≈ 15k)
const UG_TIERS = [["Underground", 500], ["Emerging", 3000], ["Established", 10000], ["Mainstream", Infinity]];
const ugTier = (u) => UG_TIERS.find(([, max]) => u < max)[0];
const ugScore = (u) => Math.max(0, Math.min(1, 1 - Math.log10(u + 1) / Math.log10(500000)));
const ugLabel = (i) => i >= 70 ? ["Deep Digger", "You live in the corners of the record store most people never reach."]
  : i >= 50 ? ["Crate Digger", "More dusty finds than chart hits, and you like it that way."]
  : i >= 30 ? ["Balanced Ear", "A healthy mix of the songs everyone knows and the ones nobody does."]
  : i >= 15 ? ["Chart Friendly", "You know what's good, and so does everybody else."]
  : ["Main Stage", "Your favourites fill stadiums."];
const ugCache = (k) => JSON.parse(localStorage.getItem(k) || "{}");
const qEsc = (s) => String(s).replace(/["\\]/g, " ");
async function mbFind(artist, song) {   // MusicBrainz allows about one request a second
  const ask = async (q, kind) => {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`https://musicbrainz.org/ws/2/${kind}/?` + new URLSearchParams({ query: q, fmt: "json", limit: 5 }));
      if (r.status === 503 || r.status === 429) { await sleep(2500); continue; }
      return r.ok ? r.json() : null;
    }
    return null;
  };
  const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (song) {
    const d = await ask(`recording:"${qEsc(song)}" AND artist:"${qEsc(artist)}"`, "recording");
    for (const rec of (d && d.recordings) || []) {
      const ac = (rec["artist-credit"] || []).find((c) => c.artist && same(c.artist.name, artist));
      if (ac && (rec.score || 0) >= 85) return ac.artist.id;
    }
    await sleep(1100);
  }
  const d = await ask(`artist:"${qEsc(artist)}"`, "artist");
  const hit = ((d && d.artists) || []).find((a) => (a.score || 0) >= 95 && same(a.name, artist));
  return hit ? hit.id : null;
}
async function ugData(range, onProgress) {
  const st = S.status || {};
  const [ar, tr] = await Promise.all([api(`/api/top?kind=artists&limit=30&${rangeQS(range)}`), api(`/api/top?kind=tracks&limit=200&${rangeQS(range)}`)]);
  const artists = ar.items.filter((a) => a.plays > 0 && a.artist_name !== "Unknown" && a.artist_name !== "Unknown artist");
  if (st.demo) {   // demo artists are made up: give them stable pretend listener counts instead of searching
    artists.forEach((a) => { a.users = Math.round(Math.pow(10, 1 + (hashHue(a.artist_name) % 50) / 10)); a.found = true; });
    return artists;
  }
  const mb = ugCache("encoreMB"), pop = ugCache("encorePop");
  const topSong = new Map();
  for (const t of tr.items) if (!topSong.has(t.artist_name)) topSong.set(t.artist_name, t.track_name);
  const todo = artists.filter((a) => !(a.artist_name in mb));
  for (const [i, a] of todo.entries()) {
    onProgress && onProgress(i + 1, todo.length);
    try { mb[a.artist_name] = await mbFind(a.artist_name, topSong.get(a.artist_name)); } catch { break; }
    localStorage.setItem("encoreMB", JSON.stringify(mb));
    await sleep(1100);
  }
  const ids = [...new Set(artists.map((a) => mb[a.artist_name]).filter(Boolean))];
  const stale = ids.filter((id) => !pop[id] || Date.now() - pop[id][1] > 30 * 864e5);
  if (stale.length) {
    try {
      const r = await fetch("https://api.listenbrainz.org/1/popularity/artist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artist_mbids: stale }) });
      if (r.ok) for (const x of await r.json()) pop[x.artist_mbid] = [x.total_user_count || 0, Date.now()];
      localStorage.setItem("encorePop", JSON.stringify(pop));
    } catch {}
  }
  for (const a of artists) { const id = mb[a.artist_name]; a.found = !!(id && pop[id]); a.users = a.found ? pop[id][0] : null; }
  return artists;
}
function ugCompute(artists) {
  let w = 0, s = 0;
  const tiers = Object.fromEntries(UG_TIERS.map(([n]) => [n, 0]));
  for (const a of artists) {
    // artists MusicBrainz doesn't know at all are almost always very small, so they count as deep underground
    const u = a.found ? a.users : 0;
    w += a.plays; s += a.plays * ugScore(u); tiers[ugTier(u)] += a.plays;
  }
  const index = w ? Math.round((s / w) * 100) : 0;
  const known = artists.filter((a) => a.found).sort((x, y) => x.users - y.users);
  return { index, tiers: Object.entries(tiers).map(([n, p]) => [n, w ? p / w : 0]), deepest: known[0], biggest: known[known.length - 1],
    unknown: artists.filter((a) => !a.found).length, known };
}
function ugSVG(c, label) {
  const [name, line] = ugLabel(c.index), p = pal("ug" + c.index), cols = [CREAM, mixHex(CREAM, BG0, .25), mixHex(CREAM, BG0, .55), mixHex(CREAM, BG0, .8)];
  let x = 60;
  const bar = c.tiers.map(([n, f], i) => { const wdt = Math.max(0, f * 480); const r = `<rect x="${x}" y="430" width="${wdt}" height="26" fill="${cols[i]}"/>`; x += wdt; return r; }).join("");
  const needle = -90 + (c.index / 100) * 180;   // left = main stage, right = deep cuts
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
    <rect width="600" height="600" fill="${BG0}"/><rect width="600" height="600" fill="${p.b}" opacity=".35"/>
    <text x="60" y="76" font-family="${SANS}" font-size="13" font-weight="800" letter-spacing="3.5" fill="${CREAM}" opacity=".7">UNDERGROUND INDEX · ${esc(label.toUpperCase())}</text>
    <path d="M150,330 A150,150 0 0 1 450,330" fill="none" stroke="${CREAM}" stroke-opacity=".15" stroke-width="22" stroke-linecap="round"/>
    <path d="M150,330 A150,150 0 0 1 450,330" fill="none" stroke="${p.a}" stroke-width="22" stroke-linecap="round" stroke-dasharray="${(c.index / 100) * 471} 999"/>
    <circle cx="${300 + 150 * Math.sin(needle * Math.PI / 180)}" cy="${330 - 150 * Math.cos(needle * Math.PI / 180)}" r="17" fill="${CREAM}" stroke="${BG0}" stroke-width="5"/>
    <text x="300" y="318" text-anchor="middle" font-family="${SERIF}" font-size="84" fill="${CREAM}">${c.index}</text>
    <text x="300" y="380" text-anchor="middle" font-family="${SERIF}" font-style="italic" font-size="30" fill="${CREAM}">${esc(name)}</text>
    <text x="150" y="356" text-anchor="middle" font-family="${SANS}" font-size="11" fill="${CREAM}" opacity=".5">MAIN STAGE</text>
    <text x="450" y="356" text-anchor="middle" font-family="${SANS}" font-size="11" fill="${CREAM}" opacity=".5">DEEP CUTS</text>
    ${bar}
    ${c.tiers.map(([n, f], i) => `<text x="${60 + i * 125}" y="486" font-family="${SANS}" font-size="12" fill="${CREAM}" opacity=".75"><tspan fill="${cols[i]}">■</tspan> ${n} ${Math.round(f * 100)}%</text>`).join("")}
    ${c.deepest ? `<text x="60" y="534" font-family="${SERIF}" font-size="17" fill="${CREAM}" opacity=".85">Deepest favourite: ${esc(trunc(c.deepest.artist_name, 28))} (${c.deepest.users < 5 ? "barely anyone else" : fmt(c.deepest.users) + " listeners"})</text>` : ""}
    <text x="540" y="566" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="20" fill="${CREAM}" opacity=".8">encore</text>
  </svg>`;
}
async function renderUG() {
  STAGE().innerHTML = loading("Measuring how deep your crates go…");
  const label = rangeLabel(P.range);
  let artists;
  try {
    artists = await ugData(P.range, (i, n) => { const el = $(".p-loading div:last-child"); if (el) el.textContent = `Looking up your artists on MusicBrainz… ${i} of ${n} (only the first time)`; });
  } catch (e) { STAGE().innerHTML = `<div class="p-empty">Couldn't reach the music databases right now. Try again in a minute.</div>`; return; }
  if (!artists.length) { STAGE().innerHTML = `<div class="p-empty">No listening in this period. ${rangeChips()}</div>`; return; }
  const c = ugCompute(artists), [name, line] = ugLabel(c.index), svg = ugSVG(c, label);
  downloads.ug = [svg, 1200, 1200, `encore-underground-index-${label}.png`.replace(/\s+/g, "-")];
  setTimeout(() => Snd.reveal("ug" + c.index), 150);
  STAGE().innerHTML = `<div class="lc-wrap"><div class="duet-svg">${svg}</div><div class="lc-info">
    <div class="p-kicker">How mainstream · ${esc(label)}</div><h1>${c.index}<span style="font-size:.45em;opacity:.5"> / 100</span></h1>
    <div class="say" style="color:rgba(${CRGB},.75);font-size:17px"><i class="serif">${esc(name)}.</i> ${esc(line)}</div>
    <div class="ug-list">${artists.filter((a) => a.found).slice(0, 12).map((a) => `<div class="axis-row"><span title="${esc(a.artist_name)}">${esc(trunc(a.artist_name, 16))}</span><span class="b"><i style="width:${Math.max(3, ugScore(a.users) * 100)}%"></i></span><span>${a.users >= 1000 ? fmt(a.users / 1000) + "k" : fmt(a.users)}</span></div>`).join("")}</div>
    <p class="sub2" style="font-size:12.5px;margin:6px 0 0;text-align:left">Your most-played artists. Longer bars are more underground; numbers are their listeners on ListenBrainz. ${c.unknown ? `${c.unknown} of your top artists aren't in MusicBrainz at all, which usually means very small, so they count as deep underground. ` : ""}Popularity is measured among ListenBrainz's listeners, who lean towards indie and rock, so rap and pop artists can look smaller there than they are.</p>
    ${rangeChips()}
    <div class="p-actions">${dlButton("ug", "Save card")}<button class="p-cta ghost" data-game="hub">Back to the crate</button></div>
  </div></div>`;
}

/* ── The Box Set: a whole year as a story, with a poster to share ── */
const big = (x) => (x && (x.image_lg || x.image)) || null;
const uniq = (a) => [...new Set(a.filter(Boolean))];
// Covers are looked up in the background the first time, so give them a moment before drawing with them.
async function settle(load, items) {
  let d = await load();
  for (const wait of (S.status || {}).demo ? [] : [1200, 2400]) {
    if (!items(d).some((x) => x && x.track_id && !x.image)) break;
    await sleep(wait); d = await load();
  }
  return d;
}
const pic = (url, seed, cls = "") => `<div class="pic ${cls}" style="${artStyle(url, seed)}">${url ? "" : esc(initials(seed))}</div>`;
const albumOf = (al) => al.items.find((a) => a.songs >= 4);   // one you played through, not a hit single with a B-side
const MON = (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { month: "short" });

function posterSVG({ title, covers, songs, artists, mins, streams, find }) {
  const p = pal("box" + title), n = covers.length >= 9 ? 3 : covers.length >= 4 ? 2 : 1, sz = 1080 / n;
  const tiles = covers.slice(0, n * n).map((u, i) => `<image href="${esc(u)}" x="${(i % n) * sz}" y="${Math.floor(i / n) * sz}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid slice"/>`).join("");
  const list = (head, rows, x) => `<text x="${x}" y="1330" font-family="${SANS}" font-size="22" font-weight="800" letter-spacing="5" fill="${p.a}">${head}</text>
    ${rows.slice(0, 5).map((r, i) => `<text x="${x}" y="${1388 + i * 56}" font-family="${SERIF}" font-size="34" fill="${CREAM}"><tspan fill-opacity=".45">${i + 1}</tspan>  ${esc(trunc(r, 22))}</text>`).join("")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
    <defs><linearGradient id="boxfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${BG0}" stop-opacity="0"/><stop offset="1" stop-color="${BG0}"/></linearGradient></defs>
    <rect width="1080" height="1920" fill="${BG0}"/><rect width="1080" height="1080" fill="${p.b}"/>${tiles}
    <rect y="560" width="1080" height="522" fill="url(#boxfade)"/>
    <text x="64" y="1120" font-family="${SERIF}" font-size="230" letter-spacing="-10" fill="${CREAM}">${esc(title)}</text>
    <text x="64" y="1204" font-family="${SERIF}" font-style="italic" font-size="44" fill="${CREAM}" fill-opacity=".85">${fmt(mins)} minutes, ${fmt(streams)} plays</text>
    <line x1="64" x2="1016" y1="1256" y2="1256" stroke="${CREAM}" stroke-opacity=".2"/>
    ${list("SONGS", songs, 64)}${list("ARTISTS", artists, 560)}
    ${find ? `<text x="64" y="1740" font-family="${SERIF}" font-size="34" fill="${CREAM}" fill-opacity=".8">Best find: ${esc(trunc(find, 34))}</text>` : ""}
    <text x="64" y="1846" font-family="${SANS}" font-size="22" letter-spacing="4" fill="${CREAM}" fill-opacity=".5">${esc(trunc(userName(), 26).toUpperCase())}</text>
    <text x="1016" y="1850" text-anchor="end" font-family="${SERIF}" font-style="italic" font-size="50" fill="${CREAM}">encore</text></svg>`;
}

// Before Dec 31 a year only has its smaller wraps. This shows the ladder, with the big one counting down.
function wrapLadder() {
  const cy = new Date().getFullYear(), left = daysToWrap();
  const steps = [["day", "Today", "a single"], ["week", "This week", "an EP"], ["month", "This month", "an LP"]];
  return `<div class="ladder">${steps.map(([k, t, s]) => `<button data-ladder="${k}"><b>${t}</b><span>${s}</span></button>`).join("")}
    <div class="ladder-end"><b>${cy} Wrapped</b><span>${left ? `opens Dec 31 · ${left} day${left === 1 ? "" : "s"} to go` : "opens tonight"}</span></div></div>`;
}
function wrapTeaser() {
  const cy = new Date().getFullYear();
  return `<div class="p-empty wrap-teaser"><div class="p-kicker">encore · ${cy}</div><h2>Your ${cy} <em>Wrapped</em> opens on Dec 31.</h2>
    <p>It covers your whole year, so it waits until the year is done. Until then every day, week and month gets its own small wrap.</p>${wrapLadder()}</div>`;
}
function bindLadder(root) {
  $$("[data-ladder]", root).forEach((b) => (b.onclick = () => {
    const k = b.dataset.ladder, n = new Date();
    if (k === "day") show("single");
    else if (k === "week") show("ep");
    else show("liner", { range: { from: Math.floor(new Date(n.getFullYear(), n.getMonth(), 1) / 1000), to: Math.floor(Date.now() / 1000) }, label: n.toLocaleDateString(undefined, { month: "long", year: "numeric" }) });
  }));
}

async function renderBox(opts = {}) {
  STAGE().innerHTML = loading("Packing your box set…");
  const openYears = P.years.filter((y) => wrapOpen(y.year));
  if (!openYears.length) { STAGE().innerHTML = wrapTeaser(); bindLadder(STAGE()); return; }
  const wanted = opts.year || +(String(P.range).match(/^year:(\d+)/) || [])[1], year = openYears.some((y) => y.year === wanted) ? wanted : openYears[openYears.length - 1].year, rq = "range=year:" + year;
  const [ov, tt, ta, al, ins, rel, er, tl] = await settle(() => Promise.all([api(`/api/overview?${rq}`), api(`/api/top?kind=tracks&limit=30&${rq}`), api(`/api/top?kind=artists&limit=6&${rq}`),
    api(`/api/top?kind=albums&limit=40&${rq}`), api(`/api/insights?${rq}`), api("/api/play/releases"), api("/api/play/eras"), api(`/api/timeline?bucket=day&${rq}`)]),
    (d) => [...d[1].items, albumOf(d[3]), ...d[5].months.map((m) => m.top), ...d[6].eras.map((e) => e.anthem)]);
  const c = ov.current, songs = tt.items, t1 = songs[0];
  const pick = `<div class="p-ranges" style="justify-content:center">${openYears.slice().reverse().map((y) => `<button data-box="${y.year}" class="${y.year === year ? "on" : ""}">${y.year}</button>`).join("")}</div>`;
  const bindYears = (el) => $$("[data-box]", el).forEach((b) => (b.onclick = () => show("box", { year: +b.dataset.box })));
  if (!t1) { STAGE().innerHTML = `<div class="p-empty">No listening in ${year}.${pick}</div>`; bindYears(STAGE()); return; }
  const from = new Date(year, 0, 1) / 1000, to = new Date(year + 1, 0, 1) / 1000, now = Date.now() / 1000, open = now < to;
  const mins = c.ms / 60000, seed = "box" + year, covers = uniq(songs.map(big)), artists = ta.items, a1 = artists[0];
  const months = rel.months.filter((m) => m.from >= from - 86400 && m.from < to && m.top).sort((a, b) => a.from - b.from);
  const eras = er.eras.filter((e) => e.to > from && e.from < to), obs = ins.obsessions, ob = obs[0], finds = ins.discoveries;
  const day = tl.points.reduce((a, b) => (b.ms > a.ms ? b : a)), dw = await api(`/api/play/wrap?kind=day&date=${day.k}`);
  const lost = ins.forgotten.find((x) => x.last_ts >= from && x.last_ts < to), album = albumOf(al);
  const poster = posterSVG({ title: String(year), covers, songs: songs.map((x) => x.track_name), artists: artists.map((x) => x.artist_name), mins, streams: c.streams, find: finds[0] && finds[0].artist_name });
  downloads.box = [poster, 1080, 1920, `encore-${year}-box-set.png`];
  const row = (x, i, right, sub) => `<div class="p-row" style="animation:sceneIn .5s ${i * 110}ms backwards"><span class="n">${i + 1}</span>${art(x.image, x.track_name || x.artist_name, x.track_name ? "" : "round")}<div style="min-width:0;text-align:left"><div class="t1">${esc(x.track_name || x.artist_name)}</div><div class="t2">${sub}</div></div><span class="t2">${right}</span></div>`;
  const scenes = [
    { dur: 3200, html: `<div class="pressing">${vinylHTML(big(t1), seed, "spin")}<div class="p-kicker">Packing your ${year} box set</div></div>` },
    { sound: "reveal", seed, html: `<div class="two box-open"><div class="wall">${covers.slice(0, 25).map((u, i) => `<i style="background-image:url('${esc(u)}');animation-delay:${i * 45}ms"></i>`).join("")}</div>
      <div><div class="p-kicker">A box set by ${esc(userName())}</div><h2 class="big">${year}${open ? "<em> so far</em>" : ""}</h2><div class="say">${fmt(c.tracks)} songs by ${fmt(c.artists)} artists. ${eras.length > 1 ? `${eras.length} eras. ` : ""}Here's how it went.</div></div></div>` },
    { html: `<div class="p-kicker">Total runtime</div><div class="counter"><span id="cnt">0</span><small>minutes</small></div>
      <div class="say" style="margin-top:14px">That's <b>${(c.ms / 8.64e7).toFixed(0)} full days</b> of music, or <b>${fmt(mins / Math.max(1, c.days))} minutes</b> on every day you listened. You played something on <b>${fmt(c.days)}</b> days, with a run of <b>${fmt(c.longest_streak)}</b> in a row.</div>`,
      after: (sc) => countUp($("#cnt", sc), mins) },
  ];
  if (months.length > 1) scenes.push({ dur: 14000, html: `<div class="p-kicker">${months.length} discs</div><h2 class="big mid">Your number one, every month.</h2>
      <div class="discs">${months.map((m, i) => `<div style="animation:sceneIn .5s ${i * 90}ms backwards">${pic(big(m.top), m.top.track_name)}<b>${MON(m.from + 43200)}</b><span>${esc(m.top.track_name)}</span></div>`).join("")}</div>` });
  scenes.push({ sound: "reveal", seed: t1.track_name, html: `<div class="track-one">${pic(big(t1), t1.track_name, "hero")}<div><div class="p-kicker">Song of the year</div><h2 class="big">${esc(t1.track_name)}</h2>
      <div class="say">by <b>${esc(t1.artist_name)}</b>. You played it <b>${fmt(t1.plays)} times</b>, ${fmtHours(t1.ms)} in all.</div></div></div>` });
  if (songs.length > 4) scenes.push({ html: `<div class="p-kicker">The hits</div><h2 class="big mid">Five you wore out.</h2><div class="ep-list">${songs.slice(0, 5).map((x, i) => row(x, i, `×${fmt(x.plays)}`, esc(x.artist_name))).join("")}</div>` });
  scenes.push({ html: `<div class="two"><div>${art(a1.image, a1.artist_name, "round headliner")}</div><div><div class="p-kicker">Headliner</div><h2 class="big mid">${esc(a1.artist_name)}</h2><div class="say"><b>${fmt(a1.plays)} plays</b> across ${fmt(a1.tracks)} songs.</div>
      <div class="ep-list">${artists.slice(1, 5).map((x, i) => row(x, i + 1, fmt(x.plays), `${fmt(x.tracks)} songs`)).join("")}</div></div></div>` });
  if (ob && ob.peak > 9) scenes.push({ html: `<div class="track-one">${pic(big(ob), ob.track_name, "hero")}<div><div class="p-kicker">Biggest obsession</div><h2 class="big mid">${fmt(ob.peak)} plays. One week.</h2>
      <div class="say"><b>${esc(ob.track_name)}</b> by ${esc(ob.artist_name)}, the week of ${dateFmt(ob.start_ts, { month: "long", day: "numeric" })}. That's about <b>${fmt(ob.peak / 7)} a day</b>.${obs[1] && obs[1].peak > 9 ? ` Next worst: ${esc(obs[1].track_name)}, ${fmt(obs[1].peak)} in a week.` : ""}</div></div></div>` });
  if (dw.a_side) scenes.push({ html: `<div class="track-one">${pic(big(dw.a_side), dw.a_side.track_name, "hero")}<div><div class="p-kicker">Longest day</div><h2 class="big mid">${new Date(day.k + "T12:00:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</h2>
      <div class="say"><b>${(day.ms / 3.6e6).toFixed(1)} hours</b> of music in one day. ${dw.a_side.plays > 1 ? `Mostly <b>${esc(dw.a_side.track_name)}</b>, ${fmt(dw.a_side.plays)} times.` : `${fmt(dw.plays)} different plays.`}</div></div></div>` });
  if (finds.length) scenes.push({ html: `<div class="p-kicker">Best finds</div><h2 class="big mid">New to you in ${year}.</h2><div class="say">Artists you hadn't played before, and then couldn't stop.</div>
      <div class="signings">${finds.slice(0, 6).map((a, i) => `<div class="signing" style="animation-delay:${i * 110}ms">${art(a.image, a.artist_name, "round")}<b>${esc(a.artist_name)}</b><span>since ${dateFmt(a.first_ts, { month: "short", day: "numeric" })} · ${fmt(a.plays)} plays</span></div>`).join("")}</div>` });
  if (album) scenes.push({ html: `<div class="track-one">${pic(big(album), album.album_name, "hero")}<div><div class="p-kicker">Album of the year</div><h2 class="big mid">${esc(album.album_name)}</h2><div class="say">by <b>${esc(album.artist_name)}</b>. <b>${fmt(album.plays)} plays</b> across ${fmt(album.songs)} of its songs.</div></div></div>` });
  if (eras.length > 1) scenes.push({ dur: 12000, html: `<div class="p-kicker">The eras</div><h2 class="big mid">You were ${eras.length} different people.</h2>
      <div class="discs">${eras.map((e, i) => `<div style="animation:sceneIn .5s ${i * 90}ms backwards">${pic(big(e.anthem), e.artist)}<b>${MON(Math.max(e.from, from) + 43200)}</b><span>${esc(e.artist)}</span></div>`).join("")}</div>` });
  if (lost) scenes.push({ html: `<div class="hidden-track"><div class="p-kicker">The one that got away</div><h2 class="big mid">${esc(lost.track_name)}</h2>${art(big(lost), lost.track_name)}
      <div class="say">by ${esc(lost.artist_name)}. <b>${fmt(lost.plays)} plays</b>, then nothing since ${dateFmt(lost.last_ts, { month: "long", day: "numeric" })}.</div></div>` });
  scenes.push({ sound: "reveal", seed: seed + "end", html: `<div class="box-end"><div class="poster">${poster}</div><div><div class="p-kicker">That's a wrap</div><h2 class="big mid">${year}, in a box.</h2>
      <div class="p-actions">${dlButton("box", "Save poster").replace(" ghost", "")}<button class="p-cta ghost" data-again>↺ Play it again</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div>${P.years.length > 1 ? `<div style="margin-top:22px">${pick.replace(";justify-content:center", "").replace("justify-content:center", "")}</div>` : ""}</div></div>`,
    after: (sc) => { bindYears(sc); $("[data-again]", sc).onclick = () => show("box", { year }); } });
  runStory(scenes);
}

/* ── Records to Go: turn a stretch of your history into a Spotify playlist ── */
async function mixRecords() {
  const [ins, rel, er] = await Promise.all([api("/api/insights?range=all"), api("/api/play/releases"), api("/api/play/eras")]);
  const out = [], top = (f, t, n) => async () => (await api(`/api/top?kind=tracks&limit=${n}&range=custom&from=${Math.floor(f)}&to=${Math.floor(t)}`)).items;
  if (ins.forgotten.length >= 5) out.push({ key: "forgotten", title: "Forgotten Favourites", sub: "Songs you wore out and haven't touched in 6 months", cover: ins.forgotten, load: async () => ins.forgotten });
  for (const y of P.years.slice().reverse().slice(0, 3)) out.push({ key: "year" + y.year, title: `${y.year}: The Hits`, sub: "Your 50 most played of the year", load: top(new Date(y.year, 0, 1) / 1000, new Date(y.year + 1, 0, 1) / 1000, 50) });
  for (const m of rel.months.slice(0, 6)) out.push({ key: "month" + m.date, title: m.label, sub: "That month's 25", cover: [m.top], load: top(m.from, m.to, 25) });
  for (const e of er.eras.slice().reverse()) out.push({ key: "era" + e.from, title: e.title, sub: "An era, in 20 songs", cover: [e.anthem], load: top(e.from, e.to, 20) });
  return out;
}
async function renderMix(opts = {}) {
  STAGE().innerHTML = loading("Pulling records off the shelf…");
  const records = await mixRecords();
  if (!records.length) { STAGE().innerHTML = `<div class="p-empty">Not enough listening yet to press a playlist.</div>`; return; }
  const open = opts.key && records.find((r) => r.key === opts.key);
  if (open) return showRecord(open);
  const first = records.find((r) => r.key.startsWith("year"));
  if (first) first.cover = (await first.load()).slice(0, 4);
  if (P.view !== "mix") return;
  STAGE().innerHTML = `<div class="disco"><div class="p-kicker">Records to go</div><h1>Take one with you.</h1>
    <p class="say" style="color:rgba(${CRGB},.6);margin:0 0 26px">Pick a record, check the tracklist, and save it to Spotify as a private playlist.</p>
    <div class="crate">${records.map((r) => `<button class="sleeve" data-mix="${esc(r.key)}"><div class="sl">${vinylHTML(big((r.cover || [])[0]), r.key)}${coverSVG("mix" + r.key, { title: r.title, subtitle: "mixtape", imgs: (r.cover || []).map(big) })}</div><h3>${esc(r.title)}</h3><p>${esc(r.sub)}</p></button>`).join("")}</div></div>`;
  $$("[data-mix]", STAGE()).forEach((b) => (b.onclick = () => showRecord(records.find((r) => r.key === b.dataset.mix))));
}
async function showRecord(rec) {
  STAGE().innerHTML = loading("Writing the tracklist…");
  const tracks = await settle(rec.load, (d) => d.slice(0, 8));
  if (P.view !== "mix") return;
  STAGE().innerHTML = `<div class="disco"><div class="p-kicker">Records to go · ${tracks.length} songs</div><h1>${esc(rec.title)}</h1>
    <div class="p-actions" style="margin:6px 0 20px"><button class="p-cta" id="mixSave">♫ Save to Spotify</button><button class="p-cta ghost" id="mixCopy">Copy list</button><button class="p-cta ghost" data-game="mix">All records</button></div>
    <div class="say" id="mixResult" style="font-size:15px;margin-bottom:10px"></div>
    <div class="ep-list">${tracks.map((t, i) => `<div class="p-row"><span class="n">${i + 1}</span>${art(t.image, t.track_name)}<div style="min-width:0;text-align:left"><div class="t1">${esc(t.track_name)}</div><div class="t2">${esc(t.artist_name)}</div></div><span class="t2">×${fmt(t.plays)}</span></div>`).join("")}</div></div>`;
  $("#mixCopy").onclick = async () => { await navigator.clipboard.writeText(tracks.map((t, i) => `${i + 1}. ${t.track_name} - ${t.artist_name}`).join("\n")); toast("Tracklist copied."); };
  $("#mixSave").onclick = async () => {
    const btn = $("#mixSave"), say = $("#mixResult");
    btn.disabled = true; say.textContent = "Pressing your playlist…";
    try {
      const r = await api("/api/playlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: `encore · ${rec.title}`, tracks: tracks.map((t) => ({ track_id: t.track_id, track_name: t.track_name, artist_name: t.artist_name })) }) });
      if (r.need_login) {
        say.innerHTML = `Spotify needs your OK to create private playlists. You only do this once. <button class="p-cta" id="mixLogin" style="margin-left:8px">Continue to Spotify</button>`;
        $("#mixLogin").onclick = () => { localStorage.setItem("encorePendingMix", rec.key); location.href = r.need_login; };
        return;
      }
      say.innerHTML = `Saved <b>${fmt(r.added)} songs</b> to a private playlist${r.missing ? ` (${r.missing} weren't on Spotify)` : ""}. ${/^https:\/\/open\.spotify\.com\//.test(r.url || "") ? `<a class="p-cta" style="margin-left:8px;text-decoration:none" href="${esc(r.url)}" target="_blank" rel="noopener">Open in Spotify ↗</a>` : ""}`;
    } catch (e) { say.textContent = e.message; btn.disabled = false; }
  };
}
function resumeMix() {   // back from Spotify's permission page: reopen the record you were saving
  const key = localStorage.getItem("encorePendingMix");
  if (!key) return;
  localStorage.removeItem("encorePendingMix");
  openPlay("mix", { key });
}

/* ── Chart Race: your top artists climbing through the year, drawn on a canvas so it can be saved as a video ── */
let race = null;
function stopRace() { if (race) { cancelAnimationFrame(race.raf); if (race.rec && race.rec.state !== "inactive") { race.cancelled = true; race.rec.stop(); } race = null; } }
const RACE_STEP = 650;   // milliseconds per week
const raceState = () => ({ y: new Map(), max: 0, t: null, accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() });
// Values glide between weeks (linear), and each bar's position eases toward its new rank, so nothing jumps or stops.
function drawRace(ctx, d, pics, ms, st = raceState()) {
  const W = 720, H = 1280, n = d.frames.length, pos = Math.max(0, Math.min(n - 1, ms / RACE_STEP)), i = Math.floor(pos), k = pos - i, j = Math.min(i + 1, n - 1);
  const rows = [];
  // values grow smoothly; places follow the coming week's standings, so close rivals swap once a week instead of jittering
  for (const name in d.series) { const s = d.series[name], v = s[i] + (s[j] - s[i]) * k; if (v > 0) rows.push({ n: name, v, w: s[j] }); }
  rows.sort((a, b) => b.w - a.w || (a.n < b.n ? -1 : 1));
  if (st.t == null || ms < st.t) { st.y.clear(); st.max = 0; st.t = ms; }
  const dt = ms - st.t, ease = 1 - Math.exp(-dt / 120), cap = dt / 50, first = !st.y.size;   // cap: at most one place per 50ms, so big climbs slide
  st.t = ms;
  rows.forEach((r, idx) => {
    const target = Math.min(idx, 11), cur = st.y.has(r.n) ? st.y.get(r.n) : first ? target : 11;
    r.rank = cur + Math.max(-cap, Math.min(cap, (target - cur) * ease)); st.y.set(r.n, r.rank);
  });
  const mx = Math.max(1, ...rows.map((r) => r.v));
  st.max = st.max ? st.max + (mx - st.max) * Math.min(1, ease * 1.6) : mx;
  const max = Math.max(1, st.max);
  ctx.fillStyle = BG0; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
  ctx.fillStyle = CREAM; ctx.globalAlpha = 0.6; ctx.font = `800 22px ${SANS}`; ctx.fillText(`THE CHART RACE · ${d.year}`, 48, 76); ctx.globalAlpha = 1;
  const ts = d.frames[i].ts + (d.frames[j].ts - d.frames[i].ts) * k - 3 * 86400;
  ctx.font = `500 96px ${SERIF}`; ctx.fillText(new Date(ts * 1000).toLocaleDateString(undefined, { month: "long" }), 44, 180);
  ctx.fillStyle = `rgba(${CRGB},.12)`; ctx.fillRect(48, 206, W - 96, 6);
  ctx.fillStyle = st.accent || "#ff7a45"; ctx.fillRect(48, 206, (W - 96) * (n > 1 ? pos / (n - 1) : 1), 6);
  for (let q = rows.length - 1; q >= 0; q--) {
    const r = rows[q];
    if (r.rank > 10.2 || r.v <= 0) continue;
    const y = 236 + r.rank * 92, w = 130 + (W - 96 - 130) * Math.min(1, r.v / max), p = pal(r.n);
    ctx.globalAlpha = Math.max(0, Math.min(1, (9.9 - r.rank) / 0.7));
    ctx.fillStyle = p.b; ctx.beginPath(); ctx.roundRect(48, y, w, 80, 40); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(88, y + 40, 36, 0, Math.PI * 2); ctx.clip();
    const im = pics.get(r.n);
    if (im) ctx.drawImage(im, 52, y + 4, 72, 72); else { ctx.fillStyle = p.a; ctx.fillRect(52, y + 4, 72, 72); }
    ctx.restore();
    ctx.fillStyle = CREAM; ctx.font = `600 28px ${SANS}`; ctx.fillText(trunc(r.n, 24), 140, y + 37);
    ctx.globalAlpha *= 0.75; ctx.font = `500 22px ${SANS}`; ctx.fillText(`${fmt(Math.round(r.v))} plays`, 140, y + 67);
  }
  ctx.globalAlpha = 0.8; ctx.textAlign = "right"; ctx.fillStyle = CREAM; ctx.font = `italic 34px ${SERIF}`; ctx.fillText("encore", W - 48, H - 40);
  ctx.textAlign = "left"; ctx.font = `500 22px ${SANS}`; ctx.globalAlpha = 0.5; ctx.fillText(trunc(userName(), 30), 48, H - 40); ctx.globalAlpha = 1;
}
async function renderRace(opts = {}) {
  STAGE().innerHTML = loading("Lining the artists up…");
  const year = opts.year || +(String(P.range).match(/^year:(\d+)/) || [])[1] || Math.max(...P.years.map((y) => y.year));
  const d = await settle(() => api(`/api/play/race?year=${year}`), (x) => []);
  const pics = new Map();
  const loadPics = (images) => Promise.all(Object.entries(images).filter(([n, u]) => u && !pics.has(n)).map(([n, u]) => new Promise((done) => {
    const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => { pics.set(n, im); done(); }; im.onerror = done; setTimeout(done, 6000); im.src = u; })));
  await loadPics(d.images);
  if (P.view !== "race") return;
  const years = `<div class="p-ranges" style="margin:0">${P.years.slice().reverse().map((y) => `<button data-ry="${y.year}" class="${y.year === year ? "on" : ""}">${y.year}</button>`).join("")}</div>`;
  const bindYears = () => $$("[data-ry]", STAGE()).forEach((b) => (b.onclick = () => show("race", { year: +b.dataset.ry })));
  if (d.frames.length < 3) { STAGE().innerHTML = `<div class="p-empty">${year} doesn't have enough weeks yet for a race.${P.years.length > 1 ? years : ""}</div>`; bindYears(); return; }
  const canRecord = !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
  STAGE().innerHTML = `<div class="race-wrap"><canvas id="raceCv" width="720" height="1280" aria-label="Animated chart of your top artists week by week"></canvas>
    <div class="race-side"><div class="p-kicker">Chart race · ${year}</div><h1 class="serif">Who stayed on top?</h1>
      <div class="p-actions"><button class="p-cta" id="racePlay">❚❚ Pause</button><button class="p-cta ghost" id="raceAgain">↺ Restart</button>${canRecord ? `<button class="p-cta ghost" id="raceSave">↓ Save video</button>` : ""}</div>
      <p class="say" style="font-size:13px;opacity:.6" id="raceNote">About ${Math.round((d.frames.length * RACE_STEP) / 1000)} seconds.</p>${P.years.length > 1 ? years : ""}<div class="p-actions"><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div></div>`;
  bindYears();
  const cv = $("#raceCv"), ctx = cv.getContext("2d"), total = (d.frames.length - 1) * RACE_STEP;
  race = { raf: 0, t: 0, playing: true, last: null, rec: null, st: raceState(), dirty: true };
  const me = race;
  const tick = (now) => {
    if (race !== me) return;
    if (me.playing) me.t += me.last == null ? 0 : Math.min(100, now - me.last);
    me.last = now;
    if (me.playing || me.dirty) { drawRace(ctx, d, pics, me.t, me.st); me.dirty = false; }   // nothing to redraw while paused
    if (me.rec && me.rec.state === "recording" && me.t > total + 2000) me.rec.stop();
    if (me.t > total + 2500) { me.playing = false; $("#racePlay").textContent = "▶ Play"; }
    me.raf = requestAnimationFrame(tick);
  };
  drawRace(ctx, d, pics, 0, me.st);
  me.raf = requestAnimationFrame(tick);
  $("#racePlay").onclick = () => { me.dirty = true; if (me.t > total + 2500) me.t = 0; me.playing = !me.playing; $("#racePlay").textContent = me.playing ? "❚❚ Pause" : "▶ Play"; };
  $("#raceAgain").onclick = () => { me.dirty = true; me.t = 0; me.playing = true; $("#racePlay").textContent = "❚❚ Pause"; };
  if (canRecord) $("#raceSave").onclick = () => {
    if (me.rec && me.rec.state === "recording") return;
    const type = ["video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
    const chunks = [], rec = new MediaRecorder(cv.captureStream(30), { mimeType: type, videoBitsPerSecond: 5e6 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      if (me.cancelled) return;
      const ext = type.startsWith("video/mp4") ? "mp4" : "webm", name = `encore-chart-race-${year}.${ext}`, blob = new Blob(chunks, { type });
      const btn = $("#raceSave"), note = $("#raceNote"); btn.disabled = false; btn.textContent = "↓ Save video"; note.textContent = "Your video is ready.";
      const file = new File([blob], name, { type: type.split(";")[0] }), url = URL.createObjectURL(blob);
      if (matchMedia("(pointer: coarse)").matches && navigator.canShare && navigator.canShare({ files: [file] })) {
        note.innerHTML = `Your video is ready. <button class="p-cta" id="raceShare">Share video</button>`;   // phones need a fresh tap to share
        $("#raceShare").onclick = () => navigator.share({ files: [file] }).catch(() => {});
      } else { const a = document.createElement("a"); a.href = url; a.download = name; a.click(); toast("Saved " + name); }
    };
    me.rec = rec; me.t = 0; me.playing = true; me.last = null;
    rec.start();
    $("#raceSave").disabled = true; $("#raceSave").textContent = "● Recording…";
    $("#raceNote").textContent = "Keep this screen open until it finishes.";
  };
}

/* ── wiring ── */
$("#playBtn").onclick = () => openPlay();
$("#pClose").onclick = closePlay;
const sndBtn = $("#pSound");
const paintSnd = () => { sndBtn.textContent = Snd.on ? "♪ Sound on" : "♪ Sound off"; sndBtn.classList.toggle("off", !Snd.on); };
sndBtn.onclick = () => { Snd.toggle(); paintSnd(); };
paintSnd();
$("#pBack").onclick = () => show("hub");
PLAY.addEventListener("click", (e) => {
  const g = e.target.closest("[data-game]");
  if (g) return show(g.dataset.game);
  const pr = e.target.closest("[data-prange]");
  if (pr) { P.range = pr.dataset.prange; return show(P.view === "card" || P.view === "ug" ? P.view : "hub"); }
  const dl = e.target.closest("[data-dl]");
  if (dl && downloads[dl.dataset.dl]) downloadSVG(...downloads[dl.dataset.dl]);
});
document.addEventListener("keydown", (e) => {
  if (PLAY.hidden) return;
  if (e.key === "Escape") { e.stopImmediatePropagation(); P.view === "hub" ? closePlay() : show("hub"); return; }
  if (story && (e.key === "ArrowRight" || e.key === " ")) { e.preventDefault(); story.step(1); }
  if (story && e.key === "ArrowLeft") story.step(-1);
  if (P.view === "h2h" && H && !H.locked && (e.key === "ArrowLeft" || e.key === "ArrowRight")) h2hPick(e.key === "ArrowLeft" ? 0 : 1);
}, true);
let prz; addEventListener("resize", () => { clearTimeout(prz); prz = setTimeout(() => { if (P.view === "tm" && T && !PLAY.hidden) tmDraw(); }, 120); });
if (location.hash === "#play") openPlay();
function openDuetFromHash() {
  if (!location.hash.startsWith("#duet=")) return;
  const code = location.hash.slice(6);
  history.replaceState(null, "", location.pathname);
  // wait for app.js to finish detecting the mode and loading status before opening
  const wait = setInterval(() => { if (S.status) { clearInterval(wait); openPlay("duet", { code }); } }, 150);
}
openDuetFromHash();
const mixWait = setInterval(() => { if (S.status) { clearInterval(mixWait); resumeMix(); } }, 300);
addEventListener("hashchange", openDuetFromHash);
