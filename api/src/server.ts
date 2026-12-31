import { createApp } from "./app.js";
import staticPlugin from "@fastify/static";
import { fileURLToPath } from "node:url";
if (process.env.APP_MODE==="supabase" && !process.env.WEB_ORIGIN && process.env.RENDER_EXTERNAL_URL)
  process.env.WEB_ORIGIN=process.env.RENDER_EXTERNAL_URL;
const app = await createApp();
if (process.env.APP_MODE === "supabase") {
  await app.register(staticPlugin, {
    root: fileURLToPath(new URL("../../web/web-export/", import.meta.url)),
    index: ["index.html"], dotfiles: "deny"
  });
}
await app.listen({
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? "127.0.0.1",
});
console.log(
  `CloudVault API started on port ${process.env.PORT ?? 4000} (${process.env.APP_MODE ?? "development"} mode).`,
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
