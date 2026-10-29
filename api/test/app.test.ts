import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";

test("private upload lifecycle, isolation, versions, trash and share revocation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-test-"));
  const app = await createApp({ dataDir: dir });
  try {
    const login = async (userId: string) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: {
            email: userId + "@local.test",
            password: "CloudVault@123",
          },
        })
      ).json().token;
    const a = await login("kunal"),
      b = await login("alex");
    const headers = (t: string) => ({ authorization: `Bearer ${t}` });
    assert.equal((await app.inject({ url: "/api/v1/files" })).statusCode, 401);
    assert.equal(
      (await app.inject({ url: "/api/v1/admin/overview", headers: headers(b) }))
        .statusCode,
      403,
    );
    const reserve = async (fileId?: string) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/uploads",
          headers: headers(a),
          payload: {
            name: "../../notes.txt",
            bytes: 5,
            type: "text/plain",
            fileId,
          },
        })
      ).json();
    const upload = await reserve();
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/uploads/${upload.uploadId}/complete`,
          headers: headers(a),
          payload: {},
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await app.inject({
          method: "PUT",
          url: new URL(upload.uploadUrl).pathname + "?token=bad",
          headers: { "content-type": "application/octet-stream" },
          payload: Buffer.from("hello"),
        })
      ).statusCode,
      403,
    );
    const put = await app.inject({
      method: "PUT",
      url:
        new URL(upload.uploadUrl).pathname + new URL(upload.uploadUrl).search,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from("hello"),
    });
    assert.equal(put.statusCode, 204);
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/uploads/${upload.uploadId}/complete`,
          headers: headers(b),
          payload: {},
        })
      ).statusCode,
      404,
    );
    const complete = () =>
      app.inject({
        method: "POST",
        url: `/api/v1/uploads/${upload.uploadId}/complete`,
        headers: headers(a),
        payload: {},
      });
    const results = await Promise.all([complete(), complete()]);
    assert.equal(results[0].json().file.id, results[1].json().file.id);
    const file = results[0].json().file;
    assert.equal(
      (await app.inject({ url: "/api/v1/files", headers: headers(a) })).json()
        .files.length,
      1,
    );
    assert.equal(
      (await app.inject({ url: "/api/v1/files", headers: headers(b) })).json()
        .files.length,
      0,
    );
    for (const route of ["view-url", "download-url", "shares"])
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/files/${file.id}/${route}`,
            headers: headers(b),
            payload: { hours: 1 },
          })
        ).statusCode,
        404,
      );
    const opened = await app.inject({
      method: "POST",
      url: `/api/v1/files/${file.id}/view-url`,
      headers: headers(a),
      payload: {},
    });
    const content = await app.inject({
      url: new URL(opened.json().url).pathname,
    });
    assert.equal(content.body, "hello");
    assert.match(content.headers["content-disposition"] as string, /inline/);
    const v2 = await reserve(file.id);
    await app.inject({
      method: "PUT",
      url: new URL(v2.uploadUrl).pathname + new URL(v2.uploadUrl).search,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from("world"),
    });
    const newFile = (
      await app.inject({
        method: "POST",
        url: `/api/v1/uploads/${v2.uploadId}/complete`,
        headers: headers(a),
        payload: {},
      })
    ).json().file;
    assert.equal(newFile.versions.length, 2);
    const restored = (
      await app.inject({
        method: "POST",
        url: `/api/v1/files/${file.id}/versions/${file.versions[0].id}/restore`,
        headers: headers(a),
        payload: {},
      })
    ).json().file;
    assert.equal(restored.versions.length, 3);
    const share = (
      await app.inject({
        method: "POST",
        url: `/api/v1/files/${file.id}/shares`,
        headers: headers(a),
        payload: { hours: 1 },
      })
    ).json();
    const shared = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/share-access",
        payload: { token: share.token },
      });
    const cap = (await shared()).json();
    assert.equal(
      (await app.inject({ url: new URL(cap.url).pathname })).body,
      "hello",
    );
    await app.inject({
      method: "DELETE",
      url: `/api/v1/shares/${share.id}`,
      headers: headers(a),
    });
    assert.equal((await shared()).statusCode, 404);
    assert.equal(
      (await app.inject({ url: new URL(cap.url).pathname })).statusCode,
      403,
    );
    await app.inject({
      method: "DELETE",
      url: `/api/v1/files/${file.id}`,
      headers: headers(a),
    });
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/files/${file.id}/view-url`,
          headers: headers(a),
          payload: {},
        })
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/files/${file.id}/restore`,
          headers: headers(b),
          payload: {},
        })
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/files/${file.id}/restore`,
          headers: headers(a),
          payload: {},
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/uploads",
          headers: headers(a),
          payload: {
            name: "big.pdf",
            bytes: 26 * 1048576,
            type: "application/pdf",
          },
        })
      ).statusCode,
      400,
    );
    await app.close();
    const restarted = await createApp({ dataDir: dir });
    try {
      const token = (
        await restarted.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: { email: "kunal@local.test", password: "CloudVault@123" },
        })
      ).json().token;
      assert.equal(
        (
          await restarted.inject({
            url: "/api/v1/files",
            headers: headers(token),
          })
        ).json().files[0].versions.length,
        3,
      );
    } finally {
      await restarted.close();
    }
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("production configuration refuses development identity and storage", async () => {
  await assert.rejects(
    () => createApp({ mode: "production" }),
    /development-only/,
  );
});
