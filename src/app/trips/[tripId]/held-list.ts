export function keepHeldBy<T>(shown: readonly T[], next: readonly T[], held: ReadonlySet<string>, idOf: (item: T) => string): T[] {
  const out = [...next];
  shown.forEach((item, at) => {
    const id = idOf(item);
    if (held.has(id) && !out.some((o) => idOf(o) === id)) out.splice(Math.min(at, out.length), 0, item);
  });
  return out;
}
