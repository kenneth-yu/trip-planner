import PostalMime from "postal-mime";
import { z } from "zod";
import { MAX_EMAIL_BYTES, type EmailInput } from "@/domain/import/email/types";

const LIMITS = { maxNestingDepth: 16, maxPartCount: 200, maxRfc822NestingDepth: 2, maxForwardedAddresses: 200, maxHeadersSize: 256 * 1024 };

const Instant = z.iso.datetime({ offset: true });

function receivedAt(date: string | undefined): string | null {
  const parsed = Instant.safeParse(date);
  return parsed.success ? new Date(parsed.data).toISOString() : null;
}

export type EmlFailure = "too_large" | "unreadable";

export class EmlError extends Error {
  constructor(readonly reason: EmlFailure) {
    super(reason);
    this.name = "EmlError";
  }
}

export async function readEml(bytes: Uint8Array): Promise<EmailInput> {
  if (bytes.byteLength > MAX_EMAIL_BYTES) throw new EmlError("too_large");
  const email = await parsed(bytes);
  if (email.attachments.some((a) => a.rfc822DepthExceeded === true)) throw new EmlError("unreadable");
  return { html: email.html ?? null, text: email.text ?? null, receivedAt: receivedAt(email.date) };
}

async function parsed(bytes: Uint8Array) {
  try {
    return await PostalMime.parse(bytes, LIMITS);
  } catch {
    throw new EmlError("unreadable");
  }
}
