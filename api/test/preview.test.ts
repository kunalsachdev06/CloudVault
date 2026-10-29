import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { previewMime } from "../src/preview.js";
test("preview-only recipients can safely open untyped text, while download and active content remain restricted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-preview-"));
  const app = await createApp({ dataDir: dir });
  try {
    const login = async (email: string) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: { email, password: "CloudVault@123" },
        })
      ).json().token;
    const owner = await login("kunal@local.test"),
      recipient = await login("alex@local.test");
    const headers = (token: string) => ({ authorization: `Bearer ${token}` });
    const text = Buffer.from(
      '<script>alert("literal text")</script>\nA readable document.',
    );
    const reservation = (
      await app.inject({
        method: "POST",
        url: "/api/v1/uploads",
        headers: headers(owner),
        payload: {
          name: "notes.txt",
          type: "application/octet-stream",
          bytes: text.length,
        },
      })
    ).json();
    const uploadUrl = new URL(reservation.uploadUrl);
    await app.inject({
      method: "PUT",
      url: uploadUrl.pathname + uploadUrl.search,
      headers: { "content-type": "application/octet-stream" },
      payload: text,
    });
    const file = (
      await app.inject({
        method: "POST",
        url: `/api/v1/uploads/${reservation.uploadId}/complete`,
        headers: headers(owner),
        payload: {},
      })
    ).json().file;
    await app.inject({
      method: "POST",
      url: `/api/v1/files/${file.id}/permissions`,
      headers: headers(owner),
      payload: { email: "alex@local.test", permission: "view" },
    });
    const result = await app.inject({
      method: "POST",
      url: `/api/v1/shared/${file.id}/view-url`,
      headers: headers(recipient),
      payload: {},
    });
    assert.equal(result.statusCode, 200, result.body);
    const content = await app.inject({
      url: new URL(result.json().url).pathname,
    });
    assert.equal(content.body, text.toString());
    assert.match(String(content.headers["content-type"]), /^text\/plain/);
    assert.match(String(content.headers["content-disposition"]), /^inline/);
    assert.equal(content.headers["x-content-type-options"], "nosniff");
    assert.match(String(content.headers["content-security-policy"]), /sandbox/);
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/shared/${file.id}/download-url`,
          headers: headers(recipient),
          payload: {},
        })
      ).statusCode,
      403,
    );
    assert.equal(
      previewMime("text/html", "page.html"),
      "text/plain; charset=utf-8",
    );
    assert.equal(
      previewMime("image/svg+xml", "image.svg"),
      "text/plain; charset=utf-8",
    );
    assert.equal(previewMime("application/zip", "data.zip"), null);
    assert.equal(
      previewMime("application/octet-stream", "notes.txt"),
      "text/plain; charset=utf-8",
    );
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
