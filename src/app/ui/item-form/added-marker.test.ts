import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AddedMarker, revealRow, type Marker } from "./added-marker";

const search = vi.hoisted(() => ({ added: "item-1" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams({ added: search.added }) }));

function fakeMarker(visible = true) {
  const row = { scrollIntoView: vi.fn() };
  const marker: Marker = { scrollIntoView: vi.fn(), closest: (selector) => (selector === "li" ? row : null), getClientRects: () => ({ length: visible ? 1 : 0 }) };
  return { marker, row };
}

describe("added marker", () => {
  it("shows Added only on the row the added param names", () => {
    expect(renderToStaticMarkup(createElement(AddedMarker, { itemId: "item-1" }))).toContain(">Added</span>");
    expect(renderToStaticMarkup(createElement(AddedMarker, { itemId: "item-2" }))).toBe("");
  });

  it("scrolls its row into the middle of the screen once, smoothly", () => {
    const { marker, row } = fakeMarker();
    const revealed = new Set<string>();
    revealRow(marker, "item-1", false, revealed);
    revealRow(marker, "item-1", false, revealed);
    expect(row.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(row.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
  });

  it("jumps without animation under reduced motion", () => {
    const { marker, row } = fakeMarker();
    revealRow(marker, "item-1", true, new Set());
    expect(row.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
  });

  it("never scrolls again for an item already revealed on this page, so going back to it keeps where the person was", () => {
    const revealed = new Set(["item-1"]);
    const again = fakeMarker();
    revealRow(again.marker, "item-1", false, revealed);
    expect(again.row.scrollIntoView).not.toHaveBeenCalled();
  });

  it("skips a marker that is not on screen and lets the shown one scroll", () => {
    const hidden = fakeMarker(false);
    const revealed = new Set<string>();
    revealRow(hidden.marker, "item-1", false, revealed);
    expect(hidden.row.scrollIntoView).not.toHaveBeenCalled();
    const shown = fakeMarker();
    revealRow(shown.marker, "item-1", false, revealed);
    expect(shown.row.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("scrolls the marker itself when it is not inside a list row", () => {
    const marker: Marker = { scrollIntoView: vi.fn(), closest: () => null, getClientRects: () => ({ length: 1 }) };
    revealRow(marker, "item-1", false, new Set());
    expect(marker.scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
