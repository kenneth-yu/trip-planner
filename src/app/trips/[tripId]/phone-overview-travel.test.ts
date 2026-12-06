import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { phoneOverview } from "@/domain/timeline/trip-grid";
import { tripGrid } from "@/server/trip-grid";
import { projectTrip } from "@/domain/visibility/project";
import { PhoneOverviewList } from "./phone-overview";

vi.mock("@/app/ui/link", () => ({
  default: (props: { href: string; children?: ReactNode; className?: string }) => createElement("a", { href: props.href, className: props.className }, props.children),
}));

const view = projectTrip(buildFixtureTrip(), { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" });
const grid = present(tripGrid(view, new Date(FIXTURE_TODAY).getTime(), sleepPlan(view)));

function rowHtml(key: string): string {
  const overview = { ...phoneOverview(grid, [], "2026-11-26"), start: 0, visible: 15 };
  const html = renderToStaticMarkup(createElement(PhoneOverviewList, { overview, selectedKey: null }));
  const item = html.split("<li>").find((li) => li.includes(`?day=${key}`));
  if (!item) throw new Error(`no row for ${key}`);
  return item;
}

describe("the plane in Trip at a glance", () => {
  it("leads a travel line with a decorative plane", () => {
    const html = rowHtml("2026-12-01");
    expect(html).toContain("NH159");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*><path[^>]*><\/path><\/svg>[^<]*NH159/);
  });

  it("has no plane on a day without travel", () => {
    expect(rowHtml("2026-12-03")).not.toContain("<path");
  });
});
