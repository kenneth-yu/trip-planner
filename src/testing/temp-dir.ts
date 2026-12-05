import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeWhenDone, closeWhenFileDone } from "@/server/db/test-closers";

function made(prefix: string, register: (close: () => Promise<void>) => void): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  register(async () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function makeTempDir(prefix: string): string {
  return made(prefix, closeWhenDone);
}

export function makeTempDirForFile(prefix: string): string {
  return made(prefix, closeWhenFileDone);
}
