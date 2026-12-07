// Run the sync relay on this computer, for testing: node sync/local-relay.mjs [port] [extra,origins]
// Uses Node's built-in SQLite as a stand-in for Cloudflare D1.
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import worker from "./worker.js";

export function makeDB() {
  const sql = new DatabaseSync(":memory:");
  return {
    prepare(text) {
      let args = [];
      const fix = (v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v);
      const q = {
        bind(...a) { args = a.map(fix); return q; },
        async first() { return sql.prepare(text).get(...args) || null; },
        async all() { return { results: sql.prepare(text).all(...args) }; },
        async run() { return { meta: { changes: sql.prepare(text).run(...args).changes } }; },
      };
      return q;
    },
  };
}

export function serve(port, env) {
  return new Promise((ok) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await worker.fetch(new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: req.headers, body }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    server.listen(port, "127.0.0.1", () => ok(server));
  });
}

if (process.argv[1] && process.argv[1].endsWith("local-relay.mjs")) {
  const port = +(process.argv[2] || 8790);
  await serve(port, { DB: makeDB(), EXTRA_ORIGINS: process.argv[3] || "" });
  console.log("relay on http://127.0.0.1:" + port);
}
