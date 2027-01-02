// One background sync for the Mac version, run by server.py every few minutes so your other devices stay current
// even when the dashboard is closed. Needs Node 20 or newer. Reads the sync code from data/config.json.
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const SyncCore = require(path.join(ROOT, "static", "sync.js"));
const BASE = "http://127.0.0.1:" + (process.env.ENCORE_PORT || "8888");
const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
const STATE = path.join(ROOT, "data", "sync-state.json");

async function api(p, opts) {
  const r = await fetch(BASE + p, opts && { method: opts.method, body: opts.body });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

(async () => {
  const code = (readJSON(path.join(ROOT, "data", "config.json"), {}) || {}).sync_code;
  const m = fs.readFileSync(path.join(ROOT, "static", "config.js"), "utf8").match(/syncUrl: "([^"]+)"/);
  if (!code || !m) return console.log(JSON.stringify({ skipped: true }));
  const url = process.env.ENCORE_SYNC_URL || m[1];
  const saved = readJSON(STATE, {});
  const space = (await SyncCore.derive(code)).space;
  const state = saved.space === space ? saved.state : {};   // a new code starts from scratch
  // theme and app icon live on the server for the Mac version, so this background run can carry them
  let cur = (await api("/api/prefs")).prefs || { at: 0 };
  const prefs = { get: () => cur, set: async (p) => { cur = p; await api("/api/prefs", { method: "POST", body: JSON.stringify(p) }); } };
  const credits = { get: async () => (await api("/api/credits/rules")).rules || { at: 0 },
    set: (rules) => api("/api/credits", { method: "POST", body: JSON.stringify({ op: "replace", rules }) }) };
  const result = await SyncCore.run({ url, code, api, state, prefs, credits });
  fs.writeFileSync(STATE, JSON.stringify({ space, state }), { mode: 0o600 });
  console.log(JSON.stringify(result));
})().catch((e) => { console.log(JSON.stringify({ error: e.message === "fetch failed" ? "Couldn't reach the sync service." : e.message })); process.exit(1); });
