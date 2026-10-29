import * as yauzl from "yauzl";
import { createHash } from "node:crypto";
import { mediaMime } from "./preview.js";
const escape = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const decode = (value: string) =>
  value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity) => {
    const simple: Record<string, string> = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&apos;": "'",
    };
    if (simple[entity]) return simple[entity];
    const code =
      entity[2]?.toLowerCase() === "x"
        ? parseInt(entity.slice(3, -1), 16)
        : parseInt(entity.slice(2, -1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�";
  });
type Archive = {
  entries: { name: string; bytes: number }[];
  parts: Map<string, string>;
  truncated: boolean;
};
async function archive(buffer: Buffer): Promise<Archive> {
  return new Promise((resolve, reject) =>
    yauzl.fromBuffer(
      buffer,
      { lazyEntries: true, autoClose: false, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip) {
          reject(error ?? new Error("Unreadable archive"));
          return;
        }
        const result: Archive = {
          entries: [],
          parts: new Map(),
          truncated: false,
        };
        let expanded = 0;
        const fail = (error: Error) => {
          zip.close();
          reject(error);
        };
        zip.on("error", fail);
        zip.on("end", () => {
          zip.close();
          resolve(result);
        });
        zip.on("entry", async (entry: yauzl.Entry) => {
          result.entries.push({
            name: entry.fileName,
            bytes: entry.uncompressedSize,
          });
          if (result.entries.length >= 1000) {
            result.truncated = true;
            zip.close();
            resolve(result);
            return;
          }
          const needed =
            /^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/sharedStrings\.xml|xl\/worksheets\/sheet\d+\.xml)$/.test(
              entry.fileName,
            );
          if (
            !needed ||
            entry.uncompressedSize > 1_000_000 ||
            expanded + entry.uncompressedSize > 8_000_000
          ) {
            if (needed) result.truncated = true;
            zip.readEntry();
            return;
          }
          expanded += entry.uncompressedSize;
          try {
            const text = await new Promise<string>((resolvePart, rejectPart) =>
              zip.openReadStream(entry, (error, stream) => {
                if (error || !stream) {
                  rejectPart(error ?? new Error("Unreadable part"));
                  return;
                }
                let bytes = 0;
                const chunks: Buffer[] = [];
                stream.on("data", (chunk: Buffer) => {
                  bytes += chunk.length;
                  if (bytes > 1_000_000) {
                    stream.destroy(
                      new Error("Preview expansion limit exceeded"),
                    );
                    return;
                  }
                  chunks.push(chunk);
                });
                stream.on("error", rejectPart);
                stream.on("end", () =>
                  resolvePart(Buffer.concat(chunks).toString("utf8")),
                );
              }),
            );
            result.parts.set(entry.fileName, text);
            zip.readEntry();
          } catch (error) {
            fail(error as Error);
          }
        });
        zip.readEntry();
      },
    ),
  );
}
function elements(xml: string, tag: string, limit = 10000) {
  const opening = "<" + tag,
    closing = "</" + tag + ">";
  const result: { inner: string; attributes: string }[] = [];
  let cursor = 0;
  while (result.length < limit) {
    const start = xml.indexOf(opening, cursor);
    if (start < 0) break;
    const boundary = xml[start + opening.length];
    if (![">", "/", " ", "\n", "\r", "\t"].includes(boundary)) {
      cursor = start + opening.length;
      continue;
    }
    const body = xml.indexOf(">", start + opening.length);
    if (body < 0) break;
    const attributes = xml.slice(start + opening.length, body);
    if (attributes.trimEnd().endsWith("/")) {
      result.push({ attributes: attributes.replace(/\/\s*$/, ""), inner: "" });
      cursor = body + 1;
      continue;
    }
    const end = xml.indexOf(closing, body + 1);
    if (end < 0) break;
    result.push({
      attributes,
      inner: xml.slice(body + 1, end),
    });
    cursor = end + closing.length;
  }
  return result;
}
function textRuns(xml: string, prefix: string) {
  return elements(xml, prefix + ":t")
    .map((part) => decode(part.inner))
    .join("");
}
function hex(buffer: Buffer) {
  const rows: string[] = [];
  for (let offset = 0; offset < Math.min(buffer.length, 512); offset += 16) {
    const bytes = buffer.subarray(offset, offset + 16);
    rows.push(
      `${offset.toString(16).padStart(8, "0")}  ${[...bytes]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ")
        .padEnd(
          47,
        )}  ${[...bytes].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("")}`,
    );
  }
  return escape(rows.join("\n"));
}
export async function renderViewer(
  buffer: Buffer,
  info: { name: string; type: string; rawUrl: string; downloadUrl?: string },
): Promise<string> {
  const inferred: Record<string, string> = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      "pptx",
    "application/zip": "zip",
  };
  const extension =
    (Object.hasOwn(inferred, info.type) ? inferred[info.type] : undefined) ??
    info.name.split(".").pop()?.toLowerCase() ??
    "";
  let content = "";
  let note = "";
  const media = mediaMime(info.type, info.name);
  if (!buffer.length) {
    content = "<p>This file is empty.</p>";
  } else if (media) {
    const tag = media.startsWith("audio/") ? "audio" : "video";
    content = `<${tag} controls preload="metadata" src="${escape(info.rawUrl)}"></${tag}><p>Playback depends on your browser’s codec support.</p>`;
  } else if (
    [
      "docx",
      "xlsx",
      "pptx",
      "zip",
      "jar",
      "apk",
      "epub",
      "odt",
      "ods",
      "odp",
    ].includes(extension) ||
    /^(application\/(zip|x-zip-compressed))$/.test(info.type)
  ) {
    try {
      const contents = await archive(buffer);
      if (extension === "docx" && contents.parts.has("word/document.xml")) {
        const xml = contents.parts.get("word/document.xml")!;
        const paragraphs = elements(xml, "w:p", 20000).map((part) =>
          textRuns(part.inner, "w"),
        );
        content = `<h2>Document text</h2><pre>${escape(paragraphs.join("\n\n").slice(0, 400_000))}</pre>`;
        note =
          "Text preview. Original document formatting is preserved in the downloaded file.";
      } else if (extension === "pptx") {
        const slides = [...contents.parts]
          .filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
          .sort(
            (a, b) =>
              Number(a[0].match(/slide(\d+)/)![1]) -
              Number(b[0].match(/slide(\d+)/)![1]),
          );
        content = slides
          .slice(0, 50)
          .map(
            ([name, xml], i) =>
              `<section><h2>Slide ${i + 1}</h2><pre>${escape(
                elements(xml, "a:t")
                  .map((part) => decode(part.inner))
                  .join("\n")
                  .slice(0, 50000),
              )}</pre></section>`,
          )
          .join("");
        note =
          "Slide text preview. Layout, animations, and embedded media require a presentation application.";
      } else if (extension === "xlsx") {
        const shared = elements(
          contents.parts.get("xl/sharedStrings.xml") ?? "",
          "si",
        ).map((part) =>
          elements(part.inner, "t")
            .map((t) => decode(t.inner))
            .join("")
            .slice(0, 500),
        );
        const sheets = [...contents.parts]
          .filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
          .sort(
            (a, b) =>
              Number(a[0].match(/sheet(\d+)/)![1]) -
              Number(b[0].match(/sheet(\d+)/)![1]),
          );
        let cellsLeft = 2000;
        content = sheets
          .slice(0, 10)
          .map(([name, xml], index) => {
            const rows = elements(xml, "row", 100);
            return `<section><h2>Sheet ${index + 1}</h2><div class="table"><table>${rows
              .map(
                (row) =>
                  `<tr>${elements(row.inner, "c", 20)
                    .map((cell) => {
                      if (cellsLeft-- <= 0) return "";
                      const value = decode(
                        elements(cell.inner, "v", 1)[0]?.inner ??
                          elements(cell.inner, "t", 1)[0]?.inner ??
                          "",
                      );
                      const result = /\bt=['"]s['"]/.test(cell.attributes)
                        ? /^\d+$/.test(value)
                          ? (shared[Number(value)] ?? "")
                          : ""
                        : value;
                      return `<td><small>${escape(cell.attributes.match(/\br="([^"]+)"/)?.[1] ?? "")}</small>${escape(result.slice(0, 500))}</td>`;
                    })
                    .join("")}</tr>`,
              )
              .join("")}</table></div></section>`;
          })
          .join("");
        note =
          "Cell values preview: up to 10 sheets, 100 rows and 20 populated cells per row, with a total of 2,000 cells. Formulas and macros are not executed.";
      }
      if (!content) {
        content = `<h2>Archive contents</h2><div class="table"><table><thead><tr><th>Name</th><th>Original size</th></tr></thead><tbody>${contents.entries.map((entry) => `<tr><td>${escape(entry.name.slice(0, 500))}</td><td>${entry.bytes.toLocaleString()} bytes</td></tr>`).join("")}</tbody></table></div>`;
        note =
          "Files are listed without extracting them to disk or running their contents.";
      }
      if (contents.truncated)
        note +=
          " Large parts or additional entries were omitted from this preview.";
    } catch {
      note =
        "The file may be encrypted, damaged, or use a different format. The original bytes remain available for authorized download.";
    }
  }
  if (!content)
    content = `<h2>File information and byte preview</h2><p>This format requires a compatible application for its full visual presentation.</p><pre>${hex(buffer)}</pre><p>Showing the first ${Math.min(buffer.length, 512)} bytes.</p>`;
  const digest = createHash("sha256").update(buffer).digest("hex");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(info.name)} — CloudVault</title><style>body{margin:0;background:#f6f8f4;color:#294334;font:14px system-ui,sans-serif}main{max-width:1000px;margin:32px auto;padding:0 24px}header{display:flex;justify-content:space-between;gap:20px;align-items:center}h1{font-size:25px;overflow-wrap:anywhere}h2{font-size:17px}p,small{color:#788875;line-height:1.7}article{background:white;border:1px solid #e0e8db;border-radius:12px;padding:24px;margin:24px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;background:#f4f7ef;padding:18px;border-radius:8px;font-size:13px;max-height:65vh;overflow:auto}.table{overflow:auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #e5ebdf;padding:10px;text-align:left;min-width:80px;overflow-wrap:anywhere}td small{display:block;font-size:9px}video{width:100%;max-height:65vh}audio{width:100%}a{display:inline-block;background:#23785b;color:white;padding:11px 18px;border-radius:8px;text-decoration:none;white-space:nowrap}.digest{font:10px monospace;overflow-wrap:anywhere}section{margin-bottom:24px}@media(max-width:600px){main{padding:0 15px}header{align-items:flex-start;flex-direction:column}article{padding:16px}}</style></head><body><main><header><div><small>CLOUDVAULT FILE VIEWER</small><h1>${escape(info.name)}</h1><p>${escape(info.type)} · ${buffer.length.toLocaleString()} bytes</p></div>${info.downloadUrl ? `<a href="${escape(info.downloadUrl)}">Download original</a>` : "<small>Preview access</small>"}</header>${note ? `<p>${escape(note)}</p>` : ""}<article>${content}</article><p class="digest">SHA-256: ${digest}</p></main></body></html>`;
}
