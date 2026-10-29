import { mkdir, readFile, readdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { emptyState, type State } from "./models.js";
// Immutable snapshots avoid replacing open files on Windows. Retain two valid
// generations, rather than appending an unbounded complete-state journal.
export class LocalRepository {
  private sequence = Date.now();
  private lastGood?: string;
  private readonly directory: string;
  constructor(private readonly root: string) {
    this.directory = join(root, "metadata");
  }
  async load(): Promise<State> {
    await mkdir(this.directory, { recursive: true });
    const files = (await readdir(this.directory))
      .filter((f) => /^\d{13}-[a-f0-9-]+\.json$/.test(f))
      .sort()
      .reverse();
    for (const file of files) {
      this.sequence = Math.max(this.sequence, Number(file.slice(0, 13)));
      try {
        const parsed = JSON.parse(
          await readFile(join(this.directory, file), "utf8"),
        );
        this.lastGood = file;
        return { ...emptyState(), ...parsed };
      } catch {
        /* Try the previous generation after an interrupted write. */
      }
    }
    if (files.length)
      throw new Error(
        "No readable metadata generation remains. Restore a local backup.",
      );
    try {
      const legacy = await readFile(join(this.root, "metadata.ndjson"), "utf8");
      const lines = legacy.split("\n").slice(0, -1).filter(Boolean);
      return lines.length
        ? { ...emptyState(), ...JSON.parse(lines.at(-1)!) }
        : emptyState();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return emptyState();
    }
  }
  async save(state: State) {
    this.sequence = Math.max(Date.now(), this.sequence + 1);
    const file = `${this.sequence}-${randomUUID()}.json`;
    await writeFile(join(this.directory, file), JSON.stringify(state), {
      flag: "wx",
      flush: true,
    });
    const previousGood = this.lastGood;
    this.lastGood = file;
    const files = (await readdir(this.directory))
      .filter((f) => /^\d{13}-[a-f0-9-]+\.json$/.test(f))
      .sort()
      .reverse();
    for (const obsolete of files.filter(
      (name) => name !== file && name !== previousGood,
    ))
      await unlink(join(this.directory, obsolete));
  }
}
