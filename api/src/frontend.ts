import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

export async function registerFrontend(app: FastifyInstance) {
  const root = fileURLToPath(new URL("../../web/web-export/", import.meta.url));
  // Only the build output can supply filesystem paths. Request URLs are lookup keys.
  const assets = new Map<string, { path: string; type: string }>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const parts = relative(root, path).split(sep);
    const type = types[extname(path)];
    if (!type || parts.some(p => p.startsWith("."))) continue;
    assets.set("/" + parts.map(encodeURIComponent).join("/"), { path, type });
  }
  const index = assets.get("/index.html");
  if (!index) throw new Error("Missing CloudVault frontend build");
  assets.set("/", index);
  app.get("/*", (request, reply) => {
    const key = request.url.split("?", 1)[0];
    const asset = assets.get(key);
    if (!asset) return reply.callNotFound();
    return reply.type(asset.type)
      .header("Cache-Control", key.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache")
      .send(createReadStream(asset.path));
  });
}
