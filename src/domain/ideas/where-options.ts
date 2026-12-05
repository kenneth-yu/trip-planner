export const ANYWHERE_ID = "anywhere";
export const ANYWHERE_LABEL = "Anywhere";

export interface PlaceOption {
  id: string;
  city: string;
}

export type WhereChoice = { kind: "anywhere" } | { kind: "city"; id: string; city: string } | { kind: "use"; text: string };

export type Digest = (text: string) => string;

export function placeOptions(tripId: string, cities: readonly string[], digest: Digest): PlaceOption[] {
  return cities.map((city) => ({ id: `c${digest(`${tripId}|${city}`).slice(0, 12)}`, city }));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function choiceLabel(choice: WhereChoice): string {
  if (choice.kind === "anywhere") return ANYWHERE_LABEL;
  return choice.kind === "city" ? choice.city : choice.text;
}

export function choiceWhere(choice: WhereChoice): string {
  if (choice.kind === "anywhere") return "";
  return choice.kind === "city" ? choice.city : choice.text;
}

export function optionLabel(choice: WhereChoice): string {
  return choice.kind === "use" ? `Use “${choice.text}”` : choiceLabel(choice);
}

export function filterChoices(options: readonly PlaceOption[], query: string | null): WhereChoice[] {
  const text = query?.trim() ?? "";
  const wanted = text.toLowerCase();
  const cities: WhereChoice[] = options.filter((o) => wanted === "" || o.city.toLowerCase().includes(wanted)).map((o) => ({ kind: "city", id: o.id, city: o.city }));
  const anywhere: WhereChoice[] = wanted === "" || ANYWHERE_LABEL.toLowerCase().includes(wanted) ? [{ kind: "anywhere" }] : [];
  const exact = same(text, ANYWHERE_LABEL) || options.some((o) => same(o.city, text));
  const use: WhereChoice[] = text === "" || exact ? [] : [{ kind: "use", text }];
  return [...anywhere, ...cities, ...use];
}

export function resolveText(options: readonly PlaceOption[], typed: string): WhereChoice {
  const text = typed.trim();
  if (text === "" || same(text, ANYWHERE_LABEL)) return { kind: "anywhere" };
  const city = options.find((o) => same(o.city, text));
  return city ? { kind: "city", id: city.id, city: city.city } : { kind: "use", text };
}

export function openingChoice(options: readonly PlaceOption[], own: string | null, remembered: string | null): WhereChoice {
  if (own !== null) return resolveText(options, own);
  if (remembered === null || remembered === ANYWHERE_ID) return { kind: "anywhere" };
  const city = options.find((o) => o.id === remembered);
  return city ? { kind: "city", id: city.id, city: city.city } : { kind: "anywhere" };
}

export function rememberToken(options: readonly PlaceOption[], where: string): string | null {
  const choice = resolveText(options, where);
  if (choice.kind === "use") return null;
  return choice.kind === "anywhere" ? ANYWHERE_ID : choice.id;
}

export function placesStatus(count: number): string {
  return count === 1 ? "1 place" : `${count} places`;
}
