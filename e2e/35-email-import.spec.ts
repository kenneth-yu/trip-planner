import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const IMPORT = `/trips/${DECEMBER_TRIP}/import`;

const CX509_EMAIL = [
  "Your booking is confirmed",
  "",
  "Flight CX509 from NRT to HKG, departs 8:50am Sat Dec 5, 2026 and lands 1:25pm.",
  "Booking reference: PLACEHOLDER_C",
  "",
  "Thank you for flying with Example Air.",
].join("\n");

const NH159_JSONLD = JSON.stringify({
  "@context": "http://schema.org",
  "@type": "FlightReservation",
  reservationNumber: "PLACEHOLDER_A",
  reservationStatus: "http://schema.org/Confirmed",
  reservationFor: {
    "@type": "Flight",
    flightNumber: "159",
    airline: { "@type": "Airline", name: "Placeholder Air", iataCode: "NH" },
    departureAirport: { "@type": "Airport", iataCode: "JFK" },
    departureTime: "2026-12-01T00:55:00-05:00",
    arrivalAirport: { "@type": "Airport", iataCode: "HND" },
    arrivalTime: "2026-12-02T05:25:00+09:00",
  },
});

const NH159_EML = [
  "From: Placeholder Air <bookings@example.test>",
  "To: traveler@example.test",
  "Subject: Your trip confirmation",
  "Date: Mon, 02 Nov 2026 09:00:00 -0500",
  "MIME-Version: 1.0",
  "Content-Type: text/html; charset=utf-8",
  "",
  `<html><head><script type="application/ld+json">${NH159_JSONLD}</script></head><body><p>Thanks for booking.</p></body></html>`,
  "",
].join("\r\n");

async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function discardAll(page: Page) {
  const discard = page.getByRole("button", { name: "Discard" });
  while ((await discard.count()) > 0) {
    const before = await discard.count();
    await discard.first().click();
    await expect(discard).toHaveCount(before - 1);
  }
}

test("Bring in bookings has one filled button per section on a phone (Find bookings, and Gmail sync's own), paste first, and is axe clean", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IMPORT);
  await expect(kenny.getByRole("heading", { name: "Bring in bookings" })).toBeVisible();
  const filled = await kenny.locator("main button").evaluateAll((buttons) =>
    buttons.filter((b) => b.getBoundingClientRect().width > 0 && getComputedStyle(b).backgroundColor !== "rgba(0, 0, 0, 0)").map((b) => b.textContent),
  );
  expect(filled).toEqual(["Find bookings", "Keep in sync with Gmail"]);
  const paste = kenny.getByLabel("Paste a booking email or message");
  const file = kenny.getByLabel("Or choose a file (.eml or .ics)");
  expect(((await paste.boundingBox())?.y ?? Infinity) < ((await file.boundingBox())?.y ?? 0)).toBe(true);
  await expect(file).toHaveAttribute("accept", ".eml,.ics,message/rfc822,text/calendar");
  await expect(kenny.getByText("Only these dates")).toBeVisible();
  await expect(kenny.getByLabel("From", { exact: true })).toBeHidden();
  expect(await seriousViolations(kenny)).toEqual([]);
  expect(await kenny.title()).not.toContain("Import bookings");
});

for (const width of [320, 390, 1280]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`Bring in bookings at ${width} px in ${colorScheme} is axe clean with the dates open and a problem showing, and its controls are 44 px`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, viewport: { width, height: 844 } });
      try {
        const page = await context.newPage();
        await page.goto(`/api/dev/sign-in?as=kenny&next=${encodeURIComponent(`${IMPORT}?problem=no_bookings`)}`);
        await expect(page.getByRole("heading", { name: "Bring in bookings" })).toBeVisible();
        expect(await page.locator("summary", { hasText: "Only these dates" }).evaluate((el) => getComputedStyle(el).display)).toBe("list-item");
        await page.getByText("Only these dates").click();
        await expect(page.getByLabel("From", { exact: true })).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
        const small = await page.locator("main button, main summary, main input, main textarea").evaluateAll((els) =>
          els
            .map((el) => ({ name: el.getAttribute("name") ?? el.textContent ?? el.tagName, rect: el.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && (rect.height < 43.5 || rect.width < 43.5))
            .map(({ name, rect }) => `${name} ${Math.round(rect.width)}x${Math.round(rect.height)}`),
        );
        expect(small).toEqual([]);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      } finally {
        await context.close();
      }
    });
  }
}

test("pasting the CX509 email lands one entry in the inbox, matched to the CX509 on the trip, with nothing from the email in the address", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IMPORT);
  await kenny.getByLabel("Paste a booking email or message").fill(CX509_EMAIL);
  await kenny.getByRole("button", { name: "Find bookings" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/inbox\\?imported=1&matched=1$`));
  expect(kenny.url()).not.toMatch(/PLACEHOLDER|CX509|Example/);
  await expect(kenny.getByText("From Booking email")).toHaveCount(1);
  await expect(kenny.getByText(/CX509/).first()).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);
  await discardAll(kenny);
});

test("a plain itinerary someone texted lands one flight", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IMPORT);
  await kenny.getByLabel("Paste a booking email or message").fill("CX 524 HKG-NRT 13 Dec 09:10, ref PLACEHOLDER2");
  await kenny.getByRole("button", { name: "Find bookings" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/inbox\\?imported=1&matched=\\d$`));
  await expect(kenny.getByText("From Booking email")).toHaveCount(1);
  await discardAll(kenny);
});

test("choosing an .eml with a JSON LD NH159 lands it in the inbox", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IMPORT);
  await kenny.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "nh159.eml", mimeType: "message/rfc822", buffer: Buffer.from(NH159_EML) });
  await kenny.getByRole("button", { name: "Import file" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/inbox\\?imported=1&matched=1$`));
  expect(kenny.url()).not.toContain("nh159");
  await expect(kenny.getByText("From Booking email")).toHaveCount(1);
  await expect(kenny.getByText(/NH159/).first()).toBeVisible();
  await discardAll(kenny);
});

test("a paste with no booking says so in fixed words, with a way to add it by hand", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IMPORT);
  await kenny.getByLabel("Paste a booking email or message").fill("See you at the airport. Bring snacks.");
  await kenny.getByRole("button", { name: "Find bookings" }).click();
  await expect(kenny).toHaveURL(new RegExp(`${IMPORT}\\?problem=no_bookings$`));
  const alert = kenny.locator("p[role=alert]");
  await expect(alert).toHaveText("We found no bookings to add in that. Add it by hand");
  await expect(alert).toBeFocused();
  await expect(alert.getByRole("link", { name: "Add it by hand" })).toHaveAttribute("href", `/trips/${DECEMBER_TRIP}/add`);
  expect(await seriousViolations(kenny)).toEqual([]);
  await kenny.getByRole("button", { name: "Find bookings" }).click();
  await expect(alert).toHaveText("Paste a booking, or choose a file.");
});
