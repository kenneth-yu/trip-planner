import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { buildFixtureTrip, TRIP_ID } from "@/fixtures/december-trip";
import { editPatch, entriesOfValues, itemToFormValues, parseEditForm, type FormEntries } from "@/domain/import/item-form";
import { inputToProposal } from "@/domain/import/quick-add";
import { itemCity } from "@/domain/time/days";
import type { VisibleItem } from "@/domain/visibility/project";
import { kenny, testContext } from "../testing";
import { getTripView, keptCodesOn, updateItem } from "./trip-service";
import type { ServiceContext } from "./context";

const NEW_FORMS: Record<string, string[]> = {
  "Hotel Kikyo Asakusa": ["2-14-3 Asakusa, Taito-ku, Japan", "Hotel Kikyo Asakusa, 2-14-3 Asakusa, Taito-ku, Tokyo 111-0032"],
  "Kestrel Hotel": ["42 Fife Street, Mong Kok, Kowloon, Hong Kong SAR", "Kestrel Hotel, Fife Street, Mong Kok, Hong Kong"],
  "Lychee Hotel Luohu": ["No.88 Jianshe Road, Luohu District, Shenzhen, China 518010", "Luohu District, Shenzhen, Guangdong"],
  "Cordis, 555 Shanghai Street": ["555 Shanghai Street, Mong Kok, Kowloon, Hong Kong", "Cordis, 555 Shanghai Street, Hong Kong SAR"],
  "Stay at Total (USD) $1,276.45": ["Bright 2BR flat near MTR"],
};

const STAYS = buildFixtureTrip().items.filter((i) => i.type === "stay");
const CASES = STAYS.flatMap((stay) => present(NEW_FORMS[stay.title], `new place forms for ${stay.title}`).map((place): [string, string, string] => [stay.title, place, stay.id]));

async function stayOf(ctx: ServiceContext, id: string): Promise<VisibleItem> {
  const view = await getTripView(ctx, TRIP_ID, kenny);
  return present(view.items.find((i) => i.id === id));
}

async function saveForm(ctx: ServiceContext, item: VisibleItem, place: string): Promise<void> {
  const view = await getTripView(ctx, TRIP_ID, kenny);
  const travelers = view.travelers.filter((x) => item.travelerIds.includes(x.id));
  const kept = await keptCodesOn(ctx, TRIP_ID, kenny, item.id);
  const entries: FormEntries = [...entriesOfValues(itemToFormValues(item, travelers, kept)).filter(([k]) => k !== "place"), ["place", place]];
  const parsed = parseEditForm(entries, { travelerIds: item.travelerIds, previous: item.private, codesKept: kept.shared || kept.travelers.length > 0 });
  if (!parsed.ok) throw new Error(`The edit form refused the place: ${JSON.stringify(parsed.errors)}`);
  const proposal = inputToProposal({ ...parsed.input, travelers: item.travelerIds }, view.travelers, { homeZone: "America/New_York" });
  const patch = editPatch(item, proposal, parsed.private);
  if (Object.keys(patch).length) await updateItem(ctx, TRIP_ID, item.id, kenny, patch);
}

describe("edits keep the city (WP-98)", () => {
  it("covers every stay in the fixture", () => {
    expect(new Set(CASES.map(([, , id]) => id))).toEqual(new Set(STAYS.map((s) => s.id)));
  });

  it.each(CASES)("%s re-saved in the edit form as %s keeps its city", async (_, place, id) => {
    const { ctx } = await testContext();
    const before = await stayOf(ctx, id);
    await saveForm(ctx, before, place);
    const after = await stayOf(ctx, id);
    expect(after.location?.address ?? after.location?.name).toBeTruthy();
    expect(itemCity(after)).toBe(itemCity(before));
  });

  it.each(CASES)("%s sent to the update service as %s with no city keeps its city", async (_, place, id) => {
    const { ctx } = await testContext();
    const before = await stayOf(ctx, id);
    await updateItem(ctx, TRIP_ID, id, kenny, { location: { name: before.title, address: place } });
    expect(itemCity(await stayOf(ctx, id))).toBe(itemCity(before));
  });
});
