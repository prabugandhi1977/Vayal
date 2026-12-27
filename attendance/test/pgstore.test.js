import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { PgStore } from "../pg-store.js";

// PGlite is real Postgres (WebAssembly); this checks the SQL and the "survives a restart" behaviour.
test("Postgres store: data, photos and the signing secret survive a restart", async () => {
  const db = new PGlite();
  const pool = { query: (sql, params) => db.query(sql, params) }; // the store only needs pool.query
  const a = await new PgStore(null, pool).init();
  a.data.employees.push({ id: "e1", code: "E1", name: "Asha" });
  await a.save();
  await a.savePhoto("p1", Buffer.from([0xff, 0xd8, 1, 2, 3]));
  const secret = await a.persistentSecret();

  const b = await new PgStore(null, pool).init(); // "restart": a fresh store on the same database
  assert.equal(b.data.employees[0].name, "Asha");
  assert.deepEqual([...(await b.readPhoto("p1"))], [0xff, 0xd8, 1, 2, 3]);
  assert.equal(await b.persistentSecret(), secret);
  assert.equal(await b.readPhoto("../etc"), null);
  assert.equal(await b.readPhoto("missing"), null);

  b.data.employees.push({ id: "e2", code: "E2", name: "Ravi" });
  await b.save();
  assert.equal((await new PgStore(null, pool).init()).data.employees.length, 2); // later save replaces, not duplicates
});

test("Postgres address: pasted quotes / psql snippet are accepted, junk is rejected clearly", () => {
  for (const ok of ["postgres://u:p@h/db?sslmode=require", "'postgresql://u:p@h/db'", "psql 'postgresql://u:p@h/db?sslmode=require'", "  postgres://u:p@h/db\n"])
    assert.doesNotThrow(() => new PgStore(ok), ok);
  for (const bad of ["", "not-a-url", "mysql://u:p@h/db", undefined])
    assert.throws(() => new PgStore(bad), (e) => e.code === "ERR_INVALID_URL", String(bad));
});

// Netlify Functions run several copies of the app at once. Each copy has its own PgStore, so every request
// must see what the other copies saved, including sign-in and liveness challenges the routes keep in the data set.
test("Postgres store: two copies of the app on one database stay in step", async (t) => {
  const { default: express } = await import("express");
  const { createAttendanceRouter } = await import("../index.js");
  const db = new PGlite();
  const pool = { query: (sql, params) => db.query(sql, params) };
  const boot = async () => {
    const app = express();
    app.use("/a", await createAttendanceRouter({ store: await new PgStore(null, pool).init(), adminKey: "hr-secret" }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/a`;
    return async (method, url, body, token) => {
      const res = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  };
  const A = await boot(), B = await boot();
  const OFFICE = { name: "HQ", lat: 13.0827, lng: 80.2707, radiusM: 150 };
  const face = Array.from({ length: 128 }, () => (Math.random() - 0.5) * 0.3), near = () => face.map((x) => x + (Math.random() - 0.5) * 0.002);

  const hr = (await A("POST", "/auth/admin", { key: "hr-secret" })).body.token;
  assert.equal((await A("POST", "/hr/offices", OFFICE, hr)).status, 201);
  const { pin } = (await A("POST", "/hr/employees", { code: "E1", name: "Asha" }, hr)).body;
  assert.deepEqual((await B("GET", "/hr/employees", null, hr)).body.employees.map((e) => e.code), ["E1"], "B sees A's new employee");

  const token = (await B("POST", "/auth/login", { code: "E1", pin })).body.token;
  assert.equal((await A("POST", "/me/consent", { agree: true }, token)).status, 200);
  assert.equal((await B("POST", "/me/face", { descriptors: [face, near(), near()] }, token)).status, 200);

  const ch = (await A("GET", "/challenge", null, token)).body; // A creates the challenge but does not save it itself
  const punch = await B("POST", "/punch", { action: "in", mode: "office", challengeId: ch.id, liveness: { kind: ch.kind, passed: true },
    descriptor: near(), position: { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 20, ts: Date.now() } }, token);
  assert.equal(punch.status, 200, JSON.stringify(punch.body));
  const live = (await A("GET", "/hr/live", null, hr)).body.employees.find((e) => e.code === "E1");
  assert.equal(live.state, "office", "A sees the check-in made through B");
  assert.equal((await B("POST", "/punch", { action: "in", challengeId: ch.id }, token)).status, 400, "a used challenge cannot be reused on another copy");
});
