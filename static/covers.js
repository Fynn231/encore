"use strict";
/* Play hub covers: one drawn illustration per game, so each is recognisable at a glance. Each has its own hue, a tag that says what kind of
   thing it is (GAME you play, STORY you watch, SHARE you send), and where it helps, your own album art. Pure SVG. */
const GAME_HUE = { box: 38, mix: 150, race: 8, rel: 325, liner: 268, disco: 205, h2h: 48, tm: 222, card: 292, ug: 172, duet: 345, battle: 0, trivia: 52 };
const GAME_TAG = { h2h: "GAME", tm: "GAME", battle: "GAME", trivia: "GAME", box: "STORY", race: "STORY", rel: "STORY", liner: "STORY", disco: "STORY", ug: "STORY", mix: "SHARE", card: "SHARE", duet: "SHARE" };

function gameCover(id, imgs = []) {
  const h = GAME_HUE[id] ?? 200, a = `hsl(${h},85%,62%)`, a2 = `hsl(${(h + 45) % 360},80%,72%)`, d1 = `hsl(${h},42%,13%)`, d2 = `hsl(${h},48%,26%)`, paper = CREAM, ink = INK;
  const tag = GAME_TAG[id] || "", tagFill = tag === "GAME" ? a : "none", tagText = tag === "GAME" ? ink : a;
  const img = (i, x, y, w, hh, r = 14, extra = "") => imgs[i] ? `<clipPath id="g${id}${i}"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${r}"/></clipPath><image href="${esc(imgs[i])}" x="${x}" y="${y}" width="${w}" height="${hh}" preserveAspectRatio="xMidYMid slice" clip-path="url(#g${id}${i})" ${extra}/>` : "";
  const vinyl = (cx, cy, r, label = a) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#0d0f14"/>${[.86, .72, .58].map((k) => `<circle cx="${cx}" cy="${cy}" r="${r * k}" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="2"/>`).join("")}<circle cx="${cx}" cy="${cy}" r="${r * .34}" fill="${label}"/><circle cx="${cx}" cy="${cy}" r="${r * .05}" fill="#0d0f14"/>`;
  let art = "";
  if (id === "box") {   // a slipcase with records standing in it
    art = `${vinyl(230, 250, 92)}${vinyl(300, 236, 92, a2)}${vinyl(370, 250, 92)}
      <rect x="140" y="290" width="320" height="170" rx="10" fill="${d2}" stroke="${a}" stroke-width="3"/><rect x="140" y="290" width="320" height="38" rx="10" fill="${a}"/>
      <text x="300" y="318" text-anchor="middle" font-family="${SANS}" font-size="20" font-weight="800" letter-spacing="8" fill="${ink}">THE BOX SET</text>
      <text x="300" y="412" text-anchor="middle" font-family="${SERIF}" font-style="italic" font-size="64" fill="${paper}">${new Date().getFullYear()}</text>`;
  } else if (id === "mix") {   // a record, a playlist, a "take it with you" arrow
    art = `${vinyl(230, 270, 120)}<g transform="translate(400 190)">${[0, 1, 2, 3].map((i) => `<rect x="0" y="${i * 46}" width="${150 - i * 18}" height="16" rx="8" fill="${i ? paper : a}" opacity="${i ? .55 : 1}"/><circle cx="-14" cy="${i * 46 + 8}" r="5" fill="${a2}"/>`).join("")}</g>
      <path d="M320 430 h120 l-28 -28 m28 28 l-28 28" stroke="${a}" stroke-width="12" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="230" y="448" text-anchor="middle" font-family="${SANS}" font-size="18" font-weight="800" letter-spacing="6" fill="${paper}" opacity=".8">TO GO</text>`;
  } else if (id === "race") {   // bars racing to the right, chequered flag at the finish
    const L = [330, 290, 250, 200, 150];
    art = `${L.map((w, i) => `<rect x="110" y="${165 + i * 58}" width="${w}" height="38" rx="19" fill="${i === 0 ? a : i === 1 ? a2 : paper}" opacity="${i < 2 ? 1 : .45 - i * .04}"/><circle cx="${110 + w - 19}" cy="${184 + i * 58}" r="15" fill="${d1}"/><text x="${110 + w - 19}" y="${190 + i * 58}" text-anchor="middle" font-family="${SANS}" font-size="16" font-weight="800" fill="${paper}">${i + 1}</text>`).join("")}
      <g transform="translate(470 120)">${Array.from({ length: 6 }, (_, r) => Array.from({ length: 3 }, (_, c) => `<rect x="${c * 22}" y="${r * 22}" width="22" height="22" fill="${(r + c) % 2 ? paper : "#000"}"/>`).join("")).join("")}</g><rect x="468" y="118" width="4" height="330" fill="${paper}"/>`;
  } else if (id === "rel") {   // a fresh sleeve with a NEW burst
    const pts = Array.from({ length: 20 }, (_, i) => { const r = i % 2 ? 58 : 84, t = (i / 20) * 6.283; return `${(470 + Math.cos(t) * r).toFixed(0)},${(180 + Math.sin(t) * r).toFixed(0)}`; }).join(" ");
    art = `<rect x="130" y="160" width="290" height="290" rx="8" fill="${paper}"/><circle cx="275" cy="305" r="104" fill="#0d0f14"/>${img(0, 191, 221, 168, 168, 84) || `<circle cx="275" cy="305" r="64" fill="${a}"/>`}<circle cx="275" cy="305" r="12" fill="${paper}"/>
      <polygon points="${pts}" fill="${a}"/><text x="470" y="192" text-anchor="middle" font-family="${SANS}" font-size="34" font-weight="900" fill="${ink}" transform="rotate(-12 470 186)">NEW</text>`;
  } else if (id === "liner") {   // liner-note sheet with a tracklist, a record behind it
    art = `${vinyl(400, 260, 128)}<rect x="120" y="150" width="270" height="310" rx="6" fill="${paper}" transform="rotate(-4 255 305)"/><g transform="rotate(-4 255 305)">
      <text x="146" y="196" font-family="${SERIF}" font-style="italic" font-size="26" fill="${ink}">Liner notes</text>${[0, 1, 2, 3, 4, 5].map((i) => `<text x="146" y="${236 + i * 30}" font-family="${SANS}" font-size="14" font-weight="700" fill="${a}">A${i + 1}</text><rect x="180" y="${225 + i * 30}" width="${160 - (i % 3) * 30}" height="8" rx="4" fill="${ink}" opacity=".55"/>`).join("")}</g>`;
  } else if (id === "disco") {   // a shelf of albums
    const cols = [a, a2, paper, d2, a, a2, paper, a], hs = [250, 290, 230, 300, 270, 240, 285, 255];
    art = `${cols.map((c, i) => `<rect x="${112 + i * 47}" y="${420 - hs[i]}" width="41" height="${hs[i]}" rx="3" fill="${c}" opacity="${c === paper ? .8 : 1}"/><rect x="${112 + i * 47 + 8}" y="${420 - hs[i] + 24}" width="6" height="${hs[i] * .45}" rx="3" fill="${ink}" opacity=".35"/>`).join("")}
      ${img(0, 112 + 4 * 47 - 0, 150, 0, 0)}<rect x="96" y="420" width="408" height="16" rx="5" fill="${paper}" opacity=".85"/>`;
  } else if (id === "h2h") {   // two contenders, a VS, a crossfader
    art = `<rect x="110" y="160" width="170" height="170" rx="16" fill="${d2}" stroke="${a}" stroke-width="4"/>${img(0, 110, 160, 170, 170, 16) || `<circle cx="195" cy="245" r="48" fill="${a}"/>`}
      <rect x="320" y="160" width="170" height="170" rx="16" fill="${d2}" stroke="${a2}" stroke-width="4"/>${img(1, 320, 160, 170, 170, 16) || `<circle cx="405" cy="245" r="48" fill="${a2}"/>`}
      <circle cx="300" cy="245" r="38" fill="${ink}" stroke="${paper}" stroke-width="4"/><text x="300" y="256" text-anchor="middle" font-family="${SERIF}" font-style="italic" font-weight="700" font-size="30" fill="${paper}">VS</text>
      <rect x="150" y="390" width="300" height="10" rx="5" fill="${paper}" opacity=".3"/><rect x="262" y="372" width="48" height="46" rx="9" fill="${a}" stroke="${ink}" stroke-width="3"/>`;
  } else if (id === "tm") {   // a clock running backwards
    art = `<circle cx="300" cy="290" r="150" fill="${d2}" stroke="${paper}" stroke-width="8"/>${Array.from({ length: 12 }, (_, i) => { const t = (i / 12) * 6.283; return `<line x1="${300 + Math.sin(t) * 124}" y1="${290 - Math.cos(t) * 124}" x2="${300 + Math.sin(t) * 140}" y2="${290 - Math.cos(t) * 140}" stroke="${paper}" stroke-width="6" stroke-linecap="round"/>`; }).join("")}
      <line x1="300" y1="290" x2="300" y2="190" stroke="${a}" stroke-width="10" stroke-linecap="round"/><line x1="300" y1="290" x2="360" y2="320" stroke="${paper}" stroke-width="10" stroke-linecap="round"/><circle cx="300" cy="290" r="12" fill="${a}"/>
      <path d="M430 190 A150 150 0 0 0 190 160" stroke="${a2}" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M190 160 l6 -34 m-6 34 l34 -4" stroke="${a2}" stroke-width="12" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else if (id === "card") {   // a collectible with a holo sheen
    art = `<defs><linearGradient id="holo${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".35" stop-color="${a2}"/><stop offset=".6" stop-color="#7cf3ff"/><stop offset="1" stop-color="${a}"/></linearGradient></defs>
      <g transform="rotate(7 300 300)"><rect x="180" y="110" width="240" height="340" rx="20" fill="url(#holo${id})"/><rect x="194" y="124" width="212" height="312" rx="14" fill="${d1}"/>${img(0, 206, 136, 188, 150, 10) || `<rect x="206" y="136" width="188" height="150" rx="10" fill="${d2}"/>`}
      <text x="206" y="326" font-family="${SERIF}" font-size="26" fill="${paper}">Listener</text>${[0, 1, 2].map((i) => `<rect x="206" y="${346 + i * 26}" width="${150 - i * 34}" height="10" rx="5" fill="${[a, a2, paper][i]}"/>`).join("")}<text x="378" y="150" font-size="26" fill="${a2}">★</text></g>`;
  } else if (id === "ug") {   // strata, and a depth gauge
    art = `${["#3b2a22", "#4a3429", "#5a4032", "#3a2c28", "#2a2020"].map((c, i) => `<path d="M110 ${170 + i * 56} q70 ${i % 2 ? -18 : 18} 140 0 t140 0 t100 0 v62 h-380z" fill="${c}"/>`).join("")}
      ${vinyl(300, 410, 46)}<path d="M470 150 v250" stroke="${a}" stroke-width="6" stroke-dasharray="3 14" stroke-linecap="round"/><path d="M470 400 l-18 -24 m18 24 l18 -24" stroke="${a}" stroke-width="8" fill="none" stroke-linecap="round"/>
      <text x="300" y="150" text-anchor="middle" font-family="${SANS}" font-size="17" font-weight="800" letter-spacing="7" fill="${paper}" opacity=".75">HOW DEEP?</text>`;
  } else if (id === "duet") {   // one record, two sides
    art = `<defs><clipPath id="L${id}"><rect x="90" y="100" width="210" height="400"/></clipPath><clipPath id="R${id}"><rect x="300" y="100" width="210" height="400"/></clipPath></defs>
      <g clip-path="url(#L${id})"><circle cx="300" cy="300" r="170" fill="${a}"/><circle cx="300" cy="300" r="56" fill="${ink}" opacity=".35"/></g><g clip-path="url(#R${id})"><circle cx="300" cy="300" r="170" fill="${a2}"/><circle cx="300" cy="300" r="56" fill="${ink}" opacity=".35"/></g>
      <line x1="300" y1="130" x2="300" y2="470" stroke="${paper}" stroke-width="5"/><circle cx="300" cy="300" r="14" fill="${paper}"/>
      <circle cx="196" cy="236" r="24" fill="${ink}" opacity=".55"/><path d="M160 330 q36 -52 72 0z" fill="${ink}" opacity=".55"/><circle cx="404" cy="236" r="24" fill="${ink}" opacity=".55"/><path d="M368 330 q36 -52 72 0z" fill="${ink}" opacity=".55"/>`;
  } else if (id === "trivia") {   // a blurred portrait, a question mark and the answer choices
    art = `<rect x="150" y="130" width="300" height="230" rx="18" fill="${d2}" stroke="${a}" stroke-width="4"/>${img(0, 150, 130, 300, 230, 18, 'style="filter:blur(14px)"')}<rect x="150" y="130" width="300" height="230" rx="18" fill="${d1}" opacity=".35"/>
      <text x="300" y="300" text-anchor="middle" font-family="${SERIF}" font-style="italic" font-weight="700" font-size="190" fill="${paper}" stroke="${ink}" stroke-width="6" paint-order="stroke">?</text>
      ${[0, 1].map((r) => [0, 1].map((k) => `<rect x="${150 + k * 156}" y="${384 + r * 46}" width="144" height="36" rx="18" fill="${r === 0 && k === 1 ? a : "none"}" stroke="${a}" stroke-width="3" opacity="${r === 0 && k === 1 ? 1 : .7}"/>`).join("")).join("")}`;
  } else if (id === "battle") {   // two cards, crossed, with a bolt between them
    art = `<g transform="rotate(-13 230 300)"><rect x="110" y="150" width="200" height="290" rx="16" fill="${d2}" stroke="${a}" stroke-width="5"/>${img(0, 124, 164, 172, 150, 10) || `<rect x="124" y="164" width="172" height="150" rx="10" fill="${a}" opacity=".5"/>`}<rect x="124" y="330" width="80" height="34" rx="8" fill="${a}"/><rect x="216" y="330" width="80" height="34" rx="8" fill="${paper}" opacity=".3"/></g>
      <g transform="rotate(13 370 300)"><rect x="290" y="150" width="200" height="290" rx="16" fill="${d2}" stroke="${a2}" stroke-width="5"/>${img(1, 304, 164, 172, 150, 10) || `<rect x="304" y="164" width="172" height="150" rx="10" fill="${a2}" opacity=".5"/>`}<rect x="304" y="330" width="80" height="34" rx="8" fill="${a2}"/><rect x="396" y="330" width="80" height="34" rx="8" fill="${paper}" opacity=".3"/></g>
      <polygon points="316,196 268,308 306,308 282,420 352,276 312,276" fill="#ffe27a" stroke="${ink}" stroke-width="4" stroke-linejoin="round"/>`;
  }
  return `<svg class="cover" xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><linearGradient id="bg${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${d2}"/><stop offset="1" stop-color="${d1}"/></linearGradient></defs>
    <rect width="600" height="600" fill="url(#bg${id})"/><circle cx="520" cy="80" r="160" fill="${a}" opacity=".10"/>${art}
    ${tag ? `<rect x="28" y="28" width="${tag.length * 14 + 28}" height="36" rx="18" fill="${tagFill}" stroke="${a}" stroke-width="2.5"/><text x="${28 + (tag.length * 14 + 28) / 2}" y="52" text-anchor="middle" font-family="${SANS}" font-size="15" font-weight="800" letter-spacing="3" fill="${tagText}">${tag}</text>` : ""}</svg>`;
}
