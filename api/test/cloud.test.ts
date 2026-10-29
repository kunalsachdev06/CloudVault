import { test } from "node:test";
import assert from "node:assert/strict";
import { CloudServices } from "../src/cloud.js";
import { S3Client } from "@aws-sdk/client-s3";
import { handler } from "../src/jobs/storage-worker.js";
test("S3 reservations sign encryption and size; verification rejects mismatched objects", async () => {
  const cloud = Object.create(CloudServices.prototype) as CloudServices;
  const s3 = new S3Client({
    region: "us-east-1",
    credentials: {
      accessKeyId: "MOCK_ACCESS_KEY",
      secretAccessKey: "MOCK_SECRET_FOR_TESTS_ONLY",
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  Object.assign(cloud, { s3, bucket: "cloudvault-test", kms: "mock-key" });
  const url = new URL(
    await cloud.uploadUrl(
      "users/test/files/test/version",
      "application/pdf",
      10,
    ),
  );
  assert.equal(url.hostname, "cloudvault-test.s3.us-east-1.amazonaws.com");
  assert.match(
    url.searchParams.get("X-Amz-SignedHeaders") ?? "",
    /content-length/,
  );
  assert.equal(url.searchParams.has("x-amz-checksum-crc32"), false);
  Object.assign(cloud, {
    s3: {
      send: async () => ({
        ContentLength: 10,
        ContentType: "application/pdf",
        VersionId: "storage-v1",
        ServerSideEncryption: "aws:kms",
        SSEKMSKeyId: "mock-key",
        ETag: "abc",
      }),
    },
  });
  const version = await cloud.verifyObject("key", 10, "application/pdf");
  assert.equal(version.storageVersionId, "storage-v1");
  assert.equal(version.objectKey, "key");
  await assert.rejects(
    () => cloud.verifyObject("key", 11, "application/pdf"),
    /does not match/,
  );
  Object.assign(cloud, {
    s3: {
      send: async () => ({
        ContentLength: 10,
        ContentType: "application/pdf",
        ServerSideEncryption: "aws:kms",
      }),
    },
  });
  await assert.rejects(
    () => cloud.verifyObject("key", 10, "application/pdf"),
    /does not match/,
  );
  Object.assign(cloud, {
    s3: {
      send: async () => ({
        ContentLength: 10,
        ContentType: "application/pdf",
        VersionId: "null",
        ServerSideEncryption: "aws:kms",
        SSEKMSKeyId: "mock-key",
      }),
    },
  });
  await assert.rejects(
    () => cloud.verifyObject("key", 10, "application/pdf"),
    /does not match/,
  );
  Object.assign(cloud, {
    s3: {
      send: async () => ({
        ContentLength: 10,
        Body: { transformToByteArray: async () => Buffer.from("short") },
      }),
    },
  });
  await assert.rejects(() => cloud.read(version), /incomplete/);
});
test("queue worker acknowledges successes and returns only failed messages for retry", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    bucket: process.env.S3_BUCKET,
    url: process.env.EVENT_API_URL,
    secret: process.env.INTERNAL_EVENT_SECRET,
  };
  process.env.S3_BUCKET = "test-bucket";
  process.env.EVENT_API_URL = "https://example.invalid";
  process.env.INTERNAL_EVENT_SECRET = "mock-service-secret-32-characters-only";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response("{}", { status: 200 });
  };
  try {
    const record = {
      eventName: "ObjectCreated:Put",
      s3: {
        bucket: { name: "test-bucket" },
        object: { key: "users/test/files/a", versionId: "1", sequencer: "abc" },
      },
    };
    const result = await handler({
      Records: [
        { messageId: "good", body: JSON.stringify({ Records: [record] }) },
        { messageId: "bad", body: "invalid json" },
        { messageId: "test", body: JSON.stringify({ Event: "s3:TestEvent" }) },
      ],
    });
    assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: "bad" }]);
    assert.equal(calls, 1);
    globalThis.fetch = async () => new Response("{}", { status: 503 });
    assert.deepEqual(
      (
        await handler({
          Records: [
            { messageId: "retry", body: JSON.stringify({ Records: [record] }) },
          ],
        })
      ).batchItemFailures,
      [{ itemIdentifier: "retry" }],
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      S3_BUCKET: originalEnv.bucket,
      EVENT_API_URL: originalEnv.url,
      INTERNAL_EVENT_SECRET: originalEnv.secret,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
