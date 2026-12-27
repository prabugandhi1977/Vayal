// Vayal customer accounts on the server: sign up, sign in, and each customer's saved shop data
// (profile, orders, subscriptions, meal plan, points, wallet, farm visits), kept in Postgres.
// Mounted at /api/shop by server.js (Render, local) and by netlify/functions/shop.mts (Netlify).
// Without a database the router answers 503 and the page keeps accounts in the browser, as before.
import crypto from "node:crypto";
import { promisify } from "node:util";
import express from "express";
import pg from "pg";

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 60;
const MAX_DATA = 200 * 1024; // one customer's saved data, as JSON
const DATA_KEYS = ["profile", "orders", "subs", "plan", "points", "wallet", "visits"];

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (code, message) => new HttpError(400, code, message);

/* ---------- passwords and tokens ---------- */
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}
export async function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const key = await scrypt(pw, Buffer.from(salt, "base64url"), 32);
  const want = Buffer.from(hash, "base64url");
  return want.length === key.length && crypto.timingSafeEqual(key, want);
}
const tokenHash = (t) => crypto.createHash("sha256").update(t).digest("hex");

/* ---------- input checks (same rules as the sign-up form) ---------- */
const digits = (v) => String(v || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
function readSignup(b) {
  const name = String(b?.name || "").trim().slice(0, 60), phone = digits(b?.phone), email = String(b?.email || "").trim().toLowerCase().slice(0, 80);
  const password = String(b?.password || "");
  if (name.length < 2) throw bad("bad_name", "Enter your name.");
  if (!/^[6-9]\d{9}$/.test(phone)) throw bad("bad_phone", "Enter a 10-digit Indian mobile number.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("bad_email", "Enter a valid email.");
  if (password.length < 6 || password.length > 128) throw bad("bad_password", "Password needs at least 6 characters.");
  return { name, phone, email, password };
}
function readData(raw) {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw bad("bad_data", "Saved data must be an object.");
  const out = {};
  for (const k of DATA_KEYS) if (k in raw) out[k] = raw[k];
  if (JSON.stringify(out).length > MAX_DATA) throw new HttpError(413, "too_large", "Saved data is too large.");
  return out;
}
const publicUser = (r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, created: Number(r.created), data: r.data || {} });

/* ---------- simple in-memory rate limit for sign-in ---------- */
function makeLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (hits.size > 5000) hits.clear();
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(now); hits.set(key, list); return true;
  };
}

/** Creates the tables if needed. pool: a pg.Pool or anything with query(sql, params). */
export async function initShopDb(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS shop_users (
    id text PRIMARY KEY, name text NOT NULL, phone text NOT NULL, email text NOT NULL, pw text NOT NULL,
    created bigint NOT NULL, updated bigint NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb)`);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS shop_users_phone ON shop_users (phone)");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS shop_users_email ON shop_users (email)");
  await pool.query("CREATE TABLE IF NOT EXISTS shop_sessions (token text PRIMARY KEY, user_id text NOT NULL, expires bigint NOT NULL)");
  await pool.query("CREATE INDEX IF NOT EXISTS shop_sessions_user ON shop_sessions (user_id)");
}

/**
 * @param {object} [o]
 * @param {object} [o.pool]      database pool (default: from SHOP_DATABASE_URL, ATTENDANCE_DATABASE_URL or DATABASE_URL)
 * @param {string} [o.adminKey]  key for the owner's customer list (default SHOP_ADMIN_KEY); empty turns that list off
 */
export async function createShopRouter(o = {}) {
  const router = express.Router();
  router.use((_req, res, next) => { res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); next(); });

  let pool = o.pool;
  const url = process.env.SHOP_DATABASE_URL || process.env.ATTENDANCE_DATABASE_URL || process.env.DATABASE_URL;
  if (!pool && url) {
    const m = /postgres(?:ql)?:\/\/[^\s'"]+/.exec(url); // forgiving about pasted quotes or a "psql '...'" snippet
    if (m) pool = new pg.Pool({ connectionString: m[0], max: 3, connectionTimeoutMillis: 15000, idleTimeoutMillis: 30000 });
  }
  if (!pool) {
    router.get("/health", (_req, res) => res.status(503).json({ ok: false, code: "no_database" }));
    router.use((_req, res) => res.status(503).json({ code: "no_database", error: "Accounts are kept in the browser on this site." }));
    return router;
  }
  await initShopDb(pool);
  const adminKey = o.adminKey ?? process.env.SHOP_ADMIN_KEY ?? "";
  const loginLimit = makeLimiter(10, 10 * 60e3), signupLimit = makeLimiter(20, 60 * 60e3);
  const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

  async function newSession(userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query("DELETE FROM shop_sessions WHERE expires < $1", [Date.now()]);
    await pool.query("INSERT INTO shop_sessions (token, user_id, expires) VALUES ($1, $2, $3)", [tokenHash(token), userId, Date.now() + SESSION_DAYS * 864e5]);
    return token;
  }
  const bearer = (req) => /^Bearer (\S+)$/.exec(req.get("authorization") || "")?.[1] || "";
  // Signed-in customer from the Authorization header, else 401.
  const meMw = (req, _res, next) => (async () => {
    const t = bearer(req);
    if (!t) throw new HttpError(401, "signed_out", "Please sign in again.");
    const { rows } = await pool.query("SELECT u.* FROM shop_sessions s JOIN shop_users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires > $2", [tokenHash(t), Date.now()]);
    if (!rows[0]) throw new HttpError(401, "signed_out", "Please sign in again.");
    req.user = rows[0];
  })().then(() => next(), next);

  router.use(express.json({ limit: "300kb" }));
  router.get("/health", (_req, res) => res.json({ ok: true, storage: "postgres" }));

  router.post("/signup", wrap(async (req, res) => {
    if (!signupLimit(req.ip)) throw new HttpError(429, "too_many", "Too many sign-ups from here. Try again later.");
    const s = readSignup(req.body), data = readData(req.body?.data);
    const id = "u" + crypto.randomUUID().replace(/-/g, "").slice(0, 16), now = Date.now();
    try {
      await pool.query("INSERT INTO shop_users (id, name, phone, email, pw, created, updated, data) VALUES ($1,$2,$3,$4,$5,$6,$6,$7)",
        [id, s.name, s.phone, s.email, await hashPassword(s.password), now, JSON.stringify(data)]);
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "exists", "An account with this email or mobile already exists. Sign in instead.");
      throw err;
    }
    const { rows } = await pool.query("SELECT * FROM shop_users WHERE id = $1", [id]);
    res.status(201).json({ token: await newSession(id), user: publicUser(rows[0]) });
  }));

  router.post("/login", wrap(async (req, res) => {
    const idv = String(req.body?.id || "").trim().toLowerCase().slice(0, 80), pw = String(req.body?.password || "");
    if (!loginLimit(req.ip + "|" + idv)) throw new HttpError(429, "too_many", "Too many attempts. Try again in a few minutes.");
    const ph = digits(idv);
    const { rows } = await pool.query("SELECT * FROM shop_users WHERE email = $1 OR ($2 <> '' AND phone = $2) LIMIT 1", [idv, ph.length === 10 ? ph : ""]);
    if (!rows[0] || !(await checkPassword(pw, rows[0].pw))) throw new HttpError(401, "bad_login", "Email, mobile or password is incorrect.");
    res.json({ token: await newSession(rows[0].id), user: publicUser(rows[0]) });
  }));

  router.post("/logout", wrap(async (req, res) => {
    const t = bearer(req);
    if (t) await pool.query("DELETE FROM shop_sessions WHERE token = $1", [tokenHash(t)]);
    res.json({ ok: true });
  }));

  router.get("/me", meMw, (req, res) => res.json({ user: publicUser(req.user) }));

  // Saves the customer's shop data. Keys left out stay as they were.
  router.put("/me/data", meMw, wrap(async (req, res) => {
    const data = readData(req.body?.data);
    const { rows } = await pool.query("UPDATE shop_users SET data = data || $1::jsonb, updated = $2 WHERE id = $3 RETURNING updated",
      [JSON.stringify(data), Date.now(), req.user.id]);
    res.json({ ok: true, updated: Number(rows[0].updated) });
  }));

  // Deletes the account, its saved data and every sign-in, after checking the password again.
  router.post("/me/delete", meMw, wrap(async (req, res) => {
    if (!loginLimit(req.ip + "|delete|" + req.user.id)) throw new HttpError(429, "too_many", "Too many attempts. Try again in a few minutes.");
    if (!(await checkPassword(String(req.body?.password || ""), req.user.pw))) throw new HttpError(401, "bad_password", "That password is not right.");
    await pool.query("DELETE FROM shop_sessions WHERE user_id = $1", [req.user.id]);
    await pool.query("DELETE FROM shop_users WHERE id = $1", [req.user.id]);
    res.json({ ok: true });
  }));

  // For the shop owner: customers with their orders and subscriptions. Needs SHOP_ADMIN_KEY.
  router.get("/admin/customers", wrap(async (req, res) => {
    const k = bearer(req);
    if (!adminKey || !k || k.length !== adminKey.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(adminKey)))
      throw new HttpError(adminKey ? 401 : 404, "admin_key", adminKey ? "Wrong owner key." : "Set SHOP_ADMIN_KEY to turn this on.");
    const { rows } = await pool.query("SELECT id, name, phone, email, created, updated, data->'orders' AS orders, data->'subs' AS subs FROM shop_users ORDER BY created DESC LIMIT 1000");
    res.json({ customers: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, created: Number(r.created), updated: Number(r.updated), orders: r.orders || [], subs: r.subs || [] })) });
  }));

  router.use((_req, res) => res.status(404).json({ code: "not_found" }));
  router.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ code: err.code, error: err.message });
    if (err?.type === "entity.too.large") return res.status(413).json({ code: "too_large", error: "Request too large." });
    if (err instanceof SyntaxError) return res.status(400).json({ code: "bad_json", error: "Invalid JSON." });
    console.error("shop:", err.message);
    res.status(500).json({ code: "server_error", error: "Something went wrong. Please try again." });
  });
  return router;
}
