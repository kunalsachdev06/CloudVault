import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const release = resolve(root, "release", "lambda");

await rm(release, { recursive: true, force: true });
await mkdir(release, { recursive: true });

// The Lambda adapter imports ./dist and runs with production dependencies.
await Promise.all([
  cp(resolve(root, "api", "dist"), resolve(release, "dist"), { recursive: true }),
  cp(resolve(root, "api", "node_modules"), resolve(release, "node_modules"), { recursive: true }),
  cp(resolve(root, "api", "certs"), resolve(release, "certs"), { recursive: true }),
  cp(resolve(root, "lambda"), release, { recursive: true }),
]);
await writeFile(resolve(release, "package.json"), JSON.stringify({ name: "cloudvault-lambda", private: true, type: "module" }, null, 2));
console.log(`Lambda deployment folder prepared: ${release}`);
