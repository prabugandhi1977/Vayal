// POST /api/json: one JSON answer from the AI, optionally about a photo (shopping list, produce, a leaf).
// Errors come back as {code} with status 200, the same as the Express server.
import type { Config, Context } from "@netlify/functions";
import { refuse, checkJsonRequest, jsonAnswer } from "../../ai.js";

const MAX_BODY = 5.5 * 1024 * 1024; // Netlify's buffered request limit is 6 MB; photos are downsized in the browser first

export default async (req: Request, context: Context) => {
  const no = refuse(context.ip);
  if (no) return Response.json({ code: no.code }, { status: no.status });
  const text = await req.text();
  if (text.length > MAX_BODY) return Response.json({ code: "too_large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return Response.json({ code: "bad_request" }, { status: 400 }); }
  const bad = checkJsonRequest(body);
  if (bad) return Response.json({ code: bad.code }, { status: bad.status });
  return Response.json(await jsonAnswer(body), { headers: { "cache-control": "no-store" } });
};

export const config: Config = { path: "/api/json", method: "POST" };
