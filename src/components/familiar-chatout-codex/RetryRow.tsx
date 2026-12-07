import { Icon } from "@/lib/icon";
import styles from "./styles.module.css";

export function RetryRow() {
  return (
    <div className={styles.retryRow}>
      <button type="button" className={styles.retryButton}>
        retry
      </button>
      <div className={styles.retryIcons} aria-hidden>
        <span><Icon name="ph:copy" /></span>
        <span><Icon name="ph:arrow-clockwise" /></span>
      </div>
    </div>
  );
}
