import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resources, secretsClient } from "./lambda-config.mjs";
import { diagnose } from "./lambda-network.mjs";

export async function provisionApplication(client, appUrl, ddl) {
  if (appUrl.username !== "cloudvault_app" || appUrl.pathname !== "/cloudvault" || !appUrl.password)
    throw new Error("Invalid application database identity");
  const password = decodeURIComponent(appUrl.password);
  const found = await client.query("SELECT 1 FROM pg_roles WHERE rolname=$1", ["cloudvault_app"]);
  const statement = found.rows.length ? "ALTER ROLE %I LOGIN PASSWORD %L" : "CREATE ROLE %I LOGIN PASSWORD %L";
  const formatted = await client.query("SELECT format($1::text,$2::text,$3::text) AS sql", [statement, "cloudvault_app", password]);
  await client.query(formatted.rows[0].sql);
  await client.query("GRANT CONNECT ON DATABASE cloudvault TO cloudvault_app");
  await client.query("GRANT USAGE ON SCHEMA public TO cloudvault_app");
  const tables = [...ddl.matchAll(/CREATE TABLE IF NOT EXISTS (cv_[a-z_]+)/g)].map((match) => match[1]);
  for (const table of new Set(tables)) await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.${table} TO cloudvault_app`);
  // SELECT FOR UPDATE requires UPDATE as well as SELECT on the lock table.
  await client.query("GRANT SELECT,UPDATE ON TABLE public.cloudvault_lock TO cloudvault_app");
}

export async function handler(event, context) {
  if (context) context.callbackWaitsForEmptyEventLoop = false;
  if (event?.operation === "ping") return { ok: true, message: "CloudVault Lambda package is running", region: process.env.AWS_REGION ?? resources.region };
  if (event?.operation === "diagnose") return diagnose();
  if (event?.operation !== "setup-database") return { ok: false, message: "Use operation ping or setup-database through the Lambda Test console." };
  let repository;
  let phase = "read-bootstrap-secret";
  try {
    const { sdk, client: secrets } = await secretsClient();
    const original = await secrets.send(new sdk.GetSecretValueCommand({ SecretId: process.env.BOOTSTRAP_SECRET_ARN ?? resources.bootstrapSecret }));
    const database = JSON.parse(original.SecretString ?? "{}").DATABASE_URL;
    const originalUrl = new URL(database);
    if (!["postgres:", "postgresql:"].includes(originalUrl.protocol) || originalUrl.hostname !== resources.databaseHost || originalUrl.pathname !== "/cloudvault")
      throw new Error("Bootstrap secret must reference the CloudVault database");
    Object.assign(process.env, { DB_SSL: "true", DB_CA_FILE: fileURLToPath(new URL("./certs/global-bundle.pem", import.meta.url)) });
    phase = "connect-database-and-create-tables";
    const { PostgresRepository, metadataDDL } = await import("./dist/repository.js");
    repository = new PostgresRepository(database);
    await repository.migrate();
    phase = "read-or-create-application-secret";
    let appConfig, appArn;
    try {
      const existing = await secrets.send(new sdk.GetSecretValueCommand({ SecretId: resources.applicationSecret }));
      appConfig = JSON.parse(existing.SecretString ?? "{}");
      appArn = existing.ARN;
    } catch (error) {
      if (error.name !== "ResourceNotFoundException") throw error;
      const appUrl = new URL(database);
      appUrl.username = "cloudvault_app";
      appUrl.password = randomBytes(24).toString("hex");
      appConfig = { DATABASE_URL: appUrl.href, ORIGIN_SECRET: randomBytes(32).toString("hex"), INTERNAL_EVENT_SECRET: randomBytes(32).toString("hex") };
      try {
        const created = await secrets.send(new sdk.CreateSecretCommand({ Name: resources.applicationSecret, SecretString: JSON.stringify(appConfig), Description: "CloudVault runtime database and origin credentials" }));
        appArn = created.ARN;
      } catch (error) {
        if (error.name !== "ResourceExistsException") throw error;
        const existing = await secrets.send(new sdk.GetSecretValueCommand({ SecretId: resources.applicationSecret }));
        appConfig = JSON.parse(existing.SecretString ?? "{}");
        appArn = existing.ARN;
      }
    }
    const appUrl = new URL(appConfig.DATABASE_URL);
    if (appUrl.hostname !== originalUrl.hostname || appUrl.port !== originalUrl.port || appUrl.pathname !== originalUrl.pathname)
      throw new Error("Application secret references another database");
    phase = "configure-application-database-user";
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await provisionApplication(client, appUrl, metadataDDL);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
    phase = "verify-application-database-connection";
    const runtime = new PostgresRepository(appConfig.DATABASE_URL);
    try { await runtime.pool.query("SELECT id FROM cloudvault_lock WHERE id=1 FOR UPDATE"); }
    finally { await runtime.close(); }
    return { ok: true, tablesReady: true, applicationUser: "cloudvault_app", applicationSecretArn: appArn };
  } catch (error) {
    return { ok: false, phase, error: { name: error?.name ?? "Error", code: error?.code ?? "unknown" }, message: "Check role permissions, VPC/database connectivity and the private bootstrap secret. No credentials are included in this result." };
  } finally { await repository?.close(); }
}
