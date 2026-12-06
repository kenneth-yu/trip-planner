import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams, instantMsArb } from "@/testing/arbitraries";
import { nightViolations } from "@/testing/night-invariants";
import { shapedTripArb, VIEWERS } from "@/testing/trip-shapes";
import { buildFixtureTrip, FIXTURE_TODAY_MS, USERS } from "@/fixtures/december-trip";
import { buildAddressOnlyTrip } from "@/fixtures/december-address-only";
import { buildDemoTrip, DEMO_TRIPS } from "@/fixtures/demo-trips";
import type { Requester, TripAggregate } from "@/domain/types";

const membersOf = (agg: TripAggregate): Requester[] => [
  ...agg.memberships.map((m): Requester => ({ kind: "member", userId: m.userId, homeZone: USERS.kenny.homeZone })),
  ...(agg.shareLink?.enabled ? [{ kind: "link" as const, homeZone: USERS.kenny.homeZone }] : []),
];

describe("every night is accounted for, for every viewer (WP-98)", () => {
  it("on generated trips with address-only stays, unknown cities, city-states, overlaps, change days and flights over midnight", () => {
    fc.assert(
      fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), instantMsArb, (agg, viewer, now) => {
        expect(nightViolations(agg, viewer, now)).toEqual([]);
      }),
      fcParams(100),
    );
  });

  const known: [string, TripAggregate][] = [
    ["the December trip", buildFixtureTrip()],
    ["the December trip with address-only stays", buildAddressOnlyTrip()],
    ...DEMO_TRIPS.map((spec): [string, TripAggregate] => [spec.name, buildDemoTrip(spec)]),
  ];

  it.each(known)("on %s", (_, agg) => {
    for (const viewer of membersOf(agg)) expect(nightViolations(agg, viewer, FIXTURE_TODAY_MS)).toEqual([]);
  });
});
