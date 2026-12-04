import type { EmailParser } from "./types";

export const parseReservations: EmailParser = () => ({ proposals: [], unparsed: [], cancelled: 0 });
