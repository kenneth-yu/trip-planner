import { describe, expect, it } from "vitest";
import { clearTripPlannerKeys, reloadForAccountChange } from "@/app/ui/connection/session-keys";
import { ANYWHERE_ID, placeOptions, rememberToken } from "@/domain/ideas/where-options";
import { lastWhereKey, readLastWhere, writeLastWhere } from "./where-memory";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const options = placeOptions("t1", ["Tokyo", "Hong Kong"], (s) => `${s.length}`.padStart(16, "a"));

describe("the remembered place", () => {
  it("is kept per trip under its own key and holds only anywhere or an option id", () => {
    const store = memory();
    writeLastWhere(store, "t1", rememberToken(options, "hong kong"));
    expect(lastWhereKey("t1")).toBe("trip-planner:last-idea-where:t1");
    expect([...store.data.keys()]).toEqual(["trip-planner:last-idea-where:t1"]);
    const stored = store.data.get(lastWhereKey("t1")) ?? "";
    expect(stored).toBe(options[1]?.id);
    expect(stored.toLowerCase()).not.toContain("hong");
    expect(readLastWhere(store, "t2")).toBeNull();
    writeLastWhere(store, "t1", rememberToken(options, ""));
    expect(readLastWhere(store, "t1")).toBe(ANYWHERE_ID);
  });

  it("is never written for a typed Use place, so the stored value stays as it was", () => {
    const store = memory({ [lastWhereKey("t1")]: ANYWHERE_ID });
    writeLastWhere(store, "t1", rememberToken(options, "Ichiran"));
    expect(readLastWhere(store, "t1")).toBe(ANYWHERE_ID);
    expect(JSON.stringify([...store.data])).not.toContain("Ichiran");
  });

  it("reads as nothing when storage refuses", () => {
    const refusing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readLastWhere(refusing, "t1")).toBeNull();
    expect(() => writeLastWhere(refusing, "t1", ANYWHERE_ID)).not.toThrow();
  });
});

describe("signing out", () => {
  it("removes every trip-planner key and leaves other keys alone", () => {
    const store = memory({ "trip-planner:last-add-type": "plan", [lastWhereKey("t1")]: "c1", [lastWhereKey("t2")]: ANYWHERE_ID, other: "keep" });
    clearTripPlannerKeys(store);
    expect([...store.data.keys()]).toEqual(["other"]);
  });

  it("is also done by the account broadcast before the tab reloads", () => {
    const order: string[] = [];
    reloadForAccountChange(
      () => order.push("clear"),
      () => order.push("reload"),
    );
    expect(order).toEqual(["clear", "reload"]);
  });
});
