import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const SCHEMES = ["light", "dark"] as const;
const WIDTHS = [320, 390, 1280];
const TILE = { light: "/icon.svg", dark: "/mark-dark.svg" } as const;

interface MarkReading {
  src: string;
  width: number;
  height: number;
  attrWidth: string | null;
  attrHeight: string | null;
  loaded: boolean;
  hidden: boolean;
}

async function readMark(page: Page, scope: string): Promise<MarkReading> {
  const img = page.locator(`${scope} picture img`).first();
  await expect(img).toHaveJSProperty("complete", true);
  return img.evaluate((el) => {
    if (!(el instanceof HTMLImageElement)) throw new Error("The mark is not an img.");
    const rect = el.getBoundingClientRect();
    return { src: new URL(el.currentSrc).pathname, width: rect.width, height: rect.height, attrWidth: el.getAttribute("width"), attrHeight: el.getAttribute("height"), loaded: el.naturalWidth > 0, hidden: el.getAttribute("alt") === "" || el.closest("[aria-hidden=true]") !== null };
  });
}

async function serious(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`);
}

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    test(`sign in, Your trips and a trip page carry the Seecha mark on the ${scheme} tile at ${width}px, sized, decorative, on the one preloaded font file and axe clean`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height: 844 } });
      try {
        const page = await context.newPage();
        const origin = new URL(test.info().project.use.baseURL ?? "").origin;
        const external: string[] = [];
        const fonts: string[] = [];
        page.on("request", (request) => {
          const url = new URL(request.url());
          if (url.protocol.startsWith("http") && url.origin !== origin) external.push(url.origin);
          if (url.pathname.endsWith(".woff2")) fonts.push(url.pathname);
        });

        await page.goto("/sign-in", { waitUntil: "load" });
        const signIn = page.getByRole("main");
        await expect(signIn.getByText("seecha", { exact: true })).toBeVisible();
        expect(await readMark(page, "main > p:first-child")).toEqual({ src: TILE[scheme], width: 44, height: 44, attrWidth: "44", attrHeight: "44", loaded: true, hidden: true });
        const word = await signIn.getByText("seecha", { exact: true }).evaluate((el) => ({ weight: getComputedStyle(el).fontWeight, color: getComputedStyle(el).color, text: getComputedStyle(document.body).color }));
        expect(word.weight).toBe("600");
        expect(word.color).toBe(word.text);
        expect(await serious(page)).toEqual([]);

        await page.goto("/api/dev/sign-in?as=kenny&next=/");
        await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
        expect(await readMark(page, "main > p:first-child")).toEqual({ src: TILE[scheme], width: 32, height: 32, attrWidth: "32", attrHeight: "32", loaded: true, hidden: true });
        const lockupBox = await page.locator("main > p:first-child").boundingBox();
        const headingBox = await page.getByRole("heading", { name: "Your trips" }).boundingBox();
        expect(lockupBox && headingBox && lockupBox.y + lockupBox.height <= headingBox.y).toBe(true);
        expect(await serious(page)).toEqual([]);

        fonts.length = 0;
        await page.goto(`/trips/${DECEMBER_TRIP}`, { waitUntil: "load" });
        const back = page.getByRole("link", { name: "Your trips", exact: true });
        await expect(back).toHaveAttribute("href", "/");
        await page.evaluate(() => document.fonts.ready);
        const preloaded = await page.locator('link[rel="preload"][as="font"]').evaluateAll((links) => links.map((l) => new URL(l.getAttribute("href") ?? "", location.href).pathname));
        expect(preloaded).toHaveLength(1);
        expect([...new Set(fonts)]).toEqual(preloaded);
        const backFont = await back.evaluate((el) => {
          const family = getComputedStyle(el).fontFamily.split(",")[0]?.replace(/"/g, "").trim();
          const semibold = [...document.fonts].some((face) => face.family.replace(/"/g, "") === family && face.weight === "600" && face.unicodeRange.startsWith("U+0-FF") && face.status === "loaded");
          return { weight: getComputedStyle(el).fontWeight, semibold };
        });
        expect(backFont).toEqual({ weight: "600", semibold: true });
        expect(await readMark(page, "main > a[href='/']")).toEqual({ src: TILE[scheme], width: 24, height: 24, attrWidth: "24", attrHeight: "24", loaded: true, hidden: true });
        const tripWord = page.locator("main > a[href='/']").getByText("seecha", { exact: true });
        if (width >= 1000) await expect(tripWord).toBeVisible();
        else await expect(tripWord).toBeHidden();
        const backBox = await back.boundingBox();
        expect(backBox?.height).toBe(44);
        const navBox = await page.getByRole("navigation", { name: "Trip", exact: true }).boundingBox();
        expect(navBox?.height).toBeLessThan(88);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await serious(page)).toEqual([]);
        expect(external).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
}
