import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { readFile, writeFile, unlink, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import type { State, Person, FileRecord, Version } from "./models.js";
import { publicUser } from "./models.js";
import type { SupabaseServices } from "./supabase.js";
import { CloudServices } from "./cloud.js";
import { previewMime } from "./preview.js";
const id = () => randomUUID(),
  now = () => new Date().toISOString(),
  hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const passwordHash = (password: string) => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
};
const validPassword = (password: string, encoded = "") => {
  const [salt, digest] = encoded.split(":");
  if (!salt || !digest) return false;
  const actual = scryptSync(password, salt, 64),
    expected = Buffer.from(digest, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode: status });
}
const email = z.email().transform((v) => v.toLowerCase()),
  password = z.string().min(8).max(128),
  name = z.string().trim().min(1).max(180);
type Context = {
  state: () => State;
  save: () => Promise<void>;
  user: (r: FastifyRequest) => Person;
  owned: (id: string, user: Person, deleted?: boolean) => FileRecord;
  event: (userId: string, action: string, fileName?: string) => void;
  root: string;
  cloud?: CloudServices | SupabaseServices;
  session: (person: Person) => string;
  revokeSessions: (userId: string) => void;
  visible: (f: FileRecord) => unknown;
  removeVersion: (v: Version) => Promise<void>;
  access: (
    f: FileRecord,
    mode: "view" | "download",
    base: string,
    permissionId?: string,
    userId?: string,
  ) => { url: string };
};
export function registerFeatures(app: FastifyInstance, c: Context) {
  const admin = (r: FastifyRequest) => {
    const p = c.user(r);
    if (p.role !== "admin") fail(403, "Administrator access required.");
    return p;
  };
  const notice = (
    userId: string,
    title: string,
    message: string,
    fileId?: string,
  ) => {
    if (
      c.state().users.find((p) => p.id === userId)?.notificationsEnabled !==
      false
    )
      c.state().notifications.unshift({
        id: id(),
        userId,
        title,
        message,
        fileId,
        createdAt: now(),
        readAt: null,
      });
  };
  app.get<{ Querystring: { offset?: string } }>(
    "/api/v1/analytics",
    async (req) => {
      const p = c.user(req),
        offset = z.coerce
          .number()
          .int()
          .min(-840)
          .max(840)
          .default(0)
          .parse(req.query.offset);
      const day = (time: number) =>
        new Date(time - offset * 60_000).toISOString().slice(0, 10);
      const daily = Array.from({ length: 7 }, (_, i) => ({
        day: day(Date.now() - (6 - i) * 86400_000),
        uploads: 0,
        downloads: 0,
        shares: 0,
      }));
      for (const event of c.state().activity.filter((e) => e.userId === p.id)) {
        const bucket = daily.find(
          (d) => d.day === day(Date.parse(event.createdAt)),
        );
        if (!bucket) continue;
        if (event.action.startsWith("Uploaded")) bucket.uploads++;
        if (
          event.action === "Requested download" ||
          event.action === "Requested shared download"
        )
          bucket.downloads++;
        if (
          event.action === "Created share link" ||
          event.action === "Shared with a user"
        )
          bucket.shares++;
      }
      return { daily, retainedEvents: c.state().activity.length };
    },
  );
  app.post("/api/v1/auth/login", async (req) => {
    const input = z
      .object({ email, password: z.string().max(128) })
      .parse(req.body);
    if (c.cloud) return c.cloud.login(input.email, input.password);
    const p = c.state().users.find((p) => p.email === input.email);
    if (
      !p ||
      !validPassword(input.password, p.passwordHash) ||
      p.status !== "active"
    ) {
      c.event(p?.id ?? "anonymous", "Failed sign-in", input.email);
      await c.save();
      fail(401, "Email or password is incorrect, or the account is suspended.");
    }
    if (!p.verified) fail(403, "Verify your email before signing in.");
    const token = c.session(p);
    c.event(p.id, "Signed in");
    await c.save();
    return { token, user: publicUser(p) };
  });
  app.post("/api/v1/auth/register", async (req) => {
    const input = z.object({ email, password, name }).parse(req.body);
    if (c.cloud) {
      await c.cloud.signup(input.email, input.password, input.name);
      return { requiresVerification: true };
    }
    if (c.state().users.some((p) => p.email === input.email))
      fail(409, "An account already uses this email.");
    const p: Person = {
      id: id(),
      name: input.name,
      email: input.email,
      role: "user",
      status: "active",
      verified: false,
      notificationsEnabled: true,
      passwordHash: passwordHash(input.password),
      createdAt: now(),
    };
    c.state().users.push(p);
    const code = randomBytes(3).toString("hex");
    c.state().resets.push({
      id: id(),
      userId: p.id,
      purpose: "verify",
      tokenHash: hash(code),
      expires: Date.now() + 30 * 60_000,
    });
    await c.save();
    return { requiresVerification: true, mockCode: code };
  });
  app.post("/api/v1/auth/verify", async (req) => {
    const input = z
      .object({ email, code: z.string().min(1).max(128) })
      .parse(req.body);
    if (c.cloud) {
      await c.cloud.confirm(input.email, input.code);
      return { ok: true };
    }
    const p = c.state().users.find((p) => p.email === input.email),
      r = c
        .state()
        .resets.find(
          (r) =>
            r.userId === p?.id &&
            r.purpose === "verify" &&
            r.tokenHash === hash(input.code) &&
            r.expires > Date.now(),
        );
    if (!p || !r) fail(400, "Verification code is invalid or expired.");
    p.verified = true;
    c.state().resets = c.state().resets.filter((x) => x.id !== r.id);
    notice(
      p.id,
      "Welcome to CloudVault",
      "Your account is ready. Upload your first document.",
    );
    c.event(p.id, "Verified email");
    await c.save();
    return { ok: true };
  });
  app.post("/api/v1/auth/forgot", async (req) => {
    const { email: address } = z.object({ email }).parse(req.body);
    if (c.cloud) {
      try {
        await c.cloud.forgot(address);
      } catch (e) {
        if ((e as Error).name !== "UserNotFoundException") throw e;
      }
      return { ok: true };
    }
    const p = c.state().users.find((p) => p.email === address);
    if (!p) return { ok: true };
    const code = randomBytes(3).toString("hex");
    c.state().resets = c
      .state()
      .resets.filter((r) => r.userId !== p.id || r.purpose !== "reset");
    c.state().resets.push({
      id: id(),
      userId: p.id,
      purpose: "reset",
      tokenHash: hash(code),
      expires: Date.now() + 15 * 60_000,
    });
    await c.save();
    return { ok: true, mockCode: code };
  });
  app.post("/api/v1/auth/reset", async (req) => {
    const input = z
      .object({ email, code: z.string().min(1).max(128), password })
      .parse(req.body);
    if (c.cloud) {
      await c.cloud.reset(input.email, input.code, input.password);
      return { ok: true };
    }
    const p = c.state().users.find((p) => p.email === input.email),
      r = c
        .state()
        .resets.find(
          (r) =>
            r.userId === p?.id &&
            r.purpose === "reset" &&
            r.tokenHash === hash(input.code) &&
            r.expires > Date.now(),
        );
    if (!p || !r) fail(400, "Reset code is invalid or expired.");
    p.passwordHash = passwordHash(input.password);
    c.state().resets = c.state().resets.filter((x) => x.id !== r.id);
    c.revokeSessions(p.id);
    c.event(p.id, "Reset password");
    await c.save();
    return { ok: true };
  });
  app.post("/api/v1/auth/refresh", async (req) => {
    if (!c.cloud) fail(400, "Sign in again to renew a mock session.");
    return c.cloud.refresh(
      z.object({ refreshToken: z.string().min(1) }).parse(req.body)
        .refreshToken,
    );
  });
  app.patch("/api/v1/me", async (req) => {
    const p = c.user(req),
      input = z
        .object({
          name: name.optional(),
          notificationsEnabled: z.boolean().optional(),
        })
        .parse(req.body);
    Object.assign(p, input);
    c.event(p.id, "Updated profile");
    await c.save();
    return { user: publicUser(p) };
  });
  app.post("/api/v1/me/password", async (req) => {
    const p = c.user(req),
      input = z
        .object({ previous: z.string().max(128), password })
        .parse(req.body);
    if (c.cloud) {
      await c.cloud.change(
        req.headers.authorization!.slice(7),
        input.previous,
        input.password,
      );
    } else {
      if (!validPassword(input.previous, p.passwordHash))
        fail(400, "Current password is incorrect.");
      p.passwordHash = passwordHash(input.password);
    }
    c.event(p.id, "Changed password");
    await c.save();
    return { ok: true };
  });
  app.get("/api/v1/notifications", async (req) => {
    const actor=c.user(req);
    return {
    notifications: c
      .state()
      .notifications.filter((n) => n.userId === actor.id)
      .slice(0, 100),
    };
  });
  app.patch<{ Params: { id: string } }>(
    "/api/v1/notifications/:id",
    async (req) => {
      const p = c.user(req);
      if (req.params.id === "all")
        c.state()
          .notifications.filter((n) => n.userId === p.id)
          .forEach((n) => (n.readAt = now()));
      else {
        const n = c
          .state()
          .notifications.find(
            (n) => n.id === req.params.id && n.userId === p.id,
          );
        if (!n) fail(404, "Notification not found.");
        n.readAt = now();
      }
      await c.save();
      return { ok: true };
    },
  );
  app.patch<{ Params: { id: string } }>("/api/v1/folders/:id", async (req) => {
    const p = c.user(req),
      folder = c
        .state()
        .folders.find((f) => f.id === req.params.id && f.ownerId === p.id);
    if (!folder) fail(404, "Folder not found.");
    const input = z
      .object({
        name: name.optional(),
        parentId: z.string().nullable().optional(),
      })
      .parse(req.body);
    let parent =
      input.parentId === undefined ? folder.parentId : input.parentId;
    if (
      parent &&
      !c.state().folders.some((f) => f.id === parent && f.ownerId === p.id)
    )
      fail(404, "Parent folder not found.");
    for (let cursor = parent; cursor;) {
      if (cursor === folder.id)
        fail(400, "A folder cannot be moved into itself or a descendant.");
      cursor = c.state().folders.find((f) => f.id === cursor)?.parentId ?? null;
    }
    const newName = input.name ?? folder.name;
    if (
      c
        .state()
        .folders.some(
          (f) =>
            f.id !== folder.id &&
            f.ownerId === p.id &&
            f.parentId === parent &&
            f.name.toLowerCase() === newName.toLowerCase(),
        )
    )
      fail(409, "A folder with this name already exists.");
    folder.name = newName;
    folder.parentId = parent;
    c.event(p.id, "Updated folder", folder.name);
    await c.save();
    return { folder };
  });
  app.delete<{ Params: { id: string } }>("/api/v1/folders/:id", async (req) => {
    const p = c.user(req),
      folder = c
        .state()
        .folders.find((f) => f.id === req.params.id && f.ownerId === p.id);
    if (!folder) fail(404, "Folder not found.");
    if (
      c.state().folders.some((f) => f.parentId === folder.id) ||
      c.state().files.some((f) => f.folderId === folder.id)
    )
      fail(
        409,
        "Move or permanently remove the folder’s contents before deleting it.",
      );
    c.state().folders = c.state().folders.filter((f) => f.id !== folder.id);
    c.event(p.id, "Deleted empty folder", folder.name);
    await c.save();
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>(
    "/api/v1/files/:id/permanent",
    async (req) => {
      const p = c.user(req),
        file = c.owned(req.params.id, p, true);
      if (!file.deletedAt) fail(409, "Move the file to trash first.");
      for (const v of file.versions) await c.removeVersion(v);
      c.state().files = c.state().files.filter((f) => f.id !== file.id);
      c.state().shares = c.state().shares.filter((s) => s.fileId !== file.id);
      c.state().permissions = c
        .state()
        .permissions.filter((s) => s.fileId !== file.id);
      c.state().access = c.state().access.filter((a) => a.fileId !== file.id);
      c.event(p.id, "Permanently deleted file", file.name);
      await c.save();
      return { ok: true };
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/v1/files/:id/permissions",
    async (req) => {
      const p = c.user(req);
      c.owned(req.params.id, p);
      return {
        permissions: c
          .state()
          .permissions.filter((s) => s.fileId === req.params.id && !s.revokedAt)
          .map((s) => ({
            ...s,
            email: c.state().users.find((p) => p.id === s.recipientId)?.email,
          })),
      };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/files/:id/permissions",
    async (req) => {
      const p = c.user(req),
        file = c.owned(req.params.id, p),
        input = z
          .object({ email, permission: z.enum(["view", "download"]) })
          .parse(req.body),
        recipient = c
          .state()
          .users.find((u) => u.email === input.email && u.status === "active");
      if (!recipient)
        fail(
          404,
          "Recipient must have an active CloudVault account and have signed in at least once.",
        );
      if (recipient.id === p.id) fail(400, "You already own this file.");
      let permission = c
        .state()
        .permissions.find(
          (x) =>
            x.fileId === file.id &&
            x.recipientId === recipient.id &&
            !x.revokedAt,
        );
      if (permission) permission.permission = input.permission;
      else {
        permission = {
          id: id(),
          fileId: file.id,
          ownerId: p.id,
          recipientId: recipient.id,
          permission: input.permission,
          createdAt: now(),
          revokedAt: null,
        };
        c.state().permissions.push(permission);
      }
      notice(
        recipient.id,
        "A document was shared with you",
        `${p.name} shared ${file.name}.`,
        file.id,
      );
      c.event(p.id, "Shared with a user", file.name);
      await c.save();
      return { permission };
    },
  );
  app.delete<{ Params: { id: string; permissionId: string } }>(
    "/api/v1/files/:id/permissions/:permissionId",
    async (req) => {
      const p = c.user(req);
      c.owned(req.params.id, p);
      const permission = c
        .state()
        .permissions.find(
          (x) => x.id === req.params.permissionId && x.fileId === req.params.id,
        );
      if (!permission) fail(404, "Permission not found.");
      permission.revokedAt = now();
      c.event(p.id, "Revoked user access");
      await c.save();
      return { ok: true };
    },
  );
  app.get("/api/v1/shared", async (req) => {
    const p = c.user(req);
    return {
      files: c
        .state()
        .permissions.filter((x) => x.recipientId === p.id && !x.revokedAt)
        .flatMap((x) => {
          const f = c
            .state()
            .files.find((f) => f.id === x.fileId && !f.deletedAt);
          return f
            ? [
                {
                  ...(c.visible(f) as object),
                  permission: x.permission,
                  permissionId: x.id,
                  ownerName: c.state().users.find((u) => u.id === f.ownerId)
                    ?.name,
                },
              ]
            : [];
        }),
    };
  });
  for (const mode of ["view", "download"] as const)
    app.post<{ Params: { id: string } }>(
      `/api/v1/shared/:id/${mode}-url`,
      async (req) => {
        const p = c.user(req),
          permission = c
            .state()
            .permissions.find(
              (x) =>
                x.fileId === req.params.id &&
                x.recipientId === p.id &&
                !x.revokedAt,
            ),
          file = c
            .state()
            .files.find((f) => f.id === req.params.id && !f.deletedAt);
        if (!permission || !file) fail(404, "Shared file not found.");
        if (mode === "download" && permission.permission !== "download")
          fail(403, "The owner granted preview access only.");
        c.event(p.id, "Requested shared " + mode, file.name);
        await c.save();
        if (c.cloud instanceof CloudServices && mode === "download")
          return {
            url: await c.cloud.documentUrl(
              file.versions.find((v) => v.id === file.currentVersionId)!,
              file.name,
              mode,
            ),
          };
        return c.access(
          file,
          mode,
          `${req.protocol}://${req.host}`,
          permission.id,
          p.id,
        );
      },
    );
  app.get("/api/v1/admin/users", async (req) => {
    admin(req);
    return {
      users: c.state().users.map((p) => ({
        ...publicUser(p),
        files: c.state().files.filter((f) => f.ownerId === p.id).length,
        bytes: c
          .state()
          .files.filter((f) => f.ownerId === p.id)
          .reduce((n, f) => n + f.versions.reduce((a, v) => a + v.bytes, 0), 0),
      })),
    };
  });
  app.patch<{ Params: { id: string } }>(
    "/api/v1/admin/users/:id",
    async (req) => {
      const actor = admin(req),
        p = c.state().users.find((p) => p.id === req.params.id);
      if (!p) fail(404, "User not found.");
      const { status } = z
        .object({ status: z.enum(["active", "suspended"]) })
        .parse(req.body);
      if (p.id === actor.id) fail(400, "You cannot suspend your own account.");
      if (p.role === "admin")
        fail(403, "Manage administrator access through the identity provider.");
      if (c.cloud)
        await c.cloud.suspend(
          p.cognitoUsername ?? p.id,
          status === "suspended",
        );
      p.status = status;
      c.revokeSessions(p.id);
      c.event(
        actor.id,
        status === "suspended" ? "Suspended user" : "Reactivated user",
        p.email,
      );
      await c.save();
      return { user: publicUser(p) };
    },
  );
  app.get("/api/v1/admin/activity", async (req) => {
    admin(req);
    return {
      activity: c
        .state()
        .activity.slice(0, 500)
        .map((a) => ({
          ...a,
          userName:
            c.state().users.find((p) => p.id === a.userId)?.name ?? "Unknown",
        })),
    };
  });
  app.get("/api/v1/admin/security", async (req) => {
    admin(req);
    return {
      events: c
        .state()
        .activity.filter((a) =>
          /Failed|Suspended|Revoked|password|Denied/i.test(a.action),
        )
        .slice(0, 100),
      controls: {
        identity: c.cloud ? (c.cloud instanceof CloudServices?"Cognito":"Supabase Auth") : "Mock credentials",
        encryption: c.cloud
          ? (c.cloud instanceof CloudServices?"S3 SSE-KMS":"Supabase managed storage")
          : "Local development files are not encrypted",
        database: process.env.DATABASE_URL ? "PostgreSQL" : "Local snapshots",
        directPublicFileRoutes: false,
        bucketPolicy: c.cloud
          ? "Private document bucket"
          : "Not applicable in local mode",
      },
    };
  });
  app.get("/api/v1/admin/health", async (req) => {
    admin(req);
    return {
      checkedAt: now(),
      mode: c.cloud ? (c.cloud instanceof CloudServices?"aws":"supabase") : "development",
      services: [
        {
          name: "API",
          status: "healthy",
          detail: "Responding to authenticated requests",
        },
        {
          name: "Metadata",
          status: "healthy",
          detail: process.env.DATABASE_URL
            ? "PostgreSQL transaction active"
            : "Local metadata snapshots available",
        },
        {
          name: "Document storage",
          status: c.cloud ? "configured" : "local",
          detail: c.cloud
            ? "Private object storage configured"
            : "Local filesystem",
        },
        {
          name: "Service monitoring",
          status: "external",
          detail:
            "Review provider logs and metrics",
        },
      ],
    };
  });
  async function maintenance() {
    const expired = c
      .state()
      .uploads.filter((u) => !u.completedId && u.expires < Date.now());
    for (const u of expired) {
      if (u.version) await c.removeVersion(u.version);
      else if (c.cloud instanceof CloudServices && u.cloudKey) await c.cloud.discardUpload(u.cloudKey);
    }
    c.state().uploads = c.state().uploads.filter((u) => u.expires > Date.now());
    c.state().access = c.state().access.filter((a) => a.expires > Date.now());
    c.state().resets = c.state().resets.filter((r) => r.expires > Date.now());
    if (!c.cloud) {
      const referenced = new Set(
        c.state().files.flatMap((f) => f.versions.map((v) => v.id)),
      );
      for (const u of c.state().uploads)
        if (!u.completedId && u.version) referenced.add(u.version.id);
      for (const object of await readdir(join(c.root, "objects")))
        if (z.uuid().safeParse(object).success && !referenced.has(object))
          await unlink(join(c.root, "objects", object));
    }
    return expired.length;
  }
  app.post("/api/v1/admin/maintenance", async (req) => {
    const p = admin(req);
    const removed = await maintenance();
    c.event(p.id, "Cleaned expired upload sessions");
    await c.save();
    return { removed };
  });
  app.get("/api/v1/admin/backups", async (req) => {
    admin(req);
    return {
      backups: c.state().backups,
      mode: c.cloud ? (c.cloud instanceof CloudServices?"aws":"supabase") : "local",
      instructions: c.cloud
        ? "Back up metadata and document objects separately."
        : "Local snapshots contain metadata and file versions. Restoration replaces the workspace.",
    };
  });
  app.post("/api/v1/admin/backups", async (req) => {
    const p = admin(req);
    if (c.cloud)
      fail(
        409,
        "Use provider recovery tools.",
      );
    await mkdir(join(c.root, "backups"), { recursive: true });
    const backup = {
      id: id(),
      createdAt: now(),
      fileCount: c.state().files.length,
      bytes: 0,
    };
    const snapshot = structuredClone(c.state());
    snapshot.access = [];
    snapshot.uploads = [];
    snapshot.resets = [];
    const entries: Record<string, Uint8Array> = {
      "manifest.json": strToU8(
        JSON.stringify({ format: "cloudvault-local-v1", state: snapshot }),
      ),
    };
    for (const f of snapshot.files)
      for (const v of f.versions)
        entries[`objects/${v.id}`] = await readFile(
          join(c.root, "objects", v.id),
        );
    const archive = zipSync(entries);
    backup.bytes = archive.length;
    await writeFile(join(c.root, "backups", backup.id + ".zip"), archive);
    c.state().backups.unshift(backup);
    notice(
      p.id,
      "Backup created",
      "A local workspace recovery snapshot is available.",
    );
    c.event(p.id, "Created local backup");
    await c.save();
    return { backup };
  });
  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/backups/:id/download",
    async (req, reply) => {
      admin(req);
      const b = c.state().backups.find((b) => b.id === req.params.id);
      if (!b) fail(404, "Backup not found.");
      reply
        .type("application/zip")
        .header(
          "Content-Disposition",
          `attachment; filename="cloudvault-${b.id}.zip"`,
        )
        .header("Cache-Control", "no-store");
      return reply.send(await readFile(join(c.root, "backups", b.id + ".zip")));
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/backups/:id/restore",
    async (req) => {
      const p = admin(req);
      z.object({ confirmation: z.literal("RESTORE") }).parse(req.body);
      if (c.cloud) fail(409, "Use provider recovery tools.");
      const b = c.state().backups.find((b) => b.id === req.params.id);
      if (!b) fail(404, "Backup not found.");
      const entries = unzipSync(
          await readFile(join(c.root, "backups", b.id + ".zip")),
        ),
        snapshot = JSON.parse(strFromU8(entries["manifest.json"]));
      if (snapshot.format !== "cloudvault-local-v1")
        fail(400, "Unsupported backup format.");
      const restored = snapshot.state as State;
      for (const f of restored.files)
        for (const v of f.versions) {
          if (!z.uuid().safeParse(v.id).success)
            fail(400, "Invalid object identifier in backup.");
          const content = entries[`objects/${v.id}`];
          if (
            !content ||
            content.length !== v.bytes ||
            createHash("sha256").update(content).digest("hex") !== v.checksum
          )
            fail(400, "Backup object integrity check failed.");
        }
      for (const f of restored.files)
        for (const v of f.versions)
          await writeFile(
            join(c.root, "objects", v.id),
            entries[`objects/${v.id}`],
          );
      const backups = c.state().backups;
      for (const u of c.state().users)
        if (u.id !== p.id) c.revokeSessions(u.id);
      Object.assign(c.state(), restored, {
        backups,
        access: [],
        uploads: [],
        resets: [],
      });
      c.event(p.id, "Restored local backup");
      await c.save();
      return { ok: true };
    },
  );
  return { notice, maintenance };
}
