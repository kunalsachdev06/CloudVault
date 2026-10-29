import { writeFile } from "node:fs/promises";
import { metadataDDL, PostgresRepository } from "./repository.js";
if (process.argv.includes("--export")) {
  await writeFile("migrations/001_initial.sql", metadataDDL);
  console.log("Exported the authoritative PostgreSQL schema.");
} else {
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL before migrating.");
  const repository = new PostgresRepository(process.env.DATABASE_URL);
  try {
    await repository.migrate();
    console.log("CloudVault metadata tables are ready.");
  } finally {
    await repository.close();
  }
}
