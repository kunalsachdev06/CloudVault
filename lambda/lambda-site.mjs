import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { createHttpHandler } from "./lambda-handler.mjs";
import { resources } from "./lambda-config.mjs";

const websiteOrigin = process.env.WEB_ORIGIN ?? "https://YOUR_FUNCTION_URL";
const websiteBucket = process.env.WEB_BUCKET ?? "MISSING_WEB_BUCKET";
const mimeTypes = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff" };

export function createWebsiteHandler({ s3 = new S3Client({ region: process.env.AWS_REGION ?? resources.region }), api = createHttpHandler(undefined, { requireOriginHeader: false }) } = {}) {
  return async (event, context) => {
    if (context) context.callbackWaitsForEmptyEventLoop = false;
    process.env.WEB_ORIGIN ||= websiteOrigin;
    process.env.API_PUBLIC_URL ||= websiteOrigin;
    const method = event.requestContext?.http?.method ?? event.httpMethod;
    let path;
    try { path = decodeURIComponent(event.rawPath ?? event.path ?? "/"); }
    catch { return { statusCode: 400, body: "Invalid path" }; }
    if (!path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.split("/").includes(".."))
      return { statusCode: 400, body: "Invalid path" };
    if (path === "/api" || path.startsWith("/api/") || path.startsWith("/health/")) {
      // The public Function URL is the website and API origin. Cognito, role,
      // ownership and capability validation still run in the normal backend.
      return api({ ...event, rawPath: path }, context);
    }
    if (!["GET", "HEAD"].includes(method)) return { statusCode: 405, headers: { allow: "GET, HEAD" }, body: "Method not allowed" };
    const key = path === "/" ? "index.html" : path.slice(1);
    try {
      const object = await s3.send(new GetObjectCommand({ Bucket: process.env.WEB_BUCKET ?? websiteBucket, Key: key }));
      if (!object.Body) throw new Error("Website asset unavailable");
      const bytes = Buffer.from(await object.Body.transformToByteArray());
      if (bytes.length > 4_000_000) return { statusCode: 413, body: "Website asset exceeds response limit" };
      const extension = key.slice(key.lastIndexOf(".")).toLowerCase();
      return {
        statusCode: 200,
        headers: {
          "content-type": mimeTypes[extension] ?? object.ContentType ?? "application/octet-stream",
          "cache-control": key.startsWith("_next/static/") ? "public, max-age=31536000, immutable" : "no-cache",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          ...(extension === ".html" ? { "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; connect-src 'self' https:; font-src 'self' data: https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'" } : {}),
        },
        isBase64Encoded: true,
        body: method === "HEAD" ? "" : bytes.toString("base64"),
      };
    } catch (error) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) return { statusCode: 404, headers: { "content-type": "text/plain" }, body: "Website file not found. Confirm index.html and _next are uploaded at the bucket root." };
      console.error(JSON.stringify({ kind: "website-storage-error", name: error.name ?? "Error", code: error.code ?? "unknown" }));
      return { statusCode: 500, headers: { "content-type": "text/plain" }, body: "Website storage is unavailable. Check the Lambda role's website-bucket permission." };
    }
  };
}

export const handler = createWebsiteHandler();
