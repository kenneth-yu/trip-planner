import type { TipKind } from "@/domain/smarts/kinds";

const PATHS: Record<"bags" | "airport" | "sleep" | "other", string[]> = {
  bags: [
    "M6 8h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z",
    "M9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
    "M9 12v4M15 12v4",
  ],
  airport: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "M12 8v4.5l3 1.5"],
  sleep: ["M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"],
  other: ["M9 18h6M10 21h4", "M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z"],
};

export type TipIconName = keyof typeof PATHS;

export function tipIconFor(kind: TipKind | undefined): TipIconName {
  if (kind === "bags" || kind === "airport" || kind === "sleep") return kind;
  return "other";
}

export function TipIcon({ kind, className }: { kind: TipKind | undefined; className?: string }) {
  const name = tipIconFor(kind);
  return (
    <svg className={className} data-icon={name} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
