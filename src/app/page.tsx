import { currentUser } from "@/server/auth/session";
import { requestContext } from "@/server/app-context";
import { listYourTrips } from "@/server/services/trip-service";
import { signOutAction } from "./sign-out/actions";
import { signInModel } from "./sign-in/model";
import { SignInScreen } from "./sign-in/sign-in-screen";
import { TripList } from "./sign-in/trip-list";
import { PendingNotice } from "./account/pending-notice";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { Lockup } from "@/app/ui/brand/brand";

export default async function Home() {
  const user = await currentUser();
  if (!user) {
    return (
      <>
        <ShownAt />
        <PendingNotice />
        <SignInScreen {...signInModel(process.env, {})} lockup={<Lockup size="large" />} />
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
