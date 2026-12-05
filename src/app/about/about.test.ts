import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { AboutPageBody, dataHandlers, LandingBody } from "./about-content";
import robots from "../robots";
import { securityHeaders } from "@/server/security/headers";

vi.mock("@/app/ui/brand/brand", () => ({ Lockup: () => createElement("p", null, "lockup"), BackMark: () => createElement("span", null, "mark") }));

const env = {};
const about = (signedIn: boolean) => renderToStaticMarkup(createElement(AboutPageBody, { signedIn, env }));
const landing = () => renderToStaticMarkup(createElement(LandingBody, { env }));

describe("the about page and the landing page render without a session", () => {
  it("landing page: the tagline as the heading, Sign in as the one button, then a quiet line for invites", () => {
    const html = landing();
    expect(html).toContain("<h1");
    expect(html).toContain("Your trip in one place, in the time it actually is where you&#x27;ll be.");
    expect(html.match(/href="\/sign-in"/g)).toHaveLength(1);
    expect(html.indexOf('href="/sign-in"')).toBeLessThan(html.indexOf("What it does"));
    expect(html.indexOf("Got an invite or a link? Open it from your message.")).toBeGreaterThan(html.indexOf('href="/sign-in"'));
    expect(html.indexOf("Got an invite or a link?")).toBeLessThan(html.indexOf("What it does"));
  });

  it("about page: Sign in when signed out, a way back to Your trips when signed in", () => {
    expect(about(false)).toContain('href="/sign-in"');
    expect(about(false)).not.toContain("Your trips");
    expect(about(true)).toContain("Your trips");
    expect(about(true)).not.toContain('href="/sign-in"');
  });

  it("about page signed in: one back link led by the mark, no lockup row above it", () => {
    expect(about(true)).toMatch(/<a [^>]*href="\/"[^>]*><span>mark<\/span>Your trips<\/a>/);
    expect(about(true)).not.toContain("lockup");
    expect(about(false)).toContain("lockup");
  });

  it("both carry the same sections, the name line with the Cantonese marked as such", () => {
    for (const html of [landing(), about(false)]) {
      for (const heading of ["What it does", "The name", "Privacy first"]) expect(html).toContain(`>${heading}</h2>`);
      expect(html).toContain('<span lang="yue-Hant">時差</span>');
    }
  });

  it("names every provider that can hold data, with no placeholder left in", () => {
    const html = about(false);
    for (const name of ["Vercel", "Our database host", "Google", "Apple", "Resend"]) expect(html).toContain(name);
    expect(html).not.toMatch(/\[[^\]]*\]/);
    expect(html).not.toContain("OpenStreetMap");
  });

  it("names OpenStreetMap only when address lookup is switched on", () => {
    expect(dataHandlers({ ADDRESS_LOOKUP: "openstreetmap" }).map((h) => h.name)).toContain("OpenStreetMap");
    expect(dataHandlers({}).map((h) => h.name)).not.toContain("OpenStreetMap");
  });

  it("makes no promise about forwarding, which has not shipped", () => {
    expect(about(false)).not.toMatch(/forward/i);
  });

  it("loads nothing from another origin and uses no filler words", () => {
    for (const html of [landing(), about(false)]) {
      expect(html).not.toMatch(/(?:src|href|action)="https?:/);
      expect(html).not.toMatch(/\b(simply|seamless|seamlessly|powerful)\b/i);
      expect(html).not.toContain("<script");
    }
  });

  it("the page code has no client component of its own", () => {
    expect(readFileSync(`${import.meta.dirname}/about-content.tsx`, "utf8")).not.toContain("use client");
    expect(readFileSync(`${import.meta.dirname}/page.tsx`, "utf8")).not.toContain("use client");
  });
});

describe("claims the page makes that code can prove", () => {
  const manifest = z.object({ dependencies: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(`${import.meta.dirname}/../../../package.json`, "utf8")));

  it("while the app has AI assistant links, both pages say an assistant reads a trip only when someone on it connects one, and sees only what they can see", () => {
    const assistants = existsSync(`${import.meta.dirname}/../../server/mcp`);
    for (const html of [landing(), about(false), about(true)]) {
      expect(html).toContain("<strong>Seecha runs no AI.</strong>");
      expect(!assistants || html.includes("An AI assistant reads a trip only when someone on it connects one from Connect, and it sees only what that person can see."), "src/server/mcp exists and any member can connect an assistant, so the page must say so").toBe(true);
      expect(html).not.toContain("No AI reads your trip");
    }
  });

  it("a confirmation code is shown to the people on that booking, as SECURITY.md says", () => {
    expect(about(false)).toContain("a confirmation code is shown only to the people on that booking.");
  });

  it("names no database provider while the app connects with the generic Postgres driver, which can reach any host", () => {
    expect(Object.keys(manifest.dependencies)).toContain("pg");
    for (const html of [landing(), about(false)]) expect(html).not.toMatch(/\bNeon\b/);
  });

  it("says deleted data can stay in the database provider's restore history, with no number of days", () => {
    const html = about(false);
    expect(html).toContain("Deleted data can stay in our database provider&#x27;s restore history for a limited time before it is gone for good.");
    expect(html).not.toMatch(/restore history[^.]*\d/);
  });

  it("Seecha runs no AI: no model SDK is a dependency", () => {
    const names = Object.keys(manifest.dependencies);
    expect(names.filter((n) => /anthropic|openai|langchain|llm|generative|ollama|^ai$|@ai-sdk/i.test(n))).toEqual([]);
  });

  it("no ads, trackers or analytics: no analytics package is a dependency", () => {
    const names = Object.keys(manifest.dependencies);
    expect(names.filter((n) => /analytics|speed-insights|sentry|posthog|segment|mixpanel|gtag|hotjar|amplitude|datadog/i.test(n))).toEqual([]);
  });

  it("no third-party loads: every content directive of the CSP is own origin", () => {
    const policy = securityHeaders("/about", "n", true).get("content-security-policy") ?? "";
    const loads = policy.split("; ").filter((d) => !/^(form-action|frame-ancestors|base-uri|object-src)\b/.test(d));
    expect(loads.join(" ")).not.toMatch(/https?:|\*/);
  });
});

describe("robots.txt", () => {
  it("allows only the landing page and the about page", () => {
    expect(robots().rules).toEqual({ userAgent: "*", allow: ["/$", "/about$"], disallow: ["/"] });
  });
});
