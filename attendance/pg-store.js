// Postgres store: keeps attendance data in a database so it survives restarts and redeploys.
// Works with any Postgres, including free hosted ones (Neon, Supabase). Set ATTENDANCE_DATABASE_URL.
// Same shape as FileStore. The whole data set is kept in memory and saved as one JSON row,
// which suits a team of a few hundred; photos go in their own table.
import crypto from "node:crypto";
import pg from "pg";
import { EMPTY } from "./store.js";

const LOCK_KEY = 727001; // advisory lock id for the attendance data set

export class PgStore {
  kind = "postgres";
  /** @param {string} url  postgres:// connection string (include ?sslmode=require for hosted databases)
   *  @param {object} [pool] an existing pg-compatible pool (used by tests) */
  constructor(url, pool) {
    if (!pool) {
      // Be forgiving about how the address was pasted (quotes, spaces, or Neon's "psql '...'" snippet), strict about the rest.
      const m = /postgres(?:ql)?:\/\/[^\s'"]+/.exec(String(url || ""));
      if (!m) throw Object.assign(new Error("Invalid URL"), { code: "ERR_INVALID_URL" });
      url = m[0];
    }
    // Idle connections close after 30 s: hosts such as Netlify drop connections idle for 60 s.
    this.pool = pool || new pg.Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 15000, idleTimeoutMillis: 30000 });
    this.data = EMPTY();
    this._queue = Promise.resolve();
    this._lockChain = Promise.resolve();
    this._savedJson = null;
  }

  async init() {
    await this.pool.query("CREATE TABLE IF NOT EXISTS att_kv (key text, value jsonb)");
    await this.pool.query("CREATE UNIQUE INDEX IF NOT EXISTS att_kv_key ON att_kv (key)");
    await this.pool.query("CREATE TABLE IF NOT EXISTS att_photos (id text, jpg bytea)");
    await this.pool.query("CREATE UNIQUE INDEX IF NOT EXISTS att_photos_id ON att_photos (id)");
    const { rows } = await this.pool.query("SELECT value FROM att_kv WHERE key = 'data'");
    if (rows[0]) this.data = { ...EMPTY(), ...rows[0].value };
    this._savedJson = JSON.stringify(this.data);
    return this;
  }

  /** Re-reads the data set in place (the router keeps a reference to this.data). */
  async reload() {
    const { rows } = await this.pool.query("SELECT value FROM att_kv WHERE key = 'data'");
    const fresh = { ...EMPTY(), ...(rows[0]?.value || {}) };
    for (const k of Object.keys(this.data)) delete this.data[k];
    Object.assign(this.data, fresh);
    this._savedJson = JSON.stringify(this.data);
  }

  /**
   * For hosts that run several copies of the app at once (Netlify Functions, scaled servers): takes a
   * lock shared through the database, so only one request at a time reads and writes the data set.
   * Requests in this process queue first, so at most one pool connection waits on the lock.
   * Resolves to a release function.
   */
  lock() {
    let done;
    const prev = this._lockChain;
    this._lockChain = new Promise((r) => (done = r));
    return prev.then(async () => {
      if (!this.pool.connect) return async () => done(); // a bare pool (tests): this process only
      let c;
      try {
        c = await this.pool.connect();
        await c.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
      } catch (err) { c?.release(); done(); throw err; }
      return async () => {
        try { await c.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]); } catch { /* the session ends with the connection */ }
        c.release(); done();
      };
    });
  }

  /** Saves if the data changed since the last load or save, e.g. a sign-in challenge the router did not save itself. */
  async saveIfChanged() {
    await this._queue;
    if (JSON.stringify(this.data) !== this._savedJson) await this.save();
  }

  /** Writes are serialised so an older snapshot never overwrites a newer one. */
  save() {
    this._queue = this._queue.then(() => {
      const json = JSON.stringify(this.data);
      return this.pool.query("INSERT INTO att_kv (key, value) VALUES ('data', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [json])
        .then((r) => { this._savedJson = json; return r; });
    });
    return this._queue;
  }

  async savePhoto(id, buf) {
    await this.pool.query("INSERT INTO att_photos (id, jpg) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET jpg = EXCLUDED.jpg", [id, buf]);
  }
  async readPhoto(id) {
    if (!/^[\w-]+$/.test(id)) return null;
    const { rows } = await this.pool.query("SELECT jpg FROM att_photos WHERE id = $1", [id]);
    return rows[0]?.jpg || null;
  }

  async persistentSecret() {
    await this.pool.query("INSERT INTO att_kv (key, value) VALUES ('secret', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(crypto.randomBytes(32).toString("hex"))]);
    const { rows } = await this.pool.query("SELECT value FROM att_kv WHERE key = 'secret'");
    return rows[0].value;
  }
}
