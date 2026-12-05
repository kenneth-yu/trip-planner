import type { ProposedItem } from "@/domain/import/proposal";
import type { ImportPayload } from "./schemas";

function settledProposal(p: ProposedItem): ProposedItem {
  return { ...p, private: [], notes: "", location: null, deadlines: [], travelerIds: [], problems: [], transfer: undefined, stay: p.stay && { propertyName: p.stay.propertyName, kind: p.stay.kind } };
}

export function settledImport(payload: Pick<ImportPayload, "proposed">): ImportPayload {
  return { raw: [], proposed: settledProposal(payload.proposed), unparsed: [] };
}
