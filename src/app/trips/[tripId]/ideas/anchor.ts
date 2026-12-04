function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text.trim().normalize("NFC")) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function ideaGroupAnchor(city: string | null): string {
  if (city === null) return "ideas-anywhere";
  const slug = city
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `ideas-${slug === "" ? `city-${fingerprint(city)}` : slug}`;
}
