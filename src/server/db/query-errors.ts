import { PgPreparedQuery } from "drizzle-orm/pg-core";

const DATA_FREE_CODE = /^([0-9A-Z]{5}|E[A-Z]{3,20})$/;
const MAX_CAUSE_DEPTH = 3;

export class QueryFailed extends Error {
  readonly code: string | undefined;

  constructor(code: string | undefined) {
    super(code ? `A database query failed (${code}).` : "A database query failed.");
    this.name = "QueryFailed";
    this.code = code;
  }
}

function dataFreeCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; current instanceof Error && depth < MAX_CAUSE_DEPTH; depth += 1) {
    if ("code" in current && typeof current.code === "string" && DATA_FREE_CODE.test(current.code)) return current.code;
    current = current.cause;
  }
  return undefined;
}

export function queryFailed(error: unknown): QueryFailed {
  return error instanceof QueryFailed ? error : new QueryFailed(dataFreeCode(error));
}

const WRAPPED = Symbol.for("seecha.queryValuesKeptOut");

export function keepQueryValuesOutOfErrors(): void {
  const proto = PgPreparedQuery.prototype;
  if (Reflect.get(proto, WRAPPED) === true) return;
  const run: unknown = Reflect.get(proto, "queryWithCache");
  if (typeof run !== "function") throw new Error("drizzle no longer runs queries through queryWithCache. Find its new choke point before upgrading.");
  const original = run;
  async function queryWithCache(this: unknown, ...args: unknown[]) {
    try {
      return await Reflect.apply(original, this, args);
    } catch (e) {
      throw queryFailed(e);
    }
  }
  Reflect.defineProperty(proto, "queryWithCache", { value: queryWithCache, writable: true, configurable: true });
  Reflect.defineProperty(proto, WRAPPED, { value: true });
}
