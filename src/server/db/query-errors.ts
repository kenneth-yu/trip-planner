import { PgPreparedQuery } from "drizzle-orm/pg-core";
import { z } from "zod";

const DATA_FREE_CODE = /^([0-9A-Z]{5}|E[A-Z]{3,20})$/;
const MAX_CAUSE_DEPTH = 3;

const statementSchema = z.object({ type: z.enum(["select", "insert", "update", "delete"]), tables: z.array(z.string().regex(/^[a-z_][a-z0-9_]*$/)).min(1) });
export type Statement = z.infer<typeof statementSchema>;

const PHRASE: Record<Statement["type"], string> = { select: "select from", insert: "insert into", update: "update", delete: "delete from" };

function described(statement: Statement | undefined): string {
  return statement ? ` on ${PHRASE[statement.type]} ${statement.tables.join(", ")}` : "";
}

export class QueryFailed extends Error {
  readonly code: string | undefined;
  readonly statement: Statement | undefined;

  constructor(code: string | undefined, statement?: Statement) {
    super(`A database query failed${code ? ` (${code})` : ""}${described(statement)}.`);
    this.name = "QueryFailed";
    this.code = code;
    this.statement = statement;
  }
}

const LEADING_KEYWORD = /^\s*([a-z]+)/i;

function kindOf(queryString: unknown): Statement["type"] | undefined {
  if (typeof queryString !== "string") return undefined;
  const kind = statementSchema.shape.type.safeParse(LEADING_KEYWORD.exec(queryString)?.[1]?.toLowerCase());
  return kind.success ? kind.data : undefined;
}

function statementOf(prepared: unknown, queryString: unknown): Statement | undefined {
  const parsed = statementSchema.safeParse(Reflect.get(Object(prepared), "queryMetadata"));
  const type = kindOf(queryString);
  return parsed.success && type ? { type, tables: parsed.data.tables } : undefined;
}

function dataFreeCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; current instanceof Error && depth < MAX_CAUSE_DEPTH; depth += 1) {
    if ("code" in current && typeof current.code === "string" && DATA_FREE_CODE.test(current.code)) return current.code;
    current = current.cause;
  }
  return undefined;
}

export function queryFailed(error: unknown, statement?: Statement): QueryFailed {
  return error instanceof QueryFailed ? error : new QueryFailed(dataFreeCode(error), statement);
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
      throw queryFailed(e, statementOf(this, args[0]));
    }
  }
  Reflect.defineProperty(proto, "queryWithCache", { value: queryWithCache, writable: true, configurable: true });
  Reflect.defineProperty(proto, WRAPPED, { value: true });
}
