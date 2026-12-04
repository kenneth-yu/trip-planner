"use client";

import { useActionState, useCallback, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useConnection } from "./connection";
import styles from "./connection.module.css";

export const NOT_SAVED = "May not have saved. No connection. Your changes are still here.";
export const KEEP_FIELD = "keep:form";

const NETWORK_FAILURE = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/;

export function isConnectionFailure(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  return NETWORK_FAILURE.test(error.message) || (typeof navigator !== "undefined" && navigator.onLine === false);
}

export type Sent<T> = { sent: true; value: T } | { sent: false };

export async function sendOrLose<T>(run: () => Promise<T>, lost: () => void): Promise<Sent<T>> {
  try {
    return { sent: true, value: await run() };
  } catch (error) {
    if (!isConnectionFailure(error)) throw error;
    lost();
    return { sent: false };
  }
}

export function useSend(): <T>(run: () => Promise<T>) => Promise<Sent<T>> {
  const { lost } = useConnection();
  return useCallback(<T,>(run: () => Promise<T>) => sendOrLose(run, lost), [lost]);
}

export interface Saving<S> {
  state: S;
  kept: FormData | null;
}

function copyOf(data: FormData): FormData {
  const copy = new FormData();
  for (const [name, value] of data) copy.append(name, value);
  return copy;
}

export async function saveOrKeep<S>(
  previous: Saving<S>,
  data: FormData,
  action: (state: S, data: FormData) => Promise<S>,
  send: <T>(run: () => Promise<T>) => Promise<Sent<T>>,
): Promise<Saving<S>> {
  const kept = copyOf(data);
  data.delete(KEEP_FIELD);
  const result = await send(() => action(previous.state, data));
  return result.sent ? { state: result.value, kept: null } : { state: previous.state, kept };
}

export function useSaveAction<S>(action: (state: S, data: FormData) => Promise<S>, initial: S): [state: S, dispatch: (data: FormData) => void, pending: boolean, kept: FormData | null] {
  const send = useSend();
  const [saving, dispatch, pending] = useActionState<Saving<S>, FormData>((previous, data) => saveOrKeep(previous, data, action, send), { state: initial, kept: null });
  return [saving.state, dispatch, pending, saving.kept];
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isTypedControl(element: Element): element is Control {
  if (element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) return element.name !== "";
  return element instanceof HTMLInputElement && element.name !== "" && !["hidden", "file", "submit", "button", "reset", "image"].includes(element.type);
}

export function restoreTyped(form: HTMLFormElement, kept: FormData): void {
  const seen = new Map<string, number>();
  for (const element of Array.from(form.elements)) {
    if (!isTypedControl(element)) continue;
    const values = kept.getAll(element.name).filter((value): value is string => typeof value === "string");
    if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
      element.checked = values.includes(element.value);
    } else {
      const index = seen.get(element.name) ?? 0;
      seen.set(element.name, index + 1);
      element.value = values[index] ?? "";
    }
  }
}

export function NotSaved({ kept }: { kept: FormData | null }) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const mine = kept !== null && kept.get(KEEP_FIELD) === id;
  useLayoutEffect(() => {
    const form = field.current?.form;
    if (mine && kept && form) restoreTyped(form, kept);
  }, [mine, kept]);
  return (
    <>
      <input ref={field} type="hidden" name={KEEP_FIELD} value={id} />
      {mine && (
        <p role="alert" className={styles.notSaved}>
          {NOT_SAVED}
        </p>
      )}
    </>
  );
}

export function NotSavedLine({ shown }: { shown: boolean }) {
  return shown ? (
    <p role="alert" className={styles.notSaved}>
      {NOT_SAVED}
    </p>
  ) : null;
}

export function SendForm({ action, className, style, children }: { action: (data: FormData) => Promise<void>; className?: string; style?: CSSProperties; children: ReactNode }) {
  const [, dispatch, , kept] = useSaveAction<null>(async (_state, data) => {
    await action(data);
    return null;
  }, null);
  return (
    <form action={dispatch} className={className} style={style}>
      {children}
      <NotSaved kept={kept} />
    </form>
  );
}
