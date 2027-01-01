import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage";

const DRAFT_KEY = "cave.code.edit-draft.v1:/work/a.ts";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

async function closeTabHolding(saved: Map<string, string>) {
  const listeners = new Map<string, (event: unknown) => void>();
  const addEventListener = (type: string, listener: (event: unknown) => void) => listeners.set(type, listener);
  vi.stubGlobal("window", testWindow({ sessionStorage: memoryStorage(saved), addEventListener }));
  vi.stubGlobal("document", { addEventListener });
  const { FileEditDraftGuard } = await import("./file-edit-draft-guard");
  expect(FileEditDraftGuard()).toBeNull();
  const event = { preventDefault: vi.fn(), returnValue: undefined };
  listeners.get("beforeunload")?.(event);
  return event.preventDefault;
}

test("closing a tab that still holds an unsaved edit from before a reload asks first", async () => {
  const draft = { content: "edited", baseContent: "original", baseVersion: "v1", eol: "\n" };
  expect(await closeTabHolding(new Map([[DRAFT_KEY, JSON.stringify(draft)]]))).toHaveBeenCalled();
});

test("a tab with no unsaved edit closes without a question", async () => {
  expect(await closeTabHolding(new Map())).not.toHaveBeenCalled();
});
