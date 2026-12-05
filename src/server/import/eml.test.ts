import { describe, expect, it } from "vitest";
import { MAX_EMAIL_BYTES } from "@/domain/import/email/types";
import { EmlError, readEml } from "./eml";

const encode = (lines: string[]) => new TextEncoder().encode(lines.join("\r\n"));

const plain = encode([
  "From: Example Air <bookings@example.test>",
  "To: traveler@example.test",
  "Subject: Your trip",
  "Date: Mon, 02 Nov 2026 09:00:00 -0500",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Flight XX123 on Dec 1. Booking reference PLACEHOLDER_A.",
  "",
]);

const alternative = encode([
  "From: Example Hotel <stay@example.test>",
  "Date: Tue, 03 Nov 2026 10:30:00 +0900",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="b1"',
  "",
  "--b1",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Check in Dec 2.",
  "--b1",
  "Content-Type: text/html; charset=utf-8",
  "",
  "<p>Check in Dec 2.</p>",
  "--b1--",
  "",
]);

describe("readEml", () => {
  it("reads the text body and the sending time as a UTC instant", async () => {
    expect(await readEml(plain)).toEqual({ html: null, text: "Flight XX123 on Dec 1. Booking reference PLACEHOLDER_A.\n", receivedAt: "2026-11-02T14:00:00.000Z" });
  });

  it("reads both parts of a multipart email", async () => {
    const email = await readEml(alternative);
    expect(email.html).toContain("<p>Check in Dec 2.</p>");
    expect(email.text).toContain("Check in Dec 2.");
    expect(email.receivedAt).toBe("2026-11-03T01:30:00.000Z");
  });

  it("leaves the time out when the Date header is missing or unreadable", async () => {
    expect((await readEml(encode(["Subject: Hi", "Content-Type: text/plain", "", "Hello", ""]))).receivedAt).toBeNull();
    expect((await readEml(encode(["Date: someday", "Content-Type: text/plain", "", "Hello", ""]))).receivedAt).toBeNull();
  });

  it("reads a message forwarded once as an inline message/rfc822 part", async () => {
    const once = encode(["Subject: Fwd", "Content-Type: message/rfc822", "", "Subject: Your trip", "Content-Type: text/plain", "", "Flight XX123 on Dec 1.", ""]);
    expect((await readEml(once)).text).toContain("Flight XX123 on Dec 1.");
  });

  it("refuses more than the size cap before parsing", async () => {
    await expect(readEml(new Uint8Array(MAX_EMAIL_BYTES + 1))).rejects.toMatchObject({ name: "EmlError", reason: "too_large" });
  });

  it("refuses too many parts, too deep nesting and oversized headers with a fixed error that holds no message text", async () => {
    const parts = Array.from({ length: 250 }, (_, i) => ["--b1", "Content-Type: text/plain", "", `PLACEHOLDER_PART_${i}`]).flat();
    const manyParts = encode(["Content-Type: multipart/mixed; boundary=\"b1\"", "", ...parts, "--b1--", ""]);
    const nested = (depth: number): string[] => (depth === 0 ? ["Content-Type: text/plain", "", "PLACEHOLDER_DEEP"] : [`Content-Type: multipart/mixed; boundary="n${depth}"`, "", `--n${depth}`, ...nested(depth - 1), `--n${depth}--`]);
    const deep = encode(nested(20));
    const bigHeaders = encode([`X-Note: PLACEHOLDER_HEADER ${"a".repeat(300 * 1024)}`, "Content-Type: text/plain", "", "Hello", ""]);
    const forwarded = (depth: number): string[] => (depth === 0 ? ["Content-Type: text/plain", "", "PLACEHOLDER_FORWARDED"] : ["Content-Type: message/rfc822", "", "Subject: Fwd", ...forwarded(depth - 1)]);
    const nestedMessages = encode(["Subject: Fwd", ...forwarded(5), ""]);
    for (const bytes of [manyParts, deep, bigHeaders, nestedMessages]) {
      const error = await readEml(bytes).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(EmlError);
      expect(error).toMatchObject({ reason: "unreadable", message: "unreadable" });
      expect(`${JSON.stringify(error)} ${error instanceof Error ? error.stack : ""}`).not.toContain("PLACEHOLDER");
    }
  });
});
