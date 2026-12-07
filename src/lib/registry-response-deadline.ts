/**
 * Bound registry response headers and body decoding together. The race keeps
 * the deadline effective when an injected fetch implementation ignores abort.
 */
export async function readRegistryResponse(
  request: (signal: AbortSignal) => Promise<Response>,
  decode: (response: Response) => Promise<string>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<string> {
  const controller = new AbortController();
  let response: Response | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      void response?.body?.cancel().catch(() => undefined);
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      (async () => {
        response = await request(controller.signal);
        if (controller.signal.aborted) throw new Error(timeoutMessage);
        return decode(response);
      })(),
      deadline,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
