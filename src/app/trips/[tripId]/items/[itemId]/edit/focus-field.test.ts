import { describe, expect, it } from "vitest";
import { focusFieldFor } from "./focus-field";

const stay = { type: "stay" as const, travelerIds: ["t1"] };
const plan = { type: "plan" as const, travelerIds: ["t1"] };
const flight = { type: "flight" as const, travelerIds: ["t1", "t2"] };
const transfer = { type: "transfer" as const, travelerIds: [] };

describe("which field Edit focuses", () => {
  it("start time is the check in time for a stay, starts for a plan and departs for a flight or transfer", () => {
    expect(focusFieldFor("start", stay, null)).toBe("checkInTime");
    expect(focusFieldFor("start", plan, null)).toBe("starts");
    expect(focusFieldFor("start", flight, null)).toBe("departs");
    expect(focusFieldFor("start", transfer, null)).toBe("departs");
  });

  it("end time is the check out time for a stay, ends for a plan and arrives for a flight or transfer (WP-59)", () => {
    expect(focusFieldFor("end", stay, null)).toBe("checkOutTime");
    expect(focusFieldFor("end", plan, null)).toBe("ends");
    expect(focusFieldFor("end", flight, null)).toBe("arrives");
    expect(focusFieldFor("end", transfer, null)).toBe("arrives");
  });

  it("date is the check in date for a stay and date for the rest", () => {
    expect(focusFieldFor("date", stay, null)).toBe("checkInDate");
    expect(focusFieldFor("date", plan, null)).toBe("date");
    expect(focusFieldFor("date", transfer, null)).toBe("date");
  });

  it("place is the place for a stay or plan and the from field for a flight or transfer", () => {
    expect(focusFieldFor("place", stay, null)).toBe("place");
    expect(focusFieldFor("place", plan, null)).toBe("place");
    expect(focusFieldFor("place", flight, null)).toBe("from");
  });

  it("keeps the code and seat targets", () => {
    expect(focusFieldFor("code", stay, null)).toBe("confirmationCode");
    expect(focusFieldFor("code", flight, "t2")).toBe("code:t2");
    expect(focusFieldFor("seat", flight, "t2")).toBe("seat:t2");
    expect(focusFieldFor("seat", flight, null)).toBe("seat:t1");
    expect(focusFieldFor("code", transfer, null)).toBeNull();
  });

  it("ignores any other name", () => {
    expect(focusFieldFor("notes", stay, null)).toBeNull();
    expect(focusFieldFor(undefined, stay, null)).toBeNull();
  });
});
