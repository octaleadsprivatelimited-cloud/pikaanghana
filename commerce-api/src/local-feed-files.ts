import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, opendir, unlink } from "node:fs/promises";
import path from "node:path";

export type LocalFeedResult = {
  files: number;
  imported: number;
  replayed: number;
  conflicts: number;
  rejected: number;
  failed: number;
  hasMore: boolean;
};
type FileOutcome = Pick<LocalFeedResult, "imported" | "replayed" | "conflicts"> & Partial<Pick<LocalFeedResult, "rejected" | "failed">>;
const fileLimit = 25;
const directoryLimit = 1000;
const maximumBytes = 512 * 1024;
const validFile = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}\.json$/;

export const emptyLocalFeedResult = (): LocalFeedResult => ({ files: 0, imported: 0, replayed: 0, conflicts: 0, rejected: 0, failed: 0, hasMore: false });

function isCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

async function ensureDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error("Feed directory is not a real directory");
}

async function archiveFile(source: string, archive: string, stat: { ino: number; dev: number; mtimeMs: number; size: number }) {
  const same = (value: typeof stat) => value.ino === stat.ino && value.dev === stat.dev && value.mtimeMs === stat.mtimeMs && value.size === stat.size;
  const current = await lstat(source).catch(error => { if (!isCode(error, "ENOENT")) throw error; });
  if (!current || !same(current) || !current.isFile()) return;
  const id = createHash("sha256").update(path.basename(source)).update(`${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}`).digest("hex");
  const target = path.join(archive, `${id}.json`);
  try { await link(source, target); }
  catch (error) { if (!isCode(error, "EEXIST") && !isCode(error, "ENOENT")) throw error; }
  const archived = await lstat(target).catch(error => { if (!isCode(error, "ENOENT")) throw error; });
  if (!archived || !same(archived)) return;
  await unlink(source).catch(error => { if (!isCode(error, "ENOENT")) throw error; });
}

export async function runLocalFeedFiles(inboxDir: string, handle: (contents: string) => Promise<FileOutcome>): Promise<LocalFeedResult> {
  const result = emptyLocalFeedResult();
  const processed = path.join(inboxDir, "processed");
  const rejected = path.join(inboxDir, "rejected");
  await ensureDirectory(inboxDir);
  await ensureDirectory(processed);
  await ensureDirectory(rejected);

  const filenames: string[] = [];
  let scanned = 0;
  for await (const entry of await opendir(inboxDir)) {
    if (entry.isFile() && validFile.test(entry.name)) filenames.push(entry.name);
    if (++scanned >= directoryLimit) { result.hasMore = true; break; }
  }
  result.hasMore ||= filenames.length > fileLimit;
  for (const name of filenames.sort().slice(0, fileLimit)) {
    const source = path.join(inboxDir, name);
    result.files += 1;
    try {
      const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await file.stat();
      let contents: string | undefined;
      try {
        if (stat.isFile() && stat.size > 0 && stat.size <= maximumBytes) {
          const buffer = Buffer.alloc(stat.size + 1);
          let size = 0;
          while (size < buffer.length) {
            const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
            if (!bytesRead) break;
            size += bytesRead;
          }
          if (size !== stat.size) { result.failed += 1; continue; }
          try { contents = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)); }
          catch { /* Non-UTF-8 input goes to the rejected folder. */ }
        }
      } finally { await file.close(); }
      if (!stat.isFile()) { result.rejected += 1; continue; }
      const outcome = contents !== undefined ? await handle(contents) : { imported: 0, replayed: 0, conflicts: 0, rejected: 1 };
      result.imported += outcome.imported;
      result.replayed += outcome.replayed;
      result.conflicts += outcome.conflicts;
      result.rejected += outcome.rejected ?? 0;
      result.failed += outcome.failed ?? 0;
      if (!outcome.failed) await archiveFile(source, outcome.rejected || outcome.conflicts ? rejected : processed, stat);
    } catch (error) {
      if (!isCode(error, "ENOENT")) result.failed += 1;
    }
  }
  return result;
}
