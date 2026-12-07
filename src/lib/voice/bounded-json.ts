export class JsonBodyTooLargeError extends Error {}

/**
 * Parse a small JSON body without allowing a chunked body to bypass the
 * caller's byte limit. `Request.json()` buffers the complete body first.
 */
export async function parseBoundedJsonBody(
  req: Pick<Request, "signal" | "headers" | "body">,
  maxBytes: number,
  checkDeadline?: () => void,
): Promise<unknown> {
  // Refusal owns no reader yet, but still initiates body cancellation. Never
  // wait for source settlement or try to release another caller's lock.
  if (req.signal.aborted) void req.body?.cancel(req.signal.reason).catch(() => {});
  req.signal.throwIfAborted();
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    const error = new TypeError("JSON body byte limit must be a non-negative safe integer");
    void req.body?.cancel(error).catch(() => {});
    throw error;
  }
  const contentLength = req.headers.get("content-length");
  if (contentLength) {
    const declaredBytes = Number(contentLength);
    if (Number.isSafeInteger(declaredBytes) && declaredBytes > maxBytes) {
      const error = new JsonBodyTooLargeError();
      void req.body?.cancel(error).catch(() => {});
      throw error;
    }
  }

  const reader = req.body?.getReader();
  if (!reader) throw new SyntaxError("Request body is empty");
  let cancelRequested = false;
  const requestCancellation = (reason: unknown) => {
    if (cancelRequested) return;
    cancelRequested = true;
    // Initiate cancellation without waiting for the underlying source to finish.
    // A released reader does not establish transport cleanup.
    void reader.cancel(reason).catch(() => {});
  };
  const cancelOnAbort = () => requestCancellation(req.signal.reason);
  req.signal.addEventListener("abort", cancelOnAbort, { once: true });
  if (req.signal.aborted) cancelOnAbort();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    req.signal.throwIfAborted();
    checkDeadline?.();
    for (;;) {
      const { done, value } = await reader.read();
      req.signal.throwIfAborted();
      checkDeadline?.();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        const error = new JsonBodyTooLargeError();
        requestCancellation(error);
        throw error;
      }
      chunks.push(value);
    }
  } catch (error) {
    requestCancellation(error);
    throw error;
  } finally {
    req.signal.removeEventListener("abort", cancelOnAbort);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
