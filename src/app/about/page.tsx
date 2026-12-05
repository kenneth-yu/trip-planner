import type { Metadata } from "next";
import { currentUser } from "@/server/auth/session";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { AboutPageBody } from "./about-content";

export const metadata: Metadata = {
  title: "About",
  description: "What Seecha does, and exactly what it keeps.",
  robots: { index: true, follow: true },
};

export default async function AboutPage() {
  return (
    <>
      <ShownAt />
      <AboutPageBody signedIn={Boolean(await currentUser())} env={{ ADDRESS_LOOKUP: process.env.ADDRESS_LOOKUP }} />
    </>
  );
}
