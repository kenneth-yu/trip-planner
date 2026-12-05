import { createHash } from "node:crypto";
import { cache } from "react";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema";
import type { ServiceContext } from "./context";
import type { Requester } from "@/domain/types";

export const FlagAnchor = z.string().regex(/^[0-9a-f]{16}$/);

export function flagAnchor(tripId: string, key: string): string {
  return createHash("sha256").update(`flag|${tripId}|${key}`).digest("hex").slice(0, 16);
}

async function readHiddenFlags(ctx: ServiceContext, tripId: string, requester: Requester): Promise<Set<string>> {
  if (requester.kind !== "member") return new Set();
  const rows = await ctx.db
    .select({ anchor: t.flagDismissals.flagAnchor })
    .from(t.flagDismissals)
    .where(and(eq(t.flagDismissals.tripId, tripId), eq(t.flagDismissals.userId, requester.userId)));
  return new Set(rows.map((r) => r.anchor));
}

export const hiddenFlags = cache(readHiddenFlags);
