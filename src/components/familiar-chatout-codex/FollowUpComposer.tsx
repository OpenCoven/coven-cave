import { Icon } from "@/lib/icon";
import styles from "./styles.module.css";

export function FollowUpComposer() {
  return (
    <div className={styles.composerWrap}>
      <form className={styles.composer} aria-label="Follow-up composer">
        <div className={styles.composerLeft}>
          <button type="button" className={styles.iconButton} aria-label="Attach file"><Icon name="ph:circles-three-plus" /></button>
          <button type="button" className={styles.controlPill}><Icon name="ph:gear" /> Custom<Icon name="ph:caret-down" /></button>
        </div>
        <div className={styles.composerInput} aria-hidden>
          Ask for follow-up changes
        </div>
        <div className={styles.composerRight}>
          <button type="button" className={styles.controlPill}><Icon name="ph:lightning" /> 5.5 High<Icon name="ph:caret-down" /></button>
          <button type="button" className={styles.iconButton} aria-label="Dictate"><Icon name="ph:microphone" /></button>
          <button type="submit" className={styles.sendButton} aria-label="Send follow-up"><Icon name="ph:arrow-up" /></button>
        </div>
      </form>
    </div>
  );
}
