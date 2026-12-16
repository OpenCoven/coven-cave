import { randomUUID } from "node:crypto";

// A proposal grants no authority. Keep it out of the transcript and drop it
// on a Cave restart. Only the desktop can consume a proposal. Its prompt
// cannot be replaced at confirmation time.
type Pending = { id: string; prompt: string; expires: number };

export function continuationReview(now = Date.now) {
  const pending = new Map<string, Pending>();
  const sweep = () => {
    for (const [key, item] of pending) if (item.expires <= now()) pending.delete(key);
  };
  return {
    propose(key: string, prompt: string) {
      sweep();
      if (pending.size >= 32 || pending.has(key) || !prompt.trim() || prompt.length > 4096) return false;
      const item = { id: randomUUID(), prompt, expires: now() + 300_000 };
      pending.set(key, item);
      setTimeout(sweep, 300_001).unref();
      return true;
    },
    read(key: string) {
      sweep();
      const item = pending.get(key);
      return item ? { id: item.id, prompt: item.prompt } : undefined;
    },
    take(key: string, id: string) {
      sweep();
      const item = pending.get(key);
      if (!item || item.id !== id) return;
      pending.delete(key);
      return item.prompt;
    },
  };
}
