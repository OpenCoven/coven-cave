/** Window event that asks the Familiar page to open Connectors. */
export const FAMILIAR_OPEN_CONNECTORS_EVENT = "cave:familiar-open-connectors";

/** What to do once it opens: connect one from the directory, or a new one. */
export type ConnectorsRequest = { connect?: string; add?: boolean };

// The Familiar page is lazy, so the request waits here for it to mount, as a
// Projects handoff does. The tab and the section each take their own part. A
// request nobody reached (no familiar was chosen) must not fire much later.
const LASTS_MS = 60_000;
let tabPending = 0;
let request: { value: ConnectorsRequest; at: number } | null = null;

export function consumeConnectorsTabPending(): boolean {
  const pending = tabPending > 0 && Date.now() - tabPending < LASTS_MS;
  tabPending = 0;
  return pending;
}
export function consumeConnectorsRequest(): ConnectorsRequest | null {
  const pending = request && Date.now() - request.at < LASTS_MS ? request.value : null;
  request = null;
  return pending;
}

/** Open Familiar → Connectors from anywhere. Callers do not navigate themselves. */
export function openFamiliarConnectors(value: ConnectorsRequest = {}): void {
  if (typeof window === "undefined") return;
  tabPending = Date.now();
  request = value.connect || value.add ? { value, at: tabPending } : null;
  window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "familiar" } }));
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(FAMILIAR_OPEN_CONNECTORS_EVENT)), 0);
}
