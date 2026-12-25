/* encore vibes: turns the numbers from /api/play/period and /api/play/months into words.
   Pure functions with no page access, so tests/test_vibes.mjs can run them in Node. */
(function (root) {
  const pct = (x) => Math.round((x || 0) * 100) + "%";
  const hrs = (ms) => { const h = (ms || 0) / 3.6e6; return h >= 10 ? Math.round(h).toLocaleString() + " h" : h >= 1 ? h.toFixed(1) + " h" : Math.round((ms || 0) / 6e4) + " min"; };
  const dur = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${Math.max(1, m)} min`; };
  const hr = (h) => (h % 12 || 12) + (h < 12 ? "am" : "pm");
  const num = (n) => Math.round(n).toLocaleString();
  const plural = (n, w, ws) => `${num(n)} ${n === 1 ? w : ws || w + "s"}`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const monthName = (label, short) => { const m = MONTHS[+String(label).slice(5, 7) - 1] || label; return short ? m.slice(0, 3) : m; };
  const before = (days) => (days <= 1 ? "the day before" : days <= 7 ? "the week before" : days >= 27 && days <= 31 ? "the month before" : `the ${days} days before`);
  const WINDOWS = [["night", "after dark", "late at night"], ["morning", "in the mornings", "in the mornings"], ["afternoon", "in the afternoons", "in the afternoons"], ["evening", "in the evenings", "in the evenings"]];

  /* Labels for what stands out, scored against the listener's own lifetime habits (f.base). */
  /* A listener's typical month, so each month is judged against their own normal rather than a fixed bar. */
  function norm(months) {
    const ms = (months || []).filter((m) => !m.empty && m.streams);
    if (ms.length < 3) return null;
    const avg = (k) => ms.reduce((n, m) => n + (m[k] || 0), 0) / ms.length;
    return { night: avg("night"), repeat: avg("repeat"), top5: avg("top5"), per_day: avg("per_day"), new_song_share: avg("new_song_share"), weekend: avg("weekend"), morning: avg("morning") };
  }
  const baseOf = (f, nm) => (nm ? { ...nm } : { night: (f.base || {}).night, per_day: (f.base || {}).per_day });

  function tags(f, nm) {
    const b = baseOf(f, nm), out = [], long = (f.span_days || 1) >= 3, top = (f.top_artists || [])[0];
    const cbShare = (f.comebacks || []).reduce((n, c) => n + c.plays, 0) / Math.max(1, f.streams);
    const add = (id, label, s) => { if (s > 0) out.push({ id, label, score: +s.toFixed(3) }); };
    add("single", top ? `${top.artist_name} era` : "One-artist era", f.top1 >= 0.25 && f.streams >= 20 ? f.top1 / 0.25 + 0.4 : 0);
    add("night", "Night owl", f.night >= 0.3 && f.night >= (b.night || 0) * 1.2 ? f.night / 0.3 : 0);
    add("morning", "Early riser", f.morning >= Math.max(0.3, (b.morning || 0) * 1.3) ? f.morning / Math.max(0.3, (b.morning || 0) * 1.3) : 0);
    add("weekend", "Weekend warrior", long && f.weekend >= Math.max(0.42, (b.weekend || 0) * 1.25) ? f.weekend / Math.max(0.42, (b.weekend || 0) * 1.25) : 0);
    const repBar = Math.max((f.span_days || 1) > 7 ? 4 : 3, (b.repeat || 0) * 1.3);
    add("repeat", "On repeat", f.repeat >= repBar ? f.repeat / repBar : 0);
    const digBar = Math.max(0.3, (b.new_song_share || 0) * 1.2);
    add("dig", "Crate digging", f.new_song_share >= digBar && f.new_songs >= 10 ? f.new_song_share / digBar : 0);
    const lockBar = b.top5 ? b.top5 * 1.4 : 0.5;
    add("locked", "Locked in", f.top5 >= lockBar ? f.top5 / lockBar : 0);
    add("wide", "Wide open", f.artists >= 40 && b.top5 && f.top5 <= b.top5 * 0.7 ? (b.top5 / f.top5) * 0.8 : 0);
    add("loud", "Turned up", long && b.per_day && f.per_day >= b.per_day * 1.35 ? f.per_day / b.per_day : 0);
    add("quiet", "Low volume", long && b.per_day && f.per_day <= b.per_day * 0.6 ? (b.per_day / Math.max(1, f.per_day)) * 0.8 : 0);
    add("comeback", "Comeback season", (f.comebacks || []).length >= 2 && cbShare >= 0.04 ? cbShare / 0.04 : 0);
    add("marathon", "Marathon sessions", f.longest_session >= 5 * 3600 && f.avg_session >= 3600 ? f.avg_session / 3600 : 0);
    return out.sort((x, y) => y.score - x.score || (x.id < y.id ? -1 : 1));
  }

  const PAIRS = {
    "night+repeat": "3 a.m. loops", "night+dig": "Night crate-digging", "dig+wide": "Open-tab exploring", "locked+repeat": "Tunnel vision",
    "loud+repeat": "Full volume, same songs", "quiet+repeat": "Few songs, held close", "loud+weekend": "Weekend blowouts", "dig+morning": "Morning discoveries",
    "comeback+night": "Late-night nostalgia", "dig+loud": "Big appetite", "marathon+night": "All-nighters", "loud+night": "Loud nights",
    "comeback+dig": "Old and new, all at once", "marathon+repeat": "Hours on one loop", "quiet+wide": "Light browsing", "locked+night": "After-hours regulars",
  };
  const SOLO = { night: "After hours", morning: "Sunrise rotation", weekend: "Weekend mode", repeat: "On repeat", dig: "Crate digging", locked: "Tunnel vision",
    wide: "Shuffle season", loud: "Full volume", quiet: "Low volume", comeback: "Comeback season", marathon: "Marathon sessions" };

  function title(f, t, nm) {
    const top = (f.top_artists || [])[0];
    if (t.length && t[0].id === "single" && top) return `The ${top.artist_name} era`;
    const ids = t.filter((x) => x.id !== "single").map((x) => x.id);
    if (ids.length >= 2) { const k = [ids[0], ids[1]].sort().join("+"); if (PAIRS[k]) return PAIRS[k]; }
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < Math.min(ids.length, 4); j++) { const k = [ids[i], ids[j]].sort().join("+"); if (PAIRS[k]) return PAIRS[k]; }
    if (ids.length) return SOLO[ids[0]];
    const soft = leanings(f, nm);   // nothing crossed a threshold: name it after whatever leaned furthest from normal
    if (soft.length >= 2) { const k = [soft[0], soft[1]].sort().join("+"); if (PAIRS[k]) return PAIRS[k]; }
    return soft.length ? SOLO[soft[0]] : "Steady rotation";
  }
  function leanings(f, nm) {
    if (!nm) return [];
    const r = (a, b) => (a > 0 && b > 0 ? Math.log(a / b) : 0), out = [
      ["night", r(f.night, nm.night)], ["morning", r(f.morning, nm.morning)], ["weekend", r(f.weekend, nm.weekend)], ["repeat", r(f.repeat, nm.repeat)],
      ["dig", r(f.new_song_share, nm.new_song_share)], ["locked", r(f.top5, nm.top5)], ["wide", -r(f.top5, nm.top5)], ["loud", r(f.per_day, nm.per_day)], ["quiet", -r(f.per_day, nm.per_day)]];
    return out.filter((x) => x[1] >= 0.1).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  function mainWindow(f) { return WINDOWS.slice().sort((a, b) => (f[b[0]] || 0) - (f[a[0]] || 0))[0]; }

  function tagline(f, t, nm) {
    const top = (f.top_artists || [])[0], ids = new Set(t.map((x) => x.id)), win = mainWindow(f);
    const names = (f.top_artists || []).slice(0, 3).map((x) => x.artist_name), focused = ids.has("locked") || f.top5 >= 0.4 || (t.length === 0 && leanings(f, nm)[0] === "locked");
    const who = top && f.top1 >= 0.2 ? `mostly ${top.artist_name}` : focused && names.length >= 3 ? `heavy on ${names[0]}, ${names[1]} and ${names[2]}` : `a spread of ${plural(f.artists, "artist")}`;
    const when = (f[win[0]] || 0) >= 0.4 ? `mostly ${win[1]}` : "all through the day";
    const how = ids.has("repeat") ? "the same songs on a loop" : ids.has("dig") ? "a steady stream of new finds" : f.new_song_share >= 0.15 ? "a mix of old favourites and new finds" : "mostly songs you already knew";
    return cap(`${who}, ${when}, and ${how}.`);
  }

  /* The full read for one stretch of time: a name, one line, tags and a list of observations. */
  function read(f, nm) {
    if (!f || f.empty || !f.streams) return { empty: true, title: "Silence", tagline: "Nothing played here.", tags: [], lines: [] };
    const b = baseOf(f, nm), t = tags(f, nm), lines = [], add = (k, s) => s && lines.push({ k, t: s }), p = f.prev || {};
    const span = f.span_days || 1, top = f.top_artists || [];
    let vol = span > 1 ? `${hrs(f.ms)} over ${plural(f.days, "day")} you listened, about ${num(f.per_day / 6e4)} min a day.` : `${hrs(f.ms)} of music.`;
    if (p.ms > 0) { const c = (f.ms - p.ms) / p.ms; vol += Math.abs(c) < 0.1 ? ` About the same as ${before(span)}.` : ` That's ${pct(Math.abs(c))} ${c > 0 ? "more" : "less"} than ${before(span)}.`; }
    else if (span > 1 && p.streams === 0 && f.from > (f.known_from || 0) + span * 86400) vol += ` You barely listened ${before(span)}, so this is a fresh start.`;
    add("Volume", vol);
    if (top[0]) {
      let s = `${top[0].artist_name} took ${pct(f.top1)} of your streams`;
      s += top.length >= 5 ? `, and your top five made up ${pct(f.top5)}` : "";
      s += b.top5 && Math.abs(f.top5 - b.top5) >= 0.05 ? ` (usually ${pct(b.top5)}, so ${f.top5 > b.top5 ? "more focused than normal" : "more spread out than normal"}).` : ".";
      add("Focus", s);
    }
    const win = mainWindow(f), share = f[win[0]] || 0;
    let when = share >= 0.4 ? `Most of it happened ${win[2]}, peaking around ${hr(f.peak_hour)}.` : `Spread right through the day, with the busiest hour around ${hr(f.peak_hour)}.`;
    if (b.night != null && Math.abs(f.night - b.night) >= 0.08) when += ` ${pct(f.night)} came after 10pm, ${f.night > b.night ? "later" : "earlier"} than your usual ${pct(b.night)}.`;
    if ((f.span_days || 1) >= 7 && f.weekend >= 0.45) when += ` Weekends carried ${pct(f.weekend)} of it.`;
    add("Timing", when);
    let rep = `${plural(f.streams, "stream")} across ${plural(f.songs, "song")}, about ${(f.repeat || 0).toFixed(1)} plays each`;
    rep += b.repeat && Math.abs(f.repeat - b.repeat) / b.repeat >= 0.2 ? ` (${f.repeat > b.repeat ? "more replaying" : "less replaying"} than your usual ${b.repeat.toFixed(1)}).` : ".";
    add("Replays", rep);
    if (f.new_songs > 0) {
      let s = `${plural(f.new_songs, "song")} ${f.new_songs === 1 ? "was" : "were"} new to you, ${pct(f.new_song_share)} of what you played`;
      if (f.new_artists > 0) s += `, plus ${plural(f.new_artists, "new artist")}${(f.new_artist_names || []).length ? `, led by ${f.new_artist_names.slice(0, 2).join(" and ")}` : ""}`;
      add("New", s + ".");
    }
    if (f.obsession && f.obsession.plays >= 8) add("Obsession", `"${f.obsession.track_name}" by ${f.obsession.artist_name}: ${plural(f.obsession.plays, "play")} in a single week.`);
    const moves = [];
    for (const r of (f.rising || []).slice(0, 2)) moves.push(r.prev ? `${r.artist_name} climbed from ${num(r.prev)} to ${num(r.plays)} plays` : `${r.artist_name} jumped to ${num(r.plays)} plays`);
    for (const r of (f.fading || []).slice(0, 2)) moves.push(`${r.artist_name} cooled off (${num(r.prev)} to ${num(r.plays)})`);
    if (moves.length) add("Moves", moves.join("; ") + ".");
    if ((f.comebacks || []).length) add("Comebacks", "Back after a break: " + f.comebacks.map((c) => `${c.artist_name} (${num(c.gap_days)} days away)`).join(", ") + ".");
    if (f.sessions) {
      let s = `${plural(f.sessions, "listening session")}, averaging ${dur(f.avg_session)}; the longest ran ${dur(f.longest_session)}.`;
      if (span > 1 && f.peak_day) s += ` Biggest day: ${new Date(f.peak_day.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${hrs(f.peak_day.ms)}.`;
      add("Sessions", s);
    }
    const rw = f.rewind;
    if (rw && rw.top && rw.restarts >= 3) add("Rewind", `You restarted "${rw.top.track_name}" by ${rw.top.artist_name} ${num(rw.top.restarts)} times${rw.top.longest_run >= 3 ? `, up to ${num(rw.top.longest_run)} in a row` : ""}${rw.songs > 1 ? `, and ${num(rw.songs - 1)} other ${rw.songs === 2 ? "song" : "songs"} too` : ""}.`);
    if (f.skip_rate != null) add("Skips", `You skipped ${pct(f.skip_rate)} of what came on.`);
    return { title: title(f, t, nm), tagline: tagline(f, t, nm), tags: t.slice(0, 4).map((x) => x.label), lines };
  }

  /* What's changing from month to month. months: oldest first, each a period read from /api/play/months. */
  function trends(months) {
    const ms = (months || []).filter((m) => !m.empty && m.streams);
    if (ms.length < 2) return [];
    const out = [], avg = (a, k) => a.reduce((n, m) => n + (m[k] || 0), 0) / a.length;
    const cut = ms.length >= 4 ? 3 : 1, recent = ms.slice(-cut), earlier = ms.slice(0, -cut);   // never compare overlapping months
    const span = (a) => (a.length === 1 ? monthName(a[0].label) : `${monthName(a[0].label, true)}–${monthName(a[a.length - 1].label, true)}`);
    const done = ms.filter((m) => !m.to || m.to * 1000 <= Date.now()), pool = done.length ? done : ms;   // a month still in progress can't be the quietest
    const big = pool.reduce((a, m) => (m.ms > a.ms ? m : a)), small = pool.reduce((a, m) => (m.ms < a.ms ? m : a));
    out.push(`Your biggest month was ${monthName(big.label)} (${hrs(big.ms)})${small !== big ? `, the quietest ${monthName(small.label)} (${hrs(small.ms)})` : ""}.`);
    const pd = avg(recent, "per_day") / Math.max(1, avg(earlier, "per_day")) - 1;
    if (Math.abs(pd) >= 0.12) out.push(`Lately you're listening ${pct(Math.abs(pd))} ${pd > 0 ? "more" : "less"} per day than in ${span(earlier)}.`);
    const nr = avg(recent, "night"), ne = avg(earlier, "night");
    if (Math.abs(nr - ne) >= 0.06) out.push(`You've drifted ${nr > ne ? "later" : "earlier"}: ${pct(nr)} of recent listening is after 10pm, ${nr > ne ? "up" : "down"} from ${pct(ne)}.`);
    const dr = avg(recent, "new_song_share"), de = avg(earlier, "new_song_share");
    if (Math.abs(dr - de) >= 0.08) out.push(dr > de ? `You're exploring more: ${pct(dr)} of recent plays were songs new to you, up from ${pct(de)}.` : `You've settled in: only ${pct(dr)} of recent plays were new songs, down from ${pct(de)}.`);
    const fr = avg(recent, "top5"), fe = avg(earlier, "top5");
    if (Math.abs(fr - fe) >= 0.06) out.push(fr > fe ? `Your taste is narrowing: your top five artists now take ${pct(fr)} of plays, up from ${pct(fe)}.` : `Your taste is widening: your top five artists now take ${pct(fr)} of plays, down from ${pct(fe)}.`);
    const rr = avg(recent, "repeat"), re = avg(earlier, "repeat");
    if (re && Math.abs(rr / re - 1) >= 0.15) out.push(rr > re ? `You're replaying more: about ${rr.toFixed(1)} plays per song lately, up from ${re.toFixed(1)}.` : `You're replaying less: about ${rr.toFixed(1)} plays per song lately, down from ${re.toFixed(1)}.`);
    const sr = avg(recent, "avg_session"), se = avg(earlier, "avg_session");
    if (se && Math.abs(sr / se - 1) >= 0.2) out.push(`Your sessions are getting ${sr > se ? "longer" : "shorter"}: ${dur(sr)} on average lately, against ${dur(se)} before.`);
    const crowns = new Map();
    for (const m of ms) { const a = (m.top_artists || [])[0]; if (a) crowns.set(a.artist_name, (crowns.get(a.artist_name) || 0) + 1); }
    const king = [...crowns].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    if (king && king[1] >= 2) out.push(`${king[0]} was your #1 artist in ${king[1]} of the last ${ms.length} months.`);
    else if (ms.length >= 3) out.push(`A different #1 artist every month: you don't stay loyal for long.`);
    return out;
  }

  /* Split one day's plays (oldest first) into sessions with a short name each. */
  function sessions(plays, gapS = 1200) {
    const out = [];
    let cur = null;
    for (const p of plays || []) {
      const start = p.ts - (p.ms_played || 0) / 1000;
      if (!cur || start - cur.end > gapS) { cur = { start, end: p.ts, plays: [] }; out.push(cur); }
      cur.plays.push(p); cur.end = Math.max(cur.end, p.ts);
    }
    return out.map((s) => {
      const n = s.plays.length, songs = new Set(s.plays.map((p) => (p.track_name + "\u0000" + p.artist_name).toLowerCase())).size;
      const by = new Map();
      for (const p of s.plays) by.set(p.artist_name, (by.get(p.artist_name) || 0) + 1);
      const [artist, an] = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
      const ms = s.plays.reduce((a, p) => a + (p.ms_played || 0), 0), skips = s.plays.filter((p) => (p.ms_played || 0) < 30000).length;
      const h = new Date(s.start * 1000).getHours(), length = s.end - s.start;
      const when = h >= 22 || h < 5 ? "Late-night" : h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
      const kind = n >= 6 && songs <= n / 3 ? "loop" : n >= 4 && an / n >= 0.6 ? `${artist} deep dive` : n >= 6 && skips / n >= 0.5 ? "skip-fest" : length >= 2 * 3600 ? "marathon" : n <= 3 ? "drop-in" : "session";
      const name = kind.endsWith("deep dive") ? `${when} ${artist} deep dive` : `${when} ${kind}`;
      return { start: s.start, end: s.end, name, plays: n, songs, ms, artist, artist_share: an / n, skips,
        line: `${dur(Math.max(60, length))} · ${plural(n, "play")} · ${plural(songs, "song")}${an / n >= 0.3 && n >= 3 ? ` · mostly ${artist}` : ""}` };
    });
  }

  const Vibes = { read, trends, sessions, tags, norm, monthName };
  if (typeof module !== "undefined" && module.exports) module.exports = Vibes;
  else root.Vibes = Vibes;
})(typeof window !== "undefined" ? window : globalThis);
