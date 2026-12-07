import { Icon } from "@/lib/icon";
import styles from "./styles.module.css";

export function RunTimeChip({ label }: { label: string }) {
  return (
    <div className={styles.runtimeRow}>
      <span className={styles.runTimeChip} aria-label={label}>
        <span aria-hidden><Icon name="ph:clock" /></span>
        <span>{label}</span>
      </span>
    </div>
  );
}
