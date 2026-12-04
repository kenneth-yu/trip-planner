import { eq } from "drizzle-orm";
import * as t from "./db/schema";
import type { Db } from "./db/client";
import { isRemoteDatabase } from "./env";
import { saveItem, type DbOrTx } from "./repo/trip-repo";
import { generateToken, hashToken } from "./auth/tokens";
import { buildFixtureTrip, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { buildDemoTrip, DEMO_TRIPS } from "@/fixtures/demo-trips";
import type { TripAggregate } from "@/domain/types";

const PACKED_TRIP_ID = "00000000-0000-4000-8300-000000000103";

const DEMO_IDEAS = [
  { id: "00000000-0000-4000-8600-000000000001", title: "Fushimi Inari at sunrise", city: "Kyoto", note: "Go early, before the crowds." },
  { id: "00000000-0000-4000-8600-000000000002", title: "Ramen near the hotel", city: "Tokyo", note: "" },
  { id: "00000000-0000-4000-8600-000000000003", title: "Buy a good umbrella", city: null, note: "" },
];

async function insertDemoIdeas(tx: DbOrTx, agg: TripAggregate) {
  if (agg.trip.id !== PACKED_TRIP_ID) return;
  await tx.insert(t.ideas).values(DEMO_IDEAS.map((idea) => ({ ...idea, tripId: agg.trip.id, createdBy: agg.trip.ownerId })));
}

export interface SeedResult {
  tripId: string;
  viewLinkToken: string;
}

async function insertTrip(tx: DbOrTx, agg: TripAggregate, opts: { withItems: boolean; viewLinkToken: string | null }) {
  const members = Object.values(USERS).filter((u) => agg.memberships.some((m) => m.userId === u.id));
  if (members.length) await tx.insert(t.users).values(members.map((u) => ({ ...u }))).onConflictDoNothing();
  await tx.insert(t.trips).values({ id: agg.trip.id, name: agg.trip.name, ownerId: agg.trip.ownerId, viewersSeeDeadlines: agg.trip.viewersSeeDeadlines });
  await tx.insert(t.memberships).values(agg.memberships);
  if (agg.travelers.length) await tx.insert(t.travelers).values(agg.travelers);
  if (opts.viewLinkToken) await tx.insert(t.shareLinks).values({ tripId: agg.trip.id, tokenHash: hashToken(opts.viewLinkToken), enabled: true, showsDeadlines: false });
  if (opts.withItems) for (const item of agg.items) await saveItem(tx, item);
}

export async function seedFixtureTrip(db: Db, opts: { withItems?: boolean } = {}): Promise<SeedResult> {
  const viewLinkToken = generateToken("tpv");
  await db.transaction((tx) => insertTrip(tx, buildFixtureTrip(), { withItems: opts.withItems !== false, viewLinkToken }));
  return { tripId: TRIP_ID, viewLinkToken };
}

export class SeedRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedRefused";
  }
}

export function assertSeedAllowed(env: Record<string, string | undefined>, previewDatabase = false): void {
  if (env.VERCEL_ENV === "production" || env.NODE_ENV === "production") {
    throw new SeedRefused("Demo data is never loaded into a production deployment.");
  }
  if (isRemoteDatabase(env.DATABASE_URL) && env.VERCEL_ENV !== "preview" && !previewDatabase) {
    throw new SeedRefused("DATABASE_URL points at a remote database. Demo data goes only into the preview database: pass --preview-database to say that is what it is.");
  }
}

async function assertOnlyDemoData(db: Db, demoTripIds: Set<string>, env: Record<string, string | undefined>, previewDatabase: boolean): Promise<void> {
  assertSeedAllowed(env, previewDatabase);
  const existing = await db.select({ id: t.trips.id }).from(t.trips);
  if (existing.some((row) => !demoTripIds.has(row.id))) {
    throw new SeedRefused("This database holds a trip that is not demo data, so it is not seeded. Point DATABASE_URL at the preview database.");
  }
  if (isRemoteDatabase(env.DATABASE_URL)) {
    const demoUserIds = new Set<string>(Object.values(USERS).map((user) => user.id));
    const users = await db.select({ id: t.users.id }).from(t.users);
    if (users.some((row) => !demoUserIds.has(row.id))) {
      throw new SeedRefused("This database holds an account that is not demo data, so it is not seeded. Point DATABASE_URL at the preview database.");
    }
  }
}

export async function seedEverything(
  db: Db,
  env: Record<string, string | undefined> = process.env,
  previewDatabase = false,
): Promise<{ created: string[]; skipped: string[] }> {
  const aggregates = [buildFixtureTrip(), ...DEMO_TRIPS.map(buildDemoTrip)];
  await assertOnlyDemoData(db, new Set(aggregates.map((agg) => agg.trip.id)), env, previewDatabase);
  const created: string[] = [];
  const skipped: string[] = [];
  await db.insert(t.users).values(Object.values(USERS).map((u) => ({ ...u }))).onConflictDoNothing();
  for (const agg of aggregates) {
    const [exists] = await db.select({ id: t.trips.id }).from(t.trips).where(eq(t.trips.id, agg.trip.id));
    if (exists) {
      skipped.push(agg.trip.name);
      continue;
    }
    await db.transaction(async (tx) => {
      await insertTrip(tx, agg, { withItems: true, viewLinkToken: agg.trip.id === TRIP_ID ? generateToken("tpv") : null });
      await insertDemoIdeas(tx, agg);
    });
    created.push(agg.trip.name);
  }
  return { created, skipped };
}
