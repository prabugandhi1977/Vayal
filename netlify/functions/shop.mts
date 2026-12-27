// /api/shop/*: customer accounts (sign up, sign in, saved orders and profile). Runs the same Express router
// that server.js uses on a local port inside this function instance and passes each request to it unchanged.
// Data lives in Postgres: SHOP_DATABASE_URL, or the attendance database (ATTENDANCE_DATABASE_URL).
import type { Config, Context } from "@netlify/functions";
import type { AddressInfo } from "node:net";
import express from "express";
import { createShopRouter } from "../../shop/index.js";

let ready: Promise<number> | null = null;
let retryAfter = 0;

function start(): Promise<number> {
  if (ready && Date.now() < retryAfter) return ready;
  ready = (async () => {
    const app = express();
    app.set("trust proxy", "loopback"); // only this function talks to the local port
    try {
      app.use("/api/shop", await createShopRouter());
      retryAfter = Infinity;
    } catch (err: any) {
      console.error("Server accounts disabled:", err.code || "", err.message);
      app.use("/api/shop", (_req, res) => { res.status(503).json({ code: "no_database", error: "Accounts are kept in the browser on this site." }); });
      retryAfter = Date.now() + 30e3; // try the database again on a later request
    }
    return await new Promise<number>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)); });
  })();
  return ready;
}

export default async (req: Request, context: Context) => {
  const port = await start();
  const url = new URL(req.url);
  const headers = new Headers(req.headers);
  headers.set("x-forwarded-for", context.ip);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
  headers.set("host", url.host);
  const init: RequestInit = { method: req.method, headers, redirect: "manual" };
  if (req.method !== "GET" && req.method !== "HEAD") init.body = await req.arrayBuffer();
  const res = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
  return new Response(res.body, { status: res.status, headers: res.headers });
};

export const config: Config = { path: "/api/shop/*" };
