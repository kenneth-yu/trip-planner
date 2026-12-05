import { requestContext } from "@/server/app-context";
import { runDaily } from "@/server/cron/daily";

export const maxDuration = 60;

export async function GET(request: Request) {
  const started = performance.now();
  return runDaily(request, process.env.CRON_SECRET, { context: requestContext, elapsedMs: () => performance.now() - started });
}
