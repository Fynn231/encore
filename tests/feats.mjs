// Checks that featured artists get credit (website engine, static/local.js); same cases as feats.py.  Usage: node tests/feats.mjs
import fs from "fs"; import vm from "vm"; import path from "path"; import { fileURLToPath } from "url";
const here = path.dirname(fileURLToPath(import.meta.url));
let src = fs.readFileSync(path.join(here, "../static/local.js"), "utf8")
  .replace(/  async function kvGet\(k\).*\n/, "  async function kvGet(k) { return KV.get(k); }\n")
  .replace(/  async function kvSet\(k, v\).*\n/, "  async function kvSet(k, v) { KV.set(k, v); }\n");
const ls = new Map();
const ctx = { KV: new Map(), window: {}, location: { origin: "http://x", pathname: "/", href: "http://x/" },
  localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v), removeItem: (k) => ls.delete(k) },
  navigator: { onLine: false }, fetch: async () => { throw new Error("offline"); }, dispatchEvent() {}, Event: class {}, CustomEvent: class {},
  console, setTimeout: () => 0, clearTimeout() {}, URL, URLSearchParams, TextDecoder, TextEncoder, Blob, Response, DecompressionStream, Uint8Array, DataView, crypto, btoa, structuredClone };
ctx.KV.set("feats", { t1: ["Lead", "Guest"], t2: ["Lead", "Guest", "Third"], t3: ["Guest"] });
vm.createContext(ctx); vm.runInContext(src + ";globalThis.L=Local", ctx);
const L = ctx.L;
const play = (ts, t, a, tid) => [ts, tid, t, a, "A", 200000, 0, 0, "ios", "api"];
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", m, JSON.stringify(a), "!=", JSON.stringify(b)); process.exit(1); } };
const t0 = Math.floor(Date.now() / 1000) - 86400 * 3, rows = [];
for (let i = 0; i < 4; i++) rows.push(play(t0 + i * 400, "Song A", "Lead", "t1"));
for (let i = 0; i < 2; i++) rows.push(play(t0 + 5000 + i * 400, "Song B", "Lead", "t2"));
rows.push(play(t0 + 9000, "Solo", "Guest", "t3"));
for (let i = 0; i < 10; i++) rows.push(play(t0 + 10000 + i * 400, "Big hit", "Big", "t9"));
await L.handle("/api/import", { body: new File([JSON.stringify({ encore_backup: 1, plays: rows })], "b.json") });
const top = async (qs) => (await L.handle("/api/top?kind=artists&limit=20&range=all" + qs)).items.map((a) => [a.artist_name, a.plays, a.feat ?? null, a.score ?? null]);
eq((await top("")).map((x) => x[0]), ["Big", "Lead", "Guest"], "without features: unchanged");
eq(await top("&feats=1"), [["Big", 10, 0, 10], ["Lead", 6, 0, 6], ["Guest", 1, 6, 4], ["Third", 0, 2, 1]], "features count half");
const g = await L.handle("/api/artist?name=Guest&range=all");
eq([g.featured.plays, g.featured.tracks, g.featured.items[0].track_name, g.featured.items[0].artist_name], [6, 2, "Song A", "Lead"], "artist page lists features");
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "alias", from: "Third", to: "Lead" }) });
eq((await top("&feats=1")).map((x) => x[0]), ["Big", "Lead", "Guest"], "a renamed artist is not credited as their own feature");
console.log("feats (website) ok");
