import { createHash, timingSafeEqual } from "node:crypto";
import type { DailyResult } from "../services/gmail-sync-service";

export const CRON_SECRET_MIN_LENGTH = 16;

const digest = (value: string) => createHash("sha256").update(value).digest();

export function bearerMatches(header: string | null, secret: string): boolean {
  const presented = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  return timingSafeEqual(digest(presented), digest(secret)) && presented.length > 0;
}

export interface DailyJobs {
  gmail: () => Promise<DailyResult>;
}

export async function runDaily(request: Request, secret: string | undefined, jobs: DailyJobs): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!secret || secret.length < CRON_SECRET_MIN_LENGTH) return new Response("The daily run is not set up.", { status: 503, headers });
  if (!bearerMatches(request.headers.get("authorization"), secret)) return new Response("Not allowed.", { status: 401, headers });
  return Response.json({ gmail: await jobs.gmail() }, { headers });
}
