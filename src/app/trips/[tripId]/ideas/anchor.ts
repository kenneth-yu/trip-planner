export function ideaGroupAnchor(city: string | null): string {
  if (city === null) return "ideas-anywhere";
  const slug = city
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `ideas-${slug === "" ? "city" : slug}`;
}
