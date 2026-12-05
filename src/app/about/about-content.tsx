import Link from "@/app/ui/link";
import type { ReactNode } from "react";
import { APP_NAME } from "@/domain/site";
import { BackMark, Lockup } from "@/app/ui/brand/brand";
import pageStyles from "../ui/page.module.css";
import signInStyles from "../sign-in/sign-in.module.css";
import styles from "./about.module.css";

export const TAGLINE = "Your trip in one place, in the time it actually is where you'll be.";

export const WHAT_IT_DOES = [
  "Puts flights, stays and plans on one timeline, with every time shown local to where it happens.",
  "Shows where you're sleeping each night, and flags gaps and overlaps.",
  "Catches the things that go wrong across time zones: a connection that's too short, a check-in before you land, a cancellation window about to close.",
  "Shares the trip with the people on it. You choose what each person sees, and hidden plans stay hidden.",
];

export interface PrivacyPromise {
  lead: string;
  rest: string;
}

export const PRIVACY_PROMISES: PrivacyPromise[] = [
  {
    lead: "We keep only what the app needs.",
    rest: "That is your trips (flights, stays, plans and the people on them), your name and email so you can sign in, and a few settings. Nothing about you is sold or shared for marketing.",
  },
  {
    lead: "No ads, no trackers, no analytics.",
    rest: "No third-party scripts, fonts or images load on Seecha.",
  },
  {
    lead: "Seecha runs no AI.",
    rest: "Bookings are read with fixed patterns, and anything unclear comes back to you to fill in. An AI assistant reads a trip only when someone on it connects one from Connect, and it sees only what that person can see.",
  },
  {
    lead: "Codes stay private.",
    rest: "Confirmation codes, seats, phone numbers and prices are encrypted in storage. Viewers and share links never see them, and a confirmation code is shown only to the people on that booking.",
  },
  {
    lead: "Emails you paste or upload are never kept.",
    rest: "We read the booking details out of an email and discard the email. Those details wait, encrypted, in your review inbox until you approve or dismiss them. When you do, the lines we couldn't read are deleted, and a dismissed booking keeps only its name and time so the inbox can say what you dismissed.",
  },
  {
    lead: "Nothing in our logs.",
    rest: "The app's own logs record that something happened, never what your trip says.",
  },
  {
    lead: "Leave any time.",
    rest: "Download everything you can see as a file, or delete your account and your trips. Deletion removes the data; it is not hidden. Deleted data can stay in our database provider's restore history for a limited time before it is gone for good. A trip you own that has other people on it has to be deleted first.",
  },
];

export interface Handler {
  name: string;
  job: string;
}

export function dataHandlers(env: { ADDRESS_LOOKUP?: string }): Handler[] {
  const handlers: Handler[] = [
    { name: "Vercel", job: "hosts the app." },
    { name: "Our database host", job: "stores your data in its Postgres database, encrypted where marked above." },
    { name: "Google", job: "is involved only if you sign in with Google, connect your calendar or import from it." },
    { name: "Apple", job: "is involved only if you sign in with Apple." },
    { name: "Resend", job: "is used only to send sign in links." },
  ];
  if (env.ADDRESS_LOOKUP === "openstreetmap") handlers.push({ name: "OpenStreetMap", job: "is asked only to find an address you type, with no names or dates." });
  return handlers;
}

export function Header({ lockup, action }: { lockup: ReactNode; action: ReactNode }) {
  return (
    <header>
      {lockup}
      {action}
    </header>
  );
}

export function Sections({ env }: { env: { ADDRESS_LOOKUP?: string } }) {
  return (
    <>
      <section className={styles.section}>
        <h2 className={pageStyles.sectionTitle}>What it does</h2>
        <ul className={styles.bullets}>
          {WHAT_IT_DOES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <section className={styles.section}>
        <h2 className={pageStyles.sectionTitle}>The name</h2>
        <p>
          Seecha comes from <span lang="yue-Hant">時差</span> (<i>si cha</i>), Cantonese for the time difference. It also sounds like &ldquo;see ya&rdquo;.
        </p>
      </section>
      <section className={styles.section}>
        <h2 className={pageStyles.sectionTitle}>Privacy first</h2>
        <ul className={styles.bullets}>
          {PRIVACY_PROMISES.map((p) => (
            <li key={p.lead}>
              <strong>{p.lead}</strong> {p.rest}
            </li>
          ))}
          <li>
            <strong>Who handles your data.</strong> Each one gets only what its job needs.
            <ul className={styles.bullets}>
              {dataHandlers(env).map((h) => (
                <li key={h.name}>
                  {h.name} {h.job}
                </li>
              ))}
            </ul>
          </li>
        </ul>
      </section>
    </>
  );
}

export function SignInButton() {
  return (
    <a href="/sign-in" className={`${signInStyles.primary} ${styles.signIn}`}>
      Sign in
    </a>
  );
}

export function AboutPageBody({ signedIn, env }: { signedIn: boolean; env: { ADDRESS_LOOKUP?: string } }) {
  return (
    <main className={pageStyles.page}>
      {signedIn ? (
        <Link href="/" className={pageStyles.back}>
          <BackMark />
          Your trips
        </Link>
      ) : (
        <Header lockup={<Lockup size="small" />} action={null} />
      )}
      <h1 className={pageStyles.title}>{`About ${APP_NAME}`}</h1>
      <p className={styles.tagline}>{TAGLINE}</p>
      {!signedIn && <SignInButton />}
      <Sections env={env} />
    </main>
  );
}

export function LandingBody({ env }: { env: { ADDRESS_LOOKUP?: string } }) {
  return (
    <main className={pageStyles.page}>
      <Header lockup={<Lockup size="large" />} action={null} />
      <h1 className={pageStyles.title}>{TAGLINE}</h1>
      <SignInButton />
      <p className={pageStyles.muted}>Got an invite or a link? Open it from your message.</p>
      <Sections env={env} />
    </main>
  );
}
