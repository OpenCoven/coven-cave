import { Icon } from "@/lib/icon";
import { launchChangeCopy, type LaunchChange } from "@/lib/marketplace-catalog";

/** Says that a command copied for an older version is out of date, and where
 *  to copy it again (#7149). Warning-tinted, so it reads in dark and light. */
export function LaunchChangeNote({ change }: { change: LaunchChange }) {
  const copy = launchChangeCopy(change);
  return (
    <p className="launch-change-note" data-known={change.known ? "true" : "false"}>
      <Icon name="ph:arrows-clockwise" width={13} aria-hidden />
      <span>
        <strong className="launch-change-note__title">{copy.title}.</strong> {copy.detail}
      </span>
    </p>
  );
}
