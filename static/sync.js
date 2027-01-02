"use strict";
/* encore · private device sync.
   Your plays are encrypted here, on your device, before they go anywhere. The relay only stores ciphertext, one blob
   per month of listening, and never sees the key. Works the same in the Mac version and the friends version, because
   it reads and writes through /api/backup and /api/import. */

const SyncCore = (() => {
  const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no I, O, 0, 1: easy to read aloud or retype
  const enc = new TextEncoder(), dec = new TextDecoder();
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

  function newCode() {   // 26 characters = 130 random bits
    return [...crypto.getRandomValues(new Uint8Array(26))].map((b) => B32[b % 32]).join("").replace(/(.{5})(?=.{2,})/g, "$1-");
  }
  function cleanCode(s) {
    const m = String(s || "").match(/#sync=([A-Za-z0-9-]+)/);
    const raw = (m ? m[1] : String(s || "")).toUpperCase().replace(/[^A-Z0-9]/g, "");
    return raw.length === 26 && [...raw].every((c) => B32.includes(c)) ? raw.replace(/(.{5})(?=.{2,})/g, "$1-") : null;
  }
  async function derive(code) {
    const base = await crypto.subtle.importKey("raw", enc.encode(code.replace(/-/g, "")), "HKDF", false, ["deriveBits"]);
    const bits = (info, n) => crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode("encore-sync-v1"), info: enc.encode(info) }, base, n);
    return { space: hex(await bits("space", 128)), token: hex(await bits("token", 256)),
      key: await crypto.subtle.importKey("raw", await bits("key", 256), "AES-GCM", false, ["encrypt", "decrypt"]) };
  }
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function seal(k, name, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(name) }, k.key, await pipe(enc.encode(JSON.stringify(obj)), new CompressionStream("deflate-raw")));
    const out = new Uint8Array(12 + body.byteLength); out.set(iv); out.set(new Uint8Array(body), 12);
    return out;
  }
  async function open(k, name, bytes) {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: enc.encode(name) }, k.key, bytes.slice(12));
    return JSON.parse(dec.decode(await pipe(new Uint8Array(plain), new DecompressionStream("deflate-raw"))));
  }

  /* What counts as "the same month of data": time, song, listening time, and whether details are known. Which feed a
     play came from is left out, so two devices that learned of one play differently don't keep re-uploading it. */
  const identity = (p) => [p[0], String(p[2]).toLowerCase(), String(p[3]).toLowerCase(), p[5], p[1] ? 1 : 0, p[4] ? 1 : 0, p[6] == null ? "" : p[6]].join("\t");
  const monthOf = (ts) => new Date(ts * 1000).toISOString().slice(0, 7);
  async function split(backup, prefs, credits) {   // prefs: {theme, icon, at} rides along in the "meta" chunk
    const months = new Map();
    for (const p of backup.plays) { const m = monthOf(p[0]); (months.get(m) || months.set(m, []).get(m)).push(p); }
    const out = new Map();
    for (const [m, plays] of months) out.set(m, { data: { plays }, rows: plays.map(identity).sort(), n: plays.length });
    const sessions = (backup.offline || []).map((s) => [s.start, s.end, s.ms].join("\t")).sort(), gone = [...(backup.offline_deleted || [])].sort();
    const pr = prefs && prefs.at ? { theme: prefs.theme, icon: prefs.icon, at: prefs.at } : null;
    const cr = credits && credits.at ? { aliases: credits.aliases || {}, tracks: credits.tracks || [], at: credits.at } : null;   // artist-name fixes travel with the sync
    if (sessions.length || gone.length || pr || cr) out.set("meta", { data: { offline: backup.offline || [], offline_deleted: backup.offline_deleted || [], ...(pr ? { prefs: pr } : {}), ...(cr ? { credits: cr } : {}) }, rows: [...sessions, ...gone.map((id) => "x" + id), ...(pr ? ["p" + JSON.stringify(pr)] : []), ...(cr ? ["c" + JSON.stringify(cr)] : [])], n: sessions.length + gone.length + (pr ? 1 : 0) + (cr ? 1 : 0) });
    for (const c of out.values()) c.hash = hex(await crypto.subtle.digest("SHA-256", enc.encode(c.rows.join("\n")))).slice(0, 24);
    return out;
  }

  /* One sync: take in anything other devices changed, then upload the months this device has that the relay doesn't.
     `state` remembers what was seen last time and is updated in place. */
  async function run({ url, code, api, state, prefs = null, credits = null, fetcher = (...a) => fetch(...a) }) {
    const k = await derive(code);
    const call = (path, opts = {}) => fetcher(`${url}/v1/${k.space}${path}`, { ...opts, headers: { Authorization: "Bearer " + k.token, ...(opts.headers || {}) } });
    const fail = async (r) => { const j = await r.json().catch(() => ({})); throw new Error(j.error ? "Sync: " + j.error : "Sync failed (" + r.status + ")"); };
    const result = { received: 0, sent: 0 };

    for (let attempt = 0; attempt < 3; attempt++) {
      const listing = await call("");
      if (!listing.ok) await fail(listing);
      const remote = (await listing.json()).chunks;
      const snap = async () => split(await api("/api/backup"), prefs && prefs.get(), credits && (await credits.get()));
      let local = await snap();

      // 1) download months that changed elsewhere (or that this device has lost rows from)
      const incoming = { encore_backup: 1, plays: [], offline: [], offline_deleted: [] }, got = [];
      for (const [name, version] of Object.entries(remote)) {
        const seen = state[name], have = local.get(name);
        if (seen && seen.version === version && have && have.n >= seen.n) continue;
        const r = await call("/" + name);
        if (r.status === 404) continue;
        if (!r.ok) await fail(r);
        let data;
        try { data = await open(k, name, new Uint8Array(await r.arrayBuffer())); }
        catch { throw new Error("Couldn't unlock the synced data. Check that the sync code matches on every device."); }
        incoming.plays.push(...(data.plays || []));
        incoming.offline.push(...(data.offline || []));
        incoming.offline_deleted.push(...(data.offline_deleted || []));
        if (data.prefs && (!incoming.prefs || data.prefs.at > incoming.prefs.at)) incoming.prefs = data.prefs;
        if (data.credits && (!incoming.credits || data.credits.at > incoming.credits.at)) incoming.credits = data.credits;
        got.push([name, r.headers.get("X-Version") || version]);
      }
      if (got.length) {
        const r = await api("/api/import?name=encore-sync.json", { method: "POST", body: new File([JSON.stringify(incoming)], "encore-sync.json") });
        result.received += (r.added || 0) + (r.merged || 0);
        if (prefs && incoming.prefs && incoming.prefs.at > (prefs.get().at || 0)) { await prefs.set(incoming.prefs); result.prefs = true; }
        if (credits && incoming.credits && incoming.credits.at > ((await credits.get()).at || 0)) { await credits.set(incoming.credits); result.credits = true; }
        local = await snap();
        for (const [name, version] of got) state[name] = { version, n: local.has(name) ? local.get(name).n : 0, hash: state[name] && state[name].hash };
      }

      // 2) upload what the relay is missing
      let clash = false;
      for (const [name, chunk] of local) {
        const seen = state[name], version = remote[name];
        if (version && seen && seen.hash === chunk.hash && seen.version === version) continue;
        if (got.some(([g]) => g === name)) {   // just downloaded: only upload if this device knows more than the copy there
          const theirs = (await split(incoming, incoming.prefs, incoming.credits)).get(name);
          if (theirs && theirs.hash === chunk.hash) { state[name] = { version: state[name].version, n: chunk.n, hash: chunk.hash }; continue; }
        }
        const r = await call("/" + name, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "X-If-Version": version || "" }, body: await seal(k, name, chunk.data) });
        if (r.status === 412) { clash = true; delete state[name]; continue; }   // another device got there first: go round again
        if (!r.ok) await fail(r);
        state[name] = { version: (await r.json()).version, n: chunk.n, hash: chunk.hash };
        result.sent++;
      }
      if (!clash) return result;
    }
    return result;
  }

  async function forget({ url, code, fetcher = (...a) => fetch(...a) }) {
    const k = await derive(code);
    const r = await fetcher(`${url}/v1/${k.space}`, { method: "DELETE", headers: { Authorization: "Bearer " + k.token } });
    if (!r.ok) throw new Error("Couldn't delete the synced copy (" + r.status + ")");
  }

  return { newCode, cleanCode, derive, run, forget, split };
})();

/* ── the app side ── */
if (typeof document !== "undefined") (() => {
  const URL_ = ((window.ENCORE_CONFIG || {}).syncUrl || "").replace(/\/$/, "");
  if (!URL_) return;   // sync isn't set up for this copy of encore
  const PUBLIC = (window.ENCORE_CONFIG || {}).publicUrl || location.origin + location.pathname;
  const saved = () => JSON.parse(localStorage.getItem("encoreSync") || "null");
  const save = (s) => (s ? localStorage.setItem("encoreSync", JSON.stringify(s)) : localStorage.removeItem("encoreSync"));
  let running = null, lastError = null, timer = null, background = false;
  // on the Mac version, hand the code to the local server so it keeps syncing with this page closed
  async function tellMac(code) {
    if (S.status && S.status.local) return;
    try {
      await api("/api/devsync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      background = !!code && (await api("/api/devsync")).background;
    } catch {}
  }

  // theme + app icon travel with the sync; on the Mac version they live on the local server so the background sync can carry them too
  const PREFS = {
    get: () => EncoreTheme.prefs(),
    set: (p) => { EncoreTheme.applyPrefs(p); if (S.status && !S.status.local) api("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }).catch(() => {}); },
  };
  // the artist-name fixes travel too, so a renamed artist counts as one on every device
  const CREDITS = {
    get: async () => (await api("/api/credits/rules")).rules || { at: 0 },
    set: (rules) => api("/api/credits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "replace", rules }) }),
  };
  async function syncNow({ quiet = true } = {}) {
    const s = saved();
    if (!s || running || !S.status || S.status.demo && !S.status.local) return running;
    running = (async () => {
      try {
        const r = await SyncCore.run({ url: URL_, code: s.code, api, state: s.state, prefs: PREFS, credits: CREDITS });
        s.at = Math.floor(Date.now() / 1000); lastError = null;
        if (saved() && saved().code === s.code) save(s);   // not if sync was turned off meanwhile
        if (r.received || r.credits) { await pollStatus(); await loadAll(); }
        if (!quiet) toast(r.received ? `Synced. ${fmt(r.received)} plays came in from your other devices.` : r.sent ? "Synced. Your other devices can pick this up now." : "Everything is already in sync.");
      } catch (e) {
        lastError = navigator.onLine === false ? "You're offline." : e.message === "Failed to fetch" || e.message === "Load failed" ? "Couldn't reach the sync service." : e.message;
        if (!quiet) toast(lastError, 7000);
      } finally { running = null; paintMenu(); }
    })();
    return running;
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => syncNow(), 4000); };
  document.addEventListener("encore:theme", () => { if (saved()) soon(); });   // a theme/icon change goes out with the next sync
  document.addEventListener("encore:icon", () => { if (saved()) soon(); });

  function paintMenu() {
    const b = $("#menu [data-act=devsync]"), s = saved();
    if (!b) return;
    b.hidden = false;
    b.textContent = !s ? "Sync my devices…" : lastError ? "Device sync: problem…" : `Device sync: on${s.at ? " · " + ago(s.at) : ""}…`;
  }

  function dialog(html) {
    let el = $("#syncDlg");
    if (!el) { el = document.createElement("div"); el.id = "syncDlg"; el.className = "palette"; document.body.appendChild(el); el.addEventListener("click", (e) => { if (e.target === el) el.hidden = true; }); }
    el.innerHTML = `<div class="palette-box sync-box">${html}</div>`;
    el.hidden = false;
    return el;
  }
  const close = () => { const el = $("#syncDlg"); if (el) el.hidden = true; };

  function start(code) {
    save({ code, state: {} });
    tellMac(code);
    close();
    toast("Sync is on. Syncing your listening…", 20000);
    syncNow({ quiet: false }).then(() => { if (S.status && S.status.counts.plays && $("#setup")) $("#setup").hidden = true; });
  }

  function showCode(code) {
    const link = PUBLIC + "#sync=" + code;
    const el = dialog(`<h2>Your sync code</h2><p class="sub">On your other device, open encore → menu → <b>Sync my devices</b> and paste this. Keep it private: anyone with it can read your listening history.</p>
      <div class="sync-code">${esc(code)}</div>
      <div class="off-btns"><button class="btn primary" data-s="copy">Copy code</button>${navigator.share ? `<button class="btn" data-s="share">Send to my other device…</button>` : ""}<button class="btn" data-s="close">Done</button></div>`);
    el.querySelector("[data-s=copy]").onclick = async () => { await navigator.clipboard.writeText(code); toast("Code copied."); };
    const sh = el.querySelector("[data-s=share]");
    if (sh) sh.onclick = () => navigator.share({ title: "My encore sync code", text: code }).catch(() => {});
    el.querySelector("[data-s=close]").onclick = close;
  }

  function openSync() {
    const s = saved();
    if (!s) {
      const el = dialog(`<h2>Sync your devices</h2><p class="sub">Keeps your phone, laptop and Mac showing the same history. Everything is encrypted on your device first, so the sync service can't read it. No account needed.</p>
        <div class="off-btns"><button class="btn primary" data-s="new">This is my first device</button></div>
        <p class="sub" style="margin-top:18px">Already syncing on another device? Paste its code:</p>
        <div class="field"><input id="syncPaste" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX"><button class="btn" data-s="join">Join</button></div>
        <div class="err" id="syncErr"></div>`);
      el.querySelector("[data-s=new]").onclick = () => { const code = SyncCore.newCode(); start(code); showCode(code); };
      el.querySelector("[data-s=join]").onclick = () => { const code = SyncCore.cleanCode($("#syncPaste").value); if (!code) return ($("#syncErr").textContent = "That doesn't look like a sync code. It's 26 letters and numbers."); start(code); };
      return;
    }
    const el = dialog(`<h2>Device sync is on</h2><p class="sub">${lastError ? `<span style="color:var(--bad)">${esc(lastError)}</span>` : s.at ? `Last synced ${esc(ago(s.at))}.` : "Not synced yet."} ${background ? "Your Mac also syncs every 10 minutes with this page closed. " : ""}Spotify logins aren't shared; connect Spotify on each device you want it on.</p>
      <div class="off-btns"><button class="btn primary" data-s="now">Sync now</button><button class="btn" data-s="code">Show my code</button></div>
      <div class="off-btns" style="margin-top:18px"><button class="btn" data-s="off">Turn off on this device</button><button class="btn" data-s="erase">Delete the synced copy</button></div>`);
    el.querySelector("[data-s=now]").onclick = () => { close(); syncNow({ quiet: false }); };
    el.querySelector("[data-s=code]").onclick = () => showCode(s.code);
    el.querySelector("[data-s=off]").onclick = () => { if (!confirm("Stop syncing on this device? Your data stays here.")) return; save(null); tellMac(null); close(); paintMenu(); };
    el.querySelector("[data-s=erase]").onclick = async () => {
      if (!confirm("Delete the encrypted copy from the sync service? Every device keeps its own data, but they stop sharing it. This can't be undone.")) return;
      try { await tellMac(null); await SyncCore.forget({ url: URL_, code: s.code }); save(null); close(); paintMenu(); toast("Synced copy deleted."); }
      catch (e) { toast(e.message, 6000); }
    };
  }

  function fromLink() {
    if (!location.hash.startsWith("#sync=")) return;
    const code = SyncCore.cleanCode(location.hash);
    history.replaceState(null, "", location.pathname);
    if (!code || (saved() && saved().code === code)) return;
    // never join from a link without asking: joining someone else's code would send them your listening history
    if (confirm("Join device sync with this code?\n\nOnly do this with a code from YOUR OWN device. Whoever else has it can read your listening history.")) start(code);
  }

  addEventListener("encore:changed", soon);
  addEventListener("encore:wiped", () => save(null));
  document.addEventListener("visibilitychange", () => { const s = saved(); if (s && document.visibilityState === "visible" && (!s.at || Date.now() / 1000 - s.at > 60)) syncNow(); });
  addEventListener("online", soon);
  setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 10 * 60000);
  window.openDeviceSync = openSync;
  // start once the app knows which version it is and has its status
  const wait = setInterval(() => { if (S.status) { clearInterval(wait); paintMenu(); fromLink(); if (saved()) tellMac(saved().code); syncNow(); } }, 300);
  addEventListener("hashchange", fromLink);
})();

if (typeof module !== "undefined") module.exports = SyncCore;
