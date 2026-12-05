"use client";

import { useId, useState, type ReactNode } from "react";
import styles from "./smart-line.module.css";
import { TipIcon } from "./tip-icon";
import { useFlag, type Flag } from "./flag-dismiss";
import type { TipKind } from "@/domain/smarts/kinds";

export type SmartLineKind = "check" | "tip";

export interface SmartLineProps {
  kind: SmartLineKind;
  tipKind?: TipKind;
  line: string;
  why: string;
  also?: string[];
  children?: ReactNode;
  defaultOpen?: boolean;
  flag?: Flag;
}

export function splitLead(line: string): { lead: string; rest: string } {
  const at = line.indexOf(". ");
  if (at < 0) return { lead: "", rest: line };
  return { lead: line.slice(0, at + 1), rest: line.slice(at + 1) };
}

export function SmartLine({ kind, tipKind, line, why, also = [], children, defaultOpen = false, flag }: SmartLineProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panel = useId();
  const dismiss = useFlag(flag, line);
  const isTip = kind === "tip";
  const { lead, rest } = isTip ? splitLead(line) : { lead: "", rest: line };
  const body = (
    <>
      <p className={styles.line}>
        <span className={styles.text}>
          {lead && <strong className={styles.lead}>{lead}</strong>}
          {rest}
        </span>{" "}
        <button type="button" className={`quiet ${styles.why}`} aria-expanded={open} aria-controls={panel} aria-label={`Why? ${line}`} onClick={() => setOpen((was) => !was)}>
          Why?
        </button>
        {dismiss.gotIt}
      </p>
      <div id={panel} hidden={!open} className={styles.panel}>
        {why.split("\n").map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        {also.length > 0 && (
          <p className={styles.also}>
            Also: {also.join(" ")}
          </p>
        )}
        {children}
      </div>
    </>
  );
  if (dismiss.hidden) return dismiss.instead;
  if (!isTip) {
    return (
      <div className={`${styles.smart} ${styles.check}`} data-kind={kind}>
        {body}
      </div>
    );
  }
  return (
    <div className={`${styles.smart} ${styles.tip}`} data-kind={kind} role="note" aria-label="Tip">
      <TipIcon kind={tipKind} className={styles.icon} />
      <div className={styles.content}>{body}</div>
    </div>
  );
}
