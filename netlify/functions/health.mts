// GET /api/health: tells the page whether the AI features are switched on.
import type { Config } from "@netlify/functions";
import { aiOn } from "../../ai.js";

export default async () => Response.json({ ok: true, ai: aiOn() });

export const config: Config = { path: "/api/health", method: "GET" };
