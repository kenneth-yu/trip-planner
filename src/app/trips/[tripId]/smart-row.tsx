import Link from "@/app/ui/link";
import styles from "./smart-line.module.css";
import { FlashStatus } from "@/app/ui/item-form/flash-status";
import { FLASH_MESSAGE, TIP_HIDDEN_FLASH } from "@/app/ui/item-form/flash";
import { TIP_KINDS } from "@/domain/smarts/kinds";
import { SmartLine } from "./smart-line";
import { TipButtons } from "./smart-buttons";
import { CheckActions } from "./check-actions";
import type { RowLine } from "@/domain/smarts/rows";

export interface SmartRows {
  rows: Map<string, RowLine>;
  showIntro: boolean;
}

export function TipsIntro() {
  return (
    <p className={styles.intro}>
      Tips like this are optional. <Link href="/account#travel-smarts">Turn off tips</Link>
    </p>
  );
}

export function SmartFlashes({ tripId }: { tripId: string }) {
  return (
    <>
      <FlashStatus kind="fixed" tripId={tripId} message={FLASH_MESSAGE.fixed} />
      {TIP_KINDS.map((kind) => (
        <FlashStatus key={kind} kind={TIP_HIDDEN_FLASH[kind]} tripId={tripId} message={FLASH_MESSAGE[TIP_HIDDEN_FLASH[kind]]} />
      ))}
    </>
  );
}

export function SmartRow({ tripId, row, canActOnChecks }: { tripId: string; row: RowLine | undefined; canActOnChecks: boolean }) {
  if (!row) return null;
  const main = row.main;
  const isCheck = main.source === "check";
  return (
    <SmartLine key={main.anchor} kind={isCheck ? "check" : "tip"} tipKind={isCheck ? undefined : main.tipKind} line={main.line} why={main.why} also={row.also} flag={isCheck ? undefined : { tripId, anchor: main.anchor }}>
      {isCheck && main.actions && <CheckActions tripId={tripId} anchor={main.anchor} sentence={main.line} actions={main.actions} canEdit={canActOnChecks} />}
      {!isCheck && main.tipKind && <TipButtons tripId={tripId} kind={main.tipKind} />}
    </SmartLine>
  );
}
