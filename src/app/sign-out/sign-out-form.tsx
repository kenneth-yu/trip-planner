"use client";

import type { ReactNode } from "react";
import { announceAccountChange } from "@/app/ui/connection/connection";
import { clearSessionKeys } from "@/app/ui/connection/session-keys";
import { isConnectionFailure, useSaveAction } from "@/app/ui/connection/save";
import styles from "@/app/ui/connection/connection.module.css";

export const NOT_SIGNED_OUT = "Not signed out. No connection.";

export async function changingAccount<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isConnectionFailure(error)) announceAccountChange();
    throw error;
  }
}

export function SignOutForm({ signOut, children }: { signOut: () => Promise<void>; children: ReactNode }) {
  const [, dispatch, , kept] = useSaveAction<null>(async () => {
    clearSessionKeys();
    await changingAccount(signOut);
    return null;
  }, null);
  return (
    <form action={dispatch}>
      {children}
      {kept && (
        <p role="alert" className={styles.notSaved}>
          {NOT_SIGNED_OUT}
        </p>
      )}
    </form>
  );
}
