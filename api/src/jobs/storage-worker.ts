type QueueEvent = { Records: { messageId: string; body: string }[] };
export async function handler(event: QueueEvent) {
  const failures: { itemIdentifier: string }[] = [];
  for (const message of event.Records) {
    try {
      const payload = JSON.parse(message.body);
      if (payload.Event === "s3:TestEvent") continue;
      if (!Array.isArray(payload.Records))
        throw new Error("Expected S3 event records.");
      for (const record of payload.Records) {
        if (!record.eventName?.startsWith("ObjectCreated:")) continue;
        if (record.s3?.bucket?.name !== process.env.S3_BUCKET)
          throw new Error("Unexpected event bucket.");
        const key = decodeURIComponent(
          record.s3.object.key.replace(/\+/g, " "),
        );
        if (!key.startsWith("users/"))
          throw new Error("Unexpected object prefix.");
        const url = process.env.EVENT_API_URL,
          secret = process.env.INTERNAL_EVENT_SECRET;
        if (!url || !secret)
          throw new Error("Worker configuration is incomplete.");
        const res = await fetch(
          `${url.replace(/\/$/, "")}/api/v1/internal/storage-event`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-cloudvault-event-key": secret,
            },
            body: JSON.stringify({
              key,
              versionId: record.s3.object.versionId,
              eventId: [
                record.s3.bucket.name,
                key,
                record.s3.object.versionId ?? record.s3.object.sequencer,
              ].join(":"),
            }),
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!res.ok)
          throw new Error("Storage event could not be acknowledged.");
      }
    } catch {
      failures.push({ itemIdentifier: message.messageId });
    }
  }
  return { batchItemFailures: failures };
}
