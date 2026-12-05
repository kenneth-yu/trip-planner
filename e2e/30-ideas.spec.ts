import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const IDEAS = `/trips/${DECEMBER_TRIP}/ideas`;

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

test("ideas are captured, recalled on the city's days, scheduled, finished and dropped, with axe clean throughout", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IDEAS);
  await expect(kenny.getByRole("heading", { name: "Ideas", exact: true })).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);

  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Buy gold");
  await kenny.getByLabel("Where").fill("Shenzhen");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Added to ideas for Shenzhen." })).toBeVisible();
  await expect(kenny.getByRole("heading", { name: /^Shenzhen, Dec 6 to 10$/ })).toBeVisible();

  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await expect(kenny.getByRole("combobox", { name: "Where" })).toHaveValue("Shenzhen");
  await kenny.getByRole("combobox", { name: "Where" }).fill("Anywhere");
  await kenny.getByLabel("What").fill("Try the local beer");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await expect(kenny.getByRole("heading", { name: "Anywhere" })).toBeVisible();

  await kenny.goto(`/trips/${DECEMBER_TRIP}?day=2026-12-08`);
  await expect(kenny.getByRole("heading", { name: "Ideas for Shenzhen" }).first()).toBeVisible();
  const line = kenny.getByRole("link", { name: "Buy gold" }).first();
  expect((await line.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await seriousViolations(kenny)).toEqual([]);
  await expect(kenny.getByRole("heading", { name: /^Ideas for (Hong Kong|Tokyo)/ })).toHaveCount(0);
  await line.click();
  await expect(kenny).toHaveURL(/\/ideas#idea-row-/);
  await expect(kenny.getByRole("listitem").filter({ hasText: "Buy gold" })).toBeInViewport();

  await kenny.goto(IDEAS);
  await expect(kenny.getByRole("button", { name: "Add to a day for Buy gold" })).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);
  await kenny.getByRole("button", { name: "Add to a day for Buy gold" }).click();
  await expect(kenny.getByText("Which day")).toBeVisible();
  const other = kenny.getByRole("button", { name: "Other day" });
  await other.click();
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await kenny.getByLabel("Date").fill("2026-12-08");
  await kenny.getByLabel("Starts").fill("09:00");
  expect(await seriousViolations(kenny)).toEqual([]);
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  await expect(kenny.getByRole("status").filter({ hasText: /^Added Buy gold to Tue Dec 8, 9:00am\./ })).toBeVisible();
  await expect(kenny.getByRole("button", { name: "More for Buy gold" })).toHaveCount(0);

  await kenny.getByRole("button", { name: "Mark Try the local beer as done" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked Try the local beer as done." })).toBeVisible();
  await kenny.getByText("Done (1)").click();
  await expect(kenny.getByRole("button", { name: "Not done" })).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("the Add page leads to the idea form, with focus on What and the choice of who can see it", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/add`);
  await kenny.getByRole("link", { name: "Not sure when yet? Save it as an idea" }).click();
  await expect(kenny.getByLabel("What")).toBeFocused();
  await expect(kenny.getByRole("group", { name: "Who can see this" })).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("a deleted idea comes back with Undo, from the menu in two taps and from Done in one, and nothing is left open for the other specs", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IDEAS);
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Massage");
  await kenny.getByLabel("Where").fill("Shenzhen");
  await kenny.getByLabel("Only me").check();
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await kenny.setViewportSize({ width: 390, height: 844 });
  await kenny.getByRole("button", { name: "More for Massage" }).click();
  await expect(kenny.getByRole("button", { name: "Delete" })).toHaveCSS("color", "rgb(179, 38, 30)");
  await kenny.getByRole("button", { name: "Delete" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Deleted Massage." })).toBeVisible();
  await expect(kenny.getByRole("button", { name: "Undo" })).toBeFocused();
  await kenny.getByRole("button", { name: "Undo" }).click();
  await expect(kenny.getByRole("button", { name: "More for Massage" })).toBeVisible();
  await kenny.getByRole("button", { name: "Mark Massage as done" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked Massage as done." })).toBeVisible();
  await kenny.getByText(/^Done \(\d+\)$/).click();
  const doneMassage = kenny.getByRole("listitem").filter({ hasText: "Massage" });
  await doneMassage.getByRole("button", { name: "Delete" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Deleted Massage." })).toBeVisible();
  await kenny.getByRole("button", { name: "Undo" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Massage is back in Done." })).toBeVisible();
  await doneMassage.getByRole("button", { name: "Delete" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Deleted Massage." })).toBeVisible();
});

test("a schedule that fails keeps its form open with what was typed, next to the error", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IDEAS);
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Silver shopping");
  await kenny.getByLabel("Where").fill("Shenzhen");
  await kenny.getByLabel("Only me").check();
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await kenny.getByRole("button", { name: "Add to a day for Silver shopping" }).click();
  await kenny.getByRole("button", { name: "Other day" }).click();
  await kenny.getByLabel("Date").fill("2026-12-08");
  await kenny.getByLabel("Starts").fill("15:00");
  await kenny.getByLabel("Ends").fill("14:00");
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  await expect(kenny.getByRole("alert").filter({ hasText: /\S/ })).toBeVisible();
  await expect(kenny.getByLabel("Starts")).toHaveValue("15:00");
  await expect(kenny.getByLabel("Ends")).toHaveValue("14:00");
  await kenny.getByLabel("Ends").fill("16:00");
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  await expect(kenny.getByRole("status").filter({ hasText: /^Added Silver shopping to Tue Dec 8, 3:00pm/ })).toBeVisible();
  await expect(kenny.getByRole("button", { name: "Add to a day for Silver shopping" })).toHaveCount(0);
});

test("an idea with a date and a time is listed first, counted on its day, and prefills Add to a day; a time with no date is refused with focus on Date", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IDEAS);
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Dated spa");
  await kenny.getByLabel("Where").fill("Shenzhen");
  await kenny.getByLabel("Time").fill("14:00");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await expect(kenny.getByRole("alert").filter({ hasText: "Add a date for that time." })).toBeVisible();
  await expect(kenny.getByLabel("Date")).toBeFocused();
  await kenny.getByLabel("Date").fill("2026-12-07");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await expect(kenny.getByRole("listitem").filter({ hasText: "Dated spa" })).toContainText("Mon Dec 7, 2:00pm");
  expect(await seriousViolations(kenny)).toEqual([]);
  await kenny.getByRole("button", { name: "Add to a day for Dated spa" }).click();
  await expect(kenny.getByLabel("Starts")).toHaveValue("14:00");
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  await expect(kenny.getByRole("status").filter({ hasText: /^Added Dated spa to Mon Dec 7, 2:00pm/ })).toBeVisible();
});

test("the other member never sees an only me idea", async ({ pageSignedInAs }) => {
  const jacob = await pageSignedInAs("jacob", IDEAS);
  await expect(jacob.getByText("Buy gold")).toHaveCount(0);
  await expect(jacob.getByText("Massage")).toHaveCount(0);
});

const PICKER_RUNS = [
  { width: 320, scheme: "light" },
  { width: 320, scheme: "dark" },
  { width: 390, scheme: "light" },
  { width: 390, scheme: "dark" },
  { width: 1280, scheme: "light" },
] as const;

for (const { width, scheme } of PICKER_RUNS) {
  test(`the Where picker at ${width} wide in ${scheme}: keyboard pick, remembered city, typed place, own place on edit, axe clean`, async ({ pageSignedInAs }) => {
    const tag = `${width}${scheme}`;
    const kenny = await pageSignedInAs("kenny", IDEAS);
    await kenny.setViewportSize({ width, height: 900 });
    await kenny.emulateMedia({ colorScheme: scheme });
    await kenny.goto(IDEAS);
    const where = kenny.getByRole("combobox", { name: "Where" });
    const addIdea = async (title: string) => {
      await kenny.getByLabel("What").fill(title);
      await kenny.getByRole("button", { name: "Add idea" }).click();
      await expect(kenny.getByRole("status").filter({ hasText: /^Added to ideas/ })).toBeVisible();
    };

    await kenny.getByRole("button", { name: "Add an idea" }).click();
    await expect(where).toHaveValue("Anywhere");
    expect(await seriousViolations(kenny)).toEqual([]);
    await where.click();
    const places = kenny.getByRole("listbox", { name: "Places" });
    await expect(places).toBeVisible();
    await expect(where).toHaveAttribute("aria-expanded", "true");
    const options = places.getByRole("option");
    await expect(options.first()).toHaveText("Anywhere");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    for (const option of await options.all()) expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await seriousViolations(kenny)).toEqual([]);
    expect(await kenny.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await where.press("Control+a");
    await kenny.keyboard.type("hon");
    await expect(options).toHaveText(["Hong Kong", "Use “hon”"]);
    await expect(kenny.getByRole("status").filter({ hasText: "2 places" })).toBeAttached();
    await kenny.keyboard.press("Enter");
    await expect(where).toHaveValue("Hong Kong");
    await expect(places).toBeHidden();
    await addIdea(`Dim sum ${tag}`);
    await expect(kenny.getByRole("heading", { name: /^Hong Kong/ })).toBeVisible();

    await kenny.getByRole("button", { name: "Add an idea" }).click();
    await expect(where).toHaveValue("Hong Kong");
    await where.click();
    await expect(places.getByRole("option", { name: "Hong Kong" })).toHaveAttribute("aria-selected", "true");
    await kenny.keyboard.press("Escape");
    await expect(where).toHaveValue("Hong Kong");

    await where.press("Control+a");
    await kenny.keyboard.type(`Yum Cha ${tag}`);
    await expect(options).toHaveText([`Use “Yum Cha ${tag}”`]);
    expect(await seriousViolations(kenny)).toEqual([]);
    await kenny.keyboard.press("Enter");
    await expect(where).toHaveValue(`Yum Cha ${tag}`);
    await addIdea(`Lunch ${tag}`);

    await kenny.getByRole("button", { name: "Add an idea" }).click();
    await expect(where).toHaveValue("Hong Kong");
    const stored = await kenny.evaluate(() => JSON.stringify({ ...window.sessionStorage }));
    expect(stored).not.toMatch(/Hong|Yum Cha/i);
    expect(kenny.url()).not.toMatch(/Hong|Yum/i);

    await where.press("Control+a");
    await kenny.keyboard.type("any");
    await kenny.keyboard.press("Enter");
    await expect(where).toHaveValue("Anywhere");
    await addIdea(`Beer ${tag}`);

    await kenny.getByRole("button", { name: `More for Beer ${tag}` }).click();
    await kenny.getByRole("button", { name: "Edit" }).click();
    await expect(kenny.getByRole("combobox", { name: "Where" }).last()).toHaveValue("Anywhere");
    await kenny.getByRole("button", { name: `More for Beer ${tag}` }).click();

    await kenny.getByRole("button", { name: `More for Lunch ${tag}` }).click();
    await kenny.getByRole("button", { name: "Edit" }).click();
    await expect(kenny.getByRole("combobox", { name: "Where" }).last()).toHaveValue(`Yum Cha ${tag}`);
    await kenny.getByRole("button", { name: `More for Lunch ${tag}` }).click();

    for (const title of [`Dim sum ${tag}`, `Lunch ${tag}`, `Beer ${tag}`]) {
      await kenny.getByRole("button", { name: `More for ${title}` }).click();
      await kenny.getByRole("button", { name: "Delete" }).click();
      await expect(kenny.getByRole("status").filter({ hasText: `Deleted ${title}.` })).toBeVisible();
    }
  });
}
