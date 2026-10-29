import { createApp } from "./app.js";
const app = await createApp();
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
