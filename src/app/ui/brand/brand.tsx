import { APP_NAME } from "@/domain/site";
import styles from "./brand.module.css";

const WORD = APP_NAME.toLowerCase();

function Mark({ size }: { size: number }) {
  return (
    <picture aria-hidden="true" className={styles.mark}>
      <source srcSet="/mark-dark.svg" media="(prefers-color-scheme: dark)" />
      <img src="/icon.svg" alt="" width={size} height={size} />
    </picture>
  );
}

const LOCKUP = { large: { className: styles.large, mark: 44 }, small: { className: styles.small, mark: 32 } } as const;

export function Lockup({ size }: { size: keyof typeof LOCKUP }) {
  const { className, mark } = LOCKUP[size];
  return (
    <p className={`${styles.lockup} ${className}`}>
      <Mark size={mark} />
      <span className={styles.word}>{WORD}</span>
    </p>
  );
}

export function BackMark() {
  return (
    <span aria-hidden="true" className={styles.back}>
      <Mark size={24} />
      <span className={`${styles.word} ${styles.wideWord}`}>{WORD}</span>
    </span>
  );
}
