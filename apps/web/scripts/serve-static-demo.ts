// Serves the generated static demo the way GitHub Pages will: under /llm-lens/demo/,
// files and folder index.html as they are, and the site's docs/404.html (status 404) for
// anything missing - which hands deep links back to the demo.
//
// Usage: tsx apps/web/scripts/serve-static-demo.ts [dir] [--port 4173]

import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "/llm-lens/demo/";
const DEFAULT_PORT = 4173;
const OK = 200;
const FOUND = 302;
const NOT_FOUND = 404;

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_ARGS_START = 2; // argv: [node, script, ...args]
const args = process.argv.slice(SCRIPT_ARGS_START);
const portFlag = args.indexOf("--port");
const port = portFlag >= 0 ? Number(args[portFlag + 1]) : Number(process.env["PORT"] ?? DEFAULT_PORT);
const root = path.resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--port") ?? path.join(here, "../.output-demo/public"));
const siteNotFound = path.resolve(here, "../../../docs/404.html");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
} as const satisfies Record<string, string>;

function contentType(file: string): string {
  const ext = path.extname(file);
  return Object.prototype.hasOwnProperty.call(TYPES, ext) ? TYPES[ext as keyof typeof TYPES] : "application/octet-stream";
}

function send(res: ServerResponse, status: number, file: string): void {
  res.writeHead(status, { "Content-Type": contentType(file), "Cache-Control": "no-store" });
  createReadStream(file).pipe(res);
}

/** The file GitHub Pages would serve for a path below BASE, or null */
function resolveFile(relative: string): string | null {
  const target = path.resolve(root, `.${decodeURIComponent(relative)}`);
  if (!target.startsWith(root)) return null;
  if (existsSync(target) && statSync(target).isFile()) return target;
  const index = path.join(target, "index.html");
  return existsSync(index) ? index : null;
}

if (!existsSync(root)) {
  console.error(`${root} does not exist - run "pnpm demo:static" first`);
  process.exit(1);
}

createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  if (pathname === "/" || pathname === BASE.slice(0, -1)) {
    res.writeHead(FOUND, { Location: BASE }).end();
    return;
  }
  const file = pathname.startsWith(BASE) ? resolveFile(pathname.slice(BASE.length - 1)) : null;
  if (file) send(res, OK, file);
  else send(res, NOT_FOUND, siteNotFound);
}).listen(port, () => {
  console.log(`static demo: http://localhost:${port}${BASE} (serving ${root})`);
});
