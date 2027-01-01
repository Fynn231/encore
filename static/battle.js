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

function btCard(c, { mini = false, cls = "", attrs = "" } = {}) {
  const t = BT_TYPES[c.type][0];
  return `<div class="bc ${c.rar} t-${c.type} ${mini ? "mini" : ""} ${cls}" ${attrs}>
    <div class="bc-top"><span>${t}</span><span class="bc-cost">${"●".repeat(c.cost)}</span></div>
    <div class="bc-art">${art(c.image, c.name)}</div><h4>${esc(trunc(c.name, 22))}</h4>
    <div class="bc-stats"><span><b>ATK</b>${c.atk}</span><span><b>DEF</b>${c.def}</span></div>
    <div class="bc-rar">${c.rarName} · #${c.rank}</div></div>`;
}

async function renderBattle() {
  STAGE().innerHTML = loading("Shuffling your crate…");
  const [ar, ov, clock] = await Promise.all([api("/api/top?kind=artists&limit=40&range=all"), api("/api/overview?range=all"), api("/api/clock?range=all")]);
  if (P.view !== "battle") return;
  BT.cards = btCards(ar.items);
  if (BT.cards.length < 8) { STAGE().innerHTML = `<div class="p-empty">The battler needs at least 8 artists in your history. Listen a little more (or load the demo) and come back.</div>`; return; }
  BT.spells = btSpells(ov, clock); BT.g = null;
  if (!BT.deck.length || !BT.deck.every((id) => BT.cards.some((c) => c.id === id))) BT.deck = btAutoDeck();
  btDeckScreen();
}

function btDeckScreen() {
  const spent = btCost(BT.deck), ok = BT.deck.length === 5 && spent <= BT_BUDGET, rec = btRecord();
  STAGE().innerHTML = `<div class="game bt"><div class="p-kicker">Artist Battler · ${rec.w}W ${rec.l}L</div><h1>Build your deck.</h1>
    <p class="sub2">Pick 5 of your artists. Bigger names cost more, and you have <b>${BT_BUDGET}</b> to spend. ATK comes from how much you play them, DEF from how many of their songs you know.</p>
    <div class="bt-slots">${Array.from({ length: 5 }, (_, i) => { const c = BT.cards.find((x) => x.id === BT.deck[i]); return c ? btCard(c, { mini: true, attrs: `data-rm="${c.id}"` }) : `<div class="bc empty mini">empty</div>`; }).join("")}</div>
    <div class="bt-bar"><div class="bt-budget ${spent > BT_BUDGET ? "over" : ""}"><i style="width:${Math.min(100, (spent / BT_BUDGET) * 100)}%"></i></div><span>${spent} / ${BT_BUDGET} budget</span>
      <button class="p-cta ghost" id="btAuto">Auto-build</button></div>
    <div class="bt-spells"><div class="p-kicker">Spell cards from your listening</div>${BT.spells.map((s) => `<div class="spell ${s.ok ? "" : "locked"}"><b>${s.name}</b><span>${s.ok ? s.text : "Locked: " + s.need}</span></div>`).join("")}</div>
    <div class="bt-diff">${Object.entries(BT_DIFF).map(([k, [n]]) => `<button class="p-cta ${BT.diff === k ? "" : "ghost"}" data-diff="${k}">${n}</button>`).join("")}</div>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="btGo" ${ok ? "" : "disabled"}>⚔ Start the duel</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div>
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
  $("#btGo").onclick = btStart;
}

function btStart() {
  const mult = BT_DIFF[BT.diff][1], yours = BT.deck.map((id) => BT.cards.find((c) => c.id === id));
  // the crate fights back with artists you don't have in your deck, built within the same budget
  const rest = BT.cards.filter((c) => !BT.deck.includes(c.id)), foes = btAutoDeck(rest.length >= 8 ? [...rest].sort(() => Math.random() - .5).slice(0, 16) : BT.cards, BT_BUDGET, rest.length >= 8 ? [] : BT.deck);   // a different crate hand each time
  const shuffled = [...foes].sort(() => Math.random() - .5).map((id) => ({ ...BT.cards.find((c) => c.id === id), atk: Math.round(BT.cards.find((c) => c.id === id).atk * mult), def: Math.round(BT.cards.find((c) => c.id === id).def * mult) }));
  const spellRounds = new Set(BT.diff === "easy" ? [] : [...[0, 1, 2, 3, 4].sort(() => Math.random() - .5)].slice(0, BT.diff === "hard" ? 2 : 1));
  BT.g = { you: { lp: BT_LP, hand: yours.slice() }, cpu: { lp: BT_LP, hand: shuffled }, round: 0, left: new Set(BT.spells.filter((s) => s.ok).map((s) => s.id)), armed: null, spellRounds, phase: "pick", incoming: null, note: "" };
  Snd.needle(); btRound();
}
const btBeats = (a, b) => BT_TYPES[a.type][1] === b.type;
const btMul = (atk, def) => (btBeats(atk, def) ? 1.25 : btBeats(def, atk) ? .85 : 1);

function btRound() {
  const g = BT.g, cpuAttacks = g.round % 2 === 0;
  if (g.you.lp <= 0 || g.cpu.lp <= 0 || g.round >= 5) return btEnd();
  g.phase = "pick"; g.armed = null;
  if (cpuAttacks) {
    const hand = g.cpu.hand, strong = [...hand].sort((a, b) => b.atk - a.atk);
    g.incoming = BT.diff === "easy" ? hand[Math.floor(Math.random() * hand.length)] : BT.diff === "normal" ? strong[Math.floor(Math.random() * Math.min(2, strong.length))] : strong[0];
    g.cpu.hand = hand.filter((c) => c !== g.incoming);
  } else g.incoming = null;
  btDraw();
}
function btDraw(result) {
  const g = BT.g, cpuAttacks = g.round % 2 === 0, lp = (x, who) => `<div class="bt-lp"><span>${who}</span><div><i style="width:${Math.max(0, x.lp)}%"></i></div><b>${Math.max(0, Math.round(x.lp))}</b></div>`;
  const spells = BT.spells.filter((s) => s.ok).map((s) => `<button class="spell ${g.left.has(s.id) ? "" : "spent"} ${g.armed === s.id ? "armed" : ""}" data-spell="${s.id}" ${!g.left.has(s.id) || g.phase !== "pick" ? "disabled" : ""}><b>${s.name}</b><span>${s.text}</span></button>`).join("");
  const mine = g.you.hand.map((c) => btCard(c, { mini: true, cls: g.phase === "pick" ? "playable" : "", attrs: `data-play="${c.id}"` })).join("");
  STAGE().innerHTML = `<div class="game bt"><div class="p-kicker">Round ${Math.min(5, g.round + 1)} of 5 · ${cpuAttacks ? "the crate attacks" : "you attack"}</div>
    ${lp(g.cpu, "The crate")}
    <div class="bt-arena">
      <div class="bt-slot">${result ? btCard(result.cpuCard, { cls: result.cpuWon ? "won" : "" }) : cpuAttacks && g.incoming ? btCard(g.incoming, { cls: "glow" }) : `<div class="bc empty">?</div>`}<small>${cpuAttacks ? "ATTACKING" : "DEFENDING"}</small></div>
      <div class="bt-vs">${result ? "" : "vs"}</div>
      <div class="bt-slot">${result ? btCard(result.youCard, { cls: result.youWon ? "won" : "" }) : `<div class="bc empty">${cpuAttacks ? "Choose a defender" : "Choose an attacker"}</div>`}<small>${cpuAttacks ? "YOU DEFEND" : "YOU ATTACK"}</small></div>
    </div>
    <div class="bt-say" id="btSay">${result ? result.text : cpuAttacks ? `They play <b>${esc(g.incoming.name)}</b> (ATK ${g.incoming.atk}, ${BT_TYPES[g.incoming.type][0]}). Pick who stands in front of it. Every card is used once.` : "Pick the artist you'll attack with. The crate answers after you choose."}</div>
    ${result ? `<div class="p-actions" style="justify-content:center"><button class="p-cta" id="btNext">${g.round >= 4 || g.you.lp <= 0 || g.cpu.lp <= 0 ? "See the result" : "Next round"}</button></div>` : ""}
    ${lp(g.you, "You")}
    ${spells ? `<div class="bt-spellbar"><div class="p-kicker">Spell · arm one, then play a card</div>${spells}</div>` : ""}
    <div class="bt-hand">${mine}</div></div>`;
  $$("[data-play]").forEach((el) => (el.onclick = () => btPlay(el.dataset.play)));
  $$("[data-spell]").forEach((el) => (el.onclick = () => { g.armed = g.armed === el.dataset.spell ? null : el.dataset.spell; Snd.tick(); btDraw(); }));
  const n = $("#btNext"); if (n) n.onclick = () => { g.round++; btRound(); };
}

function btPlay(id) {
  const g = BT.g; if (g.phase !== "pick") return;
  g.phase = "clash";
  const card = g.you.hand.find((c) => c.id === id), cpuAttacks = g.round % 2 === 0;
  g.you.hand = g.you.hand.filter((c) => c !== card);
  const spell = g.armed ? BT.spells.find((s) => s.id === g.armed) : null; if (spell) g.left.delete(spell.id);
  let cpuCard;
  if (cpuAttacks) cpuCard = g.incoming;
  else {   // the crate answers: the cheapest card that holds, or else sacrifices its weakest
    const hand = g.cpu.hand;
    if (BT.diff === "easy") cpuCard = hand[Math.floor(Math.random() * hand.length)];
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
  if (g.spellRounds.has(g.round)) { if (cpuAttacks) am *= 1.25; else dm *= 1.25; note.push("The crate casts a spell: ×1.25"); }
  const atk = Math.round(att.atk * am), def = Math.round(dfn.def * dm), hit = atk > def;
  const dmg = hit ? Math.round((atk - def) * .6 + 6) : 0, recoil = hit ? 0 : Math.round((def - atk) * .25 + 2);
  const attSide = cpuAttacks ? g.cpu : g.you, defSide = cpuAttacks ? g.you : g.cpu;
  if (hit) defSide.lp -= dmg; else attSide.lp -= recoil;
  if (heal) g.you.lp = Math.min(BT_LP, g.you.lp + heal);
  const youWon = youAtt ? hit : !hit, text = `<b>${esc(att.name)}</b> attacks with <b>${atk}</b> into <b>${esc(dfn.name)}</b>'s <b>${def}</b>. ${hit ? `It lands for <b>${dmg}</b> damage.` : `It bounces and costs them <b>${recoil}</b>.`}${heal ? ` You recover ${heal} LP.` : ""}${note.length ? `<small>${note.map(esc).join(" · ")}</small>` : ""}`;
  youWon ? Snd.win() : Snd.miss();
  btDraw({ youCard: card, cpuCard, youWon, cpuWon: !youWon, text });
}

function btEnd() {
  const g = BT.g, diff = g.you.lp - g.cpu.lp, win = diff > 0, draw = diff === 0;
  if (!draw) btRecord(win); const rec = btRecord();
  win ? Snd.reveal("win") : Snd.miss();
  STAGE().innerHTML = `<div class="game bt" style="padding-top:8vh"><div class="p-kicker">${draw ? "Dead heat" : win ? "Victory" : "Defeat"}</div>
    <h1 style="font-size:clamp(46px,7vw,92px)">${draw ? "A draw." : win ? "You win." : "The crate wins."}</h1>
    <p class="sub2" style="font-size:18px">${Math.max(0, Math.round(g.you.lp))} LP to ${Math.max(0, Math.round(g.cpu.lp))} on ${BT_DIFF[BT.diff][0]}. Record: <b>${rec.w}W ${rec.l}L</b>.${win && BT.diff !== "hard" ? " Try the next difficulty." : !win && !draw ? " Swap a card or two and run it back." : ""}</p>
    <div class="p-actions" style="justify-content:center"><button class="p-cta" id="btAgain">⚔ Rematch</button><button class="p-cta ghost" id="btDeck">Change deck</button><button class="p-cta ghost" data-game="hub">Back to the crate</button></div></div>`;
  $("#btAgain").onclick = btStart; $("#btDeck").onclick = btDeckScreen;
}
