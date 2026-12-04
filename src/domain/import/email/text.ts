import type { EmailParser } from "./types";

export const extractFromText: EmailParser = () => ({ proposals: [], unparsed: [], cancelled: 0 });
