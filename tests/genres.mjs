// Genres in the website engine (static/local.js): sourced, guessed from shared songs and listening sessions, set by hand. Same cases as genres.py.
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
ctx.KV.set("feats", { c1: ["A", "Small X"] });
ctx.KV.set("genres", { A: { g: [["hip hop", 4], ["r&b", 1]], src: "mb" }, B: { g: [["indie rock", 3]], src: "mb" } });
vm.createContext(ctx); vm.runInContext(src + ";globalThis.L=Local", ctx);
const L = ctx.L;
const play = (ts, t, a, tid) => [ts, tid, t, a, "A", 200000, 0, 0, "ios", "api"];
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", m, JSON.stringify(a), "!=", JSON.stringify(b)); process.exit(1); } };
const T = Math.floor(Date.now() / 1000) - 5 * 86400, rows = [];
for (let i = 0; i < 5; i++) rows.push(play(T + i * 1000, "Collab", "A", "c1"));
for (let i = 0; i < 7; i++) { rows.push(play(T + 10000 + i * 2000, "Rock song", "B", "b" + i)); rows.push(play(T + 10000 + i * 2000 + 300, "Y song", "Small Y", "y" + i)); }
for (let i = 0; i < 3; i++) rows.push(play(T + 40000 + i * 3000, "Lone song", "Lone", "l" + i));
rows.push(play(T + 90000, "X solo", "Small X", "x1"));
await L.handle("/api/import", { body: new File([JSON.stringify({ encore_backup: 1, plays: rows })], "b.json") });
const g = async (n) => (await L.handle("/api/artist?name=" + encodeURIComponent(n) + "&range=all")).genre;
eq(await g("A"), { genres: ["hip hop", "r&b"], src: "mb" }, "sourced");
eq(await g("Small X"), { genres: ["hip hop", "r&b"], src: "inferred" }, "shared a song with A");
eq(await g("Small Y"), { genres: ["indie rock"], src: "inferred" }, "played next to B");
eq(await g("Lone"), { genres: [], src: null }, "no links, no guess");
const v = await L.handle("/api/genres?range=all"), fams = v.families.map((f) => f.name);
eq([fams.includes("Hip-hop / Rap"), fams.includes("Rock / Alternative")], [true, true], "families");
eq([v.coverage.unknown > 0, v.coverage.inferred > 0, v.coverage.mb > 0], [true, true, true], "coverage");
await L.handle("/api/genres", { method: "POST", body: JSON.stringify({ artist: "Small X", genres: ["Country", "folk", "country"] }) });
eq(await g("Small X"), { genres: ["country", "folk"], src: "manual" }, "by hand");
await L.handle("/api/genres", { method: "POST", body: JSON.stringify({ artist: "Small X", genres: [] }) });
eq((await g("Small X")).src, "inferred", "by hand removed");
console.log("genres (website) ok");
