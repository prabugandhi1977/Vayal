// POST /api/chat: one Vayal Mitra chat turn, streamed as newline-delimited JSON (see chatTurn in ai.js).
import type { Config, Context } from "@netlify/functions";
import { refuse, checkChatRequest, chatTurn } from "../../ai.js";

const MAX_BODY = 400 * 1024;

export default async (req: Request, context: Context) => {
  const no = refuse(context.ip);
  if (no) return Response.json({ code: no.code }, { status: no.status });
  const text = await req.text();
  if (text.length > MAX_BODY) return Response.json({ code: "too_large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return Response.json({ code: "bad_request" }, { status: 400 }); }
  const bad = checkChatRequest(body);
  if (bad) return Response.json({ code: bad.code }, { status: bad.status });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      await chatTurn(body, (obj: unknown) => controller.enqueue(enc.encode(JSON.stringify(obj) + "\n")), req.signal);
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
};

export const config: Config = { path: "/api/chat", method: "POST" };
