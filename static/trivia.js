"use strict";
/* Artist Trivia: guess the artist from the numbers your listening left behind. Clues arrive one at a time; the fewer you need, the more it scores. */
const TV = { best: +(localStorage.getItem("encoreTriviaBest") || 0), g: null };
const TV_ROUNDS = 10, TV_MAX = 5;

function tvClues(a, rank, total, who) {   // who: null = your own library, else the friend's name
  const you = who ? esc(who) : "You", your = who ? esc(who) + "'s" : "your", has = who ? "has" : "have";
  const hrs = a.ms / 36e5, g = (a.genres || [])[0], name = a.artist_name, words = name.split(/\s+/), per = a.plays / Math.max(1, a.tracks);
  // deliberately blurry at first: ranges, not exact figures; the precise numbers only come at the end
  const band = (x, cuts) => { const i = cuts.findIndex((c) => x < c); return i <= 0 ? `under ${cuts[0]}` : i < 0 ? `over ${cuts[cuts.length - 1]}` : `${cuts[i - 1]} to ${cuts[i]}`; };
  const oneIn = total && a.plays ? Math.round(total / a.plays) : 0, roundN = oneIn >= 100 ? Math.round(oneIn / 10) * 10 : oneIn;
  return [
    `${you} ${has} spent <b>${band(hrs, [2, 5, 10, 25, 50, 100, 250, 500])} hours</b> with this artist.`,
    `${you} ${has} played <b>${band(a.tracks, [3, 6, 12, 25, 50, 100, 200])} different songs</b> of theirs, at ${per >= 40 ? "a heavy" : per >= 15 ? "a steady" : per >= 6 ? "a light" : "a passing"} <b>${Math.round(per)}</b> plays per song on average.`,
    oneIn ? `About <b>1 in every ${roundN}</b> songs ${who ? "they play" : "you play"} is by them.` : `A small slice of ${your} plays.`,
    `In ${your} library they sit ${rank <= 3 ? "on the <b>podium</b>" : rank <= 10 ? "in the <b>top 10</b>" : rank <= 25 ? "in the <b>top 25</b>" : "<b>outside the top 25</b>"}. ${g ? `Genre: <b>${esc(g)}</b>.` : "No genre on file."}`,
    `It's exactly <b>#${rank}</b>. The name starts with <b>${esc(name[0].toUpperCase())}</b> and has <b>${name.replace(/\s/g, "").length} letters</b> across ${words.length} ${words.length === 1 ? "word" : "words"}.`,
  ];
}


/* ── friend challenge: a link carries ten of YOUR artists with their numbers; the friend guesses who each one is ── */
const tvBase = () => MODE === "local" ? location.origin + location.pathname.replace(/index\.html$/, "") : (window.ENCORE_CONFIG || {}).publicUrl || location.origin + "/";
async function tvLink() {
  const pool = [...TV.items].sort(() => Math.random() - .5).slice(0, TV_ROUNDS);
  const r = pool.map((a) => [a.artist_name, a.image || "", Math.round(a.ms), a.tracks, a.plays, a.rank, (a.genres || [])[0] || "", tvNear(a, 3).map((x) => x.artist_name)]);
  return tvBase() + "#trivia=" + await packCode({ v: 1, k: "tv", n: userName(), t: TV.total, r });
}
// untrusted link: rebuild every round from clamped, typed fields
function tvCheck(o) {
  if (!o || o.v !== 1 || o.k !== "tv" || !Array.isArray(o.r) || o.r.length < 3 || o.r.length > 12) throw new Error("shape");
  const n = (x, hi) => Math.max(0, Math.min(hi, Math.round(+x) || 0)), t = (x, k) => String(x || "").replace(/[<>]/g, "").slice(0, k);
  const rounds = o.r.map((r) => {
    if (!Array.isArray(r) || !Array.isArray(r[7]) || r[7].length !== 3) throw new Error("round");
    const a = { artist_name: t(r[0], 60) || "Unknown", image: /^https:\/\/[a-z0-9.-]*scdn\.co\//.test(String(r[1])) ? String(r[1]).slice(0, 300) : "", ms: n(r[2], 1e11), tracks: n(r[3], 1e6) || 1, plays: n(r[4], 1e8), rank: n(r[5], 999) || 1, genres: r[6] ? [t(r[6], 40)] : [] };
    return { a, decoys: r[7].map((d) => ({ artist_name: t(d, 60) || "Someone" })) };
  });
  return { name: t(o.n, 30) || "A friend", total: n(o.t, 1e8), rounds };
}
const tvFriends = () => JSON.parse(localStorage.getItem("encoreTriviaF") || "{}");
async function tvShare() {
  const link = await tvLink();
  try { if (navigator.share) { await navigator.share({ title: "encore trivia", text: "Guess my top artists from my stats", url: link }); return; } } catch { /* cancelled */ }
  try { await navigator.clipboard.writeText("Guess my top artists from my stats in encore: " + link); toast("Challenge link copied. Send it to a friend."); } catch { prompt("Copy this link and send it to a friend:", link); }
}

async function renderTrivia(opts = {}) {
  TV.friend = null;
  if (opts.code) { try { TV.friend = tvCheck(await unpackRaw(opts.code)); } catch { toast("That challenge link didn't come through. Ask them to send it again."); } }
  STAGE().innerHTML = loading("Reading your numbers…");
  const [ar, ov] = await Promise.all([api("/api/top?kind=artists&limit=40&range=all"), api("/api/overview?range=all")]);
  if (P.view !== "trivia") return;
  const items = ar.items.map((a, i) => ({ ...a, rank: i + 1 }));
  if (items.length < 8 && !TV.friend) { STAGE().innerHTML = `<div class="p-empty">Trivia needs at least 8 artists in your history. Listen a little more, or load the demo.</div>`; return; }
  TV.items = items; TV.total = (ov && (ov.plays || (ov.counts && ov.counts.plays))) || items.reduce((n, a) => n + a.plays, 0);
  tvIntro();
}

function tvIntro() {
  const F = TV.friend, rec = F ? tvFriends()[F.name] : null, canSend = TV.items.length >= 8;
  STAGE().innerHTML = `<div class="game tv"><div class="p-kicker">Artist Trivia</div><h1>${F ? `${esc(F.name)} challenged you.` : "Who is it?"}</h1>
    ${F ? `<p class="sub2" style="max-width:560px;margin:0 auto 22px">${F.rounds.length} artists from <b>${esc(F.name)}</b>'s listening, described by their numbers. Guess who each one is, the fewer clues the better. ${rec ? `Your last score on them: <b>${rec.last}</b> (best ${rec.best}).` : ""}</p>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="tvGo">Start</button>${canSend ? `<button class="p-cta ghost" id="tvShare">Challenge them back</button>` : ""}<button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>` : ""}
    ${F ? "" : `
    <p class="sub2" style="max-width:560px;margin:0 auto 22px">Ten rounds. Each one is an artist from your own listening, described only by numbers. Clues start vague (ranges, not exact numbers), the wrong answers are artists you play about as much, and the picture sharpens as you go. The fewer clues you need, the more you score (up to 5 a round). Send a friend a round of <i>your</i> artists and see how well they know you.</p>
    <p class="sub2" style="font-size:14px">Your best: <b>${TV.best}</b> / ${TV_ROUNDS * TV_MAX}</p>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="tvGo">Start</button><button class="p-cta ghost" id="tvShare">Challenge a friend</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`}`;
  $("#tvGo").onclick = tvStart; const sh = $("#tvShare"); if (sh) sh.onclick = tvShare;
}

// wrong answers are picked from artists ranked right around the real one, so rank and size can't give it away
function tvNear(a, n) {
  const close = TV.items.filter((x) => x.artist_name !== a.artist_name).sort((x, y) => Math.abs(x.rank - a.rank) - Math.abs(y.rank - a.rank)).slice(0, 7);
  return close.sort(() => Math.random() - .5).slice(0, n);
}

function tvStart() {
  const F = TV.friend, pool = F ? F.rounds.map((r) => ({ ...r.a, _decoys: r.decoys })) : [...TV.items].sort(() => Math.random() - .5).slice(0, TV_ROUNDS);
  TV.g = { pool, n: 0, score: 0, streak: 0, bestStreak: 0, log: [] };
  Snd.needle(); tvRound();
}

function tvRound() {
  const g = TV.g;
  if (g.n >= g.pool.length) return tvEnd();
  const a = g.pool[g.n];
  const F = TV.friend, decoys = F ? a._decoys : tvNear(a, 3);
  g.cur = { a, clues: tvClues(a, a.rank, F ? F.total : TV.total, F ? F.name : null), shown: 1, options: [a, ...decoys].sort(() => Math.random() - .5), done: false };
  tvDraw();
}

function tvDraw(result) {
  const g = TV.g, c = g.cur, blur = result ? 0 : Math.max(0, 34 - c.shown * 7), pts = TV_MAX + 1 - c.shown;
  STAGE().innerHTML = `<div class="game tv"><div class="p-kicker">Round ${g.n + 1} of ${g.pool.length} · ${g.score} pts${g.streak > 1 ? ` · 🔥 ${g.streak} in a row` : ""}</div>
    <div class="tv-card"><div class="tv-pic ${result ? "open" : ""}"><img alt="" src="${esc(c.a.image || "")}" style="filter:blur(${blur}px) ${result ? "" : "saturate(.6)"}"><span>${result ? esc(c.a.artist_name) : "?"}</span></div>
      <ol class="tv-clues">${c.clues.slice(0, c.shown).map((t, i) => `<li style="animation-delay:${i === c.shown - 1 ? 0 : 0}ms">${t}</li>`).join("")}</ol>
      ${result ? "" : `<div class="tv-worth">Worth <b>${pts}</b> ${pts === 1 ? "point" : "points"} now</div>`}</div>
    <div class="tv-opts">${c.options.map((o, i) => `<button class="tv-opt ${result ? (o === c.a ? "right" : result.pick === o ? "wrong" : "dim") : ""}" data-o="${i}" ${result ? "disabled" : ""}>${esc(o.artist_name)}</button>`).join("")}</div>
    <div class="p-actions" style="justify-content:center">${result ? `<p class="tv-say" style="width:100%">${result.text}</p><button class="p-cta" id="tvNext">${g.n + 1 >= g.pool.length ? "See your score" : "Next artist"}</button>`
      : `<button class="p-cta ghost" id="tvClue" ${c.shown >= c.clues.length ? "disabled" : ""}>Another clue (−1)</button>`}</div></div>`;
  $$("[data-o]").forEach((el) => (el.onclick = () => tvPick(c.options[+el.dataset.o])));
  const more = $("#tvClue"); if (more) more.onclick = () => { c.shown++; Snd.tick(); tvDraw(); };
  const nx = $("#tvNext"); if (nx) nx.onclick = () => { g.n++; tvRound(); };
}

function tvPick(o) {
  const g = TV.g, c = g.cur, ok = o === c.a, pts = ok ? TV_MAX + 1 - c.shown : 0;
  if (ok) { g.score += pts; g.streak++; g.bestStreak = Math.max(g.bestStreak, g.streak); Snd.reveal("win"); } else { g.streak = 0; Snd.miss(); }
  g.log.push({ name: c.a.artist_name, ok, pts });
  tvDraw({ pick: o, text: ok ? `Yes, <b>${esc(c.a.artist_name)}</b>. ${pts} ${pts === 1 ? "point" : "points"}${c.shown === 1 ? " on the first clue" : ` with ${c.shown} clues`}.` : `That was <b>${esc(c.a.artist_name)}</b>.` });
}

function tvEnd() {
  const g = TV.g, max = TV_ROUNDS * TV_MAX, right = g.log.filter((x) => x.ok).length, isBest = g.score > TV.best;
  const F = TV.friend; let rec = null;
  if (F) { const all = tvFriends(), r = all[F.name] || { best: 0 }; r.last = g.score; r.best = Math.max(r.best, g.score); all[F.name] = r; localStorage.setItem("encoreTriviaF", JSON.stringify(all)); rec = r; }
  else if (isBest) { TV.best = g.score; localStorage.setItem("encoreTriviaBest", String(g.score)); }
  const grade = g.score >= max * .8 ? "You know your own taste cold." : g.score >= max * .5 ? "Not bad. You know your regulars." : g.score >= max * .25 ? "Your numbers are stranger than you think." : "Who is this person listening to your music?";
  STAGE().innerHTML = `<div class="game tv" style="padding-top:6vh"><div class="p-kicker">${F ? `Against ${esc(F.name)}` : isBest ? "New best" : "Final score"}</div><h1 style="font-size:clamp(46px,7vw,92px)">${g.score}<span style="font-size:.4em;opacity:.5"> / ${max}</span></h1>
    <p class="sub2" style="font-size:18px">${F ? `${g.score >= max * .8 ? `You know ${esc(F.name)} well.` : g.score >= max * .5 ? `You know ${esc(F.name)} a bit.` : `${esc(F.name)} is a mystery to you.`} Best so far: ${rec.best}.` : grade} ${right} of ${g.log.length} right, best streak ${g.bestStreak}.</p>
    <div class="tv-log">${g.log.map((x) => `<span class="${x.ok ? "ok" : "no"}">${x.ok ? "✓" : "✗"} ${esc(x.name)}</span>`).join("")}</div>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="tvAgain">Play again</button><button class="p-cta ghost" id="tvShare">${F ? "Challenge them back" : "Challenge a friend"}</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`;
  $("#tvAgain").onclick = tvStart;
  $("#tvShare").onclick = tvShare;
}

/* a challenge link opens the game straight away */
function tvOpenFromHash() {
  if (!location.hash.startsWith("#trivia=")) return;
  const code = location.hash.slice(8);
  history.replaceState(null, "", location.pathname);
  const wait = setInterval(() => { if (S.status) { clearInterval(wait); openPlay("trivia", { code }); } }, 150);
}
tvOpenFromHash(); addEventListener("hashchange", tvOpenFromHash);
