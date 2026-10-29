import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resources, readSecret } from "./lambda-config.mjs";

let application;
async function initialize() {
  if (!application) application = (async () => {
    const config = await readSecret(process.env.APP_SECRET_ARN ?? resources.applicationSecret);
    if (!config.DATABASE_URL || typeof config.ORIGIN_SECRET !== "string" || config.ORIGIN_SECRET.length < 32)
      throw new Error("Application secret incomplete");
    Object.assign(process.env, {
      APP_MODE: "aws", NODE_ENV: "production", LOG_LEVEL: "info",
      S3_BUCKET: process.env.S3_BUCKET ?? resources.bucket,
      KMS_KEY_ID: process.env.KMS_KEY_ID ?? resources.kms,
      COGNITO_USER_POOL_ID: process.env.COGNITO_USER_POOL_ID ?? resources.pool,
      COGNITO_CLIENT_ID: process.env.COGNITO_CLIENT_ID ?? resources.client,
      DATABASE_URL: config.DATABASE_URL, DB_SSL: "true",
      DB_CA_FILE: fileURLToPath(new URL("./certs/global-bundle.pem", import.meta.url)),
      INTERNAL_EVENT_SECRET: config.INTERNAL_EVENT_SECRET ?? "",
    });
    const { createApp } = await import("./dist/app.js");
    return { app: await createApp(), originSecret: config.ORIGIN_SECRET };
  })().catch((error) => { application = undefined; throw error; });
  return application;
}

const errorResponse = (statusCode, message) => ({ statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify({ error: { message } }), isBase64Encoded: false });

export function createHttpHandler(load = initialize, options = {}) {
  return async (event, context) => {
    if (context) context.callbackWaitsForEmptyEventLoop = false;
    try {
      const { app, originSecret } = await load();
      const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([name, value]) => [name.toLowerCase(), String(value)]));
      const provided = headers["x-cloudvault-origin"] ?? "";
      if (options.requireOriginHeader !== false && (!originSecret || Buffer.byteLength(provided) !== Buffer.byteLength(originSecret) || !timingSafeEqual(Buffer.from(provided), Buffer.from(originSecret))))
        return errorResponse(403, "Use the CloudVault website to access this service.");
      delete headers["x-cloudvault-origin"];
      delete headers["content-length"];
      delete headers["transfer-encoding"];
      const method = event.requestContext?.http?.method ?? event.httpMethod;
      const path = event.rawPath ?? event.path;
      if (!method || typeof path !== "string" || !path.startsWith("/")) return errorResponse(400, "Invalid HTTP request.");
      const query = event.rawQueryString ?? new URLSearchParams(event.queryStringParameters ?? {}).toString();
      if (event.cookies?.length) headers.cookie = event.cookies.join("; ");
      const response = await app.inject({
        method, url: path + (query ? "?" + query : ""), headers,
        ...(event.body != null ? { payload: Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8") } : {}),
      });
      const responseHeaders = Object.fromEntries(Object.entries(response.headers).filter(([key]) => !["content-length", "transfer-encoding", "connection", "set-cookie"].includes(key)).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)]));
      const type = String(response.headers["content-type"] ?? "");
      const textual = /^(text\/|application\/(json|javascript|xml))/.test(type);
      const body = response.rawPayload.toString(textual ? "utf8" : "base64");
      const cookies = response.headers["set-cookie"];
      const result = { statusCode: response.statusCode, headers: responseHeaders, body, isBase64Encoded: !textual, ...(cookies ? { cookies: Array.isArray(cookies) ? cookies : [String(cookies)] } : {}) };
      if (Buffer.byteLength(JSON.stringify(result)) > 5_500_000)
        return errorResponse(413, "This preview exceeds the service response limit. Use the original download in CloudVault.");
      return result;
    } catch (error) {
      // Avoid logging URLs, credentials, tokens or provider error messages.
      console.error(JSON.stringify({ kind: "api-error", name: error?.name ?? "Error", code: error?.code ?? "unknown" }));
      return errorResponse(500, "Service configuration or connection is unavailable.");
    }
  };
}

export const handler = createHttpHandler();
