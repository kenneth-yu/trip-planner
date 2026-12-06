import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, USERS, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { runChecks } from "@/domain/checks/checks";
import { riskyConnections } from "@/domain/smarts/connections";
import { projectTrip } from "@/domain/visibility/project";
import { UndoRefused } from "@/server/services/activity-service";
import type { Requester } from "@/domain/types";

const SRC = path.join(import.meta.dirname, "..");
const CODE_IN_TEXT = /\$\{[^}]*\b(confirmationCode|bookingReference)\b|\b(confirmationCode|bookingReference)\b[^,;)\n]*\+\s*["'`]|["'`]\s*\+\s*[\w.?]*\b(confirmationCode|bookingReference)\b/;
const MAY_WRITE_CODES: Record<string, string> = {
  "domain/mirror/calendar-mirror.ts": "the calendar mirror writes the person's own codes into their own calendar only when they turn codes on",
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

describe("no check, undo or error copy carries a confirmation code", () => {
  it("no source puts a confirmation code or booking reference into text, except the calendar mirror", () => {
    const offenders = sources(SRC)
      .map((file) => path.relative(SRC, file))
      .filter((file) => !(file in MAY_WRITE_CODES) && CODE_IN_TEXT.test(readFileSync(path.join(SRC, file), "utf8")));
    expect(offenders, "Never echo a code in a sentence, an Undo message or an error. Codes appear only in their own field.").toEqual([]);
  });

  it("checks and connection sentences on a trip full of codes never contain one", () => {
    const agg = buildFixtureTrip();
    const cx = fixtureItem(agg, byFlight("CX562"));
    cx.private = [{ travelerId: null, confirmationCode: "PLACEHOLDER_CX", bookingReference: "PLACEHOLDER_REF" }];
    const twin = { ...structuredClone(cx), id: "item-twin" };
    agg.items.push(twin);
    for (const userId of [USERS.kenny.id, USERS.jacob.id]) {
      const view = projectTrip(agg, { kind: "member", userId, homeZone: "America/New_York" } satisfies Requester);
      const text = JSON.stringify([runChecks(view, { nowMs: FIXTURE_TODAY_MS }), riskyConnections(view)]);
      for (const code of ["PLACEHOLDER_A", "PLACEHOLDER_B", "PLACEHOLDER_CX", "PLACEHOLDER_REF"]) expect(text).not.toContain(code);
    }
  });

  it("Undo refusals say nothing about the item's codes", () => {
    for (const reason of ["changed", "cannot_edit", "missing"] as const) expect(new UndoRefused(reason, "NH147", null).message).not.toMatch(/PLACEHOLDER|code/i);
  });
});
