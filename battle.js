"use strict";
/* Artist Battler — your top artists become cards. Build a deck within a budget, arm spell cards your own listening has unlocked,
   and duel the crate (your lower-ranked artists, playing against you). Uses the helpers in play.js and app.js. */

const BT = { cards: [], spells: [], deck: [], diff: "normal", g: null, ready: false };
const BT_BUDGET = 12, BT_LP = 100, BT_KEY = "encoreBattle";
const BT_TYPES = { bass: ["Bass", "strings"], strings: ["Strings", "voice"], voice: ["Voice", "wild"], wild: ["Wild", "bass"] };   // each beats the one after it
const BT_RARITY = [["legend", "Legendary", 4, 3], ["epic", "Epic", 3, 10], ["rare", "Rare", 2, 25], ["common", "Common", 1, 1e9]];   // [class, name, cost, up to rank]
const BT_DIFF = { easy: ["Easy", .9], normal: ["Normal", 1], hard: ["Hard", 1.14] };

function btType(a) {
  const g = (a.genres || []).join(" ").toLowerCase();
  if (/hip|rap|trap|drill|grime|house|techno|dance|electro|dubstep|bass|phonk/.test(g)) return "bass";
  if (/rock|metal|punk|indie|alt|grunge|emo|shoegaze|blues|country/.test(g)) return "strings";
  if (/pop|r&b|soul|folk|singer|gospel|jazz|vocal/.test(g)) return "voice";
  return ["bass", "strings", "voice", "wild"][hashHue(a.artist_name) % 4];   // no genre on record: a steady pick from the name
}
function btCards(items) {
  const pool = items.filter((a) => a.plays > 0).slice(0, 40), mp = Math.max(...pool.map((a) => a.plays)), mt = Math.max(...pool.map((a) => a.tracks || 1));
  const scale = (x, m) => Math.round(18 + 81 * Math.sqrt(x / m));   // your #1 sits near 99; a long-tail artist is far weaker
  return pool.map((a, i) => {
    const r = BT_RARITY.find((x) => i + 1 <= x[3]);
    return { id: "a" + i, name: a.artist_name, image: a.image, rank: i + 1, plays: a.plays, tracks: a.tracks || 1, atk: scale(a.plays, mp), def: scale(a.tracks || 1, mt), type: btType(a), rar: r[0], rarName: r[1], cost: r[2] };
  });
}
// Spell cards: each is unlocked by something in your own listening, and can be cast once per duel.
function btSpells(ov, clock) {
  const grid = (clock && clock.grid) || [], tot = grid.flat().reduce((a, b) => a + b, 0) || 1, night = grid.reduce((n, d) => n + d.slice(0, 5).reduce((a, b) => a + b, 0), 0) / tot;
  const c = (ov && ov.current) || {}, streak = c.best_streak || 0, days = c.days || 0, artists = c.artists || 0;
  return [
    { id: "unbroken", name: "Unbroken", ok: streak >= 7, need: `A 7-day listening streak (best: ${streak})`, text: "Your card's DEF ×1.35 this round.", def: 1.35 },
    { id: "night", name: "Night Owl", ok: night >= .08, need: `8% of your listening after midnight (${Math.round(night * 100)}%)`, text: "Your card's ATK ×1.3 this round.", atk: 1.3 },
    { id: "loyal", name: "Loyalty", ok: true, need: "", text: "ATK ×1.4 if your card has 500+ plays from you.", atk: 1.4, when: (card) => card.plays >= 500 },
    { id: "veteran", name: "Veteran", ok: days >= 180, need: `180 days of listening (${days})`, text: "ATK and DEF ×1.15.", atk: 1.15, def: 1.15 },
    { id: "explorer", name: "Explorer", ok: artists >= 60, need: `60 different artists (${artists})`, text: "Restore 15 LP after the clash.", heal: 15 },
  ];
}
const btCost = (ids) => ids.reduce((n, id) => n + BT.cards.find((c) => c.id === id).cost, 0);
const btVal = (c) => c.atk + c.def;
// The strongest 5 cards that fit the budget (a small knapsack, so the whole budget gets used well).
function btAutoDeck(pool = BT.cards, budget = BT_BUDGET, exclude = []) {
  const items = pool.filter((x) => !exclude.includes(x.id));
  let best = Array.from({ length: 6 }, () => Array(budget + 1).fill(null));   // best[k][b]: { v, ids } using k cards and exactly b budget
  best[0][0] = { v: 0, ids: [] };
  for (const c of items) for (let k = 4; k >= 0; k--) for (let b = budget - c.cost; b >= 0; b--) {
    const from = best[k][b]; if (!from) continue;
    const v = from.v + btVal(c), to = best[k + 1][b + c.cost];
    if (!to || v > to.v) best[k + 1][b + c.cost] = { v, ids: [...from.ids, c.id] };
  }
  const top = best[5].filter(Boolean).sort((a, b) => b.v - a.v)[0];
  return top ? top.ids : items.slice(0, 5).map((c) => c.id);
}
function btRecord(win) {
  const r = JSON.parse(localStorage.getItem(BT_KEY) || '{"w":0,"l":0}'); win === true ? r.w++ : win === false ? r.l++ : 0;
  if (win !== undefined) localStorage.setItem(BT_KEY, JSON.stringify(r)); return r;
}


/* ── friend duels: a deck travels as a link (#battle=…). They fight your deck, steered by the crate's brain, and you can send yours back. ── */
const btBase_ = () => MODE === "local" ? location.origin + location.pathname.replace(/index\.html$/, "") : (window.ENCORE_CONFIG || {}).publicUrl || location.origin + "/";
const btPayload = () => ({ v: 1, n: userName(), c: BT.deck.map((id) => BT.cards.find((c) => c.id === id)).map((c) => [c.name, c.image || "", c.atk, c.def, c.type, c.rank, c.plays, c.tracks]), s: BT.spells.filter((x) => x.ok).map((x) => x.id) });
const btLink = async () => btBase_() + "#battle=" + await packCode(btPayload());
// A link is untrusted input: rebuild every card from clamped, checked fields and re-price the deck, so a hand-edited link can't bring in a broken deck.
function btCheck(o) {
  if (!o || o.v !== 1 || !Array.isArray(o.c) || o.c.length !== 5) throw new Error("shape");
  const int = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+x) || lo));
  const cards = o.c.map((r, i) => {
    const rank = int(r[5], 1, 999), rar = BT_RARITY.find((x) => rank <= x[3]);
    return { id: "f" + i, name: String(r[0] || "Unknown").slice(0, 60), image: /^https:\/\/[a-z0-9.-]*scdn\.co\//.test(String(r[1])) ? String(r[1]).slice(0, 300) : null, atk: int(r[2], 1, 99), def: int(r[3], 1, 99),
      type: BT_TYPES[r[4]] ? r[4] : "wild", rank, plays: int(r[6], 0, 1e7), tracks: int(r[7], 1, 1e6), rar: rar[0], rarName: rar[1], cost: rar[2] };
  });
  if (cards.reduce((n, c) => n + c.cost, 0) > BT_BUDGET) throw new Error("budget");
  return { name: String(o.n || "A friend").replace(/[<>]/g, "").slice(0, 30) || "A friend", cards, spells: (Array.isArray(o.s) ? o.s : []).filter((x) => typeof x === "string").slice(0, 5) };
}
const btFriends = () => JSON.parse(localStorage.getItem("encoreBattleF") || "{}");
function btFriendRecord(name, win) {
  const all = btFriends(), r = all[name] || { w: 0, l: 0 };
  if (win === true) r.w++; else if (win === false) r.l++;
  if (win !== undefined) { all[name] = r; localStorage.setItem("encoreBattleF", JSON.stringify(all)); }
  return r;
}

/* ── live duels: two players, one room on the relay, moves polled once a second. Both clients resolve every round from the same inputs,
   so they always agree; the relay only stores decks and moves. ── */
const btRelay = () => (window.ENCORE_CONFIG || {}).syncUrl || "";
async function btCall(path, method = "GET", body, secret) {
  const r = await fetch(btRelay() + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(secret ? { Authorization: "Bearer " + secret } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || "relay error"), { status: r.status });
  return j;
}
const btAttackerSide = (round) => (round % 2 === 0 ? "a" : "b");
const btOppAttacks = (g) => (BT.live ? btAttackerSide(g.round) !== BT.live.side : g.round % 2 === 0);
const BT_SAVE = "encoreLive";
const btSaved = () => { try { const o = JSON.parse(localStorage.getItem(BT_SAVE) || "null"); return o && o.room && Date.now() - o.at < 3 * 3600_000 ? o : null; } catch { return null; } };
const btSave = (L) => localStorage.setItem(BT_SAVE, JSON.stringify({ room: L.room, secret: L.secret, side: L.side, mine: L.mine, at: Date.now() }));
const btForget = () => localStorage.removeItem(BT_SAVE);
function btLiveStop() { if (BT.live && BT.live.timer) clearInterval(BT.live.timer); if (BT.live) BT.live.timer = null; }
function btLivePoll(onState) {   // polls until the view changes or the duel is over
  const L = BT.live; btLiveStop(); let fails = 0, busy = false;
  L.timer = setInterval(async () => {
    if (P.view !== "battle" || BT.live !== L) return btLiveStop();
    if (busy) return; busy = true;
    try { L.state = await btCall("/duel/" + L.room, "GET", undefined, L.secret); fails = 0; onState(L.state); }
    catch (e) { if (!e.status) console.warn("duel poll", e); if (e.status === 404) { btLiveStop(); BT.live = null; btForget(); toast("That duel has ended."); btDeckScreen(); } else if (++fails === 6) toast("Lost the connection. Still trying…"); }
    busy = false;
  }, 1000);
}
async function btLiveHost() {
  if (BT.deck.length !== 5 || btCost(BT.deck) > BT_BUDGET) return;
  let made; try { made = await btCall("/duel", "POST", { p: btPayload() }); } catch { return toast("Couldn't open a duel room. Try again in a moment."); }
  BT.live = { room: made.room, secret: made.secret, side: "a", mine: BT.deck.slice(), opp: null, my: {} };
  btSave(BT.live); btLobby();
}
function btLobby() {
  const L = BT.live, link = btBase_() + "#duel=" + L.room;
  STAGE().innerHTML = `<div class="game bt" style="padding-top:8vh"><div class="p-kicker">Live duel</div><h1>Waiting for a friend…</h1>
    <p class="sub2" style="max-width:520px;margin:0 auto 22px">Send them this link. The duel starts the moment they open it and pick their deck. Keep this page open.</p>
    <div class="bt-room">${esc(link)}</div>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="btInvite">Send the link</button><button class="p-cta ghost" id="btCancel">Cancel</button></div></div>`;
  $("#btInvite").onclick = async () => {
    try { if (navigator.share) { await navigator.share({ title: "encore live duel", text: "Duel me live in encore", url: link }); return; } } catch { /* cancelled */ }
    try { await navigator.clipboard.writeText(link); toast("Link copied. Send it to a friend."); } catch { prompt("Copy this link and send it to a friend:", link); }
  };
  $("#btCancel").onclick = () => { btLiveStop(); BT.live = null; btForget(); btDeckScreen(); };
  btLivePoll((st) => { if (st.b && !L.opp) { try { L.opp = btCheck(st.b); } catch { btLiveStop(); BT.live = null; btForget(); toast("Their deck didn't check out."); return btDeckScreen(); } btLiveStop(); btStart(); } });
}
async function btLiveJoin() {
  const inv = BT.invite; if (!inv || BT.deck.length !== 5 || btCost(BT.deck) > BT_BUDGET) return;
  let joined; try { joined = await btCall(`/duel/${inv.room}/join`, "POST", { p: btPayload() }); } catch (e) { return toast(e.status === 409 ? "That duel already has two players." : e.status === 404 ? "That duel has ended." : "Couldn't join. Try again."); }
  BT.live = { room: inv.room, secret: joined.secret, side: "b", mine: BT.deck.slice(), opp: null, my: {} };
  try { const st = await btCall("/duel/" + inv.room, "GET", undefined, joined.secret); BT.live.opp = btCheck(st.a); } catch { BT.live = null; btForget(); return toast("Couldn't load their deck."); }
  BT.invite = null; btSave(BT.live); btStart();
}
// the spell a side may cast in a round: one they declared, and haven't cast before
function btSpellOf(side, r) {
  const L = BT.live, st = L.state; if (!st) return null;
  const mv = st["m" + side][r]; if (!mv || !mv.spell) return null;
  const declared = side === L.side ? BT.spells.filter((x) => x.ok).map((x) => x.id) : L.opp.spells;
  if (!declared.includes(mv.spell)) return null;
  for (let i = 0; i < r; i++) if (st["m" + side][i] && st["m" + side][i].spell === mv.spell) return null;
  return BT.spells.find((x) => x.id === mv.spell) || null;
}
function btLiveStep() {
  const g = BT.g, L = BT.live, st = L && L.state; if (!g || !st || g.phase === "clash" || g.phase === "over") return;
  st["m" + L.side] = { ...st["m" + L.side], ...L.my };   // a poll sent before my move can land after it, so my own moves always win
  const r = g.round, oppSide = L.side === "a" ? "b" : "a", oppMove = st["m" + oppSide][r], oppAtt = btOppAttacks(g);
  // presence: the other seat hasn't been heard from for a minute
  const idle = st.now - st.seen[oppSide], gone = idle > 60000;
  if (gone !== !!L.gone) { L.gone = gone; if (g.phase !== "pick" || !oppAtt) btDraw(); }
  if (g.phase === "wait" && oppMove) {   // their attack has arrived
    g.incoming = L.opp.cards[oppMove.card]; g.cpu.hand = g.cpu.hand.filter((c) => c !== g.incoming); g.phase = "pick"; Snd.tick(); btDraw(); return;
  }
  if (g.phase === "await" && oppMove && st["m" + L.side][r]) btLiveResolve();
}
async function btLivePlay(id) {
  const g = BT.g, L = BT.live, idx = L.mine.indexOf(id); if (idx < 0) return;
  const spell = g.armed && g.left.has(g.armed) ? g.armed : null, oppAtt = btOppAttacks(g);
  g.phase = "sending";   // locked while the move is on its way
  try { await btCall(`/duel/${L.room}/move`, "POST", { secret: L.secret, round: g.round, card: idx, spell }); }
  catch { g.phase = "pick"; return toast("That move didn't send. Try again."); }
  L.my[g.round] = { card: idx, spell };
  if (spell) g.left.delete(spell);
  g.armed = null; g.phase = "await";
  try { L.state = await btCall("/duel/" + L.room, "GET", undefined, L.secret); } catch { /* the poll will catch up */ }
  if (!oppAtt) btDraw();   // I attacked: show that I'm waiting for their answer
  btLiveStep();            // I defended: their attack is already here, so this resolves the round
}
function btLiveResolve(silent) {   // silent: replaying a finished round after a reload, so no sound or animation
  const g = BT.g, L = BT.live, r = g.round, st = L.state; if (g.resolvedRound === r) return; g.resolvedRound = r; g.phase = "clash";
  const attSide = btAttackerSide(r), defSide = attSide === "a" ? "b" : "a", youAtt = attSide === L.side;
  const pick = (side) => { const mv = st["m" + side][r]; return side === L.side ? BT.cards.find((c) => c.id === L.mine[mv.card]) : L.opp.cards[mv.card]; };
  const att = pick(attSide), dfn = pick(defSide), aS = btSpellOf(attSide, r), dS = btSpellOf(defSide, r);
  const mineCard = youAtt ? att : dfn, foeCard = youAtt ? dfn : att, ownerName = (side) => (side === L.side ? "You" : esc(L.opp.name));
  g.you.hand = g.you.hand.filter((c) => c !== mineCard); g.cpu.hand = g.cpu.hand.filter((c) => c !== foeCard);
  let am = btMul(att, dfn), dm = 1; const note = [], heals = { a: 0, b: 0 };
  if (am > 1) note.push(`${BT_TYPES[att.type][0]} beats ${BT_TYPES[dfn.type][0]}: ATK ×1.25`); else if (am < 1) note.push(`${BT_TYPES[dfn.type][0]} resists ${BT_TYPES[att.type][0]}: ATK ×0.85`);
  for (const [side, sp, card, attacking] of [[attSide, aS, att, true], [defSide, dS, dfn, false]]) {
    if (!sp) continue;
    if (sp.when && !sp.when(card)) { note.push(`${ownerName(side)}: ${sp.name} fizzled, ${esc(card.name)} doesn't qualify.`); continue; }
    if (attacking && sp.atk) am *= sp.atk; if (!attacking && sp.def) dm *= sp.def; if (sp.heal) heals[side] = sp.heal;
    note.push(!(attacking ? sp.atk : sp.def) && !sp.heal ? `${ownerName(side)}: ${sp.name} does nothing when ${attacking ? "attacking" : "defending"}.` : `${ownerName(side)}: ${sp.name}, ${sp.text}`);
  }
  const atk = Math.round(att.atk * am), def = Math.round(dfn.def * dm), hit = atk > def;
  const dmg = hit ? Math.round((atk - def) * .6 + 6) : 0, recoil = hit ? 0 : Math.round((def - atk) * .25 + 2);
  const lp = { a: 0, b: 0 }; for (const sd of ["a", "b"]) lp[sd] = sd === L.side ? g.you.lp : g.cpu.lp;
  const before = { you: g.you.lp, cpu: g.cpu.lp };
  if (hit) lp[defSide] -= dmg; else lp[attSide] -= recoil;
  for (const sd of ["a", "b"]) if (heals[sd]) lp[sd] = Math.min(BT_LP, lp[sd] + heals[sd]);
  g.you.lp = lp[L.side]; g.cpu.lp = lp[L.side === "a" ? "b" : "a"];
  const youWon = youAtt ? hit : !hit, text = `<b>${esc(att.name)}</b> attacks with <b>${atk}</b> into <b>${esc(dfn.name)}</b>'s <b>${def}</b>. ${hit ? `It lands for <b>${dmg}</b> damage.` : `It bounces and costs ${youAtt ? "you" : esc(L.opp.name)} <b>${recoil}</b>.`}${note.length ? `<small class="bt-note">${note.join(" · ")}</small>` : ""}`;
  if (silent) return;
  youWon ? Snd.win() : Snd.miss();
  btDraw({ youCard: mineCard, cpuCard: foeCard, youWon, cpuWon: !youWon, text, cpuAttacks: !youAtt, hit, dmg, recoil, heal: heals[L.side], before });
}

// After a reload: rebuild the duel by replaying every finished round from the moves stored on the relay.
async function btLiveResume(saved) {
  let st; try { st = await btCall("/duel/" + saved.room, "GET", undefined, saved.secret); } catch { btForget(); return false; }
  if (st.side !== saved.side) { btForget(); return false; }
  if (!saved.mine.every((id) => BT.cards.some((c) => c.id === id))) { btForget(); return false; }   // your crate changed since: can't rebuild the same deck
  BT.deck = saved.mine.slice();
  const L = BT.live = { room: saved.room, secret: saved.secret, side: saved.side, mine: saved.mine.slice(), opp: null, my: { ...st["m" + saved.side] }, state: st, gone: false };
  const theirs = saved.side === "a" ? st.b : st.a;
  if (!theirs) { btLobby(); return true; }   // still waiting for a friend to join
  try { L.opp = btCheck(theirs); } catch { BT.live = null; btForget(); return false; }
  btStart(true);
  const g = BT.g; let r = 0;
  for (; r < 5; r++) {
    g.round = r;
    if (!(st.ma[r] && st.mb[r])) break;
    btLiveResolve(true); g.phase = "pick";
    if (g.you.lp <= 0 || g.cpu.lp <= 0) { r++; break; }
  }
  for (const id of BT.spells.filter((x) => x.ok).map((x) => x.id)) if (Object.values(L.my).some((m) => m.spell === id)) g.left.delete(id);
  g.round = r;
  if (g.round >= 5 || g.you.lp <= 0 || g.cpu.lp <= 0) { btEnd(); return true; }
  toast("Back in the duel.");
  if (L.my[r]) {   // I'd already played this round and was waiting for them
    g.phase = "await"; btDraw(); btLivePoll((s2) => { L.state = s2; btLiveStep(); }); btLiveStep();
  } else btRound();
  return true;
}
function btCard(c, { mini = false, cls = "", attrs = "" } = {}) {
  const t = BT_TYPES[c.type][0];
  return `<div class="bc ${c.rar} t-${c.type} ${mini ? "mini" : ""} ${cls}" ${attrs}>
    <div class="bc-top"><span>${t}</span><span class="bc-cost">${"●".repeat(c.cost)}</span></div>
    <div class="bc-art">${art(c.image, c.name)}</div><h4>${esc(trunc(c.name, 22))}</h4>
    <div class="bc-stats"><span><b>ATK</b>${c.atk}</span><span><b>DEF</b>${c.def}</span></div>
    <div class="bc-rar">${c.rarName} · #${c.rank}</div></div>`;
}

async function renderBattle(opts = {}) {
  STAGE().innerHTML = loading("Shuffling your crate…");
  BT.friend = null; btLiveStop(); BT.live = null; BT.invite = null;
  if (opts.room && /^[0-9a-f]{32}$/.test(opts.room)) {
    try { const st = await btCall("/duel/" + opts.room); if (st.b) toast("That duel already has two players."); else BT.invite = { room: opts.room, host: btCheck(st.a).name }; } catch { toast("That duel has ended or the link is wrong."); }
  }
  if (opts.code) { try { BT.friend = btCheck(await unpackRaw(opts.code)); } catch { toast("That deck link didn't come through. Ask them to send it again."); } }
  const [ar, ov, clock] = await Promise.all([api("/api/top?kind=artists&limit=40&range=all"), api("/api/overview?range=all"), api("/api/clock?range=all")]);
  if (P.view !== "battle") return;
  BT.cards = btCards(ar.items);
  if (BT.cards.length < 8) { STAGE().innerHTML = `<div class="p-empty">The battler needs at least 8 artists in your history. Listen a little more (or load the demo) and come back.</div>`; return; }
  BT.spells = btSpells(ov, clock); BT.g = null;
  if (!BT.deck.length || !BT.deck.every((id) => BT.cards.some((c) => c.id === id))) BT.deck = btAutoDeck();
  const saved = !opts.room && !opts.code && btSaved();
  if (saved && await btLiveResume(saved)) return;
  if (opts.room) btForget();
  btDeckScreen();
}

function btDeckScreen() {
  const spent = btCost(BT.deck), ok = BT.deck.length === 5 && spent <= BT_BUDGET, rec = btRecord(), F = BT.friend, I = BT.invite, relay = !!btRelay();
  STAGE().innerHTML = `<div class="game bt"><div class="p-kicker">Artist Battler · ${rec.w}W ${rec.l}L</div><h1>${I ? `${esc(I.host)} invited you to a live duel.` : F ? `${esc(F.name)} challenged you.` : "Build your deck."}</h1>
    ${I ? `<p class="sub2">Pick your five, then join. You both play at the same time, taking turns to attack.</p>` : F ? `<p class="sub2">This is their deck. It plays the way the crate does. Build yours, beat it, and send yours back.</p><div class="bt-slots">${F.cards.map((c) => btCard(c, { mini: true })).join("")}</div><div class="p-kicker" style="margin-top:22px">Your deck</div>`
    : `<p class="sub2">Pick 5 of your artists. Bigger names cost more, and you have <b>${BT_BUDGET}</b> to spend. ATK comes from how much you play them, DEF from how many of their songs you know.</p>`}
    <div class="bt-slots">${Array.from({ length: 5 }, (_, i) => { const c = BT.cards.find((x) => x.id === BT.deck[i]); return c ? btCard(c, { mini: true, attrs: `data-rm="${c.id}"` }) : `<div class="bc empty mini">empty</div>`; }).join("")}</div>
    <div class="bt-bar"><div class="bt-budget ${spent > BT_BUDGET ? "over" : ""}"><i style="width:${Math.min(100, (spent / BT_BUDGET) * 100)}%"></i></div><span>${spent} / ${BT_BUDGET} budget</span>
      <button class="p-cta ghost" id="btAuto">Auto-build</button></div>
    <div class="bt-spells"><div class="p-kicker">Spell cards from your listening</div>${BT.spells.map((sp) => `<div class="spell ${sp.ok ? "" : "locked"}"><b>${sp.name}</b><span>${sp.ok ? sp.text : "Locked: " + sp.need}</span></div>`).join("")}</div>
    ${F || I ? "" : `<div class="bt-diff">${Object.entries(BT_DIFF).map(([k, [n]]) => `<button class="p-cta ${BT.diff === k ? "" : "ghost"}" data-diff="${k}">${n}</button>`).join("")}</div>`}
    <div class="p-actions" style="justify-content:center">${I ? `<button class="p-cta" id="btJoin" ${ok ? "" : "disabled"}>⚔ Join the duel</button>` : `<button class="p-cta" id="btGo" ${ok ? "" : "disabled"}>⚔ ${F ? `Fight ${esc(F.name)}` : "Start the duel"}</button>
      ${relay ? `<button class="p-cta" id="btLive" ${ok ? "" : "disabled"}>Duel a friend live</button>` : ""}
      <button class="p-cta ghost" id="btShare" ${ok ? "" : "disabled"}>${F ? "Send them my deck" : "Send my deck (play later)"}</button>`}<button class="p-cta ghost" data-game="hub">Back to the crate</button></div>
    ${Object.keys(btFriends()).length ? `<p class="sub2" style="margin-top:14px;font-size:13px">Against friends: ${Object.entries(btFriends()).map(([n, r]) => `${esc(n)} ${r.w}–${r.l}`).join(" · ")}</p>` : ""}
    <div class="p-kicker" style="margin-top:34px">Your collection · tap to add</div>
    <div class="bt-grid">${BT.cards.map((c) => btCard(c, { mini: true, cls: BT.deck.includes(c.id) ? "picked" : "", attrs: `data-add="${c.id}"` })).join("")}</div></div>`;
  $$("[data-add]").forEach((el) => (el.onclick = () => {
    const id = el.dataset.add; Snd.tick();
    if (BT.deck.includes(id)) BT.deck = BT.deck.filter((x) => x !== id); else if (BT.deck.length < 5) BT.deck.push(id);
    const y = STAGE().scrollTop; btDeckScreen(); STAGE().scrollTop = y;
  }));
  $$("[data-rm]").forEach((el) => (el.onclick = () => { BT.deck = BT.deck.filter((x) => x !== el.dataset.rm); btDeckScreen(); }));
  $$("[data-diff]").forEach((el) => (el.onclick = () => { BT.diff = el.dataset.diff; const y = STAGE().scrollTop; btDeckScreen(); STAGE().scrollTop = y; }));
  $("#btAuto").onclick = () => { BT.deck = btAutoDeck(); btDeckScreen(); };
  const go = $("#btGo"); if (go) go.onclick = btStart;
  const sh = $("#btShare"); if (sh) sh.onclick = btShare;
  const lv = $("#btLive"); if (lv) lv.onclick = btLiveHost;
  const jn = $("#btJoin"); if (jn) jn.onclick = btLiveJoin;
}
async function btShare() {
  const link = await btLink(), text = `Fight my deck in encore: ${link}`;
  try { if (navigator.share) { await navigator.share({ title: "encore card battle", text: "Fight my deck in encore", url: link }); return; } } catch { /* cancelled: fall through to copying */ }
  try { await navigator.clipboard.writeText(text); toast("Deck link copied. Send it to a friend."); } catch { prompt("Copy this link and send it to a friend:", link); }
}

function btStart(resume) {
  const F = BT.friend, L = BT.live, yours = BT.deck.map((id) => BT.cards.find((c) => c.id === id));
  let foeHand, rounds;
  if (L) {   // a live duel: their deck is exactly what they sent, and nothing is random
    foeHand = L.opp.cards.slice(); rounds = 0;
  } else if (F) {   // their deck exactly as they built it; a friend with more spells unlocked casts more
    foeHand = F.cards.map((c) => ({ ...c })); rounds = F.spells.length >= 3 ? 2 : F.spells.length ? 1 : 0;
  } else {   // the crate fights back with artists you don't have in your deck, built within the same budget
    const mult = BT_DIFF[BT.diff][1], rest = BT.cards.filter((c) => !BT.deck.includes(c.id));
    const foes = btAutoDeck(rest.length >= 8 ? [...rest].sort(() => Math.random() - .5).slice(0, 16) : BT.cards, BT_BUDGET, rest.length >= 8 ? [] : BT.deck);   // a different crate hand each time
    foeHand = foes.map((id) => { const c = BT.cards.find((x) => x.id === id); return { ...c, atk: Math.round(c.atk * mult), def: Math.round(c.def * mult) }; });
    rounds = BT.diff === "easy" ? 0 : BT.diff === "hard" ? 2 : 1;
  }
  if (!L) foeHand.sort(() => Math.random() - .5);
  const spellRounds = new Set([0, 1, 2, 3, 4].sort(() => Math.random() - .5).slice(0, rounds));
  BT.g = { you: { lp: BT_LP, hand: yours.slice() }, cpu: { lp: BT_LP, hand: foeHand }, foe: L ? L.opp.name : F ? F.name : "The crate", round: 0, left: new Set(BT.spells.filter((x) => x.ok).map((x) => x.id)), armed: null, spellRounds, phase: "pick", incoming: null };
  if (L && !resume) { L.state = null; L.gone = false; }
  if (resume) return;
  Snd.needle(); btRound();
}
const btBeats = (a, b) => BT_TYPES[a.type][1] === b.type;
const btMul = (atk, def) => (btBeats(atk, def) ? 1.25 : btBeats(def, atk) ? .85 : 1);

function btRound() {
  const g = BT.g, L = BT.live, cpuAttacks = btOppAttacks(g);
  if (g.you.lp <= 0 || g.cpu.lp <= 0 || g.round >= 5) return btEnd();
  g.phase = "pick"; g.armed = null; g.incoming = null;
  if (L) {
    if (cpuAttacks) g.phase = "wait";
    btDraw(); btLivePoll((st) => { L.state = st; btLiveStep(); }); if (L.state) btLiveStep(); return;
  }
  if (cpuAttacks) {
    const hand = g.cpu.hand, strong = [...hand].sort((a, b) => b.atk - a.atk), level = BT.friend ? "normal" : BT.diff;
    g.incoming = level === "easy" ? hand[Math.floor(Math.random() * hand.length)] : level === "normal" ? strong[Math.floor(Math.random() * Math.min(2, strong.length))] : strong[0];
    g.cpu.hand = hand.filter((c) => c !== g.incoming);
  } else g.incoming = null;
  btDraw();
}

// the battlefield: the crate holds the far ground, you hold the near; each side has a wall of ten segments, one per 10 LP
const btWall = (lp) => Array.from({ length: 10 }, (_, i) => `<i class="${lp > i * 10 ? "" : "off"}" ${lp > i * 10 && lp < (i + 1) * 10 ? `style="opacity:${(0.35 + 0.65 * ((lp - i * 10) / 10)).toFixed(2)}"` : ""}></i>`).join("");
const btBase = (side, name, lp) => `<div class="bt-base ${side}" data-base="${side}"><div class="bt-bname">${esc(name)}</div><div class="bt-wall">${btWall(lp)}</div><b>${Math.max(0, Math.round(lp))}</b></div>`;
function btDraw(result) {
  const g = BT.g, cpuAttacks = btOppAttacks(g), L = BT.live, shown = result ? result.before : { you: g.you.lp, cpu: g.cpu.lp };
  const spells = BT.spells.filter((x) => x.ok).map((x) => `<button class="spell ${g.left.has(x.id) ? "" : "spent"} ${g.armed === x.id ? "armed" : ""}" data-spell="${x.id}" ${!g.left.has(x.id) || g.phase !== "pick" ? "disabled" : ""}><b>${x.name}</b><span>${x.text}</span></button>`).join("");
  const mine = g.you.hand.map((c) => btCard(c, { mini: true, cls: g.phase === "pick" ? "playable" : "", attrs: `data-play="${c.id}"` })).join("");
  const last = g.round >= 4 || g.you.lp <= 0 || g.cpu.lp <= 0;
  STAGE().innerHTML = `<div class="game bt"><div class="p-kicker">Round ${Math.min(5, g.round + 1)} of 5 · ${cpuAttacks ? `${esc(g.foe)} attacks` : "you attack"}</div>
    <div class="bt-field" id="btField"><div class="bt-sky"></div><div class="bt-ridge"></div><div class="bt-ground"></div><div class="bt-fog"></div>
      <div class="bt-side far">${btBase("cpu", g.foe, shown.cpu)}
        <div class="bt-slot cpu">${result ? btCard(result.cpuCard, { cls: "bfield" + (result.cpuWon ? " won" : " lost") }) : cpuAttacks && g.incoming ? btCard(g.incoming, { cls: "bfield glow" }) : `<div class="bc empty bfield">?</div>`}<small>${cpuAttacks ? "ATTACKING" : "DEFENDING"}</small></div></div>
      <div class="bt-line"><span>${result ? "" : "VS"}</span></div>
      <div class="bt-side near"><div class="bt-slot you">${result ? btCard(result.youCard, { cls: "bfield" + (result.youWon ? " won" : " lost") }) : `<div class="bc empty bfield">${cpuAttacks ? "Choose a defender" : "Choose an attacker"}</div>`}<small>${cpuAttacks ? "YOU DEFEND" : "YOU ATTACK"}</small></div>
        ${btBase("you", "You", shown.you)}</div></div>
    <div class="bt-say" id="btSay">${result ? result.text : g.phase === "wait" ? `Waiting for <b>${esc(g.foe)}</b> to choose their attacker…` : g.phase === "await" ? `Your card is in. Waiting for <b>${esc(g.foe)}</b> to answer…` : cpuAttacks ? `${esc(g.foe)} plays <b>${esc(g.incoming.name)}</b> (ATK ${g.incoming.atk}, ${BT_TYPES[g.incoming.type][0]}). Pick who stands in front of it. Every card is used once.` : "Pick the artist you'll attack with. They answer after you choose."}</div>
    ${L && !result ? `<p class="sub2" style="font-size:13px">${L.gone ? `${esc(g.foe)} hasn't been seen for a minute. They may have left. ` : ""}<button class="p-cta ghost" id="btLeave">Leave the duel</button></p>` : ""}${result ? `<div class="p-actions" style="justify-content:center"><button class="p-cta" id="btNext">${last ? "See the result" : "Next round"}</button></div>` : ""}
    <div class="bt-tray"><div class="bt-hand">${mine}</div></div>
    ${spells ? `<div class="bt-spellbar"><div class="p-kicker">Spell · arm one, then play a card</div>${spells}</div>` : ""}</div>`;
  $$("[data-play]").forEach((el) => (el.onclick = () => btPlay(el.dataset.play)));
  $$("[data-spell]").forEach((el) => (el.onclick = () => { g.armed = g.armed === el.dataset.spell ? null : el.dataset.spell; Snd.tick(); btDraw(); }));
  const lv = $("#btLeave"); if (lv) lv.onclick = () => { btLiveStop(); BT.live = null; BT.g = null; btForget(); btDeckScreen(); };
  const n = $("#btNext"); if (n) n.onclick = () => { g.round++; btRound(); };
  if (result) btClash(result);
}

// the clash: the attacker charges across the field, the hit lands, the wall loses its segments and a number flies off it
function btClash(r) {
  const g = BT.g, f = $("#btField"), cpuC = $(".bt-slot.cpu .bc", f), youC = $(".bt-slot.you .bc", f), att = r.cpuAttacks ? cpuC : youC, dfn = r.cpuAttacks ? youC : cpuC;
  const settle = () => {
    for (const [side, lp] of [["cpu", g.cpu.lp], ["you", g.you.lp]]) {
      const el = $(`[data-base="${side}"]`, f); if (!el) continue;
      $(".bt-wall", el).innerHTML = btWall(lp); $("b", el).textContent = Math.max(0, Math.round(lp));
    }
  };
  if (!att || !dfn || matchMedia("(prefers-reduced-motion: reduce)").matches) { settle(); return; }
  const a = att.getBoundingClientRect(), d = dfn.getBoundingClientRect(), dy = (d.top - a.top) * .62, dir = r.cpuAttacks ? 1 : -1;
  att.style.zIndex = 5;
  att.animate([{ transform: "none" }, { transform: `translateY(${dy * .06}px) scale(1.02)`, offset: .18 }, { transform: `translateY(${dy}px) scale(1.14)`, offset: .5 },
    { transform: r.hit ? `translateY(${dy * .94}px) scale(1.12)` : `translateY(${dy * .5}px) rotate(${dir * 7}deg) scale(1.02)`, offset: .62 }, { transform: "none" }], { duration: 1150, easing: "cubic-bezier(.3,.7,.3,1)" });
  setTimeout(() => {   // impact
    const fr = f.getBoundingClientRect(), x = d.left + d.width / 2 - fr.left, y = (a.top + dy + d.top) / 2 + (a.height / 2) - fr.top;
    const fx = document.createElement("div"); fx.className = "bt-burst " + (r.hit ? "hit" : "miss"); fx.style.left = x + "px"; fx.style.top = (r.hit ? d.top + d.height / 2 - fr.top : y) + "px"; f.appendChild(fx); setTimeout(() => fx.remove(), 900);
    f.animate([{ transform: "translate(0,0)" }, { transform: "translate(-5px,3px)" }, { transform: "translate(5px,-3px)" }, { transform: "translate(-3px,-2px)" }, { transform: "none" }], { duration: r.hit ? 360 : 220 });
    (r.hit ? dfn : att).animate([{ filter: "none" }, { filter: "brightness(2.4) saturate(.4)" }, { filter: "none" }], { duration: 420 });
    Snd.needle();
    const victim = r.hit ? (r.cpuAttacks ? "you" : "cpu") : (r.cpuAttacks ? "cpu" : "you"), amount = r.hit ? r.dmg : r.recoil, base = $(`[data-base="${victim}"]`, f);
    if (base && amount) { const n = document.createElement("div"); n.className = "bt-dmg"; n.textContent = "-" + amount; base.appendChild(n); setTimeout(() => n.remove(), 1300); }
    if (r.heal) { const b2 = $('[data-base="you"]', f), n = document.createElement("div"); n.className = "bt-dmg heal"; n.textContent = "+" + r.heal; b2 && b2.appendChild(n); setTimeout(() => n.remove(), 1300); }
    settle();
  }, 560);
}

function btPlay(id) {
  const g = BT.g; if (g.phase !== "pick") return;
  const L = BT.live;
  if (L) return btLivePlay(id);
  g.phase = "clash";
  const card = g.you.hand.find((c) => c.id === id), cpuAttacks = g.round % 2 === 0;
  g.you.hand = g.you.hand.filter((c) => c !== card);
  const spell = g.armed ? BT.spells.find((s) => s.id === g.armed) : null; if (spell) g.left.delete(spell.id);
  let cpuCard;
  if (cpuAttacks) cpuCard = g.incoming;
  else {   // the crate answers: the cheapest card that holds, or else sacrifices its weakest
    const hand = g.cpu.hand;
    if (!BT.friend && BT.diff === "easy") cpuCard = hand[Math.floor(Math.random() * hand.length)];
    else {
      const holds = hand.filter((c) => c.def >= card.atk * btMul(card, c)).sort((a, b) => a.def - b.def);
      cpuCard = holds[0] || [...hand].sort((a, b) => btVal(a) - btVal(b))[0];
    }
    g.cpu.hand = hand.filter((c) => c !== cpuCard);
  }
  const att = cpuAttacks ? cpuCard : card, dfn = cpuAttacks ? card : cpuCard, youAtt = !cpuAttacks;
  let am = btMul(att, dfn), dm = 1, note = [], heal = 0;
  if (am > 1) note.push(`${BT_TYPES[att.type][0]} beats ${BT_TYPES[dfn.type][0]}: ATK ×1.25`); else if (am < 1) note.push(`${BT_TYPES[dfn.type][0]} resists ${BT_TYPES[att.type][0]}: ATK ×0.85`);
  if (spell && (!spell.when || spell.when(card))) {
    if (youAtt && spell.atk) am *= spell.atk;          // ATK spells work when you attack, DEF spells when you defend
    if (!youAtt && spell.def) dm *= spell.def;
    if (spell.heal) heal = spell.heal;
    note.push(!(youAtt ? spell.atk : spell.def) && !spell.heal ? `${spell.name} does nothing when you're ${youAtt ? "attacking" : "defending"}.` : `${spell.name}: ${spell.text}`);
  } else if (spell) note.push(`${spell.name} fizzled: ${card.name} doesn't qualify.`);
  if (g.spellRounds.has(g.round)) { if (cpuAttacks) am *= 1.25; else dm *= 1.25; note.push(`${g.foe} casts a spell: ×1.25`); }
  const atk = Math.round(att.atk * am), def = Math.round(dfn.def * dm), hit = atk > def;
  const dmg = hit ? Math.round((atk - def) * .6 + 6) : 0, recoil = hit ? 0 : Math.round((def - atk) * .25 + 2);
  const before = { you: g.you.lp, cpu: g.cpu.lp }, attSide = cpuAttacks ? g.cpu : g.you, defSide = cpuAttacks ? g.you : g.cpu;
  if (hit) defSide.lp -= dmg; else attSide.lp -= recoil;
  if (heal) g.you.lp = Math.min(BT_LP, g.you.lp + heal);
  const youWon = youAtt ? hit : !hit, text = `<b>${esc(att.name)}</b> attacks with <b>${atk}</b> into <b>${esc(dfn.name)}</b>'s <b>${def}</b>. ${hit ? `It lands for <b>${dmg}</b> damage.` : `It bounces and costs them <b>${recoil}</b>.`}${heal ? ` You recover ${heal} LP.` : ""}${note.length ? `<small>${note.map(esc).join(" · ")}</small>` : ""}`;
  youWon ? Snd.win() : Snd.miss();
  btDraw({ youCard: card, cpuCard, youWon, cpuWon: !youWon, text, cpuAttacks, hit, dmg, recoil, heal, before });
}


function g_over() { if (BT.g) BT.g.phase = "over"; }
function btEnd() {
  btLiveStop(); btForget(); g_over(); const g = BT.g, L = BT.live, F = BT.friend || (L && { name: L.opp.name }), diff = g.you.lp - g.cpu.lp, win = diff > 0, draw = diff === 0;
  if (!draw) { btRecord(win); if (F) btFriendRecord(F.name, win); } const rec = btRecord(), fr = F ? btFriendRecord(F.name) : null;
  win ? Snd.reveal("win") : Snd.miss();
  const score = `${Math.max(0, Math.round(g.you.lp))} LP to ${Math.max(0, Math.round(g.cpu.lp))}`;
  STAGE().innerHTML = `<div class="game bt" style="padding-top:8vh"><div class="p-kicker">${draw ? "Dead heat" : win ? "Victory" : "Defeat"}</div>
    <h1 style="font-size:clamp(46px,7vw,92px)">${draw ? "A draw." : win ? "You win." : F ? `${esc(F.name)} wins.` : "The crate wins."}</h1>
    <p class="sub2" style="font-size:18px">${score}${F ? ` against ${esc(F.name)}. You two: <b>${fr.w}–${fr.l}</b>.` : ` on ${BT_DIFF[BT.diff][0]}. Record: <b>${rec.w}W ${rec.l}L</b>.${win && BT.diff !== "hard" ? " Try the next difficulty." : !win ? " Swap a card or two and run it back." : ""}`}</p>
    <div class="p-actions" style="justify-content:center">${L ? "" : `<button class="p-cta" id="btAgain">⚔ Rematch</button>`}
      ${L ? "" : F ? `<button class="p-cta ghost" id="btShare">Send them my deck</button>` : `<button class="p-cta ghost" id="btShare">Challenge a friend</button>`}
      <button class="p-cta ghost" id="btDeck">Change deck</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`;
  const ag = $("#btAgain"); if (ag) ag.onclick = btStart; $("#btDeck").onclick = () => { BT.live = null; btDeckScreen(); }; const sh2 = $("#btShare"); if (sh2) sh2.onclick = btShare;
}

/* a deck link opens the battler straight away */
function btOpenFromHash() {
  const h = location.hash, live = h.startsWith("#duel="); if (!h.startsWith("#battle=") && !live) return;
  const val = h.slice(live ? 6 : 8);
  history.replaceState(null, "", location.pathname);
  const wait = setInterval(() => { if (S.status) { clearInterval(wait); openPlay("battle", live ? { room: val } : { code: val }); } }, 150);
}
btOpenFromHash(); addEventListener("hashchange", btOpenFromHash);
