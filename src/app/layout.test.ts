import { describe, expect, it, vi } from "vitest";
import { metadata } from "./layout";

vi.mock("next/font/google", () => ({ IBM_Plex_Sans: () => ({ variable: "font-sans" }) }));

describe("root metadata", () => {
  it("names the app Seecha, and a page's own title reads {title} · Seecha", () => {
    expect(metadata.title).toEqual({ default: "Seecha", template: "%s · Seecha" });
    expect(metadata.applicationName).toBe("Seecha");
    expect(metadata.appleWebApp).toMatchObject({ title: "Seecha" });
  });

  it("keeps the current icons until the new mark ships", () => {
    expect(metadata.icons).toEqual({ icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }], apple: "/apple-touch-icon.png" });
  });
});
