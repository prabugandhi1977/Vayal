// Builds dist/, the static part of Vayal that Netlify serves from its CDN:
// the storefront, product images, and the attendance pages with their face models and map library.
// The AI features and the attendance API run as Netlify Functions (netlify/functions).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { staticDirs } from "../attendance/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(dist, to), { recursive: true });

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
copy("index.html", "index.html");
copy("assets", "assets");
// Same addresses the attendance router uses when it serves these itself.
for (const [mount, dir] of staticDirs()) fs.cpSync(dir, path.join(dist, "attendance", mount), { recursive: true });
// The pages link their files relatively ("ui/...", "vendor/..."); <base> keeps that working at /attendance and /attendance/hr.
for (const [from, to] of [["employee.html", "index.html"], ["hr.html", "hr.html"]]) {
  const html = fs.readFileSync(path.join(root, "attendance/public", from), "utf8");
  if (!html.includes('<meta charset="utf-8">')) throw new Error(`${from}: expected <meta charset="utf-8">`);
  fs.writeFileSync(path.join(dist, "attendance", to), html.replace('<meta charset="utf-8">', '<meta charset="utf-8"><base href="/attendance/">'));
}

const files = fs.readdirSync(dist, { recursive: true }).filter((f) => fs.statSync(path.join(dist, f)).isFile());
console.log(`dist/: ${files.length} files`);
