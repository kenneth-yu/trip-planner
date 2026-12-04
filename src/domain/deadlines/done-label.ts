import type { DeadlineKind } from "../types";

export function deadlineDoneLabel(kind: DeadlineKind): "Decided" | "Done" {
  return kind === "other" ? "Done" : "Decided";
}
