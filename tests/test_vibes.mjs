// Checks the words encore writes about your listening (static/vibes.js). Usage: node tests/test_vibes.mjs
import { createRequire } from "module";
const V = createRequire(import.meta.url)("../static/vibes.js");
let bad = 0;
const ok = (cond, what) => { if (!cond) { bad++; console.log("FAIL", what); } else console.log("ok  ", what); };
const base = { night: 0.2, repeat: 3, top5: 0.2, per_day: 3 * 3.6e6 };
const f = (o = {}) => ({ ms: 40 * 3.6e6, streams: 900, days: 28, songs: 300, artists: 120, hours: Array(24).fill(0), night: 0.2, morning: 0.2, afternoon: 0.3, evening: 0.3,
  weekend: 0.28, repeat: 3, top1: 0.08, top5: 0.2, per_day: 3 * 3.6e6, span_days: 30, top_artists: [{ artist_name: "Ana", plays: 70 }, { artist_name: "Bo", plays: 40 }],
  top_songs: [], new_songs: 40, new_song_share: 0.1, new_artists: 3, new_artist_names: ["Cy"], comebacks: [], rising: [], fading: [], obsession: null,
  sessions: 40, longest_session: 7200, avg_session: 3000, peak_hour: 16, peak_day: { date: "2026-03-04", ms: 6 * 3.6e6 }, skip_rate: null,
  prev: { ms: 40 * 3.6e6 }, base, ...o });
ok(V.read({ empty: true }).empty, "an empty stretch reads as silence");
ok(V.read(f()).title === "Steady rotation", "an ordinary month is 'Steady rotation'");
ok(V.read(f({ night: 0.55, repeat: 6 })).title === "3 a.m. loops", "late nights on repeat are '3 a.m. loops'");
ok(V.read(f({ top1: 0.4 })).title === "The Ana era", "one artist taking 40% names the era after them");
ok(V.read(f({ new_song_share: 0.5, new_songs: 200 })).tags.includes("Crate digging"), "lots of new songs is 'Crate digging'");
ok(!V.read(f({ night: 0.3, afternoon: 0.32, peak_hour: 16 })).lines.find((l) => l.k === "Timing").t.includes("late at night"), "no 'late at night' when the peak is 4pm and nothing dominates");
ok(V.read(f({ ms: 60 * 3.6e6 })).lines[0].t.includes("50% more than the month before"), "compares with the month before");
ok(V.read(f({ rising: [{ artist_name: "tn-shi", plays: 151, prev: 3 }] })).lines.find((l) => l.k === "Moves").t.startsWith("tn-shi"), "artist names keep their own capitals");
ok(V.read(f({ comebacks: [{ artist_name: "Ana", plays: 2, gap_days: 90 }, { artist_name: "Bo", plays: 2, gap_days: 70 }] })).tags.indexOf("Comeback season") < 0, "two tiny comebacks don't make a 'Comeback season'");
const html = V.read(f({ top_artists: [{ artist_name: "<img src=x onerror=alert(1)>", plays: 400 }], top1: 0.45 }));
ok(html.title.includes("<img"), "names come back as plain text (the page escapes them)");
const months = [0.1, 0.12, 0.1, 0.11, 0.3, 0.32, 0.35].map((n, i) => f({ label: `2026-0${i + 1}`, night: n, top_artists: [{ artist_name: i % 2 ? "Ana" : "Bo", plays: 9 }] }));
const nm = V.norm(months);
ok(V.read(months[6], nm).title !== V.read(months[0], nm).title, "months are judged against your own typical month");
const tr = V.trends(months);
ok(tr.some((t) => t.startsWith("You've drifted later")), "spots listening drifting later");
ok(tr.some((t) => t.includes("was your #1 artist in")), "spots a loyal #1 artist");
ok(V.trends([months[0]]).length === 0, "no trends from a single month");
const P = (ts, ms, t, a = "Ana") => ({ ts, ms_played: ms, track_name: t, artist_name: a });
const s = V.sessions([P(1000, 180000, "x"), P(1180, 180000, "x"), P(1360, 180000, "x"), P(1540, 180000, "x"), P(1720, 180000, "x"), P(1900, 180000, "x"), P(9000, 5000, "y", "Bo")]);
ok(s.length === 2, "a 2-hour gap splits sessions");
ok(s[0].name.endsWith("loop"), "the same song six times is a loop");
ok(s[1].plays === 1 && s[1].name.endsWith("drop-in"), "a single play is a drop-in");
ok(!V.read(f({ prev: { ms: 0, streams: 0 }, from: 1000, known_from: 1000, span_days: 400 })).lines[0].t.includes("fresh start"), "Lifetime doesn't claim a 'fresh start'");
ok(V.read(f({ prev: { ms: 0, streams: 0 }, from: 1e9, known_from: 1000, span_days: 30 })).lines[0].t.includes("fresh start"), "a real gap before the month is called a fresh start");
ok(V.trends(months.slice(0, 3)).every((t) => !t.includes("NaN")), "three months of history give sensible trends");
ok(V.read(f({ rewind: { restarts: 50, songs: 3, top: { track_name: "All My Love", artist_name: "Amaarae", restarts: 40, longest_run: 30 } } })).lines.some((l) => l.k === "Rewind" && l.t.includes("All My Love") && l.t.includes("2 other songs")), "a heavily restarted song gets a Rewind line");
ok(!V.read(f({ rewind: { restarts: 1, songs: 1, top: { track_name: "x", artist_name: "y", restarts: 1, longest_run: 1 } } })).lines.some((l) => l.k === "Rewind"), "one stray restart isn't mentioned");
process.exit(bad ? 1 : 0);
