import PostalMime from "postal-mime";
import { z } from "zod";
import type { EmailInput } from "@/domain/import/email/types";

const LIMITS = { maxNestingDepth: 16, maxPartCount: 200, maxRfc822NestingDepth: 2, maxForwardedAddresses: 200, maxHeadersSize: 256 * 1024 };

const Instant = z.iso.datetime({ offset: true });

function receivedAt(date: string | undefined): string | null {
  const parsed = Instant.safeParse(date);
  return parsed.success ? new Date(parsed.data).toISOString() : null;
}

export async function readEml(bytes: Uint8Array): Promise<EmailInput> {
  const email = await PostalMime.parse(bytes, LIMITS);
  return { html: email.html ?? null, text: email.text ?? null, receivedAt: receivedAt(email.date) };
}
