import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddedMarker } from "./added-marker";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams({ added: "item-1" }) }));

const motion = { reduced: false };

beforeEach(() => {
  motion.reduced = false;
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
    run();
    return 0;
  });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" && motion.reduced }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function fakeMarker(displayed = true) {
  const scrollIntoView = vi.fn();
  return { marker: { offsetParent: displayed ? {} : null, scrollIntoView }, scrollIntoView };
}

function attach(itemId: string, marker: unknown): void {
  const element = AddedMarker({ itemId });
  expect(element).not.toBeNull();
  element?.props.ref(marker);
}

describe("added marker", () => {
  it("shows Added only on the row the added param names, and has nothing to scroll otherwise", () => {
    expect(renderToStaticMarkup(createElement(AddedMarker, { itemId: "item-1" }))).toContain(">Added</span>");
    expect(renderToStaticMarkup(createElement(AddedMarker, { itemId: "item-2" }))).toBe("");
    expect(AddedMarker({ itemId: "item-2" })).toBeNull();
  });

  it("scrolls into the middle of the screen once, smoothly, and never again on this page", () => {
    const first = fakeMarker();
    attach("item-1", first.marker);
    attach("item-1", first.marker);
    expect(first.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(first.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
    const back = fakeMarker();
    attach("item-1", back.marker);
    expect(back.scrollIntoView).not.toHaveBeenCalled();
  });

  it("jumps without animation under reduced motion", async () => {
    vi.resetModules();
    const fresh = await import("./added-marker");
    motion.reduced = true;
    const { marker, scrollIntoView } = fakeMarker();
    fresh.AddedMarker({ itemId: "item-1" })?.props.ref(marker);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
  });

  it("skips a marker that is not displayed, and one being detached, and lets the displayed one scroll", async () => {
    vi.resetModules();
    const fresh = await import("./added-marker");
    const hidden = fakeMarker(false);
    fresh.AddedMarker({ itemId: "item-1" })?.props.ref(hidden.marker);
    fresh.AddedMarker({ itemId: "item-1" })?.props.ref(null);
    expect(hidden.scrollIntoView).not.toHaveBeenCalled();
    const shown = fakeMarker();
    fresh.AddedMarker({ itemId: "item-1" })?.props.ref(shown.marker);
    expect(shown.scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
