import path from "node:path";
import { expect, vi } from "vitest";

export const SPAWNS_THE_GATE_AND_GIT_IN_EVERY_TEST_MS = 30_000;

export const FILE_TIMEOUTS: Record<string, number> = {
  "src/tools/merge-gate-cli.test.ts": SPAWNS_THE_GATE_AND_GIT_IN_EVERY_TEST_MS,
};

const file = path.relative(process.cwd(), expect.getState().testPath ?? "").split(path.sep).join("/");
const timeout = FILE_TIMEOUTS[file];
if (timeout !== undefined) vi.setConfig({ testTimeout: timeout });
