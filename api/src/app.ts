import { SupabaseServices } from "./supabase.js";
import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { z, ZodError } from "zod";
import {
  randomUUID,
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, writeFile, appendFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { unlink } from "node:fs/promises";
import rateLimit from "@fastify/rate-limit";
import type { PoolClient } from "pg";
import { CloudServices, requireEnv } from "./cloud.js";
import { LocalRepository } from "./local-repository.js";
import { renderViewer } from "./viewer.js";
import { mediaMime, previewMime } from "./preview.js";
import { PostgresRepository } from "./repository.js";
import { registerFeatures, passwordHash } from "./features.js";
import { registerStorageEvents } from "./events.js";
import {
  emptyState,
  publicUser,
  type Person,
  type Version,
  type FileRecord,
  type Folder,
  type Activity,
  type Share,
  type State,
  type Upload,
  type Access,
} from "./models.js";

const MAX_BYTES = 25 * 1024 * 1024;
const QUOTA = 250 * 1024 * 1024;
const id = () => randomUUID();
const secret = () => randomBytes(32).toString("hex");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const now = () => new Date().toISOString();
const people = [
  { id: "kunal", name: "Kunal", email: "kunal@local.test", role: "admin" },
  { id: "alex", name: "Alex Morgan", email: "alex@local.test", role: "user" },
];
const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine(
    (v) => !/[\x00-\x1f\x7f]/.test(v),
    "Name contains control characters",
  );
function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode: status });
}

export async function createApp(
  options: { dataDir?: string; mode?: string } = {},
) {
  const mode = options.mode ?? process.env.APP_MODE ?? "development";
  if (
    !["development", "aws", "supabase"].includes(mode) ||
    (process.env.NODE_ENV === "production" && mode === "development")
  )
    throw new Error(
      "Local identity and storage adapters are development-only. Use APP_MODE=supabase or aws with the required configuration.",
    );
  const cloud = mode === "supabase" ? new SupabaseServices() : mode === "aws" ? new CloudServices() : undefined;
  if (cloud instanceof SupabaseServices) {
    const url = new URL(requireEnv("DATABASE_URL"));
    if (url.search || process.env.DB_SSL!=="true") throw new Error("Use DB_SSL=true and a database URL without query parameters.");
    await cloud.ready();
  }
  if (cloud) {
    requireEnv("DATABASE_URL");
    const publicOrigin = new URL(
      process.env.API_PUBLIC_URL ?? requireEnv("WEB_ORIGIN"),
    );
    if (publicOrigin.protocol !== "https:")
      throw new Error("Cloud viewer origin must use HTTPS.");
  }
  const repository = process.env.DATABASE_URL
    ? new PostgresRepository(process.env.DATABASE_URL, mode === "supabase")
    : undefined;
  if (repository) {
    if (cloud)
      await repository.pool.query(mode==="supabase" ? "SELECT id FROM cloudvault.cloudvault_lock WHERE id=1" : "SELECT id FROM cloudvault_lock WHERE id=1");
    else await repository.migrate();
  }
  const root = resolve(options.dataDir ?? process.env.DATA_DIR ?? ".data");
  if (!cloud) await mkdir(join(root, "objects"), { recursive: true });
  const localRepository = new LocalRepository(root);
  let state: State = cloud ? emptyState() : await localRepository.load();
  state = { ...emptyState(), ...state };
  if (!cloud && !state.users.length)
    state.users = people.map((p) => ({
      ...p,
      role: p.role as "admin" | "user",
      status: "active",
      verified: true,
      notificationsEnabled: true,
      passwordHash: passwordHash("CloudVault@123"),
      createdAt: now(),
    }));
  const sessions = new Map<string, Person>();
  const sessionExpiry = new Map<string, number>();
  const session = (person: Person) => {
    const token = secret();
    sessions.set(token, person);
    sessionExpiry.set(token, Date.now() + 8 * 3600_000);
    return token;
  };
  const revokeSessions = (userId: string) => {
    for (const [token, p] of sessions)
      if (p.id === userId) {
        sessions.delete(token);
        sessionExpiry.delete(token);
      }
  };
  const uploads = {
    get: (id: string) => state.uploads.find((u) => u.id === id),
    set: (id: string, u: Upload) => {
      state.uploads = state.uploads.filter((x) => x.id !== id);
      state.uploads.push(u);
    },
    values: () => state.uploads.values(),
  };
  const access = {
    get: (id: string) => state.access.find((a) => a.id === id),
    set: (id: string, a: Access) => {
      state.access = state.access.filter((x) => x.id !== id);
      state.access.push(a);
    },
  };
  let writeQueue = Promise.resolve();
  const save = () => {
    if (repository) return Promise.resolve();
    const snapshot = structuredClone(state);
    writeQueue = writeQueue
      .catch(() => undefined)
      .then(() => localRepository.save(snapshot));
    return writeQueue;
  };
  const event = (userId: string, action: string, fileName = "") => {
    state.activity.unshift({
      id: id(),
      userId,
      action,
      fileName,
      createdAt: now(),
    });
    state.activity = state.activity.slice(0, 5000);
  };
  const user = (req: FastifyRequest): Person => {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    const cached = token ? sessions.get(token) : undefined;
    const person = cached
      ? state.users.find((p) => p.id === cached.id)
      : undefined;
    if (
      person?.status === "suspended" ||
      (!cloud && token && (sessionExpiry.get(token) ?? 0) < Date.now())
    )
      fail(401, "Session expired or account suspended. Sign in again.");
    if (!person) fail(401, "Sign in to continue.");
    return person;
  };
  const owned = (fileId: string, person: Person, allowDeleted = false) => {
    const file = state.files.find(
      (f) =>
        f.id === fileId &&
        f.ownerId === person.id &&
        (allowDeleted || !f.deletedAt),
    );
    if (!file) fail(404, "File not found.");
    return file;
  };
  const visible = (f: FileRecord) => ({
    ...f,
    versions: f.versions.map((v) => ({ ...v })),
    ...f.versions.find((v) => v.id === f.currentVersionId),
    id: f.id,
  });
  const used = (userId: string) =>
    state.files
      .filter((f) => f.ownerId === userId)
      .reduce((n, f) => n + f.versions.reduce((a, v) => a + v.bytes, 0), 0);
  const reserved = (userId: string) =>
    state.uploads
      .filter(
        (u) => u.userId === userId && !u.completedId && u.expires > Date.now(),
      )
      .reduce((n, u) => n + u.bytes, 0);
  const folderCheck = (folderId: string | null, person: Person) => {
    if (
      folderId &&
      !state.folders.some((f) => f.id === folderId && f.ownerId === person.id)
    )
      fail(404, "Folder not found.");
  };
  const makeAccess = (
    file: FileRecord,
    mode: "view" | "download",
    base: string,
    versionId = file.currentVersionId,
    shareId?: string,
    permissionId?: string,
    userId?: string,
  ) => {
    if (cloud)
      base = (process.env.API_PUBLIC_URL ?? process.env.WEB_ORIGIN!).replace(
        /\/$/,
        "",
      );
    const token = secret();
    access.set(token, {
      id: token,
      fileId: file.id,
      versionId,
      mode,
      expires: Date.now() + 5 * 60_000,
      shareId,
      permissionId,
      userId,
    });
    return {
      url: `${base}/api/v1/content/${token}`,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  };
  class SafeLogController extends Fastify.LogController {
    constructor() {
      super({ disableRequestLogging: true });
    }
  }
  const app = Fastify({
    logger: process.env.LOG_LEVEL
      ? { level: process.env.LOG_LEVEL, redact: ["req.headers.authorization"] }
      : false,
    logController: new SafeLogController(),
    bodyLimit: MAX_BYTES,
  });
  await app.register(rateLimit, { max: 240, timeWindow: "1 minute" });
  let lastMaintenance = Date.now();
  let mutex = Promise.resolve();
  const leases = new Map<
    string,
    { release: () => void; client?: PoolClient; baseline?: string }
  >();
  app.addHook("onRequest", async (req) => {
    if (req.routeOptions.url === "/*" || req.routeOptions.url === "/health/live") return;
    const previous = mutex;
    let release!: () => void;
    mutex = new Promise<void>((r) => {
      release = r;
    });
    await previous;
    leases.set(req.id, { release });
    if (repository) {
      const client = await repository.begin();
      leases.get(req.id)!.client = client;
      state = await repository.load(client);
      if (!cloud && !state.users.length)
        state.users = people.map((p) => ({
          ...p,
          role: p.role as "admin" | "user",
          status: "active",
          verified: true,
          notificationsEnabled: true,
          passwordHash: passwordHash("CloudVault@123"),
          createdAt: now(),
        }));
    }
    leases.get(req.id)!.baseline = JSON.stringify(state);
    if (Date.now() - lastMaintenance > 60_000) {
      lastMaintenance = Date.now();
      for (const [token, expires] of sessionExpiry) {
        if (expires <= Date.now()) {
          sessions.delete(token);
          sessionExpiry.delete(token);
        }
      }
      try {
        await features.maintenance();
      } catch {
        app.log.warn("Background cleanup will be retried.");
      }
    }
  });
  app.addHook("preHandler", async (req) => {
    if (!cloud || !req.headers.authorization) return;
    if (req.routeOptions.url === "/*" || req.routeOptions.url === "/health/live") return;
    try {
      const token = req.headers.authorization.replace(/^Bearer /, "");
      if (state.processed.includes("revoked:" + hash(token)))
        fail(401, "Session revoked.");
      if (cloud instanceof SupabaseServices) {
        const {id,email,name,admin}=await cloud.identity(token);
        let person=state.users.find(p=>p.id===id);
        if (!person) {
          person={id,email,name,role:"user",status:"active",verified:true,notificationsEnabled:true,createdAt:now()};
          state.users.push(person);
        }
        if(person.status!=="active" || person.email.toLowerCase()!==email.toLowerCase()) fail(403,"Account unavailable.");
        person.role=admin?"admin":"user";
        sessions.set(token,person);
        sessionExpiry.set(token,Date.now()+60000);
        return;
      }
      const claims = await cloud.verifier.verify(token);
      const profile = await cloud.profile(token);
      let person = state.users.find((p) => p.id === claims.sub);
      if (!person) {
        person = {
          id: claims.sub,
          ...profile,
          role: "user",
          status: "active",
          verified: true,
          notificationsEnabled: true,
          createdAt: now(),
        };
        state.users.push(person);
      }
      person.role = (claims["cognito:groups"] ?? []).includes("ADMIN")
        ? "admin"
        : "user";
      sessions.set(token, person);
      sessionExpiry.set(token, claims.exp * 1000);
    } catch {
      fail(401, "Your session is invalid or expired. Sign in again.");
    }
  });
  app.addHook("onSend", async (req, _reply, payload) => {
    const lease = leases.get(req.id);
    if (lease) {
      // A failed load must never replace persistent data with the old snapshot.
      if (lease.baseline === undefined) {
        if (repository && lease.client) {
          const client = lease.client;
          lease.client = undefined;
          await repository.finish(client, state, false);
        }
        return payload;
      }
      const changed = lease.baseline !== JSON.stringify(state);
      if (repository && lease.client) {
        const client = lease.client;
        lease.client = undefined;
        await repository.finish(client, state, true, changed);
      } else if (changed) await save();
    }
    return payload;
  });
  app.addHook("onResponse", async (req, reply) => {
    const lease = leases.get(req.id);
    if (!lease) return;
    leases.delete(req.id);
    lease.release();
    app.log.info(
      {
        requestId: req.id,
        method: req.method,
        route: req.routeOptions.url,
        status: reply.statusCode,
      },
      "request completed",
    );
  });
  app.addHook("onRequestAbort", async (req) => {
    const lease = leases.get(req.id);
    if (!lease) return;
    try {
      if (repository && lease.client)
        await repository.finish(lease.client, state, false);
    } finally {
      leases.delete(req.id);
      lease.release();
    }
  });
  await app.register(cors, {
    origin: process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000",
    methods: ["GET", "POST", "PATCH", "DELETE", "PUT"],
  });
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) =>
    done(null, body),
  );
  app.setErrorHandler((error, _req, reply) => {
    const e = error as Error & { statusCode?: number };
    const providerStatus: Record<string, number> = {
      NotAuthorizedException: 401,
      UsernameExistsException: 409,
      CodeMismatchException: 400,
      ExpiredCodeException: 400,
      InvalidPasswordException: 400,
      UserNotConfirmedException: 403,
      PasswordResetRequiredException: 403,
      LimitExceededException: 429,
    };
    const status =
      error instanceof ZodError
        ? 400
        : (e.statusCode ?? providerStatus[e.name] ?? 500);
    if (status === 401 || status === 403) {
      const cached = sessions.get(
        _req.headers.authorization?.replace(/^Bearer /, "") ?? "",
      );
      event(
        cached?.id ?? "anonymous",
        "Denied request",
        _req.routeOptions.url ?? "Unknown route",
      );
    }
    reply.code(status).send({
      error: {
        message:
          status >= 500
            ? "An unexpected error occurred."
            : error instanceof ZodError
              ? error.issues[0]?.message
              : e.message,
      },
    });
  });
  app.get("/health/live", async () => ({ status: "ok", mode }));
  app.get("/health/ready", async () => {
    if (!cloud) await stat(root);
    return {
      status: "ok",
      storage: mode==="supabase" ? "Supabase Storage" : cloud ? "S3 configured" : "local filesystem",
      metadata: repository ? "PostgreSQL" : "local journal",
      awsConnected: mode==="aws",
    };
  });
  app.post("/api/v1/auth/logout", async (req) => {
    user(req);
    const token = req.headers.authorization!.replace(/^Bearer /, "");
    if (cloud) {
      await cloud.logout(token);
      state.processed.push("revoked:" + hash(token));
    }
    sessions.delete(token);
    sessionExpiry.delete(token);
    await save();
    return { ok: true };
  });
  app.get("/api/v1/me", async (req) => ({
    user: publicUser(user(req)),
    quota: QUOTA,
    usedBytes: used(user(req).id),
    mode,
  }));
  app.get("/api/v1/files", async (req) => {
    const person = user(req);
    return {
      files: state.files.filter((f) => f.ownerId === person.id).map(visible),
    };
  });
  app.get("/api/v1/folders", async (req) => {
    const actor = user(req);
    return {
    folders: state.folders.filter((f) => f.ownerId === actor.id),
    };
  });
  app.post("/api/v1/folders", async (req) => {
    const person = user(req);
    const input = z
      .object({
        name: nameSchema,
        parentId: z.string().nullable().default(null),
      })
      .parse(req.body);
    folderCheck(input.parentId, person);
    if (
      state.folders.some(
        (f) =>
          f.ownerId === person.id &&
          f.parentId === input.parentId &&
          f.name.toLowerCase() === input.name.toLowerCase(),
      )
    )
      fail(409, "A folder with this name already exists.");
    const folder = { id: id(), ownerId: person.id, ...input, createdAt: now() };
    state.folders.push(folder);
    event(person.id, "Created folder", folder.name);
    await save();
    return { folder };
  });
  app.post("/api/v1/uploads", async (req) => {
    const person = user(req);
    const input = z
      .object({
        name: nameSchema,
        bytes: z.number().int().min(0).max(MAX_BYTES),
        type: z.string().max(120).default("application/octet-stream"),
        folderId: z.string().nullable().default(null),
        fileId: z.string().optional(),
      })
      .parse(req.body);
    folderCheck(input.folderId, person);
    if (input.fileId) owned(input.fileId, person);
    if (used(person.id) + reserved(person.id) + input.bytes > QUOTA)
      fail(
        413,
        "Storage quota exceeded (250 MB, including versions and trash).",
      );
    const upload: Upload = {
      id: id(),
      userId: person.id,
      fileId: input.fileId ?? null,
      folderId: input.folderId,
      name: input.name,
      type: input.type,
      bytes: input.bytes,
      token: secret(),
      expires: Date.now() + 15 * 60_000,
      written: false,
    };
    uploads.set(upload.id, upload);
    await save();
    if (cloud instanceof CloudServices) {
      upload.cloudKey = `users/${person.id}/files/${input.fileId ?? upload.id}/${upload.id}`;
      return {
        uploadId: upload.id,
        uploadUrl: await cloud.uploadUrl(
          upload.cloudKey,
          upload.type,
          upload.bytes,
        ),
        uploadHeaders: {
          "Content-Type": upload.type,
          "x-amz-server-side-encryption": "aws:kms",
          "x-amz-server-side-encryption-aws-kms-key-id": cloud.kms,
        },
        maxBytes: MAX_BYTES,
      };
    }
    return {
      uploadId: upload.id,
      uploadUrl: `${cloud ? new URL(process.env.API_PUBLIC_URL ?? process.env.WEB_ORIGIN!).origin : req.protocol+"://"+req.host}/api/v1/uploads/${upload.id}/content?token=${upload.token}`,
      maxBytes: MAX_BYTES,
    };
  });
  // Uploaded files are opaque bytes, even when their MIME type is JSON or text.
  app.register(async (uploadRoutes) => {
    uploadRoutes.removeAllContentTypeParsers();
    uploadRoutes.addContentTypeParser(
      "*",
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );
    uploadRoutes.put<{
      Params: { id: string };
      Querystring: { token?: string };
    }>("/api/v1/uploads/:id/content", async (req, reply) => {
      if (cloud instanceof CloudServices) fail(404, "Upload directly to the signed S3 URL.");
      const upload = uploads.get(req.params.id);
      if (
        !upload ||
        upload.expires < Date.now() ||
        !req.query.token ||
        Buffer.byteLength(req.query.token) !==
          Buffer.byteLength(upload.token) ||
        !timingSafeEqual(
          Buffer.from(req.query.token),
          Buffer.from(upload.token),
        )
      )
        fail(403, "Upload authorization is invalid or expired.");
      if (state.users.find((p) => p.id === upload.userId)?.status !== "active")
        fail(403, "Account access is suspended.");
      if (upload.written) fail(409, "This upload already has content.");
      const body =
        req.body === undefined && upload.bytes === 0
          ? Buffer.alloc(0)
          : req.body;
      if (!Buffer.isBuffer(body) || body.length !== upload.bytes)
        fail(400, "Uploaded bytes do not match the reserved size.");
      upload.written = true;
      const version: Version = {
        id: id(),
        bytes: body.length,
        type: upload.type,
        createdAt: now(),
        checksum: createHash("sha256").update(body).digest("hex"),
      };
      try {
        if (cloud instanceof SupabaseServices) {
          upload.version=await cloud.put(upload.userId,version,body);
          return reply.code(204).send();
        }
        await writeFile(join(root, "objects", version.id), body, {
          flag: "wx",
        });
        upload.version = version;
      } catch (e) {
        upload.written = false;
        throw e;
      }
      return reply.code(204).send();
    });
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/uploads/:id/complete",
    async (req) => {
      const person = user(req),
        upload = uploads.get(req.params.id);
      if (!upload || upload.userId !== person.id)
        fail(404, "Upload not found.");
      if (upload.completedId)
        return { file: visible(owned(upload.completedId, person, true)) };
      if (upload.expires < Date.now()) fail(410, "Upload session expired.");
      if (cloud instanceof CloudServices && upload.cloudKey && !upload.version)
        upload.version = await cloud.verifyObject(
          upload.cloudKey,
          upload.bytes,
          upload.type,
        );
      if (!upload.version)
        fail(409, "Upload content before completing this upload.");
      const version = upload.version;
      if (!cloud) {
        const info = await stat(join(root, "objects", version.id));
        if (info.size !== upload.bytes)
          fail(409, "Stored object verification failed.");
      }
      let file: FileRecord;
      if (!upload.fileId) folderCheck(upload.folderId, person);
      if (upload.completedId)
        return { file: visible(owned(upload.completedId, person, true)) };
      if (upload.fileId) {
        file = owned(upload.fileId, person);
        file.versions.push(version);
        file.currentVersionId = version.id;
        file.updatedAt = now();
      } else {
        file = {
          id: id(),
          ownerId: person.id,
          folderId: upload.folderId,
          name: upload.name,
          versions: [version],
          currentVersionId: version.id,
          createdAt: now(),
          updatedAt: now(),
          deletedAt: null,
        };
        state.files.push(file);
      }
      upload.completedId = file.id;
      event(
        person.id,
        upload.fileId ? "Uploaded new version" : "Uploaded file",
        file.name,
      );
      features.notice(
        person.id,
        "Upload complete",
        file.name + " is ready.",
        file.id,
      );
      await save();
      return { file: visible(file) };
    },
  );
  app.patch<{ Params: { id: string } }>("/api/v1/files/:id", async (req) => {
    const person = user(req),
      file = owned(req.params.id, person);
    const input = z
      .object({
        name: nameSchema.optional(),
        folderId: z.string().nullable().optional(),
      })
      .parse(req.body);
    if (input.folderId !== undefined) {
      folderCheck(input.folderId, person);
      file.folderId = input.folderId;
    }
    if (input.name) file.name = input.name;
    file.updatedAt = now();
    event(person.id, "Updated file", file.name);
    await save();
    return { file: visible(file) };
  });
  app.delete<{ Params: { id: string } }>("/api/v1/files/:id", async (req) => {
    const person = user(req),
      file = owned(req.params.id, person);
    file.deletedAt = now();
    event(person.id, "Moved to trash", file.name);
    await save();
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/files/:id/restore",
    async (req) => {
      const person = user(req),
        file = owned(req.params.id, person, true);
      file.deletedAt = null;
      event(person.id, "Restored file", file.name);
      await save();
      return { file: visible(file) };
    },
  );
  for (const action of ["view", "download"] as const)
    app.post<{ Params: { id: string } }>(
      `/api/v1/files/:id/${action}-url`,
      async (req) => {
        const person = user(req),
          file = owned(req.params.id, person);
        event(
          person.id,
          action === "view" ? "Requested preview" : "Requested download",
          file.name,
        );
        await save();
        if (cloud instanceof CloudServices && action === "download")
          return {
            url: await cloud.documentUrl(
              file.versions.find((v) => v.id === file.currentVersionId)!,
              file.name,
              action,
            ),
          };
        return makeAccess(
          file,
          action,
          `${req.protocol}://${req.host}`,
          file.currentVersionId,
          undefined,
          undefined,
          person.id,
        );
      },
    );
  app.get<{ Params: { token: string }; Querystring: { raw?: string } }>(
    "/api/v1/content/:token",
    async (req, reply) => {
      const cap = access.get(req.params.token);
      if (!cap || cap.expires < Date.now())
        fail(403, "Document access expired.");
      const file = state.files.find((f) => f.id === cap.fileId && !f.deletedAt);
      if (!file) fail(404, "File not found.");
      if (cap.shareId) {
        const share = state.shares.find((s) => s.id === cap.shareId);
        if (
          !share ||
          share.revokedAt ||
          Date.parse(share.expiresAt) < Date.now()
        )
          fail(403, "Share is no longer available.");
      }
      if (
        cap.permissionId &&
        !state.permissions.some(
          (p) => p.id === cap.permissionId && !p.revokedAt,
        )
      )
        fail(403, "Access was revoked.");
      const actorId =
        cap.userId ??
        (!cap.shareId && !cap.permissionId ? file.ownerId : undefined);
      if (
        actorId &&
        state.users.find((p) => p.id === actorId)?.status !== "active"
      )
        fail(403, "Account access is suspended.");
      const version = file.versions.find((v) => v.id === cap.versionId);
      if (!version) fail(404, "Version no longer exists.");
      const permission = cap.permissionId
        ? state.permissions.find((p) => p.id === cap.permissionId)
        : undefined;
      if (permission?.permission === "view" && cap.mode === "download")
        fail(403, "Download permission was removed.");
      reply
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer");
      if (cloud instanceof CloudServices && cap.mode === "download")
        return reply.redirect(
          await cloud.documentUrl(version, file.name, "download"),
        );
      const bytes = cloud
        ? await cloud.read(version)
        : await readFile(join(root, "objects", version.id));
      const inlineType = previewMime(version.type, file.name),
        mediaType = mediaMime(version.type, file.name);
      if (cap.mode === "view" && mediaType && req.query.raw === "1") {
        reply.type(mediaType).header("Accept-Ranges", "bytes");
        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2]) || !bytes.length)
            return reply
              .code(416)
              .header("Content-Range", `bytes */${bytes.length}`)
              .send();
          const start = match[1]
              ? Number(match[1])
              : Math.max(0, bytes.length - Number(match[2])),
            end = match[1]
              ? match[2]
                ? Math.min(Number(match[2]), bytes.length - 1)
                : bytes.length - 1
              : bytes.length - 1;
          if (
            start > end ||
            start >= bytes.length ||
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end)
          )
            return reply
              .code(416)
              .header("Content-Range", `bytes */${bytes.length}`)
              .send();
          return reply
            .code(206)
            .header("Content-Range", `bytes ${start}-${end}/${bytes.length}`)
            .send(bytes.subarray(start, end + 1));
        }
        return reply.send(bytes);
      }
      if (cap.mode === "view" && (!inlineType || !bytes.length)) {
        const base = cloud
          ? (process.env.API_PUBLIC_URL ?? process.env.WEB_ORIGIN!)
          : `${req.protocol}://${req.host}`;
        const canDownload = !permission || permission.permission === "download";
        const downloadUrl = canDownload
          ? cloud instanceof CloudServices
            ? await cloud.documentUrl(version, file.name, "download")
            : makeAccess(
                file,
                "download",
                base,
                version.id,
                cap.shareId,
                cap.permissionId,
                cap.userId,
              ).url
          : undefined;
        const html = await renderViewer(bytes, {
          name: file.name,
          type: version.type,
          rawUrl: base + `/api/v1/content/${cap.id}?raw=1`,
          downloadUrl,
        });
        return reply
          .type("text/html; charset=utf-8")
          .header("Content-Disposition", "inline")
          .header(
            "Content-Security-Policy",
            "sandbox allow-downloads; default-src 'none'; style-src 'unsafe-inline'; media-src 'self'",
          )
          .send(html);
      }
      reply
        .header(
          "Content-Security-Policy",
          cap.mode === "download"
            ? "sandbox allow-downloads; default-src 'none'"
            : "sandbox; default-src 'none'",
        )
        .header(
          "Content-Disposition",
          `${cap.mode === "view" ? "inline" : "attachment"}; filename="document"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, "%27")}`,
        )
        .type(inlineType ?? "application/octet-stream");
      return reply.send(bytes);
    },
  );
  app.post<{ Params: { id: string; versionId: string } }>(
    "/api/v1/files/:id/versions/:versionId/restore",
    async (req) => {
      const person = user(req),
        file = owned(req.params.id, person),
        original = file.versions.find((v) => v.id === req.params.versionId);
      if (!original) fail(404, "Version not found.");
      if (used(person.id) + reserved(person.id) + original.bytes > QUOTA)
        fail(413, "Storage quota exceeded.");
      let version: Version;
      if (cloud) {
        version = await cloud.restore(original, cloud instanceof SupabaseServices ? person.id : original.objectKey!);
      } else {
        const bytes = await readFile(join(root, "objects", original.id));
        version = { ...original, id: id(), createdAt: now() };
        await writeFile(join(root, "objects", version.id), bytes, {
          flag: "wx",
        });
      }
      file.versions.push(version);
      file.currentVersionId = version.id;
      file.updatedAt = now();
      event(person.id, "Restored previous version", file.name);
      await save();
      return { file: visible(file) };
    },
  );
  app.get("/api/v1/shares", async (req) => {
    const actor = user(req);
    return {
    shares: state.shares
      .filter((s) => s.ownerId === actor.id)
      .map(({ tokenHash, ...s }) => ({
        ...s,
        fileName:
          state.files.find((f) => f.id === s.fileId)?.name ??
          "Unavailable file",
      })),
    };
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/files/:id/shares",
    async (req) => {
      const person = user(req),
        file = owned(req.params.id, person);
      const { hours } = z
        .object({ hours: z.number().int().min(1).max(168) })
        .parse(req.body);
      const token = secret();
      const share: Share = {
        id: id(),
        fileId: file.id,
        ownerId: person.id,
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(),
        revokedAt: null,
      };
      state.shares.push(share);
      event(person.id, "Created share link", file.name);
      await save();
      return { id: share.id, token, expiresAt: share.expiresAt };
    },
  );
  app.delete<{ Params: { id: string } }>("/api/v1/shares/:id", async (req) => {
    const person = user(req),
      share = state.shares.find(
        (s) => s.id === req.params.id && s.ownerId === person.id,
      );
    if (!share) fail(404, "Share not found.");
    share.revokedAt = now();
    event(person.id, "Revoked share");
    await save();
    return { ok: true };
  });
  app.post("/api/v1/share-access", async (req) => {
    const { token } = z
      .object({ token: z.string().length(64) })
      .parse(req.body);
    const share = state.shares.find(
      (s) =>
        s.tokenHash === hash(token) &&
        !s.revokedAt &&
        Date.parse(s.expiresAt) > Date.now(),
    );
    if (!share) fail(404, "Share is unavailable or expired.");
    const file = state.files.find((f) => f.id === share.fileId && !f.deletedAt);
    if (!file) fail(404, "File is unavailable.");
    if (cloud instanceof CloudServices)
      return {
        name: file.name,
        url: await cloud.documentUrl(
          file.versions.find((v) => v.id === file.currentVersionId)!,
          file.name,
          "download",
        ),
      };
    return {
      name: file.name,
      ...makeAccess(
        file,
        "download",
        `${req.protocol}://${req.host}`,
        file.currentVersionId,
        share.id,
      ),
    };
  });
  app.get("/api/v1/activity", async (req) => {
    const actor = user(req);
    return {
    activity: state.activity
      .filter((a) => a.userId === actor.id)
      .slice(0, 100),
    };
  });
  app.get("/api/v1/admin/overview", async (req) => {
    if (user(req).role !== "admin") fail(403, "Administrator access required.");
    return {
      users: state.users.map(publicUser),
      files: state.files.length,
      bytes: state.files.reduce(
        (n, f) => n + f.versions.reduce((a, v) => a + v.bytes, 0),
        0,
      ),
      activity: state.activity.slice(0, 100),
    };
  });
  const removeVersion = async (v: Version) => {
    if (cloud) await cloud.remove(v);
    else
      try {
        await unlink(join(root, "objects", v.id));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
  };
  const features = registerFeatures(app, {
    state: () => state,
    save,
    user,
    owned,
    event,
    root,
    cloud,
    session,
    revokeSessions,
    visible,
    removeVersion,
    access: (f, mode, base, permissionId, userId) =>
      makeAccess(
        f,
        mode,
        base,
        f.currentVersionId,
        undefined,
        permissionId,
        userId,
      ),
  });
  if (mode!=="supabase") registerStorageEvents(app, { state: () => state, save, event });
  app.addHook("onClose", async () => {
    await writeQueue;
    await repository?.close();
  });
  return app;
}
