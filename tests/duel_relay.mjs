// Live duel rooms on the relay: seats, secrets, moves and the limits.
import { makeDB, serve } from "../sync/local-relay.mjs";
import assert from "node:assert/strict";
const port = 8791, base = `http://127.0.0.1:${port}`, server = await serve(port, { DB: makeDB(), EXTRA_ORIGINS: "" });
const call = async (path, method = "GET", body, secret) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(secret ? { Authorization: "Bearer " + secret } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
try {
  const deck = { v: 1, n: "Host", c: [[1], [2], [3], [4], [5]], s: [] };
  assert.equal((await call("/duel", "POST", { p: "nope" })).status, 400);
  assert.equal((await call("/duel", "POST", { p: { big: "x".repeat(5000) } })).status, 400);
  const made = await call("/duel", "POST", { p: deck }); assert.equal(made.status, 200);
  const { room, secret: sa } = made.body; assert.match(room, /^[0-9a-f]{32}$/);
  let g = await call(`/duel/${room}`, "GET", undefined, sa); assert.equal(g.body.side, "a"); assert.equal(g.body.b, null);
  assert.equal((await call(`/duel/${room}`)).body.side, null, "a reader without a secret has no seat");
  const joined = await call(`/duel/${room}/join`, "POST", { p: { ...deck, n: "Guest" } }); assert.equal(joined.status, 200);
  const sb = joined.body.secret; assert.notEqual(sa, sb);
  assert.equal((await call(`/duel/${room}/join`, "POST", { p: deck })).status, 409, "only two seats");
  g = await call(`/duel/${room}`, "GET", undefined, sb); assert.equal(g.body.side, "b"); assert.equal(g.body.b.n, "Guest");
  assert.ok(!JSON.stringify(g.body).includes(sa) && !JSON.stringify(g.body).includes(sb), "secrets are never sent back");
  // moves
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: "0".repeat(32), round: 0, card: 0 })).status, 403);
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sa, round: 5, card: 0 })).status, 400);
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sa, round: 0, card: 9 })).status, 400);
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sa, round: 0, card: 0, spell: "<b>" })).status, 400);
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sa, round: 0, card: 2, spell: "night" })).status, 200);
  const again = await call(`/duel/${room}/move`, "POST", { secret: sa, round: 0, card: 4 });
  assert.equal(again.status, 200); assert.equal(again.body.kept.card, 2, "a replayed round keeps the first move");
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sa, round: 1, card: 2 })).status, 400, "a card can be played once");
  assert.equal((await call(`/duel/${room}/move`, "POST", { secret: sb, round: 0, card: 2 })).status, 200, "the other seat has its own cards");
  g = await call(`/duel/${room}`, "GET", undefined, sa); assert.deepEqual(g.body.ma, { 0: { card: 2, spell: "night" } }); assert.deepEqual(g.body.mb, { 0: { card: 2, spell: null } });
  assert.equal((await call(`/duel/${"f".repeat(32)}`)).status, 404);
  assert.equal((await call(`/duel/${room}`, "DELETE")).status, 405);
  console.log("duel relay ok");
} finally { server.close(); }
