import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { PGlite } from "@electric-sql/pglite";
import { metadataDDL, PostgresRepository } from "../src/repository.js";
import { emptyState } from "../src/models.js";
import { LocalRepository } from "../src/local-repository.js";
import type { PoolClient } from "pg";

test("credential auth, named permissions, notifications, suspension, purge and local disaster recovery", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-features-"));
  const app = await createApp({ dataDir: dir });
  try {
    const call = (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      url: string,
      token = "",
      payload?: unknown,
    ) =>
      app.inject({
        method,
        url,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload ? { payload } : {}),
      });
    const login = async (email: string, password = "CloudVault@123") => {
      const r = await call("POST", "/api/v1/auth/login", "", {
        email,
        password,
      });
      assert.equal(r.statusCode, 200, r.body);
      return r.json().token;
    };
    const admin = await login("kunal@local.test"),
      alex = await login("alex@local.test");
    assert.equal(
      (
        await call("POST", "/api/v1/auth/login", "", {
          email: "alex@local.test",
          password: "wrong",
        })
      ).statusCode,
      401,
    );
    const registered = await call("POST", "/api/v1/auth/register", "", {
      name: "Taylor",
      email: "taylor@local.test",
      password: "TaylorMock123",
    });
    assert.equal(registered.statusCode, 200);
    assert.equal(
      (
        await call("POST", "/api/v1/auth/login", "", {
          email: "taylor@local.test",
          password: "TaylorMock123",
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await call("POST", "/api/v1/auth/verify", "", {
          email: "taylor@local.test",
          code: registered.json().mockCode,
        })
      ).statusCode,
      200,
    );
    const taylor = await login("taylor@local.test", "TaylorMock123");
    assert.equal(
      (
        await call("PATCH", "/api/v1/me", taylor, { name: "Taylor Updated" })
      ).json().user.name,
      "Taylor Updated",
    );
    const folder = (
      await call("POST", "/api/v1/folders", admin, { name: "Original" })
    ).json().folder;
    const sub = (
      await call("POST", "/api/v1/folders", admin, {
        name: "Child",
        parentId: folder.id,
      })
    ).json().folder;
    assert.equal(
      (
        await call("PATCH", `/api/v1/folders/${folder.id}`, admin, {
          parentId: sub.id,
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (await call("DELETE", `/api/v1/folders/${folder.id}`, admin)).statusCode,
      409,
    );
    await call("DELETE", `/api/v1/folders/${sub.id}`, admin);
    assert.equal(
      (
        await call("PATCH", `/api/v1/folders/${folder.id}`, admin, {
          name: "Renamed",
        })
      ).statusCode,
      200,
    );
    const content = Buffer.from("%PDF-1.4\nmock test document");
    const reservation = (
      await call("POST", "/api/v1/uploads", admin, {
        name: "test.pdf",
        bytes: content.length,
        type: "application/pdf",
        folderId: folder.id,
      })
    ).json();
    await app.inject({
      method: "PUT",
      url:
        new URL(reservation.uploadUrl).pathname +
        new URL(reservation.uploadUrl).search,
      headers: { "content-type": "application/octet-stream" },
      payload: content,
    });
    const file = (
      await call(
        "POST",
        `/api/v1/uploads/${reservation.uploadId}/complete`,
        admin,
        {},
      )
    ).json().file;
    const permission = (
      await call("POST", `/api/v1/files/${file.id}/permissions`, admin, {
        email: "alex@local.test",
        permission: "view",
      })
    ).json().permission;
    assert.equal(
      (await call("GET", "/api/v1/shared", alex)).json().files.length,
      1,
    );
    const analytics = (
      await call("GET", "/api/v1/analytics?offset=-330", admin)
    ).json();
    assert.equal(analytics.daily.length, 7);
    assert.equal(
      analytics.daily.reduce(
        (n: number, d: { uploads: number }) => n + d.uploads,
        0,
      ),
      1,
    );
    assert.equal(
      (await call("POST", `/api/v1/shared/${file.id}/download-url`, alex, {}))
        .statusCode,
      403,
    );
    const opened = await call(
      "POST",
      `/api/v1/shared/${file.id}/view-url`,
      alex,
      {},
    );
    assert.equal(opened.statusCode, 200);
    const accessPath = new URL(opened.json().url).pathname;
    assert.equal((await app.inject({ url: accessPath })).statusCode, 200);
    const notes = (await call("GET", "/api/v1/notifications", alex)).json()
      .notifications;
    assert.equal(notes[0].title, "A document was shared with you");
    await call("PATCH", `/api/v1/notifications/${notes[0].id}`, alex, {});
    assert.ok(
      (await call("GET", "/api/v1/notifications", alex)).json().notifications[0]
        .readAt,
    );
    assert.equal(
      (await call("PATCH", `/api/v1/notifications/${notes[0].id}`, admin, {}))
        .statusCode,
      404,
    );
    await call(
      "DELETE",
      `/api/v1/files/${file.id}/permissions/${permission.id}`,
      admin,
    );
    assert.equal((await app.inject({ url: accessPath })).statusCode, 403);
    assert.equal(
      (await call("GET", "/api/v1/admin/users", alex)).statusCode,
      403,
    );
    await call("PATCH", "/api/v1/admin/users/alex", admin, {
      status: "suspended",
    });
    assert.equal((await call("GET", "/api/v1/me", alex)).statusCode, 401);
    assert.equal(
      (
        await call("POST", "/api/v1/auth/login", "", {
          email: "alex@local.test",
          password: "CloudVault@123",
        })
      ).statusCode,
      401,
    );
    await call("PATCH", "/api/v1/admin/users/alex", admin, {
      status: "active",
    });
    await login("alex@local.test");
    assert.equal(
      (
        await call("PATCH", "/api/v1/admin/users/kunal", admin, {
          status: "suspended",
        })
      ).statusCode,
      400,
    );
    const backup = (
      await call("POST", "/api/v1/admin/backups", admin, {})
    ).json().backup;
    assert.equal(backup.fileCount, 1);
    assert.equal(
      (
        await call(
          "POST",
          `/api/v1/admin/backups/${backup.id}/download`,
          admin,
          {},
        )
      ).headers["content-type"],
      "application/zip",
    );
    await call("DELETE", `/api/v1/files/${file.id}`, admin);
    assert.equal(
      (await call("DELETE", `/api/v1/files/${file.id}/permanent`, admin))
        .statusCode,
      200,
    );
    assert.equal(
      (await call("GET", "/api/v1/files", admin)).json().files.length,
      0,
    );
    assert.equal(
      (
        await call(
          "POST",
          `/api/v1/admin/backups/${backup.id}/restore`,
          admin,
          { confirmation: "BAD" },
        )
      ).statusCode,
      400,
    );
    assert.equal(
      (
        await call(
          "POST",
          `/api/v1/admin/backups/${backup.id}/restore`,
          admin,
          { confirmation: "RESTORE" },
        )
      ).statusCode,
      200,
    );
    assert.equal(
      (await call("GET", "/api/v1/files", admin)).json().files.length,
      1,
    );
    const restored = (
      await call("POST", `/api/v1/files/${file.id}/download-url`, admin, {})
    ).json();
    assert.deepEqual(
      (await app.inject({ url: new URL(restored.url).pathname })).rawPayload,
      content,
    );
    const reset = (
      await call("POST", "/api/v1/auth/forgot", "", {
        email: "taylor@local.test",
      })
    ).json();
    assert.equal(
      (
        await call("POST", "/api/v1/auth/reset", "", {
          email: "taylor@local.test",
          code: reset.mockCode,
          password: "NewTaylorMock123",
        })
      ).statusCode,
      200,
    );
    assert.equal((await call("GET", "/api/v1/me", taylor)).statusCode, 401);
    await login("taylor@local.test", "NewTaylorMock123");
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("bounded local generations recover from an interrupted newest metadata write", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-snapshots-"));
  try {
    const repository = new LocalRepository(dir);
    await repository.load();
    const state = emptyState();
    state.processed = ["first"];
    await repository.save(state);
    state.processed = ["second"];
    await repository.save(state);
    state.processed = ["third"];
    await repository.save(state);
    const files = (await readdir(join(dir, "metadata"))).sort();
    assert.equal(files.length, 2);
    assert.deepEqual((await repository.load()).processed, ["third"]);
    await writeFile(join(dir, "metadata", files.at(-1)!), "{interrupted");
    assert.deepEqual((await repository.load()).processed, ["second"]);
    // A successful save after recovery must retain the last valid generation.
    state.processed = ["fourth"];
    await repository.save(state);
    const recoveredFiles = (await readdir(join(dir, "metadata"))).sort();
    assert.equal(recoveredFiles.length, 2);
    await writeFile(
      join(dir, "metadata", recoveredFiles.at(-1)!),
      "{interrupted again",
    );
    assert.deepEqual((await repository.load()).processed, ["second"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PostgreSQL schema and normalized metadata roundtrip execute in embedded PostgreSQL", async () => {
  const db = new PGlite();
  try {
    await db.exec(metadataDDL);
    const repository = Object.create(
      PostgresRepository.prototype,
    ) as PostgresRepository;
    const client = {
      query: (sql: string, params?: unknown[]) => db.query(sql, params),
    } as unknown as PoolClient;
    const state = emptyState();
    state.users.push({
      id: "test",
      name: "Person",
      email: "test@local.test",
      role: "user",
      status: "active",
      verified: true,
      notificationsEnabled: true,
      createdAt: new Date().toISOString(),
    });
    state.files.push({
      id: "file",
      ownerId: "test",
      folderId: null,
      name: "a.pdf",
      versions: [
        {
          id: "version",
          bytes: 10,
          type: "application/pdf",
          createdAt: new Date().toISOString(),
          checksum: "abc",
        },
      ],
      currentVersionId: "version",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    });
    await repository.save(client, state);
    const loaded = await repository.load(client);
    assert.equal(loaded.files[0].versions.length, 1);
    assert.equal(loaded.users[0].email, "test@local.test");
    loaded.files = [];
    await repository.save(client, loaded);
    assert.equal((await repository.load(client)).files.length, 0);
    assert.equal((await db.query("SELECT * FROM cv_versions")).rows.length, 0);
  } finally {
    await db.close();
  }
});
