export function memo<A, T>(limit: number, keyOf: (arg: A) => string, compute: (arg: A) => T): (arg: A) => T {
  const results = new Map<string, { value: T }>();
  return (arg) => {
    const key = keyOf(arg);
    const known = results.get(key);
    if (known) return known.value;
    const value = compute(arg);
    if (results.size >= limit) results.clear();
    results.set(key, { value });
    return value;
  };
}
