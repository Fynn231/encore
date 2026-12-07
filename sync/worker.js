// encore sync relay (Cloudflare Worker + D1).
//
// It only ever stores encrypted blobs. The encryption key is derived on your devices from your sync code and is
// never sent here; the server sees a random-looking space id, a hash of an access token, and ciphertext.
//
//   GET    /v1/<space>            -> { chunks: { "<name>": "<version>" } }
//   GET    /v1/<space>/<name>     -> ciphertext, with X-Version
//   PUT    /v1/<space>/<name>     -> store; send X-If-Version ("" for a new one) so two devices never overwrite blindly
//   DELETE /v1/<space>            -> remove everything in the space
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = [...ORIGINS, ...String(env.EXTRA_ORIGINS || "").split(",").filter(Boolean)];
    const cors = origin && allowed.includes(origin) ? {
      "Access-Control-Allow-Origin": origin, "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-If-Version",
      "Access-Control-Expose-Headers": "X-Version", "Access-Control-Max-Age": "86400",
    } : {};
    const reply = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body),
      { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors, ...extra } });
    if (request.method === "OPTIONS") return reply(204, null);
    if (origin && !allowed.includes(origin)) return reply(403, { error: "origin not allowed" });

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
