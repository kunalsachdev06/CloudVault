import { Pool, type PoolClient } from "pg";
import { readFileSync } from "node:fs";
import { emptyState, type State } from "./models.js";
const collections = [
  "users",
  "folders",
  "files",
  "activity",
  "shares",
  "permissions",
  "notifications",
  "uploads",
  "access",
  "resets",
  "backups",
] as const;
// A small, transactional metadata repository. Row bodies retain the shared API
// contract; versions are separate records, not embedded in the files table.
export const metadataDDL = `
CREATE TABLE IF NOT EXISTS cloudvault_lock (id integer PRIMARY KEY CHECK(id=1));
INSERT INTO cloudvault_lock(id) VALUES(1) ON CONFLICT DO NOTHING;
${collections.map((name) => `CREATE TABLE IF NOT EXISTS cv_${name} (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id)${["files", "folders", "shares"].includes(name) ? ", owner_id text GENERATED ALWAYS AS (body->>'ownerId') STORED REFERENCES cv_users(id)" : ""}${["permissions", "shares"].includes(name) ? ", file_id text GENERATED ALWAYS AS (body->>'fileId') STORED REFERENCES cv_files(id) ON DELETE CASCADE" : ""});`).join("\n")}
CREATE UNIQUE INDEX IF NOT EXISTS cv_users_email ON cv_users (lower(body->>'email'));
CREATE TABLE IF NOT EXISTS cv_versions (id text PRIMARY KEY, file_id text NOT NULL REFERENCES cv_files(id) ON DELETE CASCADE, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_processed (id text PRIMARY KEY);
CREATE INDEX IF NOT EXISTS cv_files_owner ON cv_files ((body->>'ownerId'));
CREATE INDEX IF NOT EXISTS cv_folders_owner ON cv_folders ((body->>'ownerId'));
CREATE INDEX IF NOT EXISTS cv_permissions_recipient ON cv_permissions ((body->>'recipientId'));
CREATE INDEX IF NOT EXISTS cv_notifications_user ON cv_notifications ((body->>'userId'));
CREATE INDEX IF NOT EXISTS cv_versions_file ON cv_versions(file_id);
`;
export class PostgresRepository {
  readonly pool: Pool;
  constructor(connectionString: string, private isolated=false) {
    const caFile = process.env.DB_CA_FILE ||
      (isolated ? new URL("../certs/prod-ca-2021.crt", import.meta.url) : undefined);
    this.pool = new Pool({
      connectionString,
      max: 5,
      ssl:
        process.env.DB_SSL === "true"
          ? {
              rejectUnauthorized: true,
              ...(caFile
                ? { ca: readFileSync(caFile, "utf8") }
                : {}),
            }
          : undefined,
    });
  }
  async migrate() {
    await this.pool.query(metadataDDL);
  }
  async begin() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if(this.isolated) await client.query("SET LOCAL search_path = cloudvault");
      await client.query(
        "SELECT id FROM cloudvault_lock WHERE id=1 FOR UPDATE",
      );
      return client;
    } catch (e) {
      try {
        await client.query("ROLLBACK");
        client.release();
      } catch {
        client.release(true);
      }
      throw e;
    }
  }
  async load(client: PoolClient): Promise<State> {
    const state = emptyState();
    for (const name of collections) {
      const { rows } = await client.query(`SELECT body FROM cv_${name}`);
      (state[name] as unknown[]) = rows.map((r) => r.body);
    }
    const versions = await client.query(
      "SELECT file_id, body FROM cv_versions",
    );
    for (const file of state.files)
      file.versions = versions.rows
        .filter((v) => v.file_id === file.id)
        .map((v) => v.body)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    state.processed = (
      await client.query("SELECT id FROM cv_processed")
    ).rows.map((r) => r.id);
    state.activity.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    state.notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    state.backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return state;
  }
  async save(client: PoolClient, state: State) {
    // Remove children before parents when replacing state during recovery.
    for (const name of [...collections].reverse()) {
      const records = state[name] as { id: string }[];
      await client.query(
        `DELETE FROM cv_${name} WHERE NOT (id = ANY($1::text[]))`,
        [records.map((r) => r.id)],
      );
    }
    for (const name of collections) {
      const records = state[name] as { id: string }[];
      for (const record of records) {
        const body =
          name === "files" ? { ...record, versions: undefined } : record;
        await client.query(
          `INSERT INTO cv_${name}(id,body) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET body=excluded.body`,
          [record.id, JSON.stringify(body)],
        );
      }
    }
    const versions = state.files.flatMap((file) =>
      file.versions.map((v) => ({ fileId: file.id, version: v })),
    );
    await client.query(
      "DELETE FROM cv_versions WHERE NOT (id = ANY($1::text[]))",
      [versions.map((v) => v.version.id)],
    );
    for (const v of versions)
      await client.query(
        "INSERT INTO cv_versions(id,file_id,body) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        [v.version.id, v.fileId, JSON.stringify(v.version)],
      );
    await client.query(
      "DELETE FROM cv_processed WHERE NOT (id = ANY($1::text[]))",
      [state.processed],
    );
    for (const id of state.processed)
      await client.query(
        "INSERT INTO cv_processed(id) VALUES($1) ON CONFLICT DO NOTHING",
        [id],
      );
  }
  async finish(client: PoolClient, state: State, commit = true, write = true) {
    let destroy = false;
    try {
      if (commit) {
        if (write) await this.save(client, state);
        await client.query("COMMIT");
      } else await client.query("ROLLBACK");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroy = true;
      }
      throw error;
    } finally {
      if (destroy) client.release(true);
      else client.release();
    }
  }
  async close() {
    await this.pool.end();
  }
}
