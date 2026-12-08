import { z } from "zod";
import { safeNextPath } from "@/domain/auth/next-path";
import { devSignInEnabled, startDevSession } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { resetRateLimits } from "@/server/security/rate-limit";
import { USERS } from "@/fixtures/december-trip";

const query = z.object({ as: z.enum(["kenny", "jacob", "lwin", "wren", "pip", "juno"]), next: z.string().optional() });

export async function GET(request: Request) {
  if (!devSignInEnabled()) return new Response("Not found", { status: 404 });
  const params = new URL(request.url).searchParams;
  const parsed = query.safeParse({ as: params.get("as"), next: params.get("next") ?? undefined });
  if (!parsed.success) return new Response("Unknown user", { status: 400 });
  await resetRateLimits(await getDb());
  const started = await startDevSession(USERS[parsed.data.as].id);
  if (!started) return new Response("That demo account is not in the database. Run npm run db:seed.", { status: 409 });
  return new Response(null, { status: 303, headers: { Location: safeNextPath(parsed.data.next) } });
}
