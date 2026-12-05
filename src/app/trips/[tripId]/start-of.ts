const FIRST_WORDS = 8;

export function startOf(sentence: string): string {
  return sentence.split(/\s+/).slice(0, FIRST_WORDS).join(" ").replace(/[.,:;]+$/, "");
}
