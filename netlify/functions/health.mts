// GET /api/health: tells the page whether the AI features are switched on.
import type { Config } from "@netlify/functions";
import { AI_ON } from "../../ai.js";

export default async () => Response.json({ ok: true, ai: AI_ON });

export const config: Config = { path: "/api/health", method: "GET" };
