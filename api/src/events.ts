import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { timingSafeEqual } from "node:crypto";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import type { State } from "./models.js";
export function registerStorageEvents(
  app: FastifyInstance,
  context: {
    state: () => State;
    save: () => Promise<void>;
    event: (userId: string, action: string, name?: string) => void;
  },
) {
  app.post("/api/v1/internal/storage-event", async (req) => {
    const expected = process.env.INTERNAL_EVENT_SECRET,
      provided = req.headers["x-cloudvault-event-key"];
    if (
      !expected ||
      expected.length < 32 ||
      typeof provided !== "string" ||
      Buffer.byteLength(provided) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
    )
      throw Object.assign(new Error("Event authorization failed."), {
        statusCode: 403,
      });
    const input = z
      .object({
        eventId: z.string().min(1).max(300),
        key: z.string().min(1).max(1024),
        versionId: z.string().optional(),
      })
      .parse(req.body);
    const eventId = "s3:" + input.eventId;
    if (context.state().processed.includes(eventId))
      return { ok: true, duplicate: true };
    const upload = context
        .state()
        .uploads.find((u) => u.cloudKey === input.key),
      file = context
        .state()
        .files.find((f) => f.versions.some((v) => v.objectKey === input.key));
    if (!upload && !file)
      throw Object.assign(
        new Error("Upload metadata is not yet available; retry the event."),
        { statusCode: 409 },
      );
    const userId = upload?.userId ?? file!.ownerId;
    if (process.env.SNS_TOPIC_ARN)
      await new SNSClient({ region: process.env.AWS_REGION }).send(
        new PublishCommand({
          TopicArn: process.env.SNS_TOPIC_ARN,
          Message: JSON.stringify({
            eventId,
            userId,
            type: "DocumentStored",
            timestamp: new Date().toISOString(),
          }),
          Subject: "CloudVault storage event",
        }),
      );
    context.state().processed.push(eventId);
    context.event(
      userId,
      "Processed storage event",
      file?.name ?? "Upload received",
    );
    await context.save();
    return { ok: true, duplicate: false };
  });
}
