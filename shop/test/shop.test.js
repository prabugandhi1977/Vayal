import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { createShopRouter, hashPassword, checkPassword } from "../index.js";

async function boot(t, opts = {}) {
  const db = new PGlite();
  const pool = { query: (sql, params) => db.query(sql, params) };
  const app = express();
  app.use("/api/shop", await createShopRouter({ pool, adminKey: "owner-key", ...opts }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/shop`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, db };
}
const ASHA = { name: "Asha Raman", phone: "+91 98765 43210", email: "Asha@Example.com", password: "secret12" };

test("passwords are scrypt-hashed and checked", async () => {
  const h = await hashPassword("secret12");
  assert.match(h, /^scrypt\$/);
  assert.equal(await checkPassword("secret12", h), true);
  assert.equal(await checkPassword("wrong", h), false);
  assert.equal(await checkPassword("secret12", "junk"), false);
});

test("sign up, sign in on another device, save and load data, sign out", async (t) => {
  const { call, db } = await boot(t);
  assert.deepEqual((await call("GET", "/health")).body, { ok: true, storage: "postgres" });

  const up = await call("POST", "/signup", { ...ASHA, data: { profile: { name: "Asha", diet: "veg" }, orders: [], junk: 1 } });
  assert.equal(up.status, 201);
  assert.equal(up.body.user.phone, "9876543210");
  assert.equal(up.body.user.email, "asha@example.com");
  assert.equal(up.body.user.data.junk, undefined, "only known data keys are kept");
  const stored = (await db.query("SELECT pw FROM shop_users")).rows[0].pw;
  assert.ok(!stored.includes("secret12") && stored.startsWith("scrypt$"), "the password itself is never stored");

  assert.equal((await call("POST", "/signup", { ...ASHA, email: "other@example.com" })).status, 409, "same mobile twice");
  assert.equal((await call("POST", "/signup", { ...ASHA, phone: "9123456789" })).status, 409, "same email twice");
  assert.equal((await call("POST", "/signup", { ...ASHA, phone: "12345" })).status, 400);

  const order = { id: "VY1001", total: 420, items: [{ id: "tomato", qty: 2 }] };
  assert.equal((await call("PUT", "/me/data", { data: { orders: [order], points: 42 } }, up.body.token)).status, 200);

  // "another device": sign in with the mobile number
  assert.equal((await call("POST", "/login", { id: "9876543210", password: "nope" })).status, 401);
  const inB = await call("POST", "/login", { id: "98765 43210", password: "secret12" });
  assert.equal(inB.status, 200);
  assert.deepEqual(inB.body.user.data.orders, [order]);
  assert.equal(inB.body.user.data.points, 42);
  assert.equal(inB.body.user.data.profile.diet, "veg", "keys not sent in a save stay as they were");
  assert.equal((await call("POST", "/login", { id: "ASHA@example.com", password: "secret12" })).status, 200, "email works too");

  assert.equal((await call("GET", "/me", null, inB.body.token)).body.user.name, "Asha Raman");
  assert.equal((await call("GET", "/me")).status, 401);
  assert.equal((await call("GET", "/me", null, "made-up-token")).status, 401);
  await call("POST", "/logout", null, inB.body.token);
  assert.equal((await call("GET", "/me", null, inB.body.token)).status, 401, "signed-out token stops working");
  assert.equal((await call("GET", "/me", null, up.body.token)).status, 200, "the other device stays signed in");
});

test("owner customer list needs the owner key", async (t) => {
  const { call } = await boot(t);
  const up = await call("POST", "/signup", ASHA);
  await call("PUT", "/me/data", { data: { orders: [{ id: "VY1" }] } }, up.body.token);
  assert.equal((await call("GET", "/admin/customers")).status, 401);
  assert.equal((await call("GET", "/admin/customers", null, "wrong-key")).status, 401);
  assert.equal((await call("GET", "/admin/customers", null, up.body.token)).status, 401, "a customer token is not the owner key");
  const list = await call("GET", "/admin/customers", null, "owner-key");
  assert.equal(list.status, 200);
  assert.equal(list.body.customers[0].name, "Asha Raman");
  assert.deepEqual(list.body.customers[0].orders, [{ id: "VY1" }]);
  assert.equal(list.body.customers[0].pw, undefined);
});

test("too much data and too many sign-in attempts are refused", async (t) => {
  const { call } = await boot(t);
  const up = await call("POST", "/signup", ASHA);
  assert.equal((await call("PUT", "/me/data", { data: { orders: ["x".repeat(250 * 1024)] } }, up.body.token)).status, 413);
  let last;
  for (let i = 0; i < 11; i++) last = await call("POST", "/login", { id: "asha@example.com", password: "wrong" });
  assert.equal(last.status, 429);
});

test("without a database the router says so, and the page keeps accounts in the browser", async (t) => {
  for (const k of ["SHOP_DATABASE_URL", "ATTENDANCE_DATABASE_URL", "DATABASE_URL"]) delete process.env[k];
  const app = express();
  app.use("/api/shop", await createShopRouter());
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/shop/health`);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "no_database");
});

test("a customer can delete their account, with the password", async (t) => {
  const { call, db } = await boot(t);
  const a = await call("POST", "/signup", ASHA);
  const b = await call("POST", "/login", { id: "asha@example.com", password: "secret12" });
  assert.equal((await call("POST", "/me/delete", { password: "wrong" }, a.body.token)).status, 401);
  assert.equal((await call("POST", "/me/delete", { password: "secret12" })).status, 401, "needs to be signed in");
  assert.equal((await call("POST", "/me/delete", { password: "secret12" }, a.body.token)).status, 200);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM shop_users")).rows[0].n, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM shop_sessions")).rows[0].n, 0, "every device is signed out");
  assert.equal((await call("GET", "/me", null, b.body.token)).status, 401);
  assert.equal((await call("POST", "/login", { id: "asha@example.com", password: "secret12" })).status, 401);
  assert.equal((await call("POST", "/signup", ASHA)).status, 201, "the same email and mobile can sign up again");
});
