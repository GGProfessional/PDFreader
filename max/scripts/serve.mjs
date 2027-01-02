// Serves dist/ to a normal browser with the app's security headers. For development and tests.
// Usage: node scripts/serve.mjs [--dir dist] [--port 5173]
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { HEADERS, TYPES } from "../desktop/policy.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const dir = resolve(option("--dir", "dist"));
createServer((request, response) => {
  const path = new URL(request.url, "http://x").pathname;
  const file = path === "/" ? "/index.html" : path;
  const allowed = JSON.parse(readFileSync(join(dir, "files.json"), "utf8"));
  if (!allowed.includes(file)) return response.writeHead(404).end();
  response.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(join(dir, file)));
}).listen(Number(option("--port", "5173")), "127.0.0.1", () => console.log("ready"));
