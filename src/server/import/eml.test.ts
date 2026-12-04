import { describe, expect, it } from "vitest";
import { readEml } from "./eml";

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
});
