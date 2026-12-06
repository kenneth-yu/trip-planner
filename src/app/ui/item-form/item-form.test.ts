import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { itemToFormValues } from "@/domain/import/item-form";
import { keptCodes, projectTrip, type KeptCodes } from "@/domain/visibility/project";
import { present } from "@/testing/present";
import { answeredInto, formType, ItemForm, rememberedInto } from "./item-form";
import type { FormState } from "./form-state";
import { parseFlash, StatusLine } from "./flash-status";
import { FLASH_COOKIE, FLASH_TEXT } from "./flash";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const answer = vi.hoisted((): { state: FormState | null } => ({ state: null }));

vi.mock("@/app/ui/connection/save", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/ui/connection/save")>();
  const { useState } = await import("react");
  return {
    ...actual,
    useSaveAction: (...args: Parameters<typeof actual.useSaveAction<FormState>>) => {
      const real = actual.useSaveAction<FormState>(...args);
      const [state, setState] = useState(real[0]);
      if (answer.state && state !== answer.state) setState(answer.state);
      return [state, real[1], false, null];
    },
  };
});

afterEach(() => {
  answer.state = null;
});

const trip = buildFixtureTrip();
const kenny = { kind: "member" as const, userId: USERS.kenny.id, homeZone: "America/New_York" };
const view = projectTrip(trip, kenny);
const nh147 = present(view.items.find((i) => i.flight?.flightNumber === "NH147"));

function editForm(travelers: { id: string; name: string }[], focusField: string | null = null, kept?: KeptCodes): string {
  return renderToStaticMarkup(
    createElement(ItemForm, {
      tripId: view.trip.id,
      travelers,
      members: [],
      initial: itemToFormValues(nh147, travelers, kept),
      action: async () => ({ errors: {}, message: null, values: [] }),
      hint: async () => ({ status: "empty" as const }),
      canChangeSharing: false,
      submitLabel: "Save changes",
      backLabel: "Cancel",
      backHref: `/trips/${view.trip.id}/items/${nh147.id}`,
      editing: { itemId: nh147.id, title: "NH147 to Tokyo", focusField },
    }),
  );
}

describe("edit form", () => {
  it("names the code it keeps instead of offering a field for it, and keeps the booking reference for a one traveler item", () => {
    const stored = present(trip.items.find((i) => i.id === nh147.id));
    const html = editForm(view.travelers, null, keptCodes(trip, kenny, stored));
    expect(html).toContain("Jacob&#x27;s code is kept. Only Jacob can see it.");
    expect(html).toContain(`name="code:${TRAVELERS.kenny}"`);
    expect(html).not.toContain(`name="code:${TRAVELERS.jacob}"`);
    expect(html).not.toContain("PLACEHOLDER_B");
    expect(html).toContain('name="bookingReference"');
    const alone = editForm(view.travelers.slice(1), null, { travelers: [{ id: TRAVELERS.jacob, linked: true }], shared: false });
    expect(alone).toContain("Jacob&#x27;s code is kept. Only Jacob can see it.");
    expect(alone).not.toContain('name="confirmationCode"');
    expect(alone).not.toContain('name="bookingReference"');
    expect(alone).not.toContain("<legend>Confirmation code</legend>");
    expect(alone).toContain(">Confirmation code</p>");
  });

  it("shows one confirmation code field per traveler under one legend when two are flying", () => {
    const html = editForm(view.travelers);
    expect(html).toContain("<legend>Confirmation code</legend>");
    expect(html).toContain("Each code is seen only by its traveler. Put the same code in every field if you share one.");
    expect(html).toContain(`name="code:${TRAVELERS.kenny}"`);
    expect(html).toContain(`name="code:${TRAVELERS.jacob}"`);
    expect(html).toContain(">Kenneth<");
    expect(html).toContain(">Jacob<");
  });

  it("shows one plain field for one traveler", () => {
    const html = editForm(view.travelers.slice(0, 1));
    expect(html).toContain(">Confirmation code<");
    expect(html).toContain('name="confirmationCode"');
    expect(html).not.toContain("Fill in one");
  });

  it("has no type picker, no deadline fields and no sharing choices, and says Save changes and Cancel", () => {
    const html = editForm(view.travelers);
    for (const text of ["What are you adding", "Free cancellation until", "Who can see this"]) expect(html).not.toContain(text);
    expect(html).toContain("Save changes");
    expect(html).toContain(">Cancel<");
    expect(html).toContain('<input type="hidden" name="type" value="flight"/>');
  });

  it("opens More details with codes that stay off autocorrect and capitalisation", () => {
    const html = editForm(view.travelers, `seat:${TRAVELERS.jacob}`);
    expect(html).toContain("More details");
    expect(html).toContain(`autoCapitalize="characters"`);
    expect(html).toContain('spellCheck="false"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain("Booking reference");
  });
});

describe("flash announcement", () => {
  it("renders the one status element empty first, so the text that follows is announced", () => {
    const before = renderToStaticMarkup(createElement(StatusLine, { text: null }));
    const after = renderToStaticMarkup(createElement(StatusLine, { text: FLASH_TEXT.deleted }));
    expect(before.match(/role="status"/g)).toHaveLength(1);
    expect(before).not.toContain("Item deleted.");
    expect(after.match(/role="status"/g)).toHaveLength(1);
    expect(after).toContain("Item deleted.");
  });

  it("keeps the same element type and role when the text arrives, so React updates the node in place", () => {
    const empty = StatusLine({ text: null });
    const filled = StatusLine({ text: FLASH_TEXT.deleted });
    expect(empty.type).toBe("p");
    expect(filled.type).toBe(empty.type);
    expect(filled.key).toBe(empty.key);
    expect(filled.props.role).toBe("status");
    expect(empty.props.role).toBe("status");
    expect(empty.props.children).toBeNull();
    expect(filled.props.children).toBe("Item deleted.");
  });
});

describe("flash cookie", () => {
  it("reads only the kind of flash", () => {
    expect(parseFlash("deleted")).toBe("deleted");
    expect(parseFlash("saved")).toBe("saved");
    expect(parseFlash("")).toBeNull();
    expect(parseFlash("NH147%20to%20Tokyo")).toBeNull();
    expect(FLASH_COOKIE).toBe("trip-flash");
  });

  it("is set with the kind alone, on the trip's own path, and never carries a title", async () => {
    const set = vi.fn();
    vi.doMock("next/headers", () => ({ cookies: async () => ({ set }) }));
    const { setFlash } = await import("./set-flash");
    await setFlash("deleted", view.trip.id);
    expect(set).toHaveBeenCalledWith("trip-flash", "deleted", expect.objectContaining({ path: `/trips/${view.trip.id}`, maxAge: 60, sameSite: "lax" }));
    expect(JSON.stringify(set.mock.calls)).not.toContain("NH147");
    expect(FLASH_TEXT.deleted).toBe("Item deleted.");
  });
});

describe("who's on this", () => {
  const three = [...view.travelers, { id: "traveler-lwin", name: "Lwin Demo" }];
  const picked = { flight: ["traveler-lwin"], stay: three.map((t) => t.id), plan: three.map((t) => t.id), transfer: ["traveler-lwin"] };
  function addForm(type: "flight" | "stay" | "plan" | "transfer", who = { travelers: three, picked }, errors: Record<string, string> = {}): string {
    return renderToStaticMarkup(
      createElement(ItemForm, {
        tripId: view.trip.id,
        travelers: who.travelers,
        members: [],
        initial: { type, fields: {}, seats: [], visibility: "everyone", visibleToUserIds: [], showAsBusy: false },
        action: async () => ({ errors, message: null, values: [] }),
        hint: async () => ({ status: "empty" as const }),
        canChangeSharing: true,
        backHref: `/trips/${view.trip.id}`,
        who,
      }),
    );
  }
  const checked = (html: string) => [...html.matchAll(/<input type="checkbox" name="who" checked="" value="([^"]+)"/g)].map((m) => m[1]);

  it("names the question by type and ticks the person adding a flight, and everyone for a stay or plan", () => {
    expect(addForm("flight")).toContain("<legend>Who&#x27;s flying</legend>");
    expect(addForm("stay")).toContain("<legend>Who&#x27;s staying</legend>");
    expect(addForm("plan")).toContain("<legend>Who&#x27;s going</legend>");
    expect(addForm("transfer")).toContain("<legend>Who&#x27;s going</legend>");
    expect(checked(addForm("flight"))).toEqual(["traveler-lwin"]);
    expect(checked(addForm("stay"))).toEqual(three.map((t) => t.id));
  });

  it("is one real checkbox per traveler, by first name", () => {
    const html = addForm("flight");
    expect([...html.matchAll(/name="who"/g)]).toHaveLength(3);
    expect(html).toContain("<span>Lwin</span>");
  });

  it("is not shown on a trip with one traveler", () => {
    expect(addForm("flight", { travelers: three.slice(0, 1), picked })).not.toContain('name="who"');
  });
});

describe("add form after an error, rendered first with nothing submitted and then again with the error answer", () => {
  function addForm(): string {
    return renderToStaticMarkup(
      createElement(ItemForm, {
        tripId: view.trip.id,
        travelers: view.travelers,
        members: [],
        action: async () => ({ errors: {}, message: null, values: [] }),
        hint: async () => ({ status: "empty" as const }),
        canChangeSharing: false,
        backHref: `/trips/${view.trip.id}`,
      }),
    );
  }
  const checkedType = (html: string) => [...html.matchAll(/<input type="radio" name="type" checked="" value="([a-z]+)"/g)].map((m) => m[1]);

  it("keeps a remembered Plan and the title after an error, without asking memory again", () => {
    const atMount = rememberedInto({}, "plan");
    const typed = { ...atMount, title: "Tim Ho Wan" };
    const afterError = answeredInto(typed, [["type", "plan"], ["title", "Tim Ho Wan"]]);
    expect(formType(afterError, null)).toBe("plan");
    expect(afterError.title).toBe("Tim Ho Wan");

    answer.state = { errors: { place: "Enter a city or address.", date: "Choose a date.", starts: "Enter a time like 8:50am." }, message: null, values: [["type", "plan"], ["title", "Tim Ho Wan"]] };
    const html = addForm();
    expect(checkedType(html)).toEqual(["plan"]);
    expect(html).toContain('name="title" value="Tim Ho Wan"');
    expect(html).not.toContain('name="flightNumber"');
    expect(html).toContain("Check the 3 fields marked below.");
  });

  it("checks Stay and keeps the Stay fields after a tap on Stay and an error", () => {
    expect(formType(answeredInto({ type: "stay", name: "Hotel Kikyo Asakusa" }, [["type", "stay"], ["name", "Hotel Kikyo Asakusa"]]), null)).toBe("stay");
    answer.state = { errors: { place: "Add a city or address.", checkInDate: "Add a date." }, message: null, values: [["type", "stay"], ["name", "Hotel Kikyo Asakusa"]] };
    const html = addForm();
    expect(checkedType(html)).toEqual(["stay"]);
    expect(html).toContain('name="name" value="Hotel Kikyo Asakusa"');
  });

  it("lets the submitted type win over memory, and a later tap win over the submitted type", () => {
    const afterError = answeredInto({}, [["type", "stay"]]);
    expect(formType(afterError, "plan")).toBe("stay");
    expect(formType({ ...afterError, type: "transfer" }, "plan")).toBe("transfer");
    expect(formType(rememberedInto({ type: "flight" }, "plan"), "plan")).toBe("flight");
    expect(formType(answeredInto({}, [["title", "Tim Ho Wan"]]), null)).toBe("flight");
  });

  it("leaves the edit form as it was: a hidden type and no type radios after an error", () => {
    answer.state = { errors: { date: "Add a date." }, message: null, values: [["type", "flight"], ["date", ""]] };
    const html = editForm(view.travelers);
    expect(html).toContain('<input type="hidden" name="type" value="flight"/>');
    expect(html).not.toContain('type="radio" name="type"');
  });
});
