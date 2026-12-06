import { readFileSync } from "node:fs";
import { codeChanged, decide, postgresNeeded } from "./changed-paths-lib.mjs";

const mode = process.argv[2];
if (mode !== "docs" && mode !== "postgres" && mode !== "decide") {
  process.stderr.write("Usage: node tools/ci/changed-paths.mjs docs|postgres|decide   (file names on stdin; CHANGED_TOTAL in the environment, and RISK_RAISED=false for decide when the risk:high label was never added)\n");
  process.exit(2);
}

const files = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0);
const total = Number.parseInt(process.env.CHANGED_TOTAL ?? "", 10);

if (mode === "docs") {
  process.stdout.write(`${codeChanged({ files, total })}\n`);
} else if (mode === "postgres") {
  process.stdout.write(`${postgresNeeded({ files, total })}\n`);
} else {
  const decision = decide({ files, total, raised: process.env.RISK_RAISED !== "false" });
  process.stdout.write(`code=${decision.code}\npostgres=${decision.postgres}\ntier=${decision.tier}\ne2e=${decision.e2e}\nspecs=${decision.specs.join(" ")}\n`);
}
