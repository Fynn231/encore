// encore sync relay (Cloudflare Worker + D1).
//
// It only ever stores encrypted blobs. The encryption key is derived on your devices from your sync code and is
// never sent here; the server sees a random-looking space id, a hash of an access token, and ciphertext.
//
//   GET    /v1/<space>            -> { chunks: { "<name>": "<version>" } }
//   GET    /v1/<space>/<name>     -> ciphertext, with X-Version
//   PUT    /v1/<space>/<name>     -> store; send X-If-Version ("" for a new one) so two devices never overwrite blindly
//   DELETE /v1/<space>            -> remove everything in the space
//
// Live duels (no personal data; a room holds two decks and the moves played, and is deleted after 3 hours):
//   POST /duel                    {p}                 -> { room, secret }   host opens a room
//   POST /duel/<room>/join        {p}                 -> { secret }         the friend takes the second seat
//   POST /duel/<room>/move        {secret, round, card, spell} -> { ok }
//   GET  /duel/<room>             (Authorization: Bearer <secret>) -> { a, b, ma, mb, seen, now, side }
// All requests need  Authorization: Bearer <token>.

const MAX_CHUNK = 1_500_000;          // one month of heavy listening is about 150 KB
const MAX_SPACE = 60_000_000;
const DEFAULT_MAX_SPACES = 25;        // this relay is for you and your friends, not the whole internet
const ORIGINS = ["https://encore.fynn231.workers.dev", "https://fynn231.github.io", "http://127.0.0.1:8888", "http://localhost:8888"];

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (data) => hex(await crypto.subtle.digest("SHA-256", data));

let ready = null;
const init = (db) => (ready ||= (async () => {
  await db.prepare("CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY, token TEXT NOT NULL, created INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS chunks(space TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, PRIMARY KEY(space, name))").run();
})().catch((e) => { ready = null; throw e; }));


// ── live duels ──
const DUEL_TTL = 3 * 3600_000, DUEL_MAX_ROOMS = 300, DUEL_BODY = 4096;
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
let duelReady = null;
const duelInit = (db) => (duelReady ||= db.prepare("CREATE TABLE IF NOT EXISTS duels(id TEXT PRIMARY KEY, pa TEXT NOT NULL, pb TEXT, sa TEXT NOT NULL, sb TEXT, ma TEXT NOT NULL DEFAULT '{}', mb TEXT NOT NULL DEFAULT '{}', seen_a INTEGER NOT NULL DEFAULT 0, seen_b INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)").run()
  .catch((e) => { duelReady = null; throw e; }));
const sameSecret = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && a.length > 0 && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

async function duel(request, env, m, reply) {
  const [, room, action] = m, db = env.DB; await duelInit(db);
  const bodyOf = async () => {
    const raw = await request.text(); if (raw.length > DUEL_BODY) return null;
    try { const o = JSON.parse(raw || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; }
  };
  const player = (o) => { const t = o && JSON.stringify(o.p); return t && t.length <= 3500 && o.p && typeof o.p === "object" ? t : null; };
  const now = Date.now();
  if (request.method === "POST" && !room) {
    const o = await bodyOf(), p = player(o); if (!p) return reply(400, { error: "bad deck" });
    await db.prepare("DELETE FROM duels WHERE created < ?").bind(now - DUEL_TTL).run();
    if ((await db.prepare("SELECT COUNT(*) AS n FROM duels").first()).n >= DUEL_MAX_ROOMS) return reply(507, { error: "too many duels right now" });
    const id = rand(16), secret = rand(16);
    await db.prepare("INSERT INTO duels(id, pa, sa, seen_a, created) VALUES(?, ?, ?, ?, ?)").bind(id, p, secret, now, now).run();
    return reply(200, { room: id, secret });
  }
  const row = await db.prepare("SELECT * FROM duels WHERE id = ?").bind(room).first();
  if (!row || row.created < now - DUEL_TTL) return reply(404, { error: "that duel has ended" });
  if (request.method === "POST" && action === "join") {
    const o = await bodyOf(), p = player(o); if (!p) return reply(400, { error: "bad deck" });
    const secret = rand(16);
    const res = await db.prepare("UPDATE duels SET pb = ?, sb = ?, seen_b = ? WHERE id = ? AND pb IS NULL").bind(p, secret, now, room).run();
    if (!res.meta.changes) return reply(409, { error: "this duel already has two players" });
    return reply(200, { secret });
  }
  const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const side = sameSecret(bearer, row.sa) ? "a" : sameSecret(bearer, row.sb) ? "b" : null;
  if (request.method === "GET" && !action) {
    if (side) await db.prepare(`UPDATE duels SET seen_${side} = ? WHERE id = ?`).bind(now, room).run();
    return reply(200, { a: JSON.parse(row.pa), b: row.pb ? JSON.parse(row.pb) : null, ma: JSON.parse(row.ma), mb: JSON.parse(row.mb), seen: { a: row.seen_a, b: row.seen_b }, now, side });
  }
  if (request.method === "POST" && action === "move") {
    const o = await bodyOf(); if (!o) return reply(400, { error: "bad move" });
    const s2 = sameSecret(o.secret, row.sa) ? "a" : sameSecret(o.secret, row.sb) ? "b" : null; if (!s2) return reply(403, { error: "not in this duel" });
    const round = Number.isInteger(o.round) && o.round >= 0 && o.round < 5 ? o.round : -1, card = Number.isInteger(o.card) && o.card >= 0 && o.card < 5 ? o.card : -1;
    const spell = o.spell == null ? null : typeof o.spell === "string" && /^[a-z]{1,16}$/.test(o.spell) ? o.spell : undefined;
    if (round < 0 || card < 0 || spell === undefined) return reply(400, { error: "bad move" });
    const mine = JSON.parse(row["m" + s2]), used = Object.entries(mine).some(([k, mv]) => k !== String(round) && mv.card === card);
    if (mine[round]) return reply(200, { ok: true, kept: mine[round] });   // a retry after a dropped reply changes nothing
    if (used) return reply(400, { error: "that card is already played" });
    mine[round] = { card, spell };
    await db.prepare(`UPDATE duels SET m${s2} = ?, seen_${s2} = ? WHERE id = ?`).bind(JSON.stringify(mine), now, room).run();
    return reply(200, { ok: true });
  }
  return reply(405, { error: "method not allowed" });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = [...ORIGINS, ...String(env.EXTRA_ORIGINS || "").split(",").filter(Boolean)];
    const cors = origin && allowed.includes(origin) ? {
      "Access-Control-Allow-Origin": origin, "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-If-Version",
      "Access-Control-Expose-Headers": "X-Version", "Access-Control-Max-Age": "86400",
    } : {};
    const reply = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body),
      { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors, ...extra } });
    if (request.method === "OPTIONS") return reply(204, null);
    if (origin && !allowed.includes(origin)) return reply(403, { error: "origin not allowed" });

    const dm = new URL(request.url).pathname.match(/^\/duel(?:\/([0-9a-f]{32})(?:\/(join|move))?)?$/);
    if (dm) return duel(request, env, dm, reply);
    const m = new URL(request.url).pathname.match(/^\/v1\/([0-9a-f]{32})(?:\/(meta|\d{4}-\d{2}))?$/);
    if (!m) return reply(404, { error: "not found" });
    const [, space, name] = m;
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!/^[0-9a-f]{64}$/.test(token)) return reply(401, { error: "missing token" });
    const tokenHash = await sha(new TextEncoder().encode(token));
    const db = env.DB;
    await init(db);
    const owner = await db.prepare("SELECT token FROM spaces WHERE id = ?").bind(space).first();
    if (owner && owner.token !== tokenHash) return reply(403, { error: "wrong token" });

    if (request.method === "GET" && !name) {
      const { results } = await db.prepare("SELECT name, version FROM chunks WHERE space = ?").bind(space).all();
      return reply(200, { chunks: Object.fromEntries(results.map((r) => [r.name, r.version])) });
    }
    if (request.method === "GET") {
      const row = owner && await db.prepare("SELECT version, data FROM chunks WHERE space = ? AND name = ?").bind(space, name).first();
      if (!row) return reply(404, { error: "not found" });
      return new Response(new Uint8Array(row.data), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Version": row.version, ...cors } });
    }
    if (request.method === "PUT" && name) {
      if (+(request.headers.get("Content-Length") || 0) > MAX_CHUNK) return reply(413, { error: "too large" });
      const data = await request.arrayBuffer();
      if (!data.byteLength || data.byteLength > MAX_CHUNK) return reply(413, { error: "too large" });
      if (!owner) {
        const n = (await db.prepare("SELECT COUNT(*) AS n FROM spaces").first()).n;
        if (n >= +(env.MAX_SPACES || DEFAULT_MAX_SPACES)) return reply(507, { error: "this relay is full" });
        await db.prepare("INSERT INTO spaces(id, token, created) VALUES(?, ?, ?) ON CONFLICT(id) DO NOTHING").bind(space, tokenHash, Date.now()).run();
        const now = await db.prepare("SELECT token FROM spaces WHERE id = ?").bind(space).first();
        if (now.token !== tokenHash) return reply(403, { error: "wrong token" });
      }
      const used = (await db.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM chunks WHERE space = ? AND name != ?").bind(space, name).first()).n;
      if (used + data.byteLength > MAX_SPACE) return reply(507, { error: "this sync space is full" });
      const version = (await sha(data)).slice(0, 24), expect = request.headers.get("X-If-Version") || "";
      const res = expect
        ? await db.prepare("UPDATE chunks SET version = ?, data = ?, size = ? WHERE space = ? AND name = ? AND version = ?").bind(version, data, data.byteLength, space, name, expect).run()
        : await db.prepare("INSERT INTO chunks(space, name, version, data, size) VALUES(?, ?, ?, ?, ?) ON CONFLICT(space, name) DO NOTHING").bind(space, name, version, data, data.byteLength).run();
      if (!res.meta.changes) return reply(412, { error: "changed elsewhere" });
      return reply(200, { version });
    }
    if (request.method === "DELETE" && !name) {
      if (owner) {
        await db.prepare("DELETE FROM chunks WHERE space = ?").bind(space).run();
        await db.prepare("DELETE FROM spaces WHERE id = ?").bind(space).run();
      }
      return reply(200, { ok: true });
    }
    return reply(405, { error: "method not allowed" });
  },
};
