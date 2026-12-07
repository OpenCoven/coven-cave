import { createHash } from "node:crypto";
import type { ConversationFile } from "../cave-conversations.ts";

export type DirectChatHandoff = {
  sourceSessionId: string;
  familiarId: string;
  projectId: string;
  brief: string;
};

type Dependencies = {
  lock<T>(id: string, run: () => Promise<T>): Promise<T>;
  load(id: string): Promise<ConversationFile | null>;
  save(conversation: ConversationFile): Promise<void>;
  authorize(input: DirectChatHandoff): Promise<{ root: string; harness: string }>;
};

export async function deliverDirectChatHandoff(deps: Dependencies, input: DirectChatHandoff) {
  // Content addressing makes a retry independent of browser state. Only the
  // actual destination transcript can prove delivery; no second receipt write.
  const digest = createHash("sha256")
    .update(JSON.stringify([input.sourceSessionId, input.familiarId, input.projectId, input.brief]))
    .digest("hex");
  const sessionId = `handoff-${digest}`;
  const turnId = `${sessionId}-brief`;
  return deps.lock(sessionId, async () => {
    const existing = await deps.load(sessionId);
    if (!existing) {
      const { root, harness } = await deps.authorize(input);
      const now = new Date().toISOString();
      await deps.save({
        sessionId,
        familiarId: input.familiarId,
        harness,
        runtime: `local:${root}`,
        title: "Familiar handoff",
        createdAt: now,
        updatedAt: now,
        turns: [{ id: turnId, parentId: null, role: "user", text: input.brief, createdAt: now }],
      });
    }
    const delivered = existing ?? await deps.load(sessionId);
    if (
      delivered?.familiarId !== input.familiarId ||
      !delivered.turns.some((turn) => turn.id === turnId && turn.role === "user" && turn.text === input.brief)
    ) {
      throw new Error("Could not verify the handoff in its destination conversation.");
    }
    return { sessionId, turnId };
  });
}
