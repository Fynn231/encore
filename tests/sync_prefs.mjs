// Two simulated devices sharing one in-memory relay: a theme/icon change on one reaches the other, newest change wins.
import { createRequire } from "module";
import assert from "assert";
const SyncCore = createRequire(import.meta.url)("../static/sync.js");

const store = new Map(), ver = new Map();
const fetcher = async (url, opts = {}) => {
  const [, name] = url.match(/\/v1\/[0-9a-f]{32}(?:\/(.+))?$/) || [];
  if (!name) return new Response(JSON.stringify({ chunks: Object.fromEntries(ver) }), { status: 200 });
  if (opts.method === "PUT") {
    if ((ver.get(name) || "") !== (opts.headers["X-If-Version"] || "")) return new Response("{}", { status: 412 });
    store.set(name, new Uint8Array(await new Response(opts.body).arrayBuffer())); const v = String(Math.random()); ver.set(name, v);
    return new Response(JSON.stringify({ version: v }), { status: 200 });
  }
  return store.has(name) ? new Response(store.get(name), { status: 200, headers: { "X-Version": ver.get(name) } }) : new Response("{}", { status: 404 });
};
const device = (plays, prefs) => {
  const d = { plays, prefs, state: {} };
  d.api = async (p, o) => {
    if (p === "/api/backup") return { encore_backup: 1, plays: d.plays, offline: [], offline_deleted: [] };
    const inc = JSON.parse(await o.body.text()); const have = new Set(d.plays.map((x) => x[0]));
    inc.plays.forEach((x) => { if (!have.has(x[0])) d.plays.push(x); }); return { added: inc.plays.length };
  };
  d.hook = { get: () => d.prefs, set: (p) => { d.prefs = p; } };
  d.sync = () => SyncCore.run({ url: "http://relay", code: "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ23", api: d.api, state: d.state, prefs: d.hook, fetcher });
  return d;
};
const play = (t) => [t, "", "Song", "Artist", "", 200000, null];

const a = device([play(1700000000)], { theme: "violet", icon: "ring", at: 100 });
const b = device([play(1700000100)], { theme: "lime", icon: "vinyl", at: 0 });
await a.sync(); await b.sync(); await a.sync();
assert.deepStrictEqual(b.prefs, { theme: "violet", icon: "ring", at: 100 }, "B should take A's theme and icon");
assert.strictEqual(a.plays.length, 2); assert.strictEqual(b.plays.length, 2);

b.prefs = { theme: "rose", icon: "bars", at: 200 };          // B changes it later
await b.sync(); await a.sync();
assert.deepStrictEqual(a.prefs, { theme: "rose", icon: "bars", at: 200 }, "A should take the newer change");

a.state = {}; a.prefs = { theme: "ice", icon: "mono", at: 150 };   // A was offline with an older change, hasn't seen B's yet: it must not win
await a.sync(); await b.sync();
assert.strictEqual(b.prefs.theme, "rose", "older change must not overwrite a newer one");

const c = device([], { theme: "lime", icon: "vinyl", at: 0 });   // a brand-new device with no choices of its own
await c.sync();
assert.strictEqual(c.prefs.theme, "rose");
// a device that doesn't know about prefs (older app, Mac without the hook) must not break the others
const old = device([play(1700000200)], null); old.hook = null;
old.sync = () => SyncCore.run({ url: "http://relay", code: "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ23", api: old.api, state: old.state, fetcher });
await old.sync();
// artist-name fixes travel too: the newest set wins on every device
const withFixes = (d, rules) => {
  d.rules = rules;
  d.hook2 = { get: async () => d.rules, set: async (r) => { d.rules = r; } };
  d.sync = () => SyncCore.run({ url: "http://relay", code: "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ23", api: d.api, state: d.state, prefs: d.hook, credits: d.hook2, fetcher });
  return d;
};
const x = withFixes(device([play(1700000300)], { theme: "rose", icon: "bars", at: 200 }), { aliases: { THEME: "Trent Mason" }, tracks: [], at: 500 });
const y = withFixes(device([play(1700000400)], { theme: "rose", icon: "bars", at: 200 }), { aliases: {}, tracks: [], at: 0 });
await x.sync(); await y.sync(); await x.sync();
assert.deepStrictEqual(y.rules, { aliases: { THEME: "Trent Mason" }, tracks: [], at: 500 }, "Y should take X's fixes");
y.rules = { aliases: {}, tracks: [], at: 900 };   // Y removes them later
await y.sync(); await x.sync();
assert.deepStrictEqual(x.rules.aliases, {}, "X should take the newer (empty) set");
console.log("prefs sync ok");
