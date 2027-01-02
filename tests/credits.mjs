// Checks artist renames and wrongly credited songs in the website engine (static/local.js), same cases as credits.py.
// Usage: node tests/credits.mjs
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
vm.createContext(ctx); vm.runInContext(src + ";globalThis.L=Local", ctx);
const L = ctx.L;
const play = (ts, t, a, tid) => [ts, tid || null, t, a, "A", 200000, 0, 0, "ios", "api"];
const load = (rows) => L.handle("/api/import", { body: new File([JSON.stringify({ encore_backup: 1, plays: rows })], "b.json") });
const names = async () => Object.fromEntries((await L.handle("/api/top?kind=artists&limit=50&range=all")).items.map((a) => [a.artist_name, a.plays]));
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", m, JSON.stringify(a), "!=", JSON.stringify(b)); process.exit(1); } };
const nowS = Math.floor(Date.now() / 1000) - 86400 * 3;
await load([...[0, 1, 2, 3, 4].map((i) => play(nowS + i * 400, "Passenger Princess", "THEME", "t1")), play(nowS + 9000, "SHEA BUTTER", "THEME", "t2"),
  play(nowS + 20000, "Passenger Princess", "Trent Mason", "t1"), play(nowS + 21000, "Other song", "Somebody Else", "t9")]);
eq(await names(), { THEME: 6, "Trent Mason": 1, "Somebody Else": 1 }, "start");
const sug = (await L.handle("/api/credits")).suggestions;
eq([sug.length, sug[0].from, sug[0].to, sug[0].tracks], [1, "THEME", "Trent Mason", 1], "suggestion");
const out = await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "alias", from: "THEME", to: "Trent Mason" }) });
eq([await names(), out.changed], [{ "Trent Mason": 7, "Somebody Else": 1 }, 6], "merge");
eq((await L.handle("/api/credits")).suggestions, [], "no suggestion once merged");
await load([play(nowS + 30000, "Passenger Princess", "THEME", "t1")]);
eq((await names())["Trent Mason"], 8, "new play under the old name is merged");
let loop = false; try { await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "alias", from: "Trent Mason", to: "THEME" }) }); } catch { loop = true; }
eq(loop, true, "loop refused");
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "remove_alias", from: "THEME" }) });
eq(await names(), { THEME: 7, "Trent Mason": 1, "Somebody Else": 1 }, "undo");
await load([play(nowS + 40000, "Revival", "Wrong Artist", "r1"), play(nowS + 41000, "Revival", "Wrong Artist")]);
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "track", track_id: "r1", title: "Revival", was: "Wrong Artist", artist: "tn-shi" }) });
eq([(await names())["tn-shi"], (await names())["Wrong Artist"]], [2, undefined], "track fix");
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "remove_track", track_id: "r1", title: "Revival", was: "Wrong Artist" }) });
eq([(await names())["Wrong Artist"], (await names())["tn-shi"]], [2, undefined], "track undo");
// a device that still has the old name receives the other device's copies of the same plays (already renamed): no double counting once the fixes arrive
await load([play(nowS + 50000, "Dup Song", "OldName", "d1"), play(nowS + 51000, "Dup Song", "OldName", "d1")]);
await load([play(nowS + 50000, "Dup Song", "NewName", "d1"), play(nowS + 51000, "Dup Song", "NewName", "d1")]);
eq([(await names())["OldName"], (await names())["NewName"]], [2, 2], "duplicates before the fixes arrive");
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "replace", rules: { aliases: { OldName: "NewName" }, tracks: [], at: 2000000000 } }) });
eq([(await names())["OldName"], (await names())["NewName"]], [undefined, 2], "the duplicates collapse when the fixes arrive");
await L.handle("/api/credits", { method: "POST", body: JSON.stringify({ op: "replace", rules: { aliases: {}, tracks: [], at: 1999999999 } }) });
eq((await names())["NewName"], 2, "older fixes are ignored");
eq((await L.handle("/api/credits/rules")).rules.at, 2000000000, "rules carry their time");
console.log("credits (website) ok");
