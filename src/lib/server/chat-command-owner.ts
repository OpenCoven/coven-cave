import { createHash } from "node:crypto";

const DEVICE_CREDENTIAL = "cave-device-v1.";

/**
 * Who a phone's command runs belong to. An approved device has its own
 * lasting credential. Phones paired with the older shared credential refresh
 * it, so they share one owner; a run's random id still keeps runs apart.
 */
export function ownerForPhone(bearer: string | null): string {
  if (!bearer?.startsWith(DEVICE_CREDENTIAL)) return "paired-phone";
  return createHash("sha256").update(bearer).digest("hex");
}
