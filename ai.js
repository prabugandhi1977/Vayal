// Vayal's AI features (Vayal Mitra chat, photo checks, AI meal plans), shared by the Express server
// (server.js, for Render or a local run) and the Netlify Functions in netlify/functions.
// The Anthropic API key stays on the server; the browser never sees it.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.VAYAL_CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = process.env.VAYAL_CLAUDE_EFFORT || "low";
const PER_IP_LIMIT = Number(process.env.AI_REQUESTS_PER_IP_PER_HOUR || 60);
const DAILY_LIMIT = Number(process.env.AI_REQUESTS_PER_DAY || 2000);
// Read on every request, not once at start-up: on Netlify the AI Gateway can supply the key after the code loads.
export const aiOn = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const MODEL_NAME = MODEL;

let client = null;
const anthropic = () => (client ??= new Anthropic());

// Server-side scope rule, placed ahead of the page's own instructions so the
// proxy can't be used as a general-purpose chatbot.
const SCOPE = `You are the AI assistant inside Vayal, an organic farm-to-kitchen grocery app in Chennai.
Only help with groceries, food, cooking, nutrition, storage, checking produce and meat quality, the user's shopping on Vayal,
and practical farming advice for Tamil Nadu farmers (crops, seasons, weather, pests and diseases, organic inputs, market demand).
Politely decline anything unrelated and steer back to food, farming and shopping.`;

// Only the tools the storefront defines may be forwarded.
const ALLOWED_TOOLS = new Set(["add_to_cart", "add_recipe_to_cart", "show_product"]);
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const COMMON = { model: MODEL, max_tokens: 16000, output_config: { effort: EFFORT }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };

/* ---------- rate limiting (in memory: per server process, or per function instance on Netlify) ---------- */
const hits = new Map();
let day = new Date().toISOString().slice(0, 10);
let dayCount = 0;
export function allow(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; dayCount = 0; hits.clear(); }
  if (dayCount >= DAILY_LIMIT) return false;
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (recent.length >= PER_IP_LIMIT) { hits.set(ip, recent); return false; }
  recent.push(now);
  hits.set(ip, recent);
  dayCount++;
  return true;
}

/** Why an AI request can't run: {status, code}, or null when it can. */
export function refuse(ip) {
  if (!aiOn()) return { status: 503, code: "sampling_disabled" };
  if (!allow(ip)) return { status: 429, code: "rate_limited" };
  return null;
}

/* ---------- request validation ---------- */
function cleanMessages(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 40) return null;
  const out = [];
  for (const m of raw) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) return null;
    if (typeof m.content !== "string" && !Array.isArray(m.content)) return null;
    out.push({ role: m.role, content: m.content });
  }
  return out[0].role === "user" ? out : null;
}
function cleanTools(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const t of raw) {
    if (!t || !ALLOWED_TOOLS.has(t.name) || typeof t.input_schema !== "object") return null;
    out.push({ name: t.name, description: String(t.description || "").slice(0, 500), input_schema: t.input_schema, eager_input_streaming: true });
  }
  return out;
}
function errorCode(err) {
  if (err instanceof Anthropic.RateLimitError) return "rate_limited";
  if (err instanceof Anthropic.APIUserAbortError) return "cancelled";
  if (err instanceof Anthropic.BadRequestError) return "bad_request";
  if (err instanceof Anthropic.AuthenticationError) return "sampling_disabled";
  return "upstream_error";
}
const errorBody = (err) => ({ code: errorCode(err), upstream: err.status ?? null, detail: String(err.message || "").slice(0, 300) });

/** Checks a chat request. Returns {status, code} when it is malformed, else null. */
export function checkChatRequest(body) {
  return cleanMessages(body?.messages) && cleanTools(body?.tools) ? null : { status: 400, code: "bad_request" };
}

/**
 * One chat turn. Calls send() with newline-delimited JSON events: {t:"d",v:"text delta"} ... then
 * {t:"m",content,stop_reason} with the full assistant message, or {t:"e",code}. The browser runs the
 * tools itself and calls again with the results. Returns {status, code} without sending for a bad request.
 */
export async function chatTurn(body, send, signal) {
  const messages = cleanMessages(body?.messages);
  const tools = cleanTools(body?.tools);
  if (!messages || !tools) return { status: 400, code: "bad_request" };
  const system = [SCOPE, String(body?.system || "").slice(0, 60000)].filter(Boolean).join("\n\n");
  const stream = anthropic().beta.messages.stream({ ...COMMON, system, messages, ...(tools.length ? { tools } : {}) });
  signal?.addEventListener("abort", () => stream.abort());
  stream.on("text", (delta) => send({ t: "d", v: delta }));
  try {
    const msg = await stream.finalMessage();
    send({ t: "m", content: msg.content, stop_reason: msg.stop_reason });
  } catch (err) {
    if (!(err instanceof Anthropic.APIUserAbortError)) console.error("chat error:", err.status ?? "", err.message);
    send({ t: "e", ...errorBody(err) });
  }
  return null;
}

/** Checks a JSON-answer request. Returns {status, code} when it is malformed, else null. */
export function checkJsonRequest(body) {
  const image = body?.image;
  if (!String(body?.prompt || "")) return { status: 400, code: "bad_request" };
  if (image && (!IMAGE_TYPES.has(image.media_type) || typeof image.data !== "string" || image.data.length > 7_000_000)) return { status: 400, code: "bad_request" };
  return null;
}

/** One JSON answer, optionally about one image. Resolves to {json} or {code}; never throws. */
export async function jsonAnswer(body) {
  const prompt = String(body?.prompt || "").slice(0, 20000), image = body?.image;
  const content = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } });
  content.push({ type: "text", text: prompt + "\n\nReply with only the JSON, no other text." });
  try {
    const msg = await anthropic().beta.messages.stream({ ...COMMON, system: SCOPE, messages: [{ role: "user", content }] }).finalMessage();
    if (msg.stop_reason === "refusal") return { code: "refused" };
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const match = text.match(/[\[{][\s\S]*[\]}]/);
    if (!match) return { code: "bad_output" };
    return { json: JSON.parse(match[0]) };
  } catch (err) {
    if (err instanceof SyntaxError) return { code: "bad_output" };
    console.error("json error:", err.status ?? "", err.message);
    return errorBody(err);
  }
}
