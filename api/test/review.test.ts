import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { LocalRepository } from "../src/local-repository.js";
import { PostgresRepository, metadataDDL } from "../src/repository.js";
import { emptyState } from "../src/models.js";
import type { PoolClient } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { zipSync, strToU8 } from "fflate";
import { renderViewer } from "../src/viewer.js";
import { requestHeaders } from "../../frontend/app/request-headers.js";
import { previewMime, mediaMime } from "../src/preview.js";

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-review-"));
  const app = await createApp({ dataDir: dir });
  const login = async (email: string) => {
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "CloudVault@123" },
    });
    assert.equal(r.statusCode, 200, r.body);
    return { authorization: `Bearer ${r.json().token}` };
  };
  return {
    app,
    dir,
    login,
    close: async () => {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("upload accepts raw JSON and text bytes without parsing their contents", async () => {
  const f = await fixture();
  try {
    const headers = await f.login("alex@local.test");
    for (const type of [
      "application/json",
      "text/plain",
      "application/octet-stream",
    ]) {
      const bytes = Buffer.from("{ invalid JSON is still a valid file }\r\n");
      const reservation = await f.app.inject({
        method: "POST",
        url: "/api/v1/uploads",
        headers,
        payload: { name: "source.txt", bytes: bytes.length, type },
      });
      const r = reservation.json();
      const put = await f.app.inject({
        method: "PUT",
        url: new URL(r.uploadUrl).pathname + new URL(r.uploadUrl).search,
        headers: { "content-type": type },
        payload: bytes,
      });
      assert.equal(put.statusCode, 204, put.body);
      const complete = await f.app.inject({
        method: "POST",
        url: `/api/v1/uploads/${r.uploadId}/complete`,
        headers,
      });
      assert.equal(complete.statusCode, 200, complete.body);
      const access = await f.app.inject({
        method: "POST",
        url: `/api/v1/files/${complete.json().file.id}/download-url`,
        headers,
      });
      const download = await f.app.inject(new URL(access.json().url).pathname);
      assert.deepEqual(download.rawPayload, bytes);
    }
  } finally {
    await f.close();
  }
});

test("suspension blocks outstanding owner access and upload capabilities", async () => {
  const f = await fixture();
  try {
    const headers = await f.login("alex@local.test"),
      admin = await f.login("kunal@local.test");
    const reserve = async () =>
      (
        await f.app.inject({
          method: "POST",
          url: "/api/v1/uploads",
          headers,
          payload: { name: "file.dat", bytes: 3 },
        })
      ).json();
    const first = await reserve();
    await f.app.inject({
      method: "PUT",
      url: new URL(first.uploadUrl).pathname + new URL(first.uploadUrl).search,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from("abc"),
    });
    const complete = await f.app.inject({
      method: "POST",
      url: `/api/v1/uploads/${first.uploadId}/complete`,
      headers,
    });
    const access = await f.app.inject({
      method: "POST",
      url: `/api/v1/files/${complete.json().file.id}/download-url`,
      headers,
    });
    const pending = await reserve();
    await f.app.inject({
      method: "PATCH",
      url: "/api/v1/admin/users/alex",
      headers: admin,
      payload: { status: "suspended" },
    });
    assert.equal(
      (await f.app.inject(new URL(access.json().url).pathname)).statusCode,
      403,
    );
    assert.equal(
      (
        await f.app.inject({
          method: "PUT",
          url:
            new URL(pending.uploadUrl).pathname +
            new URL(pending.uploadUrl).search,
          headers: { "content-type": "application/octet-stream" },
          payload: Buffer.from("abc"),
        })
      ).statusCode,
      403,
    );
  } finally {
    await f.close();
  }
});

test("restoring a version preserves space reserved for pending uploads", async () => {
  const f = await fixture();
  try {
    await f.login("alex@local.test");
    await f.app.close();
    const repo = new LocalRepository(f.dir),
      state = await repo.load();
    const time = new Date().toISOString();
    state.files.push({
      id: "file",
      ownerId: "alex",
      folderId: null,
      name: "large.dat",
      createdAt: time,
      updatedAt: time,
      deletedAt: null,
      currentVersionId: "version-0",
      versions: Array.from({ length: 9 }, (_, i) => ({
          id: `version-${i}`,
          bytes: 25 * 1024 * 1024,
          type: "application/octet-stream",
          createdAt: time,
          checksum: "unused",
      })),
    });
    state.uploads.push({
      id: "pending",
      userId: "alex",
      fileId: null,
      folderId: null,
      name: "pending.dat",
      type: "application/octet-stream",
      bytes: 1,
      token: "test",
      expires: Date.now() + 60000,
      written: false,
    });
    await repo.save(state);
    const app = await createApp({ dataDir: f.dir });
    try {
      const auth = (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: { email: "alex@local.test", password: "CloudVault@123" },
        })
      ).json().token;
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/files/file/versions/version-0/restore",
        headers: { authorization: `Bearer ${auth}` },
      });
      assert.equal(res.statusCode, 413, res.body);
    } finally {
      await app.close();
    }
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("PostgreSQL restore can remove users with owned files and folders", async () => {
  const db = new PGlite(),
    repo = Object.create(PostgresRepository.prototype) as PostgresRepository;
  const client = {
    query: (sql: string, params?: unknown[]) => db.query(sql, params),
  } as unknown as PoolClient;
  try {
    await db.exec(metadataDDL);
    const state = emptyState(),
      time = new Date().toISOString();
    state.users.push({
      id: "new-user",
      name: "New",
      email: "new@local.test",
      role: "user",
      status: "active",
      verified: true,
      notificationsEnabled: true,
      createdAt: time,
    });
    state.folders.push({
      id: "folder",
      ownerId: "new-user",
      name: "Owned",
      parentId: null,
      createdAt: time,
    });
    state.files.push({
      id: "file",
      ownerId: "new-user",
      name: "Owned",
      folderId: "folder",
      createdAt: time,
      updatedAt: time,
      deletedAt: null,
      currentVersionId: "v",
      versions: [
        {
          id: "v",
          bytes: 0,
          type: "application/octet-stream",
          createdAt: time,
          checksum: "",
        },
      ],
    });
    await repo.save(client, state);
    await repo.save(client, emptyState());
    assert.equal((await repo.load(client)).users.length, 0);
  } finally {
    await db.close();
  }
});

test("failed PostgreSQL commits roll back before releasing the pooled connection", async () => {
  const repo = Object.create(
    PostgresRepository.prototype,
  ) as PostgresRepository;
  const calls: string[] = [];
  repo.save = async () => {
    throw new Error("write failed");
  };
  const client = {
    query: async (sql: string) => {
      calls.push(sql);
    },
    release: () => calls.push("release"),
  } as unknown as PoolClient;
  await assert.rejects(repo.finish(client, emptyState()), /write failed/);
  assert.deepEqual(calls, ["ROLLBACK", "release"]);
});

test("empty Office XML cells do not swallow the following populated cell", async () => {
  const bytes = Buffer.from(
    zipSync({
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><row r="1"><c r="A1" s="1"/><c r="B1"><v>125</v></c></row></worksheet>',
      ),
    }),
  );
  const html = await renderViewer(bytes, {
    name: "report.xlsx",
    type: "application/octet-stream",
    rawUrl: "/raw",
  });
  assert.match(html, /<small>B1<\/small>125/);
  assert.doesNotMatch(html, /<small>A1<\/small>125/);
});

test("browser request headers allow bodyless deletion and preserve caller headers", async () => {
  const f = await fixture();
  try {
    const auth = await f.login("alex@local.test");
    const created = await f.app.inject({
      method: "POST",
      url: "/api/v1/folders",
      headers: auth,
      payload: { name: "Temporary review folder" },
    });
    const headers = requestHeaders(
      { method: "DELETE", headers: new Headers({ "x-review": "yes" }) },
      auth.authorization.slice(7),
    );
    assert.equal(headers.get("x-review"), "yes");
    const deleted = await f.app.inject({
      method: "DELETE",
      url: `/api/v1/folders/${created.json().folder.id}`,
      headers: Object.fromEntries(headers.entries()),
    });
    assert.equal(deleted.statusCode, 200, deleted.body);
  } finally {
    await f.close();
  }
});

test("special JavaScript property names remain ordinary unknown file types", async () => {
  for (const ext of ["constructor", "__proto__", "toString"]) {
    assert.equal(previewMime("application/octet-stream", `file.${ext}`), null);
    assert.equal(mediaMime("application/octet-stream", `file.${ext}`), null);
    assert.match(
      await renderViewer(Buffer.from("data"), {
        name: `file.${ext}`,
        type: "application/octet-stream",
        rawUrl: "/raw",
      }),
      /File information/,
    );
  }
});

test("database load failures roll back without saving stale in-memory state", async () => {
  const previous = process.env.DATABASE_URL;
  const original = {
    migrate: PostgresRepository.prototype.migrate,
    begin: PostgresRepository.prototype.begin,
    load: PostgresRepository.prototype.load,
    finish: PostgresRepository.prototype.finish,
  };
  const outcomes: boolean[] = [];
  process.env.DATABASE_URL = "postgresql://mock.invalid/cloudvault";
  PostgresRepository.prototype.migrate = async () => {};
  PostgresRepository.prototype.begin = async () => ({}) as PoolClient;
  PostgresRepository.prototype.load = async () => {
    throw new Error("read failed");
  };
  PostgresRepository.prototype.finish = async (
    _client,
    _state,
    commit = true,
  ) => {
    outcomes.push(commit);
  };
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-db-failure-"));
  try {
    const app = await createApp({ dataDir: dir });
    try {
      assert.equal((await app.inject("/api/v1/files")).statusCode, 500);
      assert.deepEqual(outcomes, [false]);
      assert.equal((await app.inject("/api/v1/files")).statusCode, 500);
      assert.deepEqual(outcomes, [false, false]);
    } finally {
      await app.close();
    }
  } finally {
    Object.assign(PostgresRepository.prototype, original);
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
