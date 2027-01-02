"use strict";
/* encore · on-device engine.
   When there's no encore server (e.g. the friends version on a static host), this file answers every
   /api/* call in the browser. A friend's Spotify export is unzipped, parsed and stored in IndexedDB on
   their own device; nothing is uploaded anywhere. Responses match server.py's shapes exactly. */

const Local = (() => {
  const STREAM = 30000, DAY_S = 86400;
  let plays = [];            // sorted by ts, enriched with derived fields
  let art = new Map();       // track id -> image url | null (null = looked up, none found)
  let artistTop = new Map(); // artist -> track id of their most-played track
  let loaded = false;

  /* ── IndexedDB ── */
  const idb = () => new Promise((ok, bad) => {
    const r = indexedDB.open("encore", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  async function kvGet(k) { const db = await idb(); return new Promise((ok) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined); }); }
  async function kvSet(k, v) { const db = await idb(); return new Promise((ok, bad) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = ok; t.onerror = () => bad(t.error); }); }

  /* ── derived fields ── */
  const pad = (n) => String(n).padStart(2, "0");
  const dstr = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  // One key per song: the same song turns up with and without a Spotify id, under several ids (single and album
  // releases), in different capitals, and with or without "(feat. …)". Matches song_key in server.py.
  const FEAT = /\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]|\s+(?:feat\.|ft\.|featuring)\s.*$/g;
  const plain = (s) => String(s || "").normalize("NFKC").replace(/[‘’′`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  const keyCache = new Map();
  function songKey(t, a) {
    const raw = t + "\n" + a;
    let k = keyCache.get(raw);
    if (!k) { const x = plain(t); k = (x.replace(FEAT, "").trim() || x) + "|" + plain(a); keyCache.set(raw, k); }
    return k;
  }
  function enrich(p) {
    const dt = new Date(p.ts * 1000);
    p.d = dstr(dt); p.ym = p.d.slice(0, 7); p.y = dt.getFullYear(); p.mo = dt.getMonth();
    p.h = dt.getHours(); p.w = (dt.getDay() + 6) % 7; p.k = songKey(p.t, p.a); p.st = p.ms >= STREAM ? 1 : 0;
    return p;
  }
  const pack = (p) => [p.ts, p.tid, p.t, p.a, p.al, p.ms, p.sk, p.sh, p.pl, p.src, p.oa || null];
  const unpack = (r) => enrich({ ts: r[0], tid: r[1], t: r[2], a: r[3], al: r[4], ms: r[5], sk: r[6], sh: r[7], pl: r[8], src: r[9], oa: r[10] || null });

  /* ── credit fixes (see "credit fixes" in server.py): an old artist name counts for the new one, and a song can be
     credited to the right artist. p.oa keeps the name Spotify gave so a fix can be undone. ── */
  let credits = { aliases: {}, tracks: [], at: 0 };
  function fixArtist(tid, title, artist) {
    if (!Object.keys(credits.aliases).length && !credits.tracks.length) return artist;
    for (const t of credits.tracks) if ((t.track_id && tid === t.track_id) || songKey(title, artist) === songKey(t.title, t.was)) { artist = t.artist; break; }
    const seen = new Set();
    while (Object.prototype.hasOwnProperty.call(credits.aliases, artist) && !seen.has(artist)) { seen.add(artist); artist = credits.aliases[artist]; }
    return artist;
  }
  /* Every artist on a track (tid -> names), so featured artists get credit like Spotify's Wrapped gives them. Live plays
     bring the list with them; fillFeats() looks up older tracks a batch at a time (see feat_fill in server.py). */
  let feats = new Map(), featsT, featsOff = localStorage.getItem("encoreFeatsOff") === "1", featFilling = false;
  const FEAT_W = 0.5;   // a featured artist counts as half a stream; Spotify doesn't publish its ratio
  function saveFeatsSoon() { touch(); clearTimeout(featsT); featsT = setTimeout(() => kvSet("feats", Object.fromEntries(feats)), 1500); }
  function aliasName(n) {
    const seen = new Set();
    while (Object.prototype.hasOwnProperty.call(credits.aliases, n) && !seen.has(n)) { seen.add(n); n = credits.aliases[n]; }
    return n;
  }
  function featCredits(rows) {   // name -> { plays, ms, _t }
    const out = new Map();
    for (const p of rows) {
      const names = p.tid && feats.get(p.tid);
      if (!names || names.length < 2) continue;
      for (const n0 of names) {
        const n = aliasName(n0);
        if (!n || n.toLowerCase() === p.a.toLowerCase() || n0.toLowerCase() === p.a.toLowerCase()) continue;
        const o = out.get(n) || out.set(n, { plays: 0, ms: 0, _t: new Set() }).get(n);
        o.plays += p.st; o.ms += p.ms; o._t.add(p.k);
      }
    }
    return out;
  }
  async function fillFeats() {
    if (featFilling || featsOff || !tok()) return;
    featFilling = true;
    try {
      for (let round = 0; round < 400; round++) {
        const n = new Map();
        for (const p of plays) if (p.tid && !feats.has(p.tid) && !String(p.tid).startsWith("demo")) n.set(p.tid, (n.get(p.tid) || 0) + 1);
        const ids = [...n].sort((a, b) => b[1] - a[1]).slice(0, 50).map((x) => x[0]);
        if (!ids.length) break;
        let got;
        try { got = ((await spGet("/tracks?ids=" + ids.join(","))) || {}).tracks || []; }
        catch (e) {
          if (e.status === 403 || e.status === 404) { featsOff = true; localStorage.setItem("encoreFeatsOff", "1"); }
          if (e.status !== 400) break;
          got = [];
        }
        for (const t of got) if (t && t.id) feats.set(t.id, (t.artists || []).map((a) => a.name).filter(Boolean));
        for (const id of ids) if (!feats.has(id)) feats.set(id, []);   // unknown to Spotify: done, don't ask again
        saveFeatsSoon();
        await new Promise((ok) => setTimeout(ok, 15000));   // gently: Spotify rate-limits the whole app, shared with everyone using it
        while (document.visibilityState !== "visible") await new Promise((ok) => setTimeout(ok, 30000));
      }
    } finally { featFilling = false; }
  }

  /* ── genres (same layers as the Mac server: by hand, MusicBrainz votes, then guessed from who an artist is credited and played with) ── */
  const GENRE_FAMILIES = [
    ["Hip-hop / Rap", ["hip hop", "hip-hop", "hiphop", "rap", "trap", "drill", "grime", "boom bap", "cloud rap", "phonk", "crunk", "plugg", "pluggnb", "rage"]],
    ["R&B / Soul", ["r&b", "rnb", "soul", "funk", "quiet storm", "motown"]],
    ["Gospel / Christian", ["gospel", "christian", "worship"]],
    ["K-pop / J-pop / World", ["k-pop", "kpop", "j-pop", "jpop", "c-pop", "korean", "japanese", "mandopop", "cantopop", "bollywood", "world", "anime"]],
    ["Latin", ["latin", "reggaeton", "salsa", "bachata", "cumbia", "corrido", "regional mexican", "urbano", "latino"]],
    ["Reggae / Afro", ["reggae", "dancehall", "afrobeat", "afrobeats", "afro", "amapiano", "ska", "dub"]],
    ["Country / Folk", ["country", "folk", "bluegrass", "americana", "singer-songwriter"]],
    ["Jazz / Blues", ["jazz", "blues", "swing", "bebop"]],
    ["Classical / Score", ["classical", "orchestra", "orchestral", "opera", "soundtrack", "score", "baroque", "piano", "video game", "easy listening"]],
    ["Punk / Metal", ["punk", "metal", "hardcore", "screamo", "grindcore"]],
    ["Electronic", ["electronic", "house", "techno", "edm", "dubstep", "trance", "drum and bass", "electro", "ambient", "hyperpop", "garage", "synthwave", "idm", "lo-fi", "lofi"]],
    ["Rock / Alternative", ["rock", "indie", "alternative", "grunge", "shoegaze", "emo", "post-punk", "new wave", "britpop"]],
    ["Pop", ["pop", "synth-pop", "synthpop", "dance-pop", "teen pop", "bubblegum", "disco"]],
  ].map(([n, kws]) => [n, new RegExp("(?<![a-z0-9])(?:" + kws.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![a-z0-9])")]);
  const familyOf = (g) => { g = g.toLowerCase(); for (const [n, rx] of GENRE_FAMILIES) if (rx.test(g)) return n; return "Other"; };
  const GENRE_MIN_LINK = 6;
  let genres = new Map(), genresT, gver = 0, genreInf = null, genreQ = [], genreFilling = false;
  function saveGenresSoon() { touch(); gver++; clearTimeout(genresT); genresT = setTimeout(() => kvSet("genres", Object.fromEntries(genres)), 1500); }
  function genreKnown() {   // artist -> [{genre: share}, src]
    const out = new Map();
    for (const [a, r] of genres) {
      const tot = (r.g || []).reduce((s, x) => s + x[1], 0);
      if (tot) out.set(a, [Object.fromEntries(r.g.map(([n, w]) => [n, w / tot])), r.src]);
    }
    return out;
  }
  function genreInferred(known) {
    const key = plays.length + ":" + (plays.length ? plays[plays.length - 1].ts : 0) + ":" + gver + ":" + feats.size;
    if (genreInf && genreInf.key === key) return genreInf.out;
    const links = new Map(), link = (a, b, w) => {
      if (a === b) return;
      for (const [x, y] of [[a, b], [b, a]]) { const m = links.get(x) || links.set(x, new Map()).get(x); m.set(y, (m.get(y) || 0) + w); }
    };
    const perTrack = new Map();
    for (const p of plays) if (p.tid && p.st && feats.has(p.tid) && feats.get(p.tid).length > 1) perTrack.set(p.tid, (perTrack.get(p.tid) || 0) + 1);
    for (const [tid, n] of perTrack) { const names = feats.get(tid).map(aliasName); for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) link(names[i], names[j], 2 * Math.min(n, 15)); }
    let prev = null;
    for (const p of plays) { if (!p.st) continue; if (prev && p.ts - prev.ts <= 900) link(prev.a, p.a, 1); prev = p; }
    const out = new Map();
    for (const [a, nb] of links) {
      if (known.has(a)) continue;
      const vec = {}; let tot = 0;
      for (const [b, w] of nb) { const k = known.get(b); if (!k) continue; tot += w; for (const [g, sh] of Object.entries(k[0])) vec[g] = (vec[g] || 0) + w * sh; }
      if (tot < GENRE_MIN_LINK) continue;
      const top = Object.entries(vec).sort((x, y) => y[1] - x[1]).slice(0, 4), z = Object.values(vec).reduce((s, x) => s + x, 0);
      if (top.length) out.set(a, [Object.fromEntries(top.map(([g, w]) => [g, w / z])), "inferred"]);
    }
    genreInf = { key, out };
    return out;
  }
  function artistGenres(name) { const k = genreKnown(); return k.get(name) || genreInferred(k).get(name) || null; }
  const artistGenreView = (name) => { const g = artistGenres(name); return g ? { genres: Object.entries(g[0]).sort((x, y) => y[1] - x[1]).map((x) => x[0]), src: g[1] } : { genres: [], src: null }; };
  function genresView(q) {
    const [f, t] = resolveRange(q), known = genreKnown(), inf = genreInferred(known), fam = new Map(), gen = new Map(), cover = { mb: 0, manual: 0, inferred: 0, unknown: 0 }, byArtist = new Map();
    for (const p of slice(f, t)) { const e = byArtist.get(p.a) || byArtist.set(p.a, { ms: 0 }).get(p.a); e.ms += p.ms; }
    for (const [a, { ms }] of byArtist) {
      const g = known.get(a) || inf.get(a);
      if (!g) { cover.unknown += ms; continue; }
      const [vec, src] = g; cover[src] += ms;
      for (const [n, sh] of Object.entries(vec)) {
        gen.set(n, (gen.get(n) || 0) + ms * sh);
        const fm = familyOf(n), e = fam.get(fm) || fam.set(fm, { ms: 0, inf: 0, artists: new Map() }).get(fm);
        e.ms += ms * sh; if (src === "inferred") e.inf += ms * sh; e.artists.set(a, (e.artists.get(a) || 0) + ms * sh);
      }
    }
    const known_ms = [...fam.values()].reduce((s, v) => s + v.ms, 0) || 1, total = Object.values(cover).reduce((s, v) => s + v, 0) || 1;
    return {
      families: [...fam].sort((x, y) => y[1].ms - x[1].ms).map(([name, v]) => ({ name, ms: Math.round(v.ms), share: v.ms / known_ms, inferred: v.inf / (v.ms || 1), artists: [...v.artists].sort((x, y) => y[1] - x[1]).slice(0, 3).map((x) => x[0]) })),
      genres: [...gen].sort((x, y) => y[1] - x[1]).slice(0, 30).map(([name, ms]) => ({ name, ms: Math.round(ms), family: familyOf(name) })),
      coverage: Object.fromEntries(Object.entries(cover).map(([k, v]) => [k, Math.round((v / total) * 1e4) / 1e4])),
      looked_up: [...genres.values()].filter((r) => r.src !== "none").length, waiting: genreQ.length,
      lookup: localStorage.getItem("encoreGenres") === "1" ? "on" : "off", can_lookup: true,
    };
  }
  async function genreChange(o) {
    const a = String(o.artist || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (o.lookup != null) { localStorage.setItem("encoreGenres", o.lookup ? "1" : "0"); if (o.lookup) fillGenres().catch(() => {}); touch(); return { lookup: o.lookup ? "on" : "off" }; }
    if (!a) throw new Error("Which artist?");
    const gs = [];
    for (const g of o.genres || []) { const x = String(g).replace(/\s+/g, " ").trim().toLowerCase().slice(0, 40); if (x && !gs.includes(x)) gs.push(x); }
    if (gs.length) genres.set(a, { g: gs.slice(0, 6).map((x) => [x, 1]), src: "manual", at: now() });
    else if (genres.get(a) && genres.get(a).src === "manual") genres.delete(a);
    saveGenresSoon();
    return artistGenreView(a);
  }
  async function fillGenres() {   // opt-in: artist names are sent to MusicBrainz, a public music database, one at a time
    if (genreFilling || localStorage.getItem("encoreGenres") !== "1") return;
    genreFilling = true;
    try {
      for (let round = 0; round < 3000 && localStorage.getItem("encoreGenres") === "1"; round++) {
        if (!genreQ.length) {
          const ms = new Map(); for (const p of plays) ms.set(p.a, (ms.get(p.a) || 0) + p.ms);
          genreQ = [...ms].sort((x, y) => y[1] - x[1]).slice(0, 1500).map((x) => x[0]).filter((a) => !genres.has(a) && a !== "Unknown");
          if (!genreQ.length) break;
        }
        const name = genreQ.shift();
        if (genres.has(name)) continue;
        const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, ""), mb = async (path) => { const r = await fetch("https://musicbrainz.org/ws/2/" + path + (path.includes("?") ? "&" : "?") + "fmt=json"); if (r.status === 503 || r.status === 429) throw new Error("busy"); if (!r.ok) throw new Error("mb " + r.status); return r.json(); };
        try {
          const d = await mb("artist/?query=" + encodeURIComponent('artist:"' + name.replace(/"/g, " ") + '"') + "&limit=5");
          const hit = (d.artists || []).find((a) => (a.score || 0) >= 95 && norm(a.name || "") === norm(name));
          let rows = [];
          if (hit) {
            await new Promise((ok) => setTimeout(ok, 1500));
            const full = await mb("artist/" + hit.id + "?inc=genres+tags");
            rows = (full.genres || []).sort((x, y) => y.count - x.count).slice(0, 6).map((g) => [g.name, g.count]);
            if (!rows.length) rows = (full.tags || []).filter((t) => t.count > 0).sort((x, y) => y.count - x.count).slice(0, 5).map((t) => [t.name, t.count]);
          }
          genres.set(name, { g: rows, src: rows.length ? "mb" : "none", at: now() });
          saveGenresSoon();
        } catch (e) {
          genreQ.unshift(name);
          if (e.message === "busy") { await new Promise((ok) => setTimeout(ok, 300000)); continue; }
          break;
        }
        await new Promise((ok) => setTimeout(ok, 5000));
        while (document.visibilityState !== "visible") await new Promise((ok) => setTimeout(ok, 30000));
      }
    } finally { genreFilling = false; }
  }
  function applyCredit(p) {
    const n = fixArtist(p.tid, p.t, p.a);
    if (n !== p.a) { p.oa = p.oa || p.a; p.a = n; }
    return p;
  }
  function reindex() {
    touch();
    plays.sort((x, y) => x.ts - y.ts);
    const best = new Map();
    for (const p of plays) {
      const k = artKey(p.tid, p.t, p.a);
      if (!k || !p.st) continue;
      const m = best.get(p.a) || new Map();
      m.set(k, (m.get(k) || 0) + 1 + (p.tid ? 0.5 : 0));   // prefer tracks with a Spotify id
      best.set(p.a, m);
    }
    artistTop = new Map([...best].map(([a, m]) => [a, [...m].sort((x, y) => y[1] - x[1])[0][0]]));
  }
  let loading = null;
  const load = () => (loading = loading || loadOnce());   // many requests start at once: load and repair exactly once
  async function loadOnce() {
    if (loaded) return;
    const raw = (await kvGet("plays")) || [];
    plays = raw.map(unpack);
    art = new Map(Object.entries((await kvGet("art")) || {}));
    artistImg = new Map(Object.entries((await kvGet("artistImg")) || {}));
    offline = (await kvGet("offline")) || [];
    offlineGone = (await kvGet("offlineGone")) || [];
    const cr = (await kvGet("credits")) || {};
    credits = { aliases: cr.aliases || {}, tracks: cr.tracks || [], at: cr.at || 0 };
    feats = new Map(Object.entries((await kvGet("feats")) || {}));
    genres = new Map(Object.entries((await kvGet("genres")) || {}));
    reindex();
    if ((await kvGet("dataV")) !== 2) {   // one-time repair: earlier versions counted Account data and live plays twice
      const basic = plays.filter((p) => p.src === "basic");
      if (basic.length) { plays = plays.filter((p) => p.src !== "basic"); merge(basic); await save(); }
      await kvSet("dataV", 2);
    }
    loaded = true;
  }
  // `ver` changes whenever data does, so cached results are thrown away (see handle())
  let ver = 0;
  const touch = () => { ver++; };
  async function save() { touch(); await kvSet("plays", plays.map(pack)); }
  let artSaveT;
  function saveArtSoon() { touch(); clearTimeout(artSaveT); artSaveT = setTimeout(() => kvSet("art", Object.fromEntries(art)), 1500); }

  /* ── album art via Spotify's public oEmbed (no login, CORS-enabled) ── */
  const artQueue = new Set();
  let artBusy = false, artNotifyT;
  const realId = (id) => typeof id === "string" && /^[0-9A-Za-z]{22}$/.test(id);
  function queueArt(ids) {
    for (const id of ids) {
      if (art.has(id)) continue;
      if (realId(id)) artQueue.add(id);
      else if (id.startsWith("q:") && !id.includes("Unknown")) itQueue.add(id);
    }
    if (artQueue.size && !artBusy) drainArt();
    if (itQueue.size && !itBusy) drainItunes();
  }
  // Apple's public catalogue search for plays without a Spotify id. Its matching is loose, so a cover is only
  // accepted when both artist and title match. Apple allows roughly 20 searches a minute, so go slowly.
  const itQueue = new Set();
  let itBusy = false;
  const norm = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\(.*?\)|\[.*?\]|feat\..*$/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  async function drainItunes() {
    itBusy = true;
    while (itQueue.size) {
      const k = itQueue.values().next().value;
      itQueue.delete(k);
      if (art.has(k)) continue;
      const [t, a] = k.slice(2).split("|");
      try {
        const r = await fetch("https://itunes.apple.com/search?" + new URLSearchParams({ term: a + " " + t, entity: "song", limit: 8 }));
        if (r.status === 403 || r.status === 429) { itQueue.add(k); await new Promise((ok) => setTimeout(ok, 60000)); continue; }
        const hit = ((await r.json()).results || []).find((x) => {
          const xa = norm(x.artistName), xt = norm(x.trackName), wa = norm(a), wt = norm(t);
          return xa && xt && (xa.includes(wa) || wa.includes(xa)) && (xt === wt || xt.startsWith(wt) || wt.startsWith(xt));
        });
        art.set(k, hit && hit.artworkUrl100 ? hit.artworkUrl100.replace("100x100bb", "300x300bb") : null);
        saveArtSoon();
        clearTimeout(artNotifyT);
        artNotifyT = setTimeout(() => dispatchEvent(new Event("encore:art")), 1500);
      } catch { if (!navigator.onLine) { itQueue.add(k); break; } art.set(k, null); }
      await new Promise((ok) => setTimeout(ok, 3200));
    }
    itBusy = false;
  }
  async function drainArt() {
    artBusy = true;
    while (artQueue.size) {
      const batch = [...artQueue].slice(0, 4);
      batch.forEach((id) => artQueue.delete(id));
      await Promise.all(batch.map(async (id) => {
        try {
          const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent("https://open.spotify.com/track/" + id)}`);
          art.set(id, r.ok ? (await r.json()).thumbnail_url || null : null);
        } catch {
          // Spotify answers unknown ids (local files, removed tracks) without CORS headers, which surfaces as a
          // network error. Remember the miss unless we're actually offline, so it isn't retried on every render.
          if (navigator.onLine) art.set(id, null);
        }
      }));
      saveArtSoon();
      clearTimeout(artNotifyT);
      artNotifyT = setTimeout(() => dispatchEvent(new Event("encore:art")), 1200);
    }
    artBusy = false;
  }
  const artKey = (tid, t, a) => tid || (t && a ? "q:" + t + "|" + a : null);
  function trackArt(rows) {
    const miss = [];
    for (const r of rows) {
      const k = artKey(r.track_id, r.track_name, r.artist_name), u = k ? art.get(k) : null;
      r.image = u || null; r.image_lg = u || null;
      if (k && !art.has(k)) miss.push(k);
    }
    queueArt(miss);
    return rows;
  }
  function artistArt(rows) {
    const miss = [];
    for (const r of rows) { const tid = artistTop.get(r.artist_name), ph = artistImg.get(r.artist_name); r.image = ph || (tid && art.get(tid)) || null; r.genres = []; if (!ph && tid && !art.has(tid)) miss.push(tid); }
    queueArt(miss);
    return rows;
  }

  /* ── query helpers ── */
  function lower(ts) { let lo = 0, hi = plays.length; while (lo < hi) { const m = (lo + hi) >> 1; if (plays[m].ts < ts) lo = m + 1; else hi = m; } return lo; }
  const slice = (f, t) => plays.slice(lower(f), lower(t));
  const now = () => Math.floor(Date.now() / 1000);
  function resolveRange(q) {
    const r = q.range || "4w", n = now();
    if (r === "custom") return [+q.from, +q.to];
    if (r.startsWith("wrapped:")) { const y = +r.slice(8); return [new Date(y, 0, 1) / 1000, Math.min(new Date(y + 1, 0, 1) / 1000, n + 1)]; }
    if (r.startsWith("year:")) { const y = +r.slice(5); return [new Date(y, 0, 1) / 1000, Math.min(new Date(y + 1, 0, 1) / 1000, n + 1)]; }
    if (r === "all") return [plays.length ? plays[0].ts : n - DAY_S, n + 1];
    const days = { "24h": 1, "7d": 7, "4w": 28, "6m": 182, "1y": 365 }[r] || 28;
    return [n - days * DAY_S, n + 1];
  }
  function group(rows, keyFn, init, add) {
    const m = new Map();
    for (const p of rows) { const k = keyFn(p); if (k == null) continue; let g = m.get(k); if (!g) m.set(k, (g = init(p))); add(g, p); }
    return [...m.values()];
  }
  const byPlays = (a, b) => b.plays - a.plays || b.ms - a.ms;
  const byMs = (a, b) => b.ms - a.ms || b.plays - a.plays;
  function topTracks(rows) {
    return group(rows, (p) => p.k, (p) => ({ song: p.k, track_id: p.tid || null, track_name: p.t, artist_name: p.a, album_name: p.al || null, plays: 0, ms: 0, first_ts: Infinity, last_ts: 0, _sk: 0, _skn: 0 }),
      (g, p) => { g.plays += p.st; g.ms += p.ms; if (p.tid && !g.track_id) { g.track_id = p.tid; g.track_name = p.t; } if (p.st && p.ts < g.first_ts) g.first_ts = p.ts; if (p.ts > g.last_ts) g.last_ts = p.ts; if (p.sk != null) { g._sk += p.sk; g._skn++; } if (!g.album_name && p.al) g.album_name = p.al; });
  }
  function topArtists(rows) {
    return group(rows, (p) => p.a, (p) => ({ artist_name: p.a, plays: 0, ms: 0, _t: new Set() }), (g, p) => { g.plays += p.st; g.ms += p.ms; g._t.add(p.k); })
      .map((g) => { g.tracks = g._t.size; delete g._t; return g; });
  }
  const clean = (r) => { for (const k of Object.keys(r)) if (k[0] === "_") delete r[k]; if (r.first_ts === Infinity) r.first_ts = null; return r; };

  function periodStats(f, t) {
    const rows = slice(f, t);
    const tr = new Set(), ar = new Set(), al = new Set(), dy = new Set();
    let ms = 0, streams = 0, skips = 0, base = 0;
    for (const p of rows) { ms += p.ms; streams += p.st; tr.add(p.k); ar.add(p.a); if (p.al) al.add(p.al); dy.add(p.d); if (p.sk != null) { base++; skips += p.sk; } }
    return { ms, streams, tracks: tr.size, artists: ar.size, albums: al.size, days: dy.size, skips: base ? skips : null, skip_base: base };
  }
  function longest(days) {
    let best = 0, run = 0, prev = null;
    for (const d of days) { const dd = new Date(d + "T00:00:00"); run = prev && Math.round((dd - prev) / 864e5) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = dd; }
    return best;
  }
  function current(daysDesc) {
    if (!daysDesc.length) return 0;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let expect = new Date(today);
    const first = new Date(daysDesc[0] + "T00:00:00");
    if ((today - first) / 864e5 > 1.5) return 0;
    if (first < today) expect.setDate(expect.getDate() - 1);
    let n = 0;
    for (const d of daysDesc) { if (d === dstr(expect)) { n++; expect.setDate(expect.getDate() - 1); } else break; }
    return n;
  }

  /* ── time series ── */
  const weekCache = new Map();
  function weekOf(d) {
    let w = weekCache.get(d);
    if (!w) { const dt = new Date(d + "T00:00:00"); dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); w = dstr(dt); weekCache.set(d, w); }
    return w;
  }
  const bucketOf = (p, b) => (b === "day" ? p.d : b === "week" ? weekOf(p.d) : p.ym + "-01");
  function bucketKeys(f, t, b) {
    const d = new Date(f * 1000); d.setHours(0, 0, 0, 0);
    const end = new Date((t - 1) * 1000);
    if (b === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (b === "month") d.setDate(1);
    const keys = [];
    while (d <= end) { keys.push(dstr(d)); if (b === "day") d.setDate(d.getDate() + 1); else if (b === "week") d.setDate(d.getDate() + 7); else d.setMonth(d.getMonth() + 1); }
    return keys;
  }
  const autoBucket = (f, t) => { const days = (t - f) / DAY_S; return days <= 62 ? "day" : days <= 400 ? "week" : "month"; };
  function series(f, t, filter, bucket) {
    bucket = bucket || autoBucket(f, t);
    const got = new Map();
    for (const p of slice(f, t)) { if (filter && !filter(p)) continue; const k = bucketOf(p, bucket); const g = got.get(k) || { ms: 0, plays: 0 }; g.ms += p.ms; g.plays += p.st; got.set(k, g); }
    if (!filter) for (const c of offlineChunks(f, t)) { const k = bucketOf(c, bucket), g = got.get(k) || { ms: 0, plays: 0 }; g.ms += c.ms; got.set(k, g); }
    return { bucket, points: bucketKeys(f, t, bucket).map((k) => ({ k, ms: (got.get(k) || {}).ms || 0, plays: (got.get(k) || {}).plays || 0 })) };
  }

  // When encore can start calling something a first listen (see known_from in server.py)
  const knownFrom = () => (!plays.length || plays[0].src === "demo" || plays[0].src === "ext" ? 0 : plays[0].ts + 30 * DAY_S);

  /* offline sessions: logged time only, never songs (see server.py for the rules) */
  let offline = [], offlineGone = [];   // removed session ids, so syncing doesn't bring them back
  function offlineSessions() {
    if (!offline.length) return [];
    let covered = 0;
    for (const p of plays) if ((p.src === "ext" || p.src === "basic") && p.ts > covered) covered = p.ts;
    return [...offline].sort((a, b) => a.start - b.start).map((s) => {
      const known = slice(s.start + 1, s.end + 1).reduce((n, p) => n + p.ms, 0), replaced = covered >= s.end;
      return { ...s, replaced, counted_ms: replaced ? 0 : Math.max(0, s.ms - known) };
    });
  }
  function offlineChunks(f, t) {
    const out = [];
    for (const s of offlineSessions()) {
      if (!s.counted_ms) continue;
      const n = Math.max(1, Math.ceil((s.end - s.start) / 600)), step = (s.end - s.start) / n;
      for (let i = 0; i < n; i++) {
        const ts = s.start + step * (i + 0.5), d = new Date(ts * 1000);
        if (ts >= f && ts < t) out.push({ ts, ms: s.counted_ms / n, d: dstr(d), ym: dstr(d).slice(0, 7), h: d.getHours(), w: (d.getDay() + 6) % 7 });
      }
    }
    return out;
  }
  async function offlineAdd(o) {
    const start = Math.floor(+o.start), end = Math.floor(+o.end), ms = Math.floor(+o.ms);
    if (![start, end, ms].every(isFinite)) throw new Error("Fill in when you started, when you stopped, and for how long.");
    if (end <= start) throw new Error("The end needs to be after the start.");
    if (end - start > DAY_S) throw new Error("Sessions can be up to 24 hours. Split longer ones up.");
    if (end > now() + 60) throw new Error("That ends in the future.");
    if (ms <= 0 || ms > (end - start) * 1000 + 60000) throw new Error("Listening time can't be longer than the session.");
    if (offline.some((s) => start < s.end && end > s.start)) throw new Error("That overlaps a session you've already added.");
    offline = [...offline, { id: start, start, end, ms }];
    offlineGone = offlineGone.filter((i) => i !== start);
    touch();
    await kvSet("offline", offline); await kvSet("offlineGone", offlineGone);
    return { sessions: offlineSessions() };
  }

  /* vibes: keep in step with period_features() in server.py (tests/test_engines.mjs checks they agree) */
  const r3 = (x) => Math.floor(x * 1000 + 0.5) / 1000;
  const NIGHT = new Set([22, 23, 0, 1, 2, 3, 4]);
  const byCount = (m) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  function basic(rows) {
    const hours = Array(24).fill(0), songs = new Map(), artists = new Map(), days = new Set();
    let ms = 0, streams = 0, wknd = 0;
    for (const p of rows) {
      hours[p.h] += p.ms; ms += p.ms; days.add(p.d); if (p.w >= 5) wknd += p.ms;
      if (p.st) { streams++; songs.set(p.k, (songs.get(p.k) || 0) + 1); artists.set(p.a, (artists.get(p.a) || 0) + 1); }
    }
    const share = (hs) => (ms ? r3(hs.reduce((n, h) => n + hours[h], 0) / ms) : 0), range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
    const top = [...artists.values()].sort((a, b) => b - a);
    return { ms, streams, days: days.size, songs: songs.size, artists: artists.size, hours, night: share([...NIGHT]), morning: share(range(5, 12)),
      afternoon: share(range(12, 18)), evening: share(range(18, 22)), weekend: ms ? r3(wknd / ms) : 0, repeat: songs.size ? r3(streams / songs.size) : 0,
      top1: streams ? r3(top[0] / streams) : 0, top5: streams ? r3(top.slice(0, 5).reduce((a, b) => a + b, 0) / streams) : 0,
      per_day: days.size ? Math.floor(ms / days.size + 0.5) : 0, _artists: artists, _songs: songs };
  }
  let lifeMemo = null;
  function lifetime() {
    if (lifeMemo && lifeMemo.v === ver) return lifeMemo.r;
    const b = basic(plays), firstSong = new Map(), firstArtist = new Map();
    for (const p of plays) if (p.st) { if (!firstSong.has(p.k) || p.ts < firstSong.get(p.k)) firstSong.set(p.k, p.ts); if (!firstArtist.has(p.a) || p.ts < firstArtist.get(p.a)) firstArtist.set(p.a, p.ts); }
    lifeMemo = { v: ver, r: { base: { night: b.night, repeat: b.repeat, top5: b.top5, per_day: b.per_day }, firstSong, firstArtist } };
    return lifeMemo.r;
  }
  function periodFeatures(f, t) {
    const rows = slice(f, t);
    if (!rows.length) return { empty: true, from: f, to: t };
    const life = lifetime(), span = t - f, cur = basic(rows), prev = basic(slice(f - span, f)), kf = Math.max(f, knownFrom());
    const streams = rows.filter((p) => p.st), name = new Map();
    for (const p of streams) { const n = name.get(p.k); if (!n) name.set(p.k, [p.t, p.a, p.tid || null]); else if (p.tid && !n[2]) n[2] = p.tid; }
    const isNew = (ts) => ts != null && ts >= kf && ts < t;
    const newSongs = [...cur._songs.keys()].filter((s) => isNew(life.firstSong.get(s)));
    const newArtists = byCount(cur._artists).map(([a]) => a).filter((a) => isNew(life.firstArtist.get(a)));
    const before = new Map();
    for (const p of slice(0, f)) if (p.st) { const b = before.get(p.a); before.set(p.a, [b ? Math.max(b[0], p.ts) : p.ts, (b ? b[1] : 0) + 1]); }
    const firstIn = new Map();
    for (const p of streams) if (!firstIn.has(p.a)) firstIn.set(p.a, p.ts);
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const comebacks = [...cur._artists].filter(([a]) => before.has(a) && before.get(a)[1] >= 10 && firstIn.get(a) - before.get(a)[0] >= 60 * DAY_S)
      .map(([a, n]) => ({ artist_name: a, plays: n, gap_days: Math.floor((firstIn.get(a) - before.get(a)[0]) / DAY_S) })).sort((x, y) => y.plays - x.plays || cmp(x.artist_name, y.artist_name)).slice(0, 3);
    const pa = prev._artists;
    const rising = [...cur._artists].filter(([a, n]) => n >= 8 && n >= 2 * (pa.get(a) || 0)).map(([a, n]) => ({ artist_name: a, plays: n, prev: pa.get(a) || 0 }))
      .sort((x, y) => (y.plays - y.prev) - (x.plays - x.prev) || cmp(x.artist_name, y.artist_name)).slice(0, 3);
    const fading = [...pa].filter(([a, n]) => n >= 10 && (cur._artists.get(a) || 0) * 3 <= n).map(([a, n]) => ({ artist_name: a, plays: cur._artists.get(a) || 0, prev: n }))
      .sort((x, y) => (y.prev - y.plays) - (x.prev - x.plays) || cmp(x.artist_name, y.artist_name)).slice(0, 3);
    const weeks = new Map();
    for (const p of streams) { const k = p.k + "\u0000" + Math.floor(p.ts / 604800); weeks.set(k, (weeks.get(k) || 0) + 1); }
    let ob = null;
    for (const [k, n] of weeks) { const [s, w] = k.split("\u0000"); if (!ob || n > ob[2] || (n === ob[2] && (s < ob[0] || (s === ob[0] && +w < ob[1])))) ob = [s, +w, n]; }
    const sess = [];
    let start = null, end = null;
    for (const p of rows) { const s0 = p.ts - p.ms / 1000; if (end == null || s0 - end > 1200) { if (end != null) sess.push(end - start); start = s0; } end = p.ts; }
    sess.push(end - start);
    const days = new Map();
    for (const p of rows) days.set(p.d, (days.get(p.d) || 0) + p.ms);
    const peak = [...days].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0];
    const sk = rows.filter((p) => p.sk != null);
    const rw = rewindSongs(rewindRuns(rows));
    const out = {};
    for (const k of Object.keys(cur)) if (k[0] !== "_") out[k] = cur[k];
    return Object.assign(out, {
      from: f, to: t, span_days: Math.max(1, Math.floor(span / DAY_S + 0.5)),
      top_artists: byCount(cur._artists).slice(0, 5).map(([a, n]) => ({ artist_name: a, plays: n })),
      top_songs: byCount(cur._songs).slice(0, 5).map(([s, n]) => ({ track_id: name.get(s)[2], track_name: name.get(s)[0], artist_name: name.get(s)[1], plays: n })),
      new_songs: newSongs.length, new_song_share: cur.streams ? r3(newSongs.reduce((n, s) => n + cur._songs.get(s), 0) / cur.streams) : 0,
      new_artists: newArtists.length, new_artist_names: newArtists.slice(0, 3), comebacks, rising, fading,
      obsession: ob ? { track_name: name.get(ob[0])[0], artist_name: name.get(ob[0])[1], plays: ob[2] } : null,
      sessions: sess.length, longest_session: Math.floor(Math.max(...sess) + 0.5), avg_session: Math.floor(sess.reduce((a, b) => a + b, 0) / sess.length + 0.5),
      peak_hour: cur.hours.indexOf(Math.max(...cur.hours)), peak_day: { date: peak[0], ms: peak[1] },
      skip_rate: sk.length ? r3(sk.reduce((n, p) => n + p.sk, 0) / sk.length) : null,
      rewind: { restarts: rw.reduce((n, s) => n + s.restarts, 0), songs: rw.length, top: rw.length ? { track_name: rw[0].track_name, artist_name: rw[0].artist_name, restarts: rw[0].restarts, longest_run: rw[0].longest_run } : null },
      prev: { ms: prev.ms, streams: prev.streams, artists: prev.artists, night: prev.night, repeat: prev.repeat, per_day: prev.per_day },
      base: life.base, known_from: knownFrom(),
    });
  }
  /* rewind: keep in step with rewind_runs() in server.py */
  const REWIND_CUT_MS = 60000;
  function rewindRuns(rows) {
    const runs = [];
    for (let i = 0, n = rows.length; i < n;) {
      let j = i;
      while (j + 1 < n && rows[j + 1].k === rows[i].k) j++;
      const group = rows.slice(i, j + 1), restarts = group.slice(0, -1).filter((p) => p.ms < REWIND_CUT_MS).length;
      if (group.length >= 4 && restarts >= 3) runs.push({ song: rows[i].k, track_name: rows[i].t, artist_name: rows[i].a, track_id: (group.find((p) => p.tid) || {}).tid || null, restarts, plays: group.length, ts: group[group.length - 1].ts });
      i = j + 1;
    }
    return runs;
  }
  function rewindSongs(runs) {
    const by = new Map();
    for (const r of runs) {
      const s = by.get(r.song) || by.set(r.song, { song: r.song, track_name: r.track_name, artist_name: r.artist_name, track_id: r.track_id, restarts: 0, runs: 0, longest_run: 0, last_ts: 0 }).get(r.song);
      s.restarts += r.restarts; s.runs++; s.longest_run = Math.max(s.longest_run, r.restarts); s.last_ts = Math.max(s.last_ts, r.ts); s.track_id = s.track_id || r.track_id;
    }
    return [...by.values()].sort((a, b) => b.restarts - a.restarts || (a.song < b.song ? -1 : a.song > b.song ? 1 : 0));
  }
  /* ── endpoints ── */
  const R = {};
  R["play/rewind"] = (q) => {
    const [f, t] = resolveRange(q), songs = rewindSongs(rewindRuns(slice(f, t)));
    return { songs: trackArt(songs.slice(0, 10).map(({ song, ...s }) => s)), total_songs: songs.length, restarts: songs.reduce((n, s) => n + s.restarts, 0) };
  };
  R["play/moments"] = () => ({ supported: false, moments: [] });   // exact replayed moments are only recorded by the Mac app

  R["play/period"] = (q) => { const [f, t] = resolveRange(q); return periodFeatures(f, t); };
  R["play/months"] = (q) => {
    const n = Math.min(+q.n || 12, 36), out = [];
    if (!plays.length) return { months: [] };
    const first = new Date(plays[0].ts * 1000); first.setDate(1); first.setHours(0, 0, 0, 0);
    const d = new Date(plays[plays.length - 1].ts * 1000); d.setDate(1); d.setHours(0, 0, 0, 0);
    while (d >= first && out.length < n) {
      const next = new Date(d.getFullYear(), d.getMonth() + 1, 1), m = periodFeatures(d / 1000, next / 1000);
      if (!m.empty) { m.label = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; out.push(m); }
      d.setMonth(d.getMonth() - 1);
    }
    return { months: out.reverse() };
  };

  R.status = () => {
    let ex = 0, demo = 0;
    let api = 0, lb = 0;
    for (const p of plays) { if (p.src === "demo") demo++; else if (p.src === "api") api++; else if (p.src === "lb") lb++; else ex++; }
    return { demo: demo > 0 && ex + api + lb === 0, lb_user: lbUser(), lb_sync: JSON.parse(localStorage.getItem("encoreLBSync") || "null"), local: true, configured: true, connected: !!tok(), can_connect: !!CID,
      user: { name: localStorage.getItem("encoreName") || (spUser && spUser.name) || "You", image: tok() && spUser ? spUser.image : null }, redirect_uri: REDIRECT,
      counts: { plays: plays.length, export_plays: ex, api_plays: api, lb_plays: lb, first_ts: plays.length ? plays[0].ts : null, last_ts: plays.length ? plays[plays.length - 1].ts : null },
      last_sync: JSON.parse(localStorage.getItem("encoreLastSync") || "null"), last_import: JSON.parse(localStorage.getItem("encoreLastImport") || "null"), poll_seconds: 0 };
  };
  R.overview = (q) => {
    const [f, t] = resolveRange(q), cur = periodStats(f, t), span = t - f, prev = periodStats(f - span, f);
    cur.span_days = Math.max(1, Math.round(span / DAY_S)); cur.from = f; cur.to = t;
    for (const [st, a, b] of [[cur, f, t], [prev, f - span, f]]) { st.offline_ms = Math.round(offlineChunks(a, b).reduce((n, c) => n + c.ms, 0)); st.ms += st.offline_ms; }
    const days = [...new Set([...slice(f, t), ...offlineChunks(f, t)].map((p) => p.d))].sort();
    cur.days = days.length; cur.longest_streak = longest(days);
    const all = []; let last = null;
    for (let i = plays.length - 1; i >= 0 && all.length < 4000; i--) if (plays[i].d !== last) { last = plays[i].d; if (!all.includes(last)) all.push(last); }
    const allDays = [...new Set([...all, ...offlineChunks(0, now() + 1).map((c) => c.d)])].sort();
    cur.current_streak = current(allDays.slice().reverse());
    cur.best_streak = longest(allDays);   // all time, to compare with the current streak
    return { current: cur, previous: prev };
  };
  function prevRanks(kind, f, t) {
    const span = t - f, rows = slice(f - span, f);
    const keyFn = kind === "artists" ? (p) => p.a : kind === "albums" ? (p) => (p.al ? p.al + "|" + p.a : null) : (p) => p.k;
    const g = group(rows, keyFn, (p) => ({ k: keyFn(p), plays: 0 }), (x, p) => (x.plays += p.st)).sort((a, b) => b.plays - a.plays).slice(0, 300);
    return new Map(g.map((x, i) => [x.k, i + 1]));
  }
  R.top = (q) => {
    const [f, t] = resolveRange(q), kind = q.kind || "tracks", lim = Math.min(+q.limit || 50, 200), sort = q.sort === "ms" ? byMs : byPlays;
    const rows = slice(f, t), pr = prevRanks(kind, f, t);
    let items;
    if (kind === "artists" && q.feats === "1") {   // rank by streams + half a stream for every featured play
      const all = topArtists(rows), by = new Map(all.map((r) => [r.artist_name, r]));
      for (const [n, v] of featCredits(rows)) {
        let r = by.get(n);
        if (!r) { r = { artist_name: n, plays: 0, ms: 0, tracks: 0 }; by.set(n, r); all.push(r); }
        r.feat = v.plays; r.feat_ms = v.ms;
      }
      const byMs = q.sort === "ms";
      for (const r of all) { r.feat = r.feat || 0; r.feat_ms = r.feat_ms || 0; r.score = byMs ? r.ms + FEAT_W * r.feat_ms : r.plays + FEAT_W * r.feat; }
      all.sort((a, b) => b.score - a.score || (byMs ? b.plays - a.plays : b.ms - a.ms));
      items = artistArt(all.slice(0, lim)).map((r) => ({ ...r, prev_rank: pr.get(r.artist_name) || null }));
    } else if (kind === "artists") items = artistArt(topArtists(rows).sort(sort).slice(0, lim)).map((r) => ({ ...r, prev_rank: pr.get(r.artist_name) || null }));
    else if (kind === "albums") items = trackArt(group(rows, (p) => (p.al ? p.al + "|" + p.a : null), (p) => ({ album_name: p.al, artist_name: p.a, track_id: null, plays: 0, ms: 0, _s: new Set(), _f: new Set() }),
        (g, p) => { g._s.add(p.k); if (p.st) g._f.add(p.k); g.plays += p.st; g.ms += p.ms; if (p.tid && (!g.track_id || p.tid > g.track_id)) g.track_id = p.tid; }).filter((g) => g._s.size > 1).sort(sort).slice(0, lim).map((g) => clean({ ...g, songs: g._f.size })))
      .map((r) => ({ ...r, prev_rank: pr.get(r.album_name + "|" + r.artist_name) || null }));
    else items = trackArt(topTracks(rows).sort(sort).slice(0, lim).map(clean)).map((r) => ({ ...r, prev_rank: pr.get(r.song) || null }));
    return { items, range_all: q.range === "all" };
  };
  R.timeline = (q) => { const [f, t] = resolveRange(q); return series(f, t, null, q.bucket); };
  R.clock = (q) => {
    const [f, t] = resolveRange(q), grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const p of [...slice(f, t), ...offlineChunks(f, t)]) grid[p.w][p.h] += p.ms;
    return { grid };
  };
  R.calendar = (q) => {
    let f, t;
    if (q.year && q.year !== "rolling") { f = new Date(+q.year, 0, 1) / 1000; t = new Date(+q.year + 1, 0, 1) / 1000; }
    else { const s = new Date(); s.setHours(0, 0, 0, 0); s.setDate(s.getDate() - 364); f = s / 1000; t = now() + 1; }
    return series(f, t, null, "day");
  };
  R.recent = (q) => {
    const n = Math.min(+q.limit || 40, 200);
    return { items: trackArt(plays.slice(-n).reverse().map((p) => ({ ts: p.ts, track_id: p.tid || null, track_name: p.t, artist_name: p.a, album_name: p.al || null, ms_played: p.ms, skipped: p.sk, source: p.src }))) };
  };
  R.years = () => ({ years: group(plays, (p) => p.y, (p) => ({ year: p.y, ms: 0 }), (g, p) => (g.ms += p.ms)).sort((a, b) => a.year - b.year) });
  function normPlat(rows) {
    const out = new Map();
    for (const [pl, ms] of rows) {
      const p = (pl || "").toLowerCase();
      const n = p === "apple music" ? "Apple Music" : p.includes("ios") || p.includes("iphone") ? "iPhone / iOS" : p.includes("android") ? "Android" : p.includes("os x") || p.includes("mac") ? "Mac"
        : p.includes("windows") ? "Windows" : p.includes("web") ? "Web" : ["cast", "sonos", "tv", "speaker", "partner"].some((k) => p.includes(k)) ? "Speaker / TV" : "Other";
      out.set(n, (out.get(n) || 0) + ms);
    }
    return [...out].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms);
  }
  R.insights = (q) => {
    const [f, t] = resolveRange(q), rows = slice(f, t), n = now();
    const firstHeard = new Map();
    for (const p of plays) if (p.st && !firstHeard.has(p.a)) firstHeard.set(p.a, p.ts);
    const sure = Math.max(f, knownFrom()), disc = group(rows.filter((p) => p.st && firstHeard.get(p.a) >= sure && firstHeard.get(p.a) < t), (p) => p.a, (p) => ({ artist_name: p.a, first_ts: firstHeard.get(p.a), plays: 0 }), (g) => g.plays++)
      .sort((a, b) => b.plays - a.plays).slice(0, 8);
    const weeks = group(rows.filter((p) => p.st), (p) => p.k + "#" + Math.floor(p.ts / 604800), (p) => ({ k: p.k, track_id: p.tid || null, track_name: p.t, artist_name: p.a, n: 0, start_ts: p.ts }), (g, p) => { g.n++; if (p.ts < g.start_ts) g.start_ts = p.ts; });
    const obs = group(weeks, (w) => w.k, (w) => ({ ...w, peak: 0 }), (g, w) => { if (w.n > g.peak) { g.peak = w.n; g.start_ts = w.start_ts; } }).sort((a, b) => b.peak - a.peak).slice(0, 6);
    const forgotten = topTracks(plays).filter((x) => x.plays >= 12 && x.last_ts < n - 180 * DAY_S).sort((a, b) => b.plays - a.plays).slice(0, 40).map(clean);
    const loyal = group(plays.filter((p) => p.st), (p) => p.a, (p) => ({ artist_name: p.a, _m: new Set(), first_ts: p.ts, last_ts: p.ts, plays: 0 }), (g, p) => { g._m.add(p.ym); g.plays++; g.last_ts = p.ts; })
      .map((g) => { g.months = g._m.size; delete g._m; return g; }).sort((a, b) => b.months - a.months || b.plays - a.plays).slice(0, 6);
    const sk = group(rows.filter((p) => p.sk != null), (p) => p.a, (p) => ({ artist_name: p.a, n: 0, _s: 0 }), (g, p) => { g.n++; g._s += p.sk; })
      .filter((g) => g.n >= 15).map((g) => ({ artist_name: g.artist_name, n: g.n, rate: g._s / g.n }));
    const plat = new Map();
    for (const p of rows) if (p.pl) plat.set(p.pl, (plat.get(p.pl) || 0) + p.ms);
    return { discoveries: artistArt(disc), obsessions: trackArt(obs), forgotten: trackArt(forgotten), loyal: artistArt(loyal),
      never_skip: [...sk].sort((a, b) => a.rate - b.rate || b.n - a.n).slice(0, 5), most_skipped: [...sk].sort((a, b) => b.rate - a.rate || b.n - a.n).slice(0, 5), platforms: normPlat(plat) };
  };
  R.artist = (q) => {
    const name = q.name, [f, t] = resolveRange(q), mine = plays.filter((p) => p.a === name);
    const tot = { ms: 0, plays: 0, first_ts: null, last_ts: null, tracks: new Set(mine.map((p) => p.k)).size };
    for (const p of mine) { tot.ms += p.ms; tot.plays += p.st; if (tot.first_ts == null) tot.first_ts = p.ts; tot.last_ts = p.ts; }
    const inr = { ms: 0, plays: 0 };
    for (const p of mine) if (p.ts >= f && p.ts < t) { inr.ms += p.ms; inr.plays += p.st; }
    const first = mine.find((p) => p.st);
    const rank = topArtists(plays).filter((a) => a.plays > tot.plays).length + 1;
    const tracks = trackArt(topTracks(mine).sort(byPlays).slice(0, 12).map(clean));
    const head = artistArt([{ artist_name: name }])[0];
    const names = new Set([name, ...Object.keys(credits.aliases).filter((k) => aliasName(k) === name)]), fg = new Map();
    const fall = { plays: 0, ms: 0, tracks: new Set() };
    for (const p of plays) {
      const nm = p.tid && feats.get(p.tid);
      if (!nm || nm.length < 2 || p.a.toLowerCase() === name.toLowerCase() || !nm.some((n) => names.has(n))) continue;
      fall.plays += p.st; fall.ms += p.ms; fall.tracks.add(p.k);
      const g = fg.get(p.k) || fg.set(p.k, { track_id: p.tid, track_name: p.t, artist_name: p.a, plays: 0, ms: 0, first_ts: p.ts }).get(p.k);
      g.plays += p.st; g.ms += p.ms;
    }
    const featured = { plays: fall.plays, ms: fall.ms, tracks: fall.tracks.size, items: trackArt([...fg.values()].sort(byPlays).slice(0, 8)), weight: FEAT_W };
    return { name, image: head.image, genres: [], genre: artistGenreView(name), total: tot, in_range: inr, featured, first: first ? { track_name: first.t, ts: first.ts, sure: first.ts >= knownFrom() } : null, rank, tracks,
      history: series(tot.first_ts || now(), now() + 1, (p) => p.a === name) };
  };
  R.track = (q) => {
    const song = q.id ? (plays.find((p) => p.tid === q.id) || {}).k : songKey(q.name, q.artist), match = (p) => p.k === song;
    const mine = plays.filter(match);
    if (!mine.length) return { error: "not found" };
    const tt = topTracks(mine)[0], skN = mine.filter((p) => p.sk != null);
    const r = trackArt([clean({ ...tt, track_id: mine.find((p) => p.tid)?.tid || null, skip_rate: skN.length ? skN.reduce((s, p) => s + p.sk, 0) / skN.length : null, first_ts: mine[0].ts })])[0];
    r.rank = topTracks(plays).filter((x) => x.plays > r.plays).length + 1;
    r.history = series(mine[0].ts, now() + 1, match); r.first_sure = mine[0].ts >= knownFrom();
    return r;
  };
  R.search = (q) => {
    const s = (q.q || "").trim().toLowerCase();
    if (s.length < 1) return { artists: [], tracks: [] };
    const artists = topArtists(plays.filter((p) => p.a.toLowerCase().includes(s))).sort(byPlays).slice(0, 6).map((a) => ({ artist_name: a.artist_name, plays: a.plays }));
    const tracks = topTracks(plays.filter((p) => p.t.toLowerCase().includes(s))).sort(byPlays).slice(0, 8).map((x) => ({ track_id: x.track_id, track_name: x.track_name, artist_name: x.artist_name, plays: x.plays }));
    return { artists: artistArt(artists), tracks: trackArt(tracks) };
  };
  R.now = () => ({ playing: false });

  /* play mode */
  const SEASONS = ["Winter", "Winter", "Spring", "Spring", "Spring", "Summer", "Summer", "Summer", "Autumn", "Autumn", "Autumn", "Winter"];
  const seedOf = (s) => [...String(s)].reduce((a, c, i) => a + c.charCodeAt(0) * (i + 1), 0);
  R["play/eras"] = () => {   // see api_play_eras in server.py
    const st = plays.filter((p) => p.st), mon = (p) => p.y * 12 + p.mo, blocks = new Map(), overall = new Map();
    if (!st.length) return { eras: [] };
    const step = mon(st[st.length - 1]) - mon(st[0]) < 24 ? 1 : 3;
    for (const p of st) {
      const k = Math.floor(mon(p) / step), m = blocks.get(k) || new Map();
      m.set(p.a, (m.get(p.a) || 0) + 1); blocks.set(k, m);
      overall.set(p.a, (overall.get(p.a) || 0) + 1);
    }
    const merged = [];
    for (const [k, m] of [...blocks].sort((a, b) => a[0] - b[0])) {
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      let best = null, bs = 0;
      for (const [a, n] of m) { if (n < 8) continue; const sh = n / total, sc = sh * Math.sqrt(sh / (overall.get(a) / st.length)); if (sc > bs) { bs = sc; best = a; } }
      if (total < 25 || !best) continue;
      const last = merged[merged.length - 1];
      if (last && last.artist === best) last.end = k; else merged.push({ artist: best, start: k, end: k });
    }
    const month = (m) => new Date(Math.floor(m / 12), m % 12, 1) / 1000, lite = (x) => ({ track_id: x.track_id, track_name: x.track_name, artist_name: x.artist_name, plays: x.plays });
    return { eras: merged.slice(-14).map((m) => {
      const f = Math.max(month(m.start * step), plays[0].ts), t = Math.min(month((m.end + 1) * step), now() + 1), rows = slice(f, t), a = m.artist;
      const ms = rows.reduce((s, p) => s + p.ms, 0), pl = rows.reduce((s, p) => s + p.st, 0), mine = rows.filter((p) => p.a === a), lead = mine.reduce((s, p) => s + p.st, 0);
      const tracks = trackArt(topTracks(rows).sort(byPlays).slice(0, 5).map(lite)), anthem = trackArt(topTracks(mine).sort(byPlays).slice(0, 1).map(lite))[0];
      const season = SEASONS[new Date((f + t) * 500).getMonth()], an = anthem.track_name, share = lead / Math.max(1, pl);
      const titles = [`The ${a} Era`, `${season} of “${an}”`, `Life According to ${a}`, `${a} on Repeat`, `“${an}” & Other Obsessions`, `Songs for ${season} Nights`];
      return { artist: a, from: f, to: t, title: titles[seedOf(a + f) % titles.length], season, ms, plays: pl, share, lift: share / (overall.get(a) / st.length), lead_plays: lead,
        artists: topArtists(rows).sort(byPlays).slice(0, 4).map((x) => ({ artist_name: x.artist_name, plays: x.plays })), tracks, anthem };
    }) };
  };
  R["play/firsts"] = (q) => {
    const n = Math.min(+q.n || 5, 10);
    const pool = topTracks(plays).filter((x) => x.plays >= 8).sort(byPlays).slice(0, 250).map(clean);
    const mn = plays.length ? plays[0].ts : 0, mx = plays.length ? plays[plays.length - 1].ts : 0;
    const late = pool.filter((x) => x.first_ts && x.first_ts > Math.max(mn + 14 * DAY_S, knownFrom())), src = late.length >= n ? late : pool;
    const picks = [...src].sort(() => Math.random() - 0.5).slice(0, n);
    for (const x of picks) {
      const i = lower(x.first_ts) - 1, b = plays[i];
      x.before = b && b.ts > x.first_ts - 3 * 3600 ? { track_name: b.t, artist_name: b.a } : null;
    }
    return { rounds: trackArt(picks), min_ts: mn, max_ts: mx };
  };
  const ARCH = { night: ["Nocturnal", "Night Owl", "Your best listening happens after dark."], loyal: ["Faithful", "Devotee", "You find your artists and you stay."],
    explore: ["Restless", "Wanderer", "Always one new artist away from a new favorite."], repeat: ["Obsessive", "Looper", "When a song hits, you wear the grooves out."],
    patient: ["Patient", "Completionist", "You let songs finish. Rare these days."], weekend: ["Saturday", "Weekender", "Music is how you mark time off."] };
  R["play/profile"] = (q) => {
    const [f, t] = resolveRange(q), rows = slice(f, t);
    const st = periodStats(f, t);
    if (!st.streams) return { empty: true };
    let night = 0, wk = 0, skS = 0, skN = 0;
    for (const p of rows) { if (p.h >= 22 || p.h < 4) night += p.ms; if (p.w >= 5) wk += p.ms; if (p.sk != null) { skS += p.sk; skN++; } }
    const arts = topArtists(rows).sort(byPlays), top5 = arts.slice(0, 5).reduce((s, a) => s + a.plays, 0);
    const c = (v) => Math.max(0, Math.min(1, v)), ms = st.ms || 1, skip = skN ? skS / skN : null;
    const axes = { night: c(night / ms / 0.35), loyal: c((top5 / st.streams - 0.2) / 0.6), explore: c((st.artists / st.streams) * 100 / 20),
      repeat: c((st.streams / Math.max(1, st.tracks) - 1) / 14), patient: skip == null ? null : c((1 - skip - 0.5) / 0.5), weekend: c((wk / ms - 0.2) / 0.25) };
    const ranked = Object.keys(axes).filter((k) => axes[k] != null).sort((a, b) => axes[b] - axes[a]);
    const hours = ms / 3.6e6, rarity = hours < 50 ? "Common" : hours < 200 ? "Uncommon" : hours < 600 ? "Rare" : hours < 1500 ? "Epic" : "Legendary";
    const wkG = group(rows.filter((p) => p.st), (p) => p.k + "#" + Math.floor(p.ts / 604800), (p) => ({ track_name: p.t, artist_name: p.a, n: 0 }), (g) => g.n++).sort((a, b) => b.n - a.n)[0];
    const hrs = Array(24).fill(0); rows.forEach((p) => (hrs[p.h] += p.ms));
    return { axes, name: ARCH[ranked[1]][0] + " " + ARCH[ranked[0]][1], blurb: ARCH[ranked[0]][2], primary: ranked[0], secondary: ranked[1], rarity, hours,
      plays: st.streams, artists: st.artists, tracks: st.tracks, skip_rate: skip, top_artist: arts[0] ? arts[0].artist_name : null, obsession: wkG || null, peak_hour: hrs.indexOf(Math.max(...hrs)) };
  };

  /* wraps: daily Singles, weekly EPs, monthly LPs, On this day */
  function period(kind, d) {   // d: Date at local midnight
    const f = new Date(d);
    if (kind === "week") { f.setDate(f.getDate() - ((f.getDay() + 6) % 7)); const t = new Date(f); t.setDate(t.getDate() + 7); const p = new Date(f); p.setDate(p.getDate() - 7); return [f, t, p]; }
    if (kind === "month") { f.setDate(1); return [f, new Date(f.getFullYear(), f.getMonth() + 1, 1), new Date(f.getFullYear(), f.getMonth() - 1, 1)]; }
    const t = new Date(f); t.setDate(t.getDate() + 1); const p = new Date(f); p.setDate(p.getDate() - 1); return [f, t, p];
  }
  const periodLabel = (kind, f) => kind === "week" ? "Week of " + f.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : kind === "month" ? f.toLocaleDateString("en-US", { month: "long", year: "numeric" }) : f.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const parseDay = (s) => (s ? new Date(s + "T00:00:00") : (() => { const x = new Date(); x.setHours(0, 0, 0, 0); return x; })());
  /* the album a week or month really leaned on: needs several different songs from it, so one song can't carry a record (see centerpiece in server.py) */
  const CENTER_MIN = { week: 3, month: 4 };
  function centerpiece(tracks, min) {
    const groups = new Map();
    for (const x of tracks) {
      if (!(x.plays > 0) || !x.album_name) continue;
      const k = x.album_name + "\u0000" + x.artist_name;
      let g = groups.get(k); if (!g) groups.set(k, g = { album_name: x.album_name, artist_name: x.artist_name, songs: 0, plays: 0, lead: null });
      g.songs++; g.plays += x.plays; if (!g.lead || x.plays > g.lead.plays || (x.plays === g.lead.plays && x.track_name < g.lead.track_name)) g.lead = x;
    }
    const rank = (g) => [g.songs, g.plays, g.album_name, g.artist_name];   // most songs, then most streams, then name so ties settle the same way everywhere
    const beats = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
    let best = null;
    for (const g of groups.values()) if (g.songs >= min && (!best || beats(g, best))) best = g;
    return best ? { album_name: best.album_name, artist_name: best.artist_name, songs: best.songs, plays: best.plays, track_id: best.lead.track_id, track_name: best.lead.track_name } : null;
  }
  const noInternals = (x) => { if (!x) return x; const { song, first_ts, last_ts, tracks, ...r } = x; return r; };   // the Mac's wrap doesn't carry these
  R["play/wrap"] = (q) => {
    const kind = q.kind || "day", [F, T, PF] = period(kind, parseDay(q.date));
    const f = F / 1000, t = T / 1000, pf = PF / 1000, rows = slice(f, t), pr = slice(pf, f);
    const out = { kind, date: dstr(F), from: f, to: t, label: periodLabel(kind, F), prev: { ms: pr.reduce((s, p) => s + p.ms, 0), plays: pr.reduce((s, p) => s + p.st, 0) }, empty: !rows.length };
    if (!rows.length) return out;
    const top = topTracks(rows).sort(byPlays).map(clean), tart = topArtists(rows).sort(byPlays);
    const firstTrack = new Map(), firstArtist = new Map();
    for (const p of plays) { if (!p.st) continue; if (!firstTrack.has(p.k)) firstTrack.set(p.k, p.ts); if (!firstArtist.has(p.a)) firstArtist.set(p.a, p.ts); }
    const sure = Math.max(f, knownFrom()), isNew = (ts) => ts >= sure && ts < t;
    const fresh = top.filter((x) => x.plays > 0 && isNew(firstTrack.get(x.song)));
    const newArtists = tart.filter((a) => isNew(firstArtist.get(a.artist_name))).map((a) => a.artist_name);
    const bSide = fresh[0] && fresh[0] !== top[0] ? fresh[0] : top[1] || null;
    let best = [0, null], sStart = null, prevEnd = null;
    const hours = Array(24).fill(0), days = new Map();
    for (const p of rows) {
      const start = p.ts - p.ms / 1000;
      if (prevEnd == null || start - prevEnd > 1200) sStart = start;
      prevEnd = p.ts;
      if (prevEnd - sStart > best[0]) best = [prevEnd - sStart, sStart];
      hours[p.h] += p.ms; days.set(p.d, (days.get(p.d) || 0) + p.ms);
    }
    trackArt(top.slice(0, 6)); if (bSide) trackArt([bSide]); artistArt(tart.slice(0, 5));
    const center = CENTER_MIN[kind] ? centerpiece(top, CENTER_MIN[kind]) : null;
    if (center) trackArt([center]);
    const fp = rows[0], lp = rows[rows.length - 1];
    return Object.assign(out, {
      ms: rows.reduce((s, p) => s + p.ms, 0), plays: rows.reduce((s, p) => s + p.st, 0), tracks: new Set(rows.map((p) => p.k)).size, artists: new Set(rows.map((p) => p.a)).size,
      top_tracks: top.slice(0, 6).map(noInternals), top_artists: tart.slice(0, 5).map(noInternals), a_side: noInternals(top[0]), b_side: noInternals(bSide), b_side_new: !!fresh[0] && bSide === fresh[0], centerpiece: center,
      new_tracks: [...firstTrack.values()].filter(isNew).length, new_artists: newArtists.slice(0, 6), new_artist_count: newArtists.length,
      peak_hour: hours.indexOf(Math.max(...hours)), hours, days: [...days].sort().map(([d, ms]) => ({ d, ms })),
      session: { secs: Math.round(best[0]), start: best[1] ? Math.round(best[1]) : null },
      first: { track_name: fp.t, artist_name: fp.a, ts: fp.ts }, last: { track_name: lp.t, artist_name: lp.a, ts: lp.ts },
    });
  };
  R["play/releases"] = () => {
    const n = now(), mk = (kind, keyFn, since, limit) => {
      const g = group(slice(since, n + 1), keyFn, (p) => ({ k: keyFn(p), ms: 0, plays: 0 }), (x, p) => { x.ms += p.ms; x.plays += p.st; })
        .sort((a, b) => (a.k < b.k ? 1 : -1)).slice(0, limit);
      return g.map((x) => {
        const [F, T] = period(kind, parseDay(x.k)), all = topTracks(slice(F / 1000, T / 1000)).sort(byPlays), top = all[0];
        const center = CENTER_MIN[kind] ? centerpiece(all, CENTER_MIN[kind]) : null, pick = center || top;
        return { date: x.k, label: periodLabel(kind, F), ms: x.ms, plays: x.plays, from: F / 1000, to: T / 1000, album: center ? center.album_name : null,
          top: pick ? trackArt([{ track_id: pick.track_id, track_name: pick.track_name, artist_name: pick.artist_name }])[0] : null };
      });
    };
    const today = new Date(), md = dstr(today).slice(5);
    const years = [...new Set(plays.filter((p) => p.d.slice(5) === md && p.y < today.getFullYear()).map((p) => p.y))].sort((a, b) => b - a);
    return { today: dstr(today), days: mk("day", (p) => p.d, n - 40 * DAY_S, 21), weeks: mk("week", (p) => weekOf(p.d), n - 120 * DAY_S, 12),
      months: mk("month", (p) => p.ym + "-01", 0, 36), on_this_day_years: years };
  };
  R["play/onthisday"] = (q) => {
    const d = parseDay(q.date), out = [];
    for (let y = d.getFullYear() - 1; y > d.getFullYear() - 16; y--) {
      const F = new Date(y, d.getMonth(), d.getDate());
      if (F.getMonth() !== d.getMonth()) continue;  // Feb 29
      const f = F / 1000, rows = slice(f, f + DAY_S);
      if (!rows.length) continue;
      const tr = trackArt(topTracks(rows).sort(byPlays).slice(0, 3).map((x) => ({ track_id: x.track_id, track_name: x.track_name, artist_name: x.artist_name, plays: x.plays })));
      const wk = topTracks(slice(f - 3 * DAY_S, f + 4 * DAY_S)).sort(byPlays)[0];
      const still = tr[0] ? slice(now() - 30 * DAY_S, now() + 1).filter((p) => p.st && p.t === tr[0].track_name && p.a === tr[0].artist_name).length : 0;
      out.push({ year: y, years_ago: d.getFullYear() - y, ms: rows.reduce((s, p) => s + p.ms, 0), plays: rows.reduce((s, p) => s + p.st, 0), tracks: tr,
        week_obsession: wk ? { track_name: wk.track_name, artist_name: wk.artist_name, n: wk.plays } : null, still_playing: still });
    }
    return { date: dstr(d), years: out };
  };


  /* ── Apple Music history (privacy.apple.com → Apple Media Services information) ──
     Apple's layouts vary by year, so columns are found by name with several known variants. */
  function parseCSV(text) {
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    const head = (rows.shift() || []).map((h) => h.trim());
    return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  const pick = (row, names) => { for (const n of names) if (row[n] != null && String(row[n]).trim() !== "") return String(row[n]).trim(); return ""; };
  function parseApple(files) {
    const lib = new Map();
    for (const f of files.filter((x) => /Library Tracks\.json$/i.test(x.name))) {
      try { for (const t of JSON.parse(f.text)) { const id = String(t["Track Identifier"] || t["Apple Music Track Identifier"] || ""); if (id) lib.set(id, { t: t.Title || t.Name, a: t.Artist || t["Album Artist"], al: t.Album }); } } catch {}
    }
    const out = [];
    const activity = files.filter((x) => /Play Activity.*\.csv$/i.test(x.name));
    if (activity.length) {
      for (const f of activity) for (const r of parseCSV(f.text)) {
        const type = pick(r, ["Event Type"]);
        if (type && type !== "PLAY_END") continue;
        if (/video/i.test(pick(r, ["Media Type"]))) continue;
        const ms = +pick(r, ["Play Duration Milliseconds"]) || 0;
        if (ms <= 0) continue;
        const id = pick(r, ["Track Identifier", "Song Identifier", "Apple Id Number", "Content Specific Type"]);
        const L = lib.get(id) || {};
        const t = pick(r, ["Song Name", "Title", "Content Name"]) || L.t;
        if (!t) continue;
        const end = Date.parse(pick(r, ["Event End Timestamp"])), start = Date.parse(pick(r, ["Event Start Timestamp", "Event Received Timestamp"]));
        const ts = Math.floor((isFinite(end) ? end : isFinite(start) ? start + ms : NaN) / 1000);
        if (!isFinite(ts)) continue;
        const reason = pick(r, ["End Reason Type"]);
        out.push({ ts, tid: null, t, a: pick(r, ["Artist Name", "Container Artist Name", "Album Artist Name"]) || L.a || "Unknown artist",
          al: pick(r, ["Album Name", "Container Album Name"]) || L.al || null, ms, sk: reason ? (/SKIP/i.test(reason) ? 1 : 0) : null,
          sh: /^(true|1|yes)$/i.test(pick(r, ["Shuffle Play"])) ? 1 : pick(r, ["Shuffle Play"]) ? 0 : null, pl: "Apple Music " + pick(r, ["Device OS Name", "Client Platform", "Device Type"]), src: "apple" });
      }
      return out;
    }
    // Older/simpler exports only have daily totals: spread each day's plays across the hours Apple lists.
    for (const f of files.filter((x) => /Play History Daily Tracks.*\.csv$/i.test(x.name))) for (const r of parseCSV(f.text)) {
      if (/video/i.test(pick(r, ["Media type", "Media Type"]))) continue;
      const desc = pick(r, ["Track Description"]), d = pick(r, ["Date Played"]);
      const n = Math.max(0, Math.round(+pick(r, ["Play Count"]) || 0)), total = +pick(r, ["Play Duration Milliseconds"]) || 0;
      if (!desc || !/^\d{8}$/.test(d) || !n) continue;
      const cut = desc.indexOf(" - "), a = cut > 0 ? desc.slice(0, cut) : "Unknown artist", t = cut > 0 ? desc.slice(cut + 3) : desc;
      const hours = (pick(r, ["Hours"]) || "12").split(/[,\s]+/).map(Number).filter((h) => h >= 0 && h < 24);
      for (let i = 0; i < n; i++) {
        const h = hours.length ? hours[i % hours.length] : 12;
        const ts = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), h, Math.min(59, 5 + Math.floor(i / Math.max(1, hours.length)) * 4)) / 1000;
        out.push({ ts, tid: null, t, a, al: null, ms: total ? Math.round(total / n) : 180000, sk: null, sh: null, pl: "Apple Music", src: "apple" });
      }
    }
    return out;
  }

  /* ── import: unzip in the browser, parse Spotify's JSON ── */
  async function inflate(bytes) {
    const ds = new DecompressionStream("deflate-raw");
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer());
  }
  async function unzip(buf, depth = 0) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), out = [];
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("That zip file looks damaged.");
    let p = dv.getUint32(eocd + 16, true);
    const count = dv.getUint16(eocd + 10, true), dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      const base = name.split("/").pop();
      const spotify = /\.json$/i.test(base) && /Streaming_?History/.test(base) && !/Video/.test(base);
      const apple = /(Play Activity|Play History Daily Tracks).*\.csv$/i.test(base) || /Library Tracks\.json$/i.test(base);
      const catalog = CATALOG.test(base);
      const nested = /\.zip$/i.test(base) && depth < 2;
      if (!spotify && !apple && !catalog && !nested) continue;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const data = u8.subarray(start, start + csize);
      const bytes = method === 8 ? await inflate(data) : data;
      if (nested) { out.push(...(await unzip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), depth + 1))); continue; }
      out.push({ name: base, text: dec.decode(bytes) });
    }
    return out;
  }
  function parse(records) {
    const out = [];
    for (const r of records) {
      if (!r || typeof r !== "object") continue;
      if ("ts" in r) {
        const name = r.master_metadata_track_name;
        if (!name) continue;
        const uri = r.spotify_track_uri || "";
        out.push({ ts: Math.floor(Date.parse(r.ts) / 1000), tid: uri.startsWith("spotify:track:") ? uri.slice(14) : null, t: name, a: r.master_metadata_album_artist_name || "Unknown",
          al: r.master_metadata_album_album_name || null, ms: +r.ms_played || 0, sk: r.skipped == null ? null : r.skipped ? 1 : 0, sh: r.shuffle == null ? null : r.shuffle ? 1 : 0,
          pl: r.platform || null, src: "ext" });
      } else if ("endTime" in r && "trackName" in r) {
        if ((r.artistName || "Unknown Artist") === "Unknown Artist" && (r.trackName || "Unknown Track") === "Unknown Track") continue;
        out.push({ ts: Math.floor(Date.parse(r.endTime.replace(" ", "T") + ":00Z") / 1000), tid: null, t: r.trackName, a: r.artistName || "Unknown", al: null, ms: +r.msPlayed || 0, sk: null, sh: null, pl: null, src: "basic" });
      }
    }
    return out;
  }
  /* Spotify's history gives when a play ENDED, so live plays carry the full song length even when skipped. A play can't
     have lasted longer than the time since the one before it (same rule as cap_live in server.py). plays is sorted. */
  function capLive() {
    let prev = null;
    for (const p of plays) {
      if (prev !== null && (p.src === "api" || p.src === "lb")) {
        const gap = Math.max(1000, (p.ts - prev) * 1000);
        if (p.ms > gap) p.ms = gap;
      }
      prev = p.ts;
    }
  }
  /* Add plays encore doesn't have yet (same rules as insert_play in server.py). Every match is one play to one play,
     so a song on loop keeps all its plays. Account data ("basic") times are cut down to the minute. */
  function merge(incoming) {
    let added = 0, dup = 0, merged = 0;
    const live = (p) => p.src === "api" || p.src === "lb";
    const idx = new Map(), slot = (k, min) => k + "@" + min;   // song + minute -> plays
    const put = (p) => { const s = slot(p.k, Math.floor(p.ts / 60)); (idx.get(s) || idx.set(s, []).get(s)).push(p); };
    const take = (p) => { const s = slot(p.k, Math.floor(p.ts / 60)); idx.set(s, idx.get(s).filter((x) => x !== p)); };
    const at = (p, d = 0) => idx.get(slot(p.k, Math.floor(p.ts / 60) + d)) || [];
    plays.forEach(put);
    incoming.forEach((p) => { applyCredit(p); enrich(p); });
    const add = (p) => { plays.push(p); put(p); added++; };
    // A backup or another device can send a skip and a full listen of one song from the same minute. `used` marks plays
    // that already have a partner in this batch, and identical Account data plays pair up first.
    const used = new Set(), twin = new Set();
    for (const p of incoming) {
      if (p.src !== "basic") continue;
      const m = at(p).find((x) => x.src === "basic" && x.ms === p.ms && !used.has(x));
      if (m) { used.add(m); twin.add(p); dup++; }
    }
    for (const p of incoming) {
      if (p.src === "basic") continue;
      let same = null;
      if (live(p)) {
        for (const d of [-1, 0, 1]) same = same || at(p, d).find((x) => x.src !== "basic" && Math.abs(x.ts - p.ts) <= 5);
        if (same) { used.add(same); dup++; continue; }
        const b = at(p).filter((x) => x.src === "basic" && !used.has(x)).sort((x, y) => y.ms - x.ms)[0];
        if (b) { take(b); Object.assign(b, { ts: p.ts, tid: p.tid, al: p.al, src: p.src }); enrich(b); put(b); used.add(b); merged++; continue; }
      } else if ((same = at(p).find((x) => x.ts === p.ts && x.ms === p.ms && !live(x) && x.src !== "basic"))) { used.add(same); dup++; continue; }
      add(p); used.add(p);
    }
    // the extended history replaces live plays (it has real listening time & skips) and, on days it covers, Account data
    const ext = new Map(), days = new Set();
    let lo = Infinity, hi = 0;
    for (const p of plays) if (p.src === "ext") { (ext.get(p.k) || ext.set(p.k, []).get(p.k)).push(p.ts); days.add(Math.floor(p.ts / DAY_S)); lo = Math.min(lo, p.ts); hi = Math.max(hi, p.ts); }
    const covered = (p) => days.has(Math.floor(p.ts / DAY_S)) && p.ts >= lo - 60 && p.ts <= hi;
    if (ext.size) {
      const gone = new Set(plays.filter((p) => (live(p) && p.ts <= hi + 5 && (ext.get(p.k) || []).some((ts) => Math.abs(ts - p.ts) <= 180)) || (p.src === "basic" && covered(p))));
      gone.forEach(take); plays = plays.filter((p) => !gone.has(p)); added -= gone.size; merged += gone.size;
    }
    // longest first, so the real listen (not a two-second skip in the same minute) pairs up with the live play
    for (const p of incoming.filter((x) => x.src === "basic" && !twin.has(x)).sort((x, y) => y.ms - x.ms)) {
      if (covered(p)) { dup++; continue; }
      const free = at(p).filter((x) => !used.has(x)), m = free.find((x) => x.ms === p.ms) || free.find(live);
      if (!m) { add(p); used.add(p); continue; }
      used.add(m);
      if (m.ms === p.ms) dup++; else { m.ms = p.ms; enrich(m); merged++; }
    }
    reindex();
    capLive();
    return { added: Math.max(0, added), dup, merged };
  }
  const CATALOG = /^(YourLibrary|Playlist\d*)\.json$/;
  function fillFromCatalog(files) {   // ids and albums for Account data plays (see fill_from_catalog in server.py)
    const cat = new Map(), add = (t, a, al, uri) => { if (t && a && String(uri).startsWith("spotify:track:")) { const k = songKey(t, a); if (!cat.has(k)) cat.set(k, [uri.slice(14), al || null]); } };
    for (const f of files) {
      try {
        const o = JSON.parse(f.text.replace(/^﻿/, ""));
        for (const t of o.tracks || []) add(t.track, t.artist, t.album, t.uri);
        for (const pl of o.playlists || []) for (const x of pl.items || []) if (x.track) add(x.track.trackName, x.track.artistName, x.track.albumName, x.track.trackUri);
      } catch {}
    }
    for (const p of plays) if (p.tid && p.al && !cat.has(p.k)) cat.set(p.k, [p.tid, p.al]);
    let n = 0;
    for (const p of plays) if (p.src === "basic" && !p.tid && cat.has(p.k)) { [p.tid, p.al] = cat.get(p.k); n++; }
    if (n) reindex();
    return n;
  }
  async function importFile(file) {
    const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf);
    if (u8[0] === 0x7b) {   // "{": maybe an encore backup
      let obj = null;
      try { obj = JSON.parse(new TextDecoder().decode(u8)); } catch {}
      if (obj && obj.encore_backup && Array.isArray(obj.plays)) {
        const rows = obj.plays.filter((p) => Array.isArray(p) && typeof p[0] === "number" && p[2] && p[3])
          .map((p) => ({ ts: Math.floor(p[0]), tid: typeof p[1] === "string" ? p[1] : null, t: String(p[2]).slice(0, 300), a: String(p[3]).slice(0, 300),
            al: p[4] || null, ms: +p[5] || 0, sk: p[6] == null ? null : +p[6], sh: p[7] == null ? null : +p[7], pl: p[8] || null,
            src: ["ext", "api", "lb", "basic", "apple"].includes(p[9]) ? p[9] : "ext" }));
        if (plays.some((p) => p.src === "demo")) plays = plays.filter((p) => p.src !== "demo");
        const r = merge(rows);
        // plays already here may be missing details the other copy knows (cover id, album, skip)
        const known = new Map();
        for (const x of rows) if (x.tid || x.al || x.sk != null) known.set(songKey(x.t, x.a) + "@" + x.ts, x);
        for (const p of plays) {
          const x = (!p.tid || !p.al || p.sk == null) && known.get(p.k + "@" + p.ts);
          if (x) { p.tid = p.tid || x.tid; p.al = p.al || x.al; p.sk = p.sk == null ? x.sk : p.sk; }
        }
        reindex();
        await save();
        offlineGone = [...new Set([...offlineGone, ...(Array.isArray(obj.offline_deleted) ? obj.offline_deleted : []).filter(Number.isInteger)])];
        offline = offline.filter((s) => !offlineGone.includes(s.id));
        touch();
        await kvSet("offline", offline); await kvSet("offlineGone", offlineGone);
        for (const s of Array.isArray(obj.offline) ? obj.offline : []) if (s && !offlineGone.includes(s.start)) await offlineAdd(s).catch(() => {});
        return { added: r.added, merged: r.merged, dup: r.dup, files: 1 };
      }
    }
    let files = u8[0] === 0x50 && u8[1] === 0x4b ? await unzip(buf) : [{ name: file.name, text: new TextDecoder().decode(u8) }];
    const totals = { added: 0, merged: 0, dup: 0, files: 0 };
    let incoming = [];
    const catalog = files.filter((f) => CATALOG.test(f.name));
    files = files.filter((f) => !catalog.includes(f));
    const appleFiles = files.filter((f) => /\.csv$/i.test(f.name) || /Library Tracks\.json$/i.test(f.name));
    if (appleFiles.some((f) => /\.csv$/i.test(f.name))) { incoming = parseApple(appleFiles); totals.files += appleFiles.filter((f) => /\.csv$/i.test(f.name)).length; }
    for (const f of files.filter((x) => !appleFiles.includes(x))) {
      let recs; try { recs = JSON.parse(f.text.replace(/^﻿/, "")); } catch { continue; }
      if (!Array.isArray(recs)) continue;
      incoming = incoming.concat(parse(recs)); totals.files++;
    }
    if (incoming.length && plays.some((p) => p.src === "demo")) plays = plays.filter((p) => p.src !== "demo");  // real data replaces demo
    const r = merge(incoming);
    totals.added = r.added; totals.dup = r.dup; totals.merged = r.merged;
    totals.filled = fillFromCatalog(catalog); totals.files += catalog.length;
    await save();
    localStorage.setItem("encoreLastImport", JSON.stringify({ at: now(), ...totals }));
    return totals;
  }

  /* ── demo data for friends still waiting on their export ── */
  const DEMO = [["Velvet Lanterns", ["Glasshouse", "Low Tide Choir", "Copper Moon", "Hallway Light", "Paper Planets", "Wavelength"]], ["Mira Okafor", ["Saltwater", "Northbound", "Fever Dream", "Quiet Riot Girl", "Satellites"]],
    ["Kitsune Drive", ["Neon Rain", "Night Bus", "Afterhours", "Pixel Heart", "Overpass", "Crosswalk"]], ["The Hollow Pines", ["Cedar", "Smoke Signals", "Old Roads", "Kindling"]],
    ["Sable & Rook", ["Ink", "Two Moons", "Cathedral", "Brass Lungs", "Undertow"]], ["Juniper Vale", ["Orchard", "Golden Hour", "Linen", "Featherweight"]], ["DJ Lumen", ["Strobe", "Bassline Prayer", "4AM", "Polaroid"]],
    ["Ana Castell", ["Mar Abierto", "Lenta", "Ciudad Dormida", "Faro"]], ["Static Bloom", ["Radio Silence", "Overgrown", "Fuzz Pedal Love"]], ["Theo Marlowe", ["Ballad of the Ferry", "Cold Coffee", "Late Bloomer", "Elm Street"]],
    ["Tidepool Club", ["Tropic", "Heatwave Sunday"]], ["Noor", ["Desert Bloom", "Halcyon", "Mirage", "Starlit"]], ["Black Coral", ["Depths", "Pressure", "Bioluminescent"]], ["Ellis Park", ["Summer Job", "Bike Lights", "Graduation"]], ["Yume Tanaka", ["Hanabi", "Last Train", "Kissaten"]]];
  async function loadDemo() {
    let s = 7; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const gauss = () => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    const pick = (w) => { const tot = w.reduce((a, b) => a + b, 0); let x = r() * tot; for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return i; } return w.length - 1; };
    const HW = [1, .5, .3, .2, .1, .1, .4, 1, 2, 2.5, 2.5, 2.4, 2.2, 2.3, 2.5, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 3.4, 2.6, 1.6];
    const n = now(), start = n - 3 * 365 * DAY_S, weights = DEMO.map(() => r() ** 2);
    const eras = DEMO.map((_, i) => [i < 4 ? 0 : Math.floor(r() * 1080), 120 + Math.floor(r() * 580)]);
    const out = [];
    for (let d = 0; d < 3 * 365; d++) {
      const cnt = Math.max(0, Math.round(32 + gauss() * 14));
      for (let j = 0; j < cnt; j++) {
        const ts = start + d * DAY_S + pick(HW) * 3600 + Math.floor(r() * 3600);
        if (ts > n) continue;
        const ai = pick(DEMO.map((_, i) => weights[i] * (d < eras[i][0] ? 0 : d <= eras[i][0] + eras[i][1] ? 2.5 : 0.2)));
        const [artist, songs] = DEMO[ai], si = Math.min(Math.floor(-Math.log(r() || 1e-9) / 0.7), songs.length - 1);
        const dur = 150000 + ([...songs[si]].reduce((a, c) => a + c.charCodeAt(0), 0) * 997) % 120000, sk = r() < 0.12 + 0.03 * si;
        out.push({ ts, tid: "demo" + ai + "_" + si, t: songs[si], a: artist, al: artist + " — LP", ms: sk ? 3000 + Math.floor(r() * 37000) : dur, sk: sk ? 1 : 0, sh: r() < 0.6 ? 1 : 0,
          pl: ["iOS 18.1 (iPhone15,2)", "OS X 15.0 [arm 2]", "web_player", "Partner sonos"][Math.floor(r() * 4)], src: "demo" });
      }
    }
    plays = out.map(enrich);
    reindex();
    await save();
  }
  async function wipe() { touch(); dispatchEvent(new Event("encore:wiped")); offline = []; offlineGone = []; await kvSet("offline", []); await kvSet("offlineGone", []); plays = []; art = new Map(); artistImg = new Map(); await kvSet("plays", []); await kvSet("art", {}); await kvSet("artistImg", {}); await kvSet("top", null); setTok(null); ["encoreLastImport", "encoreLastSync", "encoreSpUser"].forEach((k) => localStorage.removeItem(k)); spUser = null; disconnectLB(); }

  /* ── Spotify connect (invite-only: Spotify lets an unapproved app sign in only the accounts its owner adds) ── */
  const CID = (window.ENCORE_CONFIG || {}).spotifyClientId;
  const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, "");
  const SCOPES = "user-read-recently-played user-top-read user-read-currently-playing user-read-playback-state";
  const PLAYLIST_SCOPE = "playlist-modify-private";
  const tok = () => JSON.parse(localStorage.getItem("encoreSpotify") || "null");
  const setTok = (t) => (t ? localStorage.setItem("encoreSpotify", JSON.stringify(t)) : localStorage.removeItem("encoreSpotify"));
  let artistImg = new Map(), spUser = JSON.parse(localStorage.getItem("encoreSpUser") || "null"), nowCache = { at: 0, data: { playing: false } };
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  async function loginUrl(playlists) {
    const scope = SCOPES + (playlists || String((tok() || {}).scope || "").includes(PLAYLIST_SCOPE) ? " " + PLAYLIST_SCOPE : "");
    const v = b64url(crypto.getRandomValues(new Uint8Array(64))), state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    localStorage.setItem("encorePkce", JSON.stringify({ v, state }));
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
    return "https://accounts.spotify.com/authorize?" + new URLSearchParams({ client_id: CID, response_type: "code", redirect_uri: REDIRECT,
      code_challenge_method: "S256", code_challenge: challenge, state, scope });
  }
  async function tokenCall(form) {
    const r = await fetch("https://accounts.spotify.com/api/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.error || "Spotify login failed");
    return j;
  }
  async function callback() {   // runs once on page load; finishes a Spotify login if we just came back from one
    const p = new URLSearchParams(location.search);
    if (!p.has("code") && !p.has("error")) return null;
    history.replaceState(null, "", location.pathname + location.hash);
    if (p.get("error")) return "Spotify login cancelled.";
    const saved = JSON.parse(localStorage.getItem("encorePkce") || "null");
    localStorage.removeItem("encorePkce");
    if (!saved || saved.state !== p.get("state")) return "That login link expired. Try connecting again.";
    try {
      const t = await tokenCall({ grant_type: "authorization_code", code: p.get("code"), redirect_uri: REDIRECT, client_id: CID, code_verifier: saved.v });
      setTok({ access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in - 60) * 1000, scope: t.scope });
      const me = await spGet("/me");
      spUser = { name: me.display_name || me.id, image: (me.images || []).slice(-1)[0]?.url || null };
      localStorage.setItem("encoreSpUser", JSON.stringify(spUser));
      await syncRecent();
      return "Connected to Spotify. Pulling your recent plays and top lists.";
    } catch (e) { setTok(null); return friendlyError(e); }
  }
  function friendlyError(e) {
    const m = String(e.message || e);
    if (e.status === 403 || /not registered|not be registered|developer dashboard/i.test(m))
      return "Your Spotify account isn't on this encore's invite list yet. Ask whoever shared it with you to add your Spotify email.";
    return "Spotify: " + m;
  }
  async function access() {
    const t = tok();
    if (!t) throw new Error("not connected");
    if (Date.now() < t.exp) return t.access;
    const n = await tokenCall({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: CID });
    setTok({ access: n.access_token, refresh: n.refresh_token || t.refresh, exp: Date.now() + (n.expires_in - 60) * 1000, scope: n.scope || t.scope });
    return n.access_token;
  }
  async function spGet(path, retry = true) {
    const r = await fetch("https://api.spotify.com/v1" + path, { headers: { Authorization: "Bearer " + (await access()) } });
    if (r.status === 204) return null;
    if (r.status === 401 && retry) { const t = tok(); if (t) { t.exp = 0; setTok(t); } return spGet(path, false); }
    if (r.status === 429 && retry) { await new Promise((ok) => setTimeout(ok, Math.min(30, +(r.headers.get("Retry-After") || 5)) * 1000)); return spGet(path, false); }
    if (!r.ok) { const err = new Error((await r.text()).slice(0, 200)); err.status = r.status; throw err; }
    return r.json();
  }
  const smallImg = (imgs) => { imgs = (imgs || []).slice().sort((a, b) => (b.width || 0) - (a.width || 0)); return (imgs.find((i) => (i.width || 0) <= 320) || imgs[0] || {}).url || null; };
  let syncing = false;
  async function syncRecent() {
    if (!tok() || syncing) return 0;
    syncing = true;
    try {
      await load();
      const d = await spGet("/me/player/recently-played?limit=50");
      const incoming = [];
      for (const it of (d && d.items) || []) {
        const t = it.track;
        if (!t || !t.id) continue;
        const img = smallImg((t.album || {}).images);
        if (img) art.set(t.id, img);
        if (t.artists && t.artists.length) feats.set(t.id, t.artists.map((a) => a.name).filter(Boolean));
        incoming.push({ ts: Math.floor(Date.parse(it.played_at) / 1000), tid: t.id, t: t.name, a: (t.artists[0] || {}).name || "Unknown", al: (t.album || {}).name || null,
          ms: t.duration_ms || 0, sk: null, sh: null, pl: null, src: "api" });
      }
      if (plays.some((p) => p.src === "demo")) plays = plays.filter((p) => p.src !== "demo");
      const r = merge(incoming);
      await save(); saveArtSoon(); saveFeatsSoon();
      fillFeats().catch(() => {});
      localStorage.setItem("encoreLastSync", JSON.stringify({ at: now(), added: r.added, error: null }));
      if (r.added) dispatchEvent(new Event("encore:art"));
      return r.added;
    } catch (e) {
      const msg = friendlyError(e);
      localStorage.setItem("encoreLastSync", JSON.stringify({ at: now(), added: 0, error: msg }));
      if (e.status === 403 || e.message === "not connected") setTok(null);
      throw new Error(msg);
    } finally { syncing = false; }
  }
  function startSync() {
    if (lbUser()) {
      syncLB().catch(() => {});
      setInterval(() => { if (document.visibilityState === "visible") syncLB().catch(() => {}); }, 300000);
    }
    setTimeout(() => fillGenres().catch(() => {}), 12000);   // only runs if the person switched genre lookup on
    if (!tok()) return;
    syncRecent().catch(() => {});
    setTimeout(() => fillFeats().catch(() => {}), 8000);
    setInterval(() => { if (document.visibilityState === "visible") syncRecent().catch(() => {}); }, 120000);
    document.addEventListener("visibilitychange", () => {
      const ls = JSON.parse(localStorage.getItem("encoreLastSync") || "null");
      if (document.visibilityState === "visible" && (!ls || now() - ls.at > 60)) syncRecent().catch(() => {});
    });
  }
  async function topLists(range) {
    let top = await kvGet("top");
    if (tok() && (!top || Date.now() - top.at > 6 * 3600e3)) {
      top = { at: Date.now() };
      for (const r of ["short_term", "medium_term", "long_term"]) {
        const [tr, ar] = await Promise.all([spGet(`/me/top/tracks?limit=50&time_range=${r}`), spGet(`/me/top/artists?limit=50&time_range=${r}`)]);
        top[r] = {
          tracks: tr.items.map((t) => ({ track_id: t.id, track_name: t.name, artist_name: (t.artists[0] || {}).name, album_name: (t.album || {}).name, image: smallImg((t.album || {}).images) })),
          artists: ar.items.map((a) => ({ artist_name: a.name, image: smallImg(a.images), genres: (a.genres || []).slice(0, 3) })),
        };
        top[r].tracks.forEach((t) => t.image && art.set(t.track_id, t.image));
        top[r].artists.forEach((a) => a.image && artistImg.set(a.artist_name, a.image));
      }
      await kvSet("top", top); await kvSet("artistImg", Object.fromEntries(artistImg)); saveArtSoon();
    }
    return top ? { at: top.at, ...(top[range || "short_term"] || { tracks: [], artists: [] }) } : { tracks: [], artists: [] };
  }
  R.day = (q) => {
    const f = new Date(q.date + "T00:00:00") / 1000;
    return { date: q.date, plays: trackArt(slice(f, f + DAY_S).map((p) => ({ ts: p.ts, track_id: p.tid || null, track_name: p.t, artist_name: p.a, album_name: p.al || null, ms_played: p.ms, skipped: p.sk }))) };
  };
  R["play/race"] = (q) => {   // see api_play_race in server.py
    const year = +q.year || new Date().getFullYear(), f = new Date(year, 0, 1) / 1000, t = new Date(year + 1, 0, 1) / 1000;
    const weeks = new Map();
    for (const p of slice(f, t)) { if (!p.st) continue; const w = Math.floor((p.ts - f) / 604800), m = weeks.get(w) || weeks.set(w, new Map()).get(w); m.set(p.a, (m.get(p.a) || 0) + 1); }
    const totals = new Map(), frames = [], keys = [...weeks.keys()];
    for (let w = Math.min(...keys); keys.length && w <= Math.max(...keys); w++) {
      for (const [a, n] of weeks.get(w) || []) totals.set(a, (totals.get(a) || 0) + n);
      const top = [...totals].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
      frames.push({ ts: Math.min(f + (w + 1) * 604800, t - 1, now()), top: top.map(([artist_name, plays]) => ({ artist_name, plays })) });
    }
    const names = [...new Set(frames.flatMap((fr) => fr.top.map((x) => x.artist_name)))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), series = {};
    for (const n of names) { let run = 0; series[n] = []; for (let w = Math.min(...keys); keys.length && w <= Math.max(...keys); w++) { run += (weeks.get(w) || new Map()).get(n) || 0; series[n].push(run); } }
    return { year, frames, series, images: Object.fromEntries(artistArt(names.map((artist_name) => ({ artist_name }))).map((r) => [r.artist_name, r.image])) };
  };
  async function makePlaylist(o) {
    if (plays.some((p) => p.src === "demo")) throw new Error("Demo songs aren't real, so there's nothing to put in a playlist.");
    if (!CID) throw new Error("Spotify isn't set up for this copy of encore.");
    if (!tok() || !String(tok().scope || "").includes(PLAYLIST_SCOPE)) return { need_login: await loginUrl(true) };
    const uris = [];
    let missing = 0;
    try {
      for (const x of (o.tracks || []).slice(0, 100)) {
        let id = realId(x.track_id) ? x.track_id : null;
        if (!id) {
          const q = `track:"${String(x.track_name).replace(/"/g, "")}" artist:"${String(x.artist_name).replace(/"/g, "")}"`;
          const found = await spGet("/search?" + new URLSearchParams({ q, type: "track", limit: 5 }));
          id = (((found || {}).tracks || {}).items || []).find((t) => songKey(t.name, t.artists[0].name) === songKey(x.track_name, x.artist_name))?.id || null;
        }
        if (id) uris.push("spotify:track:" + id); else missing++;
      }
      if (!uris.length) throw new Error("Couldn't find any of these songs on Spotify.");
      const post = async (path, body) => {
        const r = await fetch("https://api.spotify.com/v1" + path, { method: "POST", headers: { Authorization: "Bearer " + (await access()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error(`Spotify refused (${r.status}). If you aren't on this encore's invite list, playlists won't work.`);
        return r.json();
      };
      const pl = await post("/me/playlists", { name: String(o.name || "encore").slice(0, 100), public: false, description: "Pressed by encore from your listening history." });
      await post(`/playlists/${pl.id}/items`, { uris });
      return { url: (pl.external_urls || {}).spotify, added: uris.length, missing };
    } catch (e) { throw new Error(e.status ? friendlyError(e) : e.message); }
  }
  R.now = () => {
    if (!tok()) return { playing: false };
    if (Date.now() - nowCache.at > 2000) {
      nowCache.at = Date.now();
      spGet("/me/player?additional_types=track").then((d) => {
        if (!d || !d.item || d.item.type !== "track") { nowCache.data = { playing: false }; return; }
        const it = d.item, img = smallImg((it.album || {}).images), big = ((it.album || {}).images || [])[0]?.url || img;
        nowCache.data = { playing: !!d.is_playing, track_id: it.id, track_name: it.name, artist_name: it.artists.map((a) => a.name).join(", "), artists: it.artists.map((a) => a.name), album_name: (it.album || {}).name,
          image: img, image_lg: big, progress_ms: d.progress_ms || 0, duration_ms: it.duration_ms, device: (d.device || {}).name, fetched_at: Date.now() / 1000, fetched_ms: Date.now(),
          your_plays: ((k) => plays.filter((p) => p.k === k && p.st).length)(songKey(it.name, (it.artists[0] || {}).name)) };
      }).catch(() => {});
    }
    const d = nowCache.data;   // say how old the reading is, so the bar can add it back instead of jumping to a stale spot
    return d && d.fetched_ms ? { ...d, age_ms: Date.now() - d.fetched_ms } : d;
  };

  /* ── ListenBrainz sync (free, no user cap) ──
     A friend connects Spotify to their own ListenBrainz account once; ListenBrainz records their plays 24/7,
     and encore reads them from ListenBrainz's public API in the browser. ListenBrainz copies Spotify's exact
     "played at" time, so its listens line up to the second with Spotify-synced plays and exports. */
  const LB = "https://api.listenbrainz.org/1/";
  const lbUser = () => localStorage.getItem("encoreLB");
  let lbRun = null, lbGen = 0;  // one sync at a time; disconnecting or wiping bumps lbGen to cancel one in flight
  async function lbGet(path) {
    for (let attempt = 0; attempt < 6; attempt++) {
      let r;
      try { r = await fetch(LB + path); }
      catch { await new Promise((ok) => setTimeout(ok, 1500 * 2 ** attempt)); continue; }   // dropped connection: back off and retry
      if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, (+(r.headers.get("X-RateLimit-Reset-In") || 5) + 1) * 1000)); continue; }
      if (r.status === 404) { const e = new Error("not found"); e.status = 404; throw e; }
      if (!r.ok) throw new Error("ListenBrainz error " + r.status);
      // stay under the rate limit instead of bumping into it
      if (+(r.headers.get("X-RateLimit-Remaining") || 99) <= 1) await new Promise((ok) => setTimeout(ok, (+(r.headers.get("X-RateLimit-Reset-In") || 10) + 1) * 1000));
      try { return await r.json(); }
      catch { await new Promise((ok) => setTimeout(ok, 3000 * 2 ** attempt)); }   // e.g. an anti-bot check page instead of data
    }
    throw new Error("Couldn't reach ListenBrainz. encore will try again next time it opens.");
  }
  function lbToPlay(l) {
    const m = l.track_metadata || {}, ai = m.additional_info || {};
    const sid = String(ai.spotify_id || ai.origin_url || "").match(/open\.spotify\.com\/track\/([0-9A-Za-z]{22})/);
    const ms = +ai.duration_ms || (ai.duration ? +ai.duration * 1000 : 0) || 180000;  // ListenBrainz doesn't record time listened
    return { ts: l.listened_at, tid: sid ? sid[1] : null, t: m.track_name || "Unknown", a: (ai.artist_names && ai.artist_names[0]) || m.artist_name || "Unknown",
      al: m.release_name || null, ms, sk: null, sh: null, pl: null, src: "lb" };
  }
  async function syncLB(opts = {}) {
    while (lbRun) await lbRun.catch(() => {});   // queue behind a sync that's already running
    lbRun = syncLBNow(opts);
    try { return await lbRun; } finally { lbRun = null; }
  }
  // Walk listens newest-first (ListenBrainz allows max_ts or min_ts per request, not both), keeping only those
  // newer than stopAt, and saving every 10,000 so progress survives interruptions.
  async function lbPages(user, stopAt, maxTs, flush, onSaved) {
    let newest = 0, buf = [], total = 0;
    for (let page = 0; page < 2000; page++) {
      const qs = new URLSearchParams({ count: 1000 });
      if (maxTs) qs.set("max_ts", maxTs);
      const payload = (await lbGet(`user/${encodeURIComponent(user)}/listens?${qs}`)).payload || {};
      const listens = payload.listens || [];
      const fresh = listens.filter((l) => l.listened_at > stopAt);
      if (fresh.length) {
        if (!newest) newest = fresh[0].listened_at;
        buf = buf.concat(fresh.map(lbToPlay)); total += fresh.length;
        dispatchEvent(new CustomEvent("encore:lbprogress", { detail: total }));
      }
      if (listens.length) maxTs = listens[listens.length - 1].listened_at;
      // A page can come back short before the real end (around long gaps in someone's history), so stop only at
      // an empty page, at what we already have, or at the account's oldest listen.
      const oldest = payload.oldest_listen_ts;
      const done = !listens.length || maxTs <= stopAt || (oldest != null && maxTs <= oldest);
      if (done || buf.length >= 10000) { await flush(buf); buf = []; if (onSaved) onSaved(maxTs, newest, done); }
      if (done) return { newest, done: true };
    }
    await flush(buf);
    return { newest, done: false };
  }
  async function syncLBNow({ full = false } = {}) {
    const user = lbUser(), gen = lbGen;
    if (!user) return 0;
    await load();
    let added = 0;
    const flush = async (batch) => {
      if (gen !== lbGen || lbUser() !== user) throw new Error("cancelled");   // disconnected or wiped meanwhile
      if (!batch.length) return;
      if (plays.some((p) => p.src === "demo")) plays = plays.filter((p) => p.src !== "demo");
      added += merge(batch).added;
      await save();
    };
    try {
      if (full) { localStorage.removeItem("encoreLBLast"); localStorage.setItem("encoreLBBackfill", String(now() + 60)); }
      // 1) anything new since the last sync
      const last = +(localStorage.getItem("encoreLBLast") || 0);
      if (last) { const r = await lbPages(user, last, null, flush); if (r.newest) localStorage.setItem("encoreLBLast", String(r.newest)); }
      // 2) older history still to download (first connect, or resuming one that was interrupted)
      const cursor = localStorage.getItem("encoreLBBackfill");
      if (cursor) {
        await lbPages(user, 0, +cursor, flush, (oldest, newest, done) => {
          if (newest && !localStorage.getItem("encoreLBLast")) localStorage.setItem("encoreLBLast", String(newest));
          if (done) localStorage.removeItem("encoreLBBackfill"); else localStorage.setItem("encoreLBBackfill", String(oldest));
        });
      }
      localStorage.setItem("encoreLBSync", JSON.stringify({ at: now(), added, error: null }));
      if (added) dispatchEvent(new Event("encore:art"));
      return added;
    } catch (e) {
      if (e.message === "cancelled") return 0;
      localStorage.setItem("encoreLBSync", JSON.stringify({ at: now(), added, error: e.message }));
      if (added) dispatchEvent(new Event("encore:art"));
      throw e;
    }
  }
  async function connectLB(user) {
    user = String(user || "").trim().replace(/^.*listenbrainz\.org\/user\//, "").replace(/\/.*$/, "");
    if (!/^[\w.\-]{1,64}$/.test(user)) throw new Error("That doesn't look like a ListenBrainz username.");
    let count;
    try { count = ((await lbGet(`user/${encodeURIComponent(user)}/listen-count`)).payload || {}).count || 0; }
    catch (e) { throw new Error(e.status === 404 ? `There's no ListenBrainz user called “${user}”.` : e.message); }
    lbGen++;   // cancel any sync for a previous username
    localStorage.setItem("encoreLB", user);
    ["encoreLBLast", "encoreLBBackfill"].forEach((k) => localStorage.removeItem(k));
    const added = count ? await syncLB({ full: true }) : 0;
    return { ok: true, user, count, added };
  }
  function disconnectLB() { lbGen++; ["encoreLB", "encoreLBLast", "encoreLBSync", "encoreLBBackfill"].forEach((k) => localStorage.removeItem(k)); }

  /* ── router ── */
  const memo = new Map(), CACHED = new Set(["overview", "top", "timeline", "clock", "calendar", "insights", "years", "artist", "track", "day", "play/eras",
    "play/profile", "play/wrap", "play/releases", "play/onthisday", "play/race", "play/period", "play/months", "play/rewind", "play/moments"]);
  function rebuildCredits() {
    let changed = 0;
    for (const p of plays) {
      if (p.oa) { p.a = p.oa; p.oa = null; }
      const n = fixArtist(p.tid, p.t, p.a);
      if (n !== p.a) { p.oa = p.a; p.a = n; changed++; }
      enrich(p);
    }
    /* after a rename, the same play can be in twice: once under the old name (this device's copy) and once under the new
       one (another device's copy, already fixed). Same song, same moment: keep one. */
    const last = new Map(), drop = new Set();
    for (const p of plays) {
      if (p.src === "basic") continue;
      const q = last.get(p.k);
      if (q && Math.abs(p.ts - q.ts) <= 5) { const keep = q.src === "ext" && p.src !== "ext" ? q : p.src === "ext" && q.src !== "ext" ? p : p.ms > q.ms ? p : q; drop.add(keep === q ? p : q); last.set(p.k, keep); }
      else last.set(p.k, p);
    }
    if (drop.size) plays = plays.filter((p) => !drop.has(p));
    reindex(); memo.clear();
    rebuildCredits.deduped = drop.size;
    return changed;
  }
  function creditSuggestions() {
    const by = new Map();
    for (const p of plays) {
      if (!p.tid || !p.st) continue;
      const m = by.get(p.tid) || by.set(p.tid, new Map()).get(p.tid), e = m.get(p.a) || m.set(p.a, { n: 0, last: 0 }).get(p.a);
      e.n++; e.last = Math.max(e.last, p.ts);
    }
    const pairs = new Map();
    for (const [tid, m] of by) {
      if (m.size < 2) continue;
      const names = [...m].sort((x, y) => x[1].last - y[1].last), nw = names[names.length - 1];
      for (const old of names.slice(0, -1)) {
        if (old[0].trim().toLowerCase() === nw[0].trim().toLowerCase()) continue;
        const k = old[0] + "\n" + nw[0], e = pairs.get(k) || pairs.set(k, { from: old[0], to: nw[0], tracks: 0, example: [], plays_from: 0, plays_to: 0 }).get(k);
        e.tracks++; e.plays_from += old[1].n; e.plays_to += nw[1].n;
        if (e.example.length < 3) e.example.push((plays.find((p) => p.tid === tid) || {}).t);
      }
    }
    return [...pairs.values()].sort((x, y) => y.plays_from + y.plays_to - x.plays_from - x.plays_to).slice(0, 8);
  }
  const creditsView = () => ({
    aliases: Object.keys(credits.aliases).sort().map((f) => ({ from: f, to: credits.aliases[f], plays: plays.filter((p) => p.oa === f).length })),
    tracks: credits.tracks, suggestions: creditSuggestions(), rules: { ...credits },
  });
  async function creditChange(o) {
    const clean = (x) => String(x || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const nw = { aliases: { ...credits.aliases }, tracks: [...credits.tracks], at: now() };   // `at` lets devices sync the newest set of fixes
    if (o.op === "replace") {   // another device's fixes (device sync): newer wins
      const inc = o.rules || {}, at = +inc.at || 0;
      if (at <= (credits.at || 0)) return { ...creditsView(), changed: 0 };
      nw.aliases = {}; for (const [k, v] of Object.entries(inc.aliases || {})) if (clean(k) && clean(v) && clean(k) !== clean(v)) nw.aliases[clean(k)] = clean(v);
      nw.tracks = (inc.tracks || []).map((t) => ({ track_id: clean(t.track_id) || null, title: clean(t.title), was: clean(t.was), artist: clean(t.artist) })).filter((t) => t.title && t.artist);
      nw.at = at;
    } else if (o.op === "alias") {
      const f = clean(o.from), t = clean(o.to);
      if (!f || !t || f === t) throw new Error("Pick two different names.");
      let x = t; const seen = new Set();
      while (Object.prototype.hasOwnProperty.call(nw.aliases, x) && !seen.has(x)) { seen.add(x); x = nw.aliases[x]; }
      if (x === f) throw new Error(`That would make a loop: ${t} already points back to ${f}.`);
      nw.aliases[f] = t;
    } else if (o.op === "track") {
      const t = { track_id: clean(o.track_id) || null, title: clean(o.title), was: clean(o.was), artist: clean(o.artist) };
      if (!t.title || !t.artist) throw new Error("Need the song and the artist it belongs to.");
      nw.tracks = nw.tracks.filter((x) => !(x.track_id === t.track_id && x.title === t.title && x.was === t.was)).concat([t]);
    } else if (o.op === "remove_alias") delete nw.aliases[clean(o.from)];
    else if (o.op === "remove_track") nw.tracks = nw.tracks.filter((x) => !((x.track_id || "") === clean(o.track_id) && x.title === clean(o.title) && x.was === clean(o.was)));
    else throw new Error("Unknown change.");
    if (Object.keys(nw.aliases).length + nw.tracks.length > 500) throw new Error("That's a lot of fixes. Remove some first.");
    credits = nw;
    await kvSet("credits", credits);
    const changed = rebuildCredits();
    await save();
    return { ...creditsView(), changed };
  }

  async function handle(path, opts = {}) {
    await load();
    const u = new URL(path, location.href), route = u.pathname.replace(/^.*\/api\//, ""), q = Object.fromEntries(u.searchParams);
    if (route === "import") return importFile(opts.body);
    if (route === "local/demo") { await loadDemo(); return { ok: true }; }
    if (route === "backup") return { encore_backup: 1, exported_at: now(), offline, offline_deleted: offlineGone, plays: plays.filter((p) => p.src !== "demo").map(pack) };
    if (route === "local/wipe") { await wipe(); return { ok: true }; }
    if (route === "local/spotify/login") return { url: await loginUrl() };
    if (route === "playlist") return makePlaylist(JSON.parse(opts.body));
    if (route === "local/spotify/disconnect") { setTok(null); localStorage.removeItem("encoreSpUser"); localStorage.removeItem("encoreLastSync"); spUser = null; return { ok: true }; }
    if (route === "local/top") return topLists(q.range);
    if (route === "local/lb/connect") return connectLB(q.user);
    if (route === "local/lb/sync") return { ok: true, added: await syncLB() };
    if (route === "local/lb/disconnect") { disconnectLB(); return { ok: true }; }
    if (route === "genres") return opts.method === "POST" ? genreChange(JSON.parse(opts.body)) : genresView(q);
    if (route === "credits/rules") return { rules: { ...credits } };
    if (route === "credits") return opts.method === "POST" ? creditChange(JSON.parse(opts.body)) : creditsView();
    if (route === "offline") return opts.method === "POST" ? offlineAdd(JSON.parse(opts.body)) : { sessions: offlineSessions() };
    if (route === "offline/delete") { const { id } = JSON.parse(opts.body); offline = offline.filter((s) => s.id !== id); offlineGone = [...new Set([...offlineGone, id])]; touch(); await kvSet("offline", offline); await kvSet("offlineGone", offlineGone); return { sessions: offlineSessions() }; }
    if (route === "sync") { const added = (await syncRecent()) + (await syncLB()); return { ok: true, added }; }
    if (route === "logout" || route === "config") return { ok: true };
    const fn = R[route];
    if (fn && CACHED.has(route)) {   // heavy pages: reuse the last answer until the data changes (or the minute does)
      const key = route + "?" + u.searchParams.toString(), stamp = ver + ":" + Math.floor(Date.now() / 60000), hit = memo.get(key);
      const copy = (x) => (typeof structuredClone === "function" ? structuredClone(x) : JSON.parse(JSON.stringify(x)));
      if (hit && hit.stamp === stamp) return copy(hit.r);
      const r = fn(q);
      if (memo.size > 200) memo.clear();
      memo.set(key, { stamp, r });
      return copy(r);
    }
    if (!fn) throw new Error("Unknown endpoint " + route);
    return fn(q);
  }
  return { handle, load, callback, startSync };
})();
