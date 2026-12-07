/** Cancel only this caller's wait, without claiming or stopping shared work. */
export async function waitForModelInventoryStep<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => { cleanup(); reject(signal.reason); };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    try {
      // Both reactions remain attached after caller cancellation so late
      // completion/rejection is consumed without admitting a later step.
      void Promise.resolve(start()).then(value => {
        cleanup();
        if (signal.aborted) reject(signal.reason); else resolve(value);
      }, error => { cleanup(); reject(signal.aborted ? signal.reason : error); });
    } catch (error) {
      cleanup(); reject(signal.aborted ? signal.reason : error);
    }
    if (signal.aborted) onAbort();
  });
}
