import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

const CHICAGO_TRIP = "00000000-0000-4000-8300-000000000102";

const CALENDAR = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//e2e//EN",
  "BEGIN:VEVENT",
  "UID:e2e-1@example.test",
  "DTSTART;TZID=America/Chicago:20270417T190000",
  "DTEND;TZID=America/Chicago:20270417T210000",
  "SUMMARY:Dinner at Girl and the Goat",
  "LOCATION:809 W Randolph St\\, Chicago",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:e2e-2@example.test",
  "DTSTART:20270417T150000Z",
  "DTEND:20270417T160000Z",
  "SUMMARY:Cancelled walk",
  "STATUS:CANCELLED",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("an editor uploads a calendar file inside the trip's dates and lands in the review inbox", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${CHICAGO_TRIP}/import`);
  const file = kenny.getByRole("form", { name: "File or link import" });
  await expect(kenny.getByRole("heading", { name: "Bring in bookings" })).toBeVisible();
  await expect(file.getByLabel("From")).toBeHidden();
  await file.getByText("Only these dates").click();
  await expect(file.getByLabel("From")).toHaveValue("2027-04-15");
  await expect(file.getByLabel("To")).toHaveValue("2027-04-19");
  await expect(file.getByText("Calendar events outside these dates are left out. Emails keep their own dates.")).toBeVisible();
  const { violations } = await new AxeBuilder({ page: kenny }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "chicago.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${CHICAGO_TRIP}/inbox\\?imported=1&matched=0&left=1$`));
  expect(kenny.url()).not.toContain("chicago.ics");
  await expect(kenny.locator("p[role=status]").filter({ hasText: "1 event is waiting in your inbox." })).toHaveText("1 event is waiting in your inbox. 1 was left out: cancelled, outside your dates, or with no readable time.");
  await expect(kenny.getByText("Dinner at Girl and the Goat").first()).toBeVisible();
  await expect(kenny.getByText("From Calendar file").first()).toBeVisible();
});

test("dates that leave nothing, dates the wrong way round, and a file that is no calendar, say so in plain words", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${CHICAGO_TRIP}/import`);
  const file = kenny.getByRole("form", { name: "File or link import" });
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("Paste a booking, or choose a file.");
  await expect(kenny.locator("p[role=alert]")).toBeFocused();

  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "chicago.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
  await file.getByText("Only these dates").click();
  await file.getByLabel("From").fill("2031-01-01");
  await file.getByLabel("To").fill("2031-01-31");
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("Nothing in that calendar falls between Jan 1 and Jan 31. Change the dates or leave them empty.");

  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "chicago.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
  await file.getByText("Only these dates").click();
  await file.getByLabel("From").fill("2027-04-19");
  await file.getByLabel("To").fill("2027-04-15");
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("The From date is after the To date.");

  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "notes.ics", mimeType: "text/calendar", buffer: Buffer.from("just some words") });
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("That does not look like a calendar file. Choose a file that ends in .ics.");
  const { violations } = await new AxeBuilder({ page: kenny }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
});

test("the link form is there, and refuses an http link and a local address in plain words", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${CHICAGO_TRIP}/import`);
  const link = () => kenny.getByRole("form", { name: "File or link import" });
  await expect(link().getByLabel("Calendar link")).toBeVisible();
  await link().getByLabel("Calendar link").fill("http://calendar.example.test/a.ics");
  await link().getByRole("button", { name: "Import link" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("Use a link that starts with https:// or webcal://.");
  await link().getByLabel("Calendar link").fill("https://127.0.0.1/a.ics");
  await link().getByRole("button", { name: "Import link" }).click();
  await expect(kenny.locator("p[role=alert]")).toHaveText("That link did not give back a calendar. Check that it is the calendar's share or subscribe link.");
});

test("the import page is one tap from the add form and from an empty inbox", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${CHICAGO_TRIP}/add`);
  await kenny.getByRole("link", { name: "Paste or import a booking" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${CHICAGO_TRIP}/import$`));
  await expect(kenny.getByRole("heading", { name: "Bring in bookings" })).toBeVisible();
  await kenny.goto(`/trips/00000000-0000-4000-8300-000000000101/inbox`);
  await kenny.getByRole("link", { name: "Import bookings", exact: true }).click();
  await expect(kenny.getByRole("heading", { name: "Bring in bookings" })).toBeVisible();
});
