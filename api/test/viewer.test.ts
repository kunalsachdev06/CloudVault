import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { renderViewer } from "../src/viewer.js";
import { createApp } from "../src/app.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const info = (name: string) => ({
  name,
  type: "application/octet-stream",
  rawUrl: "http://127.0.0.1:4000/content?raw=1",
});
test("modern Office and archives show safe extracted content; unknown and damaged formats show file details", async () => {
  const docx = Buffer.from(
    zipSync({
      "word/document.xml": strToU8(
        "<w:document><w:p><w:r><w:t>Document &lt;script&gt; text</w:t></w:r></w:p></w:document>",
      ),
    }),
  );
  const word = await renderViewer(docx, info("report.docx"));
  assert.match(word, /Document &lt;script&gt; text/);
  assert.doesNotMatch(word, /<script>/);
  const xlsx = Buffer.from(
    zipSync({
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Revenue</t></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>125</v></c></row></worksheet>',
      ),
    }),
  );
  const sheet = await renderViewer(xlsx, info("numbers.xlsx"));
  assert.match(sheet, /Revenue/);
  assert.match(sheet, /125/);
  const pptx = Buffer.from(
    zipSync({
      "ppt/slides/slide1.xml": strToU8(
        "<p:sld><a:t>Cloud architecture</a:t></p:sld>",
      ),
    }),
  );
  assert.match(
    await renderViewer(pptx, info("slides.pptx")),
    /Cloud architecture/,
  );
  const zip = Buffer.from(zipSync({ "notes.txt": strToU8("hello") }));
  assert.match(await renderViewer(zip, info("files.zip")), /notes.txt/);
  const binary = await renderViewer(
    Buffer.from([0, 1, 255]),
    info("application.exe"),
  );
  assert.match(binary, /00 01 ff/);
  assert.match(binary, /File information/);
  assert.doesNotMatch(binary, /Download original/);
  assert.match(
    await renderViewer(Buffer.from("invalid zip"), info("broken.docx")),
    /original bytes remain available/,
  );
  assert.match(
    await renderViewer(Buffer.alloc(0), info("empty.dat")),
    /This file is empty/,
  );
  const audio = await renderViewer(
    Buffer.from("audio bytes"),
    info("sound.mp3"),
  );
  assert.match(audio, /<audio controls/);
  assert.match(audio, /raw=1/);
});
test("every extension can upload, open through preview-only sharing and download with permission; media supports byte ranges", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloudvault-any-file-"));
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
    for (const name of [
      "archive.zip",
      "program.exe",
      "original.custom-extension",
      "empty.dat",
      "track.mp3",
    ]) {
      const bytes =
        name === "empty.dat" ? Buffer.alloc(0) : Buffer.from("0123456789");
      const reserved = (
        await app.inject({
          method: "POST",
          url: "/api/v1/uploads",
          headers: headers(owner),
          payload: {
            name,
            type: "application/octet-stream",
            bytes: bytes.length,
          },
        })
      ).json();
      assert.ok(reserved.uploadUrl);
      const upload = new URL(reserved.uploadUrl);
      const put = await app.inject({
        method: "PUT",
        url: upload.pathname + upload.search,
        headers: { "content-type": "application/octet-stream" },
        payload: bytes,
      });
      assert.equal(put.statusCode, 204, put.body);
      const file = (
        await app.inject({
          method: "POST",
          url: `/api/v1/uploads/${reserved.uploadId}/complete`,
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
      const view = await app.inject({
        method: "POST",
        url: `/api/v1/shared/${file.id}/view-url`,
        headers: headers(recipient),
        payload: {},
      });
      assert.equal(view.statusCode, 200, view.body);
      const path = new URL(view.json().url).pathname;
      const page = await app.inject({ url: path });
      assert.match(String(page.headers["content-type"]), /text\/html/);
      assert.match(page.body, new RegExp(name.replaceAll(".", "\\.")));
      assert.doesNotMatch(page.body, /Download original/);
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
      if (name === "track.mp3") {
        const range = await app.inject({
          url: path + "?raw=1",
          headers: { range: "bytes=2-5" },
        });
        assert.equal(range.statusCode, 206);
        assert.equal(range.body, "2345");
        assert.equal(range.headers["content-range"], "bytes 2-5/10");
      }
      const download = (
        await app.inject({
          method: "POST",
          url: `/api/v1/files/${file.id}/download-url`,
          headers: headers(owner),
          payload: {},
        })
      ).json();
      const data = await app.inject({ url: new URL(download.url).pathname });
      assert.deepEqual(data.rawPayload, bytes);
      assert.match(String(data.headers['content-security-policy']),/allow-downloads/);
    }
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
