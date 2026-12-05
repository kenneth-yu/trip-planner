import type { Metadata } from "next";
import { currentUser } from "@/server/auth/session";
import { requestContext } from "@/server/app-context";
import { listYourTrips } from "@/server/services/trip-service";
import { signOutAction } from "./sign-out/actions";
import { TripList } from "./sign-in/trip-list";
import { PendingNotice } from "./account/pending-notice";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { LandingBody } from "./about/about-content";

export const metadata: Metadata = {
  title: { absolute: "Seecha" },
  robots: { index: true, follow: true },
};

export default async function Home() {
  const user = await currentUser();
  if (!user) {
    return (
      <>
        <PendingNotice />
        <LandingBody env={{ ADDRESS_LOOKUP: process.env.ADDRESS_LOOKUP }} />
      </>
    );
  }
  const listing = await listYourTrips(await requestContext(), { kind: "member", userId: user.id, homeZone: user.homeZone });
  return (
    <>
      <ShownAt />
      <PendingNotice />
      <TripList listing={listing} signOut={signOutAction} />
    </>
  );
}
