// Loads static/local.js (the website engine) in Node, imports the same made-up history as engines_py.py and checks
// every answer matches the Mac engine's. Usage: node tests/engines_js.mjs <work folder from engines_py.py>
import fs from "fs"; import vm from "vm"; import path from "path"; import { fileURLToPath } from "url";
const here = path.dirname(fileURLToPath(import.meta.url)), work = process.argv[2];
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
await L.handle("/api/import", { body: new File([fs.readFileSync(path.join(work, "backup.json"))], "b.json") });
const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === "image" || k === "image_lg" || k === "images" ? undefined : v)));
let bad = 0;
for (const { path: p, q, r } of JSON.parse(fs.readFileSync(path.join(work, "expected.json"), "utf8"))) {
  const got = strip(await L.handle(p + "?" + new URLSearchParams(q))), want = strip(r);
  const diff = (a, b, at) => {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= (at.endsWith(".ts") ? 120 : 1e-9) ? [] :   // "now" moves between the two runs
      [`${at}: website ${a} vs Mac ${b}`];
    if (a && b && typeof a === "object" && typeof b === "object") {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      return [...keys].flatMap((k) => diff(a[k], b[k], at + "." + k));
    }
    return a === b ? [] : [`${at}: website ${JSON.stringify(a)?.slice(0, 80)} vs Mac ${JSON.stringify(b)?.slice(0, 80)}`];
  };
  const d = diff(got, want, p);
  if (d.length) { bad++; console.log("MISMATCH", p, JSON.stringify(q), "\n  " + d.slice(0, 8).join("\n  ")); }
  else console.log("same:", p, JSON.stringify(q));
}
// cached answers must be thrown away when data changes
const before = await L.handle("/api/play/months?n=14"), again = await L.handle("/api/play/months?n=14");
if (JSON.stringify(before) !== JSON.stringify(again)) { bad++; console.log("MISMATCH cache gives a different answer for the same question"); }
again.months.length = 0;   // callers get copies, so editing one can't damage the cache
if ((await L.handle("/api/play/months?n=14")).months.length !== before.months.length) { bad++; console.log("MISMATCH cache handed out its own copy"); }
const last = before.months.at(-1), ts = last.to - 3600;
const extra = { encore_backup: 1, plays: [[ts, null, "Brand New Song", "Brand New Artist", null, 200000, 0, 0, "ios", "ext"]] };
await L.handle("/api/import", { body: new File([JSON.stringify(extra)], "b.json") });
const after = (await L.handle("/api/play/months?n=14")).months.at(-1);
if (after.streams !== last.streams + 1) { bad++; console.log("MISMATCH cache wasn't refreshed after an import", last.streams, after.streams); }
else console.log("same: cache refreshes after new plays arrive");
process.exit(bad ? 1 : 0);
