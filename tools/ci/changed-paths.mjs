import { readFileSync } from "node:fs";
import { codeChanged, postgresNeeded } from "./changed-paths-lib.mjs";

const mode = process.argv[2];
if (mode !== "docs" && mode !== "postgres") {
  process.stderr.write("Usage: node tools/ci/changed-paths.mjs docs|postgres   (file names on stdin; CHANGED_TOTAL in the environment)\n");
  process.exit(2);
}

const files = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0);
const total = Number.parseInt(process.env.CHANGED_TOTAL ?? "", 10);

if (mode === "docs") {
  process.stdout.write(`${codeChanged({ files, total })}\n`);
} else {
  process.stdout.write(`${postgresNeeded({ files, total })}\n`);
}
