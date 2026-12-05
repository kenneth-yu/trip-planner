import { requestContext } from "@/server/app-context";
import { runDaily } from "@/server/cron/daily";
import { runDailyGmailSync } from "@/server/services/gmail-sync-service";

export const maxDuration = 60;

export async function GET(request: Request) {
  const started = performance.now();
  return runDaily(request, process.env.CRON_SECRET, {
    gmail: async () => runDailyGmailSync(await requestContext(), () => performance.now() - started),
  });
}
