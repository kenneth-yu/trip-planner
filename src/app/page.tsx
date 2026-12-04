import { currentUser } from "@/server/auth/session";
import { requestContext } from "@/server/app-context";
import { listYourTrips } from "@/server/services/trip-service";
import { signOutAction } from "./sign-out/actions";
import { signInModel } from "./sign-in/model";
import { SignInScreen } from "./sign-in/sign-in-screen";
import { TripList } from "./sign-in/trip-list";
import { PendingNotice } from "./account/pending-notice";

export default async function Home() {
  const user = await currentUser();
  if (!user) {
    return (
      <>
        <PendingNotice />
        <SignInScreen {...signInModel(process.env, {})} />
      </>
    );
  }
  const listing = await listYourTrips(await requestContext(), { kind: "member", userId: user.id, homeZone: user.homeZone });
  return (
    <>
      <PendingNotice />
      <TripList listing={listing} signOut={signOutAction} />
    </>
  );
}
