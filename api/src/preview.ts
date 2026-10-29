const visualTypes = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const textTypes = new Set([
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/json",
  "text/html",
  "image/svg+xml",
  "application/xml",
  "text/xml",
  "application/javascript",
  "text/javascript",
  "text/css",
]);
export function previewMime(type: string, name: string): string | null {
  const mime = type.split(";")[0].trim().toLowerCase();
  if (visualTypes.has(mime)) return mime;
  if (mime === "application/octet-stream") {
    const visual = (
      {
        pdf: "application/pdf",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        gif: "image/gif",
      } as Record<string, string>
    )[name.split(".").pop()?.toLowerCase() ?? ""];
    if (typeof visual === "string") return visual;
  }
  if (
    textTypes.has(mime) ||
    (mime === "application/octet-stream" &&
      /\.(txt|csv|md|log|json|html?|svg|xml|ya?ml|js|ts|tsx|jsx|css|py|java|c|cpp|h|sh|sql|ini|toml|rs|go)$/i.test(
        name,
      ))
  )
    return "text/plain; charset=utf-8";
  return null;
}
export function mediaMime(type: string, name: string) {
  const known = new Set([
    "audio/mpeg",
    "audio/wav",
    "audio/ogg",
    "audio/mp4",
    "video/mp4",
    "video/webm",
    "video/ogg",
  ]);
  const mime = type.split(";")[0].trim().toLowerCase();
  if (known.has(mime)) return mime;
  const extension = name.split(".").pop()?.toLowerCase();
  const inferred =
    (
      {
        mp3: "audio/mpeg",
        wav: "audio/wav",
        ogg: "audio/ogg",
        m4a: "audio/mp4",
        mp4: "video/mp4",
        m4v: "video/mp4",
        webm: "video/webm",
        ogv: "video/ogg",
      } as Record<string, string>
    )[extension ?? ""] ?? null;
  return typeof inferred === "string" ? inferred : null;
}
