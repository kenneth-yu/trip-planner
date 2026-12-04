import { readFileSync } from "node:fs";
import { changesApp } from "../merge-gate-lib.mjs";

const paths = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.length > 0);
const needed = changesApp(paths);
process.stdout.write(`${needed ? "yes" : "no"}\n`);
