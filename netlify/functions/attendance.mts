// /attendance/*: the attendance API. Pages, face models and the map library are static files on the CDN
// (scripts/build-netlify.mjs); everything else reaches the same Express router that server.js uses.
// The router runs on a local port inside this function instance and each request is passed to it unchanged,
// so its behaviour matches the Express server exactly. Data lives in Postgres (ATTENDANCE_DATABASE_URL), and
// the router takes a database lock per request, so several instances of this function stay consistent.
import type { Config, Context } from "@netlify/functions";
import type { AddressInfo } from "node:net";
import express from "express";
import { createAttendanceRouter, explainStartupError } from "../../attendance/index.js";

let ready: Promise<number> | null = null;
let retryAfter = 0;

function start(): Promise<number> {
  if (ready && Date.now() < retryAfter) return ready;
  ready = (async () => {
    const app = express();
    app.set("trust proxy", "loopback"); // only this function talks to the local port
    try {
      if (!process.env.ATTENDANCE_DATABASE_URL && !process.env.DATABASE_URL)
        throw Object.assign(new Error("no database"), { netlify: "Attendance needs a database on Netlify. Set ATTENDANCE_DATABASE_URL in the project's environment variables (scope: Functions), then redeploy." });
      app.use("/attendance", await createAttendanceRouter({ staticFiles: false }));
      retryAfter = Infinity;
    } catch (err: any) {
      console.error("Attendance disabled:", err.code || "", err.message);
      const error = `Attendance is not available. ${err.netlify || explainStartupError(err)}`;
      app.use("/attendance", (_req, res) => { res.status(503).json({ code: "attendance_unavailable", error }); });
      retryAfter = Date.now() + 30e3; // try the database again on a later request
    }
    return await new Promise<number>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)); });
  })();
  return ready;
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  // Functions can't hold a stream open for long; the HR page refreshes every 15 s instead.
  if (url.pathname === "/attendance/hr/stream") return Response.json({ code: "no_stream" }, { status: 501 });
  const port = await start();
  const headers = new Headers(req.headers);
  headers.set("x-forwarded-for", context.ip);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
  headers.set("x-forwarded-host", url.host);
  headers.set("host", url.host); // the router builds passkey origins and QR links from the host
  const init: RequestInit = { method: req.method, headers, redirect: "manual" };
  if (req.method !== "GET" && req.method !== "HEAD") init.body = await req.arrayBuffer();
  const res = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
  return new Response(res.body, { status: res.status, headers: res.headers });
};

export const config: Config = { path: "/attendance/*", preferStatic: true };
