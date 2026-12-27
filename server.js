// Vayal web server (Render, or `npm start` locally): serves the storefront, the AI features (ai.js)
// and the attendance module. On Netlify the same pieces run as Functions instead (netlify/functions).
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { aiOn, MODEL_NAME, refuse, checkChatRequest, chatTurn, checkJsonRequest, jsonAnswer } from "./ai.js";
import { createAttendanceRouter, explainStartupError } from "./attendance/index.js";
import { createShopRouter } from "./shop/index.js";
import { assetLinks } from "./assetlinks.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

/* ---------- app ---------- */
const app = express();
app.set("trust proxy", 1);

app.get("/api/health", (_req, res) => res.json({ ok: true, ai: aiOn() }));

function guard(req, res, next) {
  const no = refuse(req.ip);
  if (no) return res.status(no.status).json({ code: no.code });
  next();
}

// Chat turn, streamed as newline-delimited JSON (see chatTurn in ai.js).
app.post("/api/chat", express.json({ limit: "400kb" }), guard, async (req, res) => {
  const bad = checkChatRequest(req.body);
  if (bad) return res.status(bad.status).json({ code: bad.code });
  // Headers go out before the model starts: some hosts (e.g. Netlify Server) need them within 20 s.
  res.set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
  res.flushHeaders();
  const abort = new AbortController();
  res.on("close", () => { if (!res.writableEnded) abort.abort(); });
  await chatTurn(req.body, (obj) => res.write(JSON.stringify(obj) + "\n"), abort.signal);
  res.end();
});

// One-shot JSON answer, optionally about one image (photo of a shopping list or produce).
app.post("/api/json", express.json({ limit: "8mb" }), guard, async (req, res) => {
  const bad = checkJsonRequest(req.body);
  if (bad) return res.status(bad.status).json({ code: bad.code });
  // Send headers now and a space every few seconds while the model works: some hosts need headers
  // within 20 s. Leading whitespace is valid JSON, so the reply is always 200 and errors travel as {code}.
  res.status(200).set({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.flushHeaders();
  const beat = setInterval(() => res.write(" "), 5000);
  res.on("close", () => clearInterval(beat));
  const body = await jsonAnswer(req.body);
  clearInterval(beat);
  res.end(JSON.stringify(body));
});

// Customer accounts (shop/index.js). Without a database it answers 503 and the page keeps accounts in the browser.
try { app.use("/api/shop", await createShopRouter()); } catch (err) {
  console.error("Server accounts disabled:", err.code || "", err.message);
  app.use("/api/shop", (_req, res) => res.status(503).json({ code: "no_database", error: "Accounts are kept in the browser on this site." }));
}

// Attendance module: employees at /attendance/, HR at /attendance/hr.
// A problem in this optional module (e.g. an unwritable data folder) must not take the storefront down.
try {
  app.use("/attendance", await createAttendanceRouter());
} catch (err) {
  console.error("Attendance disabled:", err.code || "", err.message);
  app.use("/attendance", (_req, res) => res.status(503).json({ code: "attendance_unavailable", error: `Attendance is not available. ${explainStartupError(err)}` }));
}

// Serve only public image assets and the storefront, never server source.
app.use("/assets", express.static(path.join(here, "assets"), { dotfiles: "deny", maxAge: "7d" }));
// Installable app: manifest, service worker, policy pages, and the Google Play app link.
app.get("/manifest.webmanifest", (_req, res) => res.type("application/manifest+json").sendFile(path.join(here, "manifest.webmanifest")));
app.get("/sw.js", (_req, res) => res.set("Cache-Control", "no-cache").type("text/javascript").sendFile(path.join(here, "sw.js")));
for (const f of ["privacy.html", "delete-account.html"]) app.get("/" + f, (_req, res) => res.sendFile(path.join(here, f)));
app.get("/.well-known/assetlinks.json", (_req, res) => { const a = assetLinks(); a ? res.json(a) : res.status(404).json({ code: "not_set", error: "Set TWA_PACKAGE and TWA_SHA256." }); });
const page = path.join(here, "index.html");
app.get(["/", "/index.html"], (_req, res) => res.sendFile(page));
app.use((_req, res) => res.status(404).send("Not found"));

app.listen(PORT, () => console.log(`Vayal listening on :${PORT} (AI ${aiOn() ? `on, ${MODEL_NAME}` : "off: set ANTHROPIC_API_KEY"})`));
