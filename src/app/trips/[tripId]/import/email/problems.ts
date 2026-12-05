import { z } from "zod";
import { EmlError } from "@/server/import/eml";
import { EmailImportUnavailable, NoBookingsFound, TooManyEmailImports } from "@/server/import/email-import";

export const EMAIL_PROBLEMS = ["no_input", "too_big", "unreadable", "no_bookings", "too_many", "try_again"] as const;

export const EmailProblemCode = z.enum(EMAIL_PROBLEMS);
export type EmailProblemCode = z.infer<typeof EmailProblemCode>;

const TEXT: Record<EmailProblemCode, string> = {
  no_input: "Paste a booking, or choose a file.",
  too_big: "That is over 2\u00a0MB. Paste only the booking, or choose a smaller file or a shorter calendar.",
  unreadable: "That could not be read as an email. Paste the booking text instead.",
  no_bookings: "We found no bookings to add in that.",
  too_many: "Too many imports in a row. Wait a few minutes.",
  try_again: "That did not import. Try again.",
};

export function emailProblemText(code: EmailProblemCode): string {
  return TEXT[code];
}

export function emailProblemFromQuery(query: Record<string, string | undefined>): EmailProblemCode | null {
  const code = EmailProblemCode.safeParse(query.problem);
  return code.success ? code.data : null;
}

export function emailProblemFor(error: unknown): EmailProblemCode | null {
  if (error instanceof EmlError) return error.reason === "too_large" ? "too_big" : "unreadable";
  if (error instanceof TooManyEmailImports) return "too_many";
  if (error instanceof NoBookingsFound) return "no_bookings";
  if (error instanceof EmailImportUnavailable) return "try_again";
  return null;
}
