import type { MapContext } from "../calendar-event";
import type { ImportContext, InboxEntryDraft } from "../pipeline";
import type { ProposedItem } from "../proposal";
import type { VisibleItem } from "../../visibility/project";

export const MAX_EMAIL_BYTES = 2 * 1024 * 1024;

export interface EmailInput {
  html: string | null;
  text: string | null;
  receivedAt: string | null;
}

export interface EmailParseResult {
  proposals: ProposedItem[];
  unparsed: string[];
  cancelled: number;
}

export type EmailParser = (input: EmailInput, ctx: MapContext) => EmailParseResult;

export type EmailImportPlanner = (input: EmailInput, existing: VisibleItem[], ctx: ImportContext) => InboxEntryDraft[];
