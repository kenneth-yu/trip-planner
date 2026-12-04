import { MAX_EMAIL_BYTES } from "./types";

const DROPPED_ELEMENTS = new Set(["script", "style", "head"]);
const PARAGRAPH_TAGS = new Set(["p", "table", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol"]);
const LINE_TAGS = new Set(["br", "div", "tr", "li", "section", "article", "header", "footer", "pre", "dd", "dt", "dl", "center"]);
const CELL_TAGS = new Set(["td", "th"]);

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rarr: "→",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  middot: "·",
  bull: "•",
};

const ENTITY = /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi;

function isUsableCodePoint(code: number): boolean {
  if (!Number.isInteger(code) || code < 32 || code > 0x10ffff) return false;
  return code < 0xd800 || code > 0xdfff;
}

function decodeEntity(whole: string, body: string): string {
  if (body.startsWith("#")) {
    const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    return isUsableCodePoint(code) ? String.fromCodePoint(code) : " ";
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
}

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, decodeEntity);
}

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const SPACES = /[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/g;

export function normalizeText(text: string): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .split("\n")
    .map((line) => line.replace(SPACES, " ").trim());
  const kept: string[] = [];
  let blanks = 0;
  for (const line of lines) {
    if (line === "") {
      blanks += 1;
      if (blanks === 1 && kept.length > 0) kept.push("");
      continue;
    }
    blanks = 0;
    kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
  return kept.join("\n");
}

function lowerAscii(text: string): string {
  return text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

function tagName(tag: string): { name: string; closing: boolean } | null {
  const m = /^(\/?)([a-zA-Z][a-zA-Z0-9]{0,15})/.exec(tag.slice(0, 20));
  return m ? { name: m[2].toLowerCase(), closing: m[1] === "/" } : null;
}

function breakLevel(name: string): number {
  if (PARAGRAPH_TAGS.has(name)) return 2;
  if (LINE_TAGS.has(name)) return 1;
  return 0;
}

export function htmlToText(html: string): string {
  const source = html.length > MAX_EMAIL_BYTES ? html.slice(0, MAX_EMAIL_BYTES) : html;
  const lower = lowerAscii(source);
  const parts: string[] = [];
  let pending = 0;
  const addText = (text: string) => {
    if (text.trim() === "") {
      parts.push(text);
      return;
    }
    parts.push("\n".repeat(pending), text);
    pending = 0;
  };
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf("<", i);
    if (open === -1) {
      addText(source.slice(i));
      break;
    }
    addText(source.slice(i, open));
    const next = source[open + 1];
    if (next === undefined) break;
    if (source.startsWith("<!--", open)) {
      const end = source.indexOf("-->", open + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (!/[a-zA-Z/!?]/.test(next)) {
      addText("<");
      i = open + 1;
      continue;
    }
    const close = source.indexOf(">", open + 1);
    if (close === -1) break;
    const tag = tagName(source.slice(open + 1, close));
    i = close + 1;
    if (!tag) continue;
    if (!tag.closing && DROPPED_ELEMENTS.has(tag.name)) {
      const end = lower.indexOf(`</${tag.name}`, i);
      if (end === -1) break;
      const endClose = source.indexOf(">", end);
      if (endClose === -1) break;
      i = endClose + 1;
      continue;
    }
    if (CELL_TAGS.has(tag.name)) parts.push(" ");
    pending = Math.max(pending, breakLevel(tag.name));
  }
  return normalizeText(decodeEntities(parts.join("")));
}
