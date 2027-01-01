import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GeneralSettingsDataProvider, useGeneralSettingsData, type BackupSyncOverview } from "./settings-general-data";

vi.mock("@/lib/use-pausable-poll", () => ({ usePausablePoll: vi.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: ReactTestRenderer | null;
let data: NonNullable<ReturnType<typeof useGeneralSettingsData>>;
let calls: { url: string; signal: AbortSignal; resolve: (response: Response) => void }[];
function Consumer() {
  const value = useGeneralSettingsData();
  if (!value) throw new Error("The provider gave its consumer no data");
  data = value;
  return null;
}
const workspace = { ok: true, workspacePath: "/old", envPin: null };
const sync: BackupSyncOverview & { ok: true } = {
  ok: true,
  config: { enabled: false, directory: null, retainCount: 7, intervalHours: 24, onQuitPush: false },
  status: { lastAttemptAt: null, lastSuccessAt: null, lastSuccessFile: null, lastError: null, lastReason: null, retainedCount: null },
  defaultDirectory: "/backups",
  effectiveDirectory: "/backups",
  passphraseSet: false,
  due: false,
};
async function mount() {
  await act(async () => { root = create(<GeneralSettingsDataProvider><Consumer /><Consumer /></GeneralSettingsDataProvider>); });
}
async function respond(index: number, value: unknown, status = 200) {
  await act(async () => { calls[index].resolve(new Response(JSON.stringify(value), { status })); });
}
beforeEach(() => {
  calls = [];
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", vi.fn((url: string, init: { signal: AbortSignal }) => new Promise<Response>((resolve) => { calls.push({ url, signal: init.signal, resolve }); })));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
});

test("two consumers share one narrow workspace read and one backup read", async () => {
  await mount();
  expect(calls.map(c => c.url)).toEqual(["/api/config/workspace-path", "/api/backup/sync"]);
  await respond(0, workspace); await respond(1, sync);
  expect(data.workspace.value?.workspacePath).toBe("/old");
  expect(data.sync.value?.config.enabled).toBe(false);
});

test("a published save cancels an older read and cannot be reverted by its response", async () => {
  await mount();
  await act(async () => data.workspace.publish({ workspacePath: "/saved" }));
  expect(calls[0].signal.aborted).toBe(true);
  await respond(0, workspace);
  expect(data.workspace.value?.workspacePath).toBe("/saved");
  expect(data.workspace.status).toBe("ready");
});

test("background refresh retains values and exposes partial failure independently", async () => {
  await mount(); await respond(0, workspace); await respond(1, sync);
  await act(async () => data.refresh());
  expect(data.sync.value).toEqual(sync);
  await respond(2, { ...workspace, workspacePath: "/fresh" });
  await respond(3, { ok: false, error: "Update Cave before changing scheduled backup settings." }, 503);
  expect(data.workspace.value?.workspacePath).toBe("/fresh");
  expect(data.workspace.status).toBe("ready");
  expect(data.sync.status).toBe("error");
  expect(data.sync.value).toEqual(sync);
  expect(data.sync.error).toBe("Update Cave before changing scheduled backup settings.");
});

test("initial backup errors show recovery guidance and clear after a successful retry", async () => {
  await mount(); await respond(0, workspace);
  await respond(1, { ok: false, error: "Restore a valid backup-sync.json backup before changing settings." }, 500);
  expect(data.sync.value).toBeNull();
  expect(data.sync.error).toBe("Restore a valid backup-sync.json backup before changing settings.");
  await act(async () => { void data.sync.refresh(); });
  await respond(2, sync);
  expect(data.sync.status).toBe("ready");
  expect(data.sync.error).toBeNull();
});

test("a successful save clears an error and ignores a stale rejected read", async () => {
  await mount(); await respond(0, workspace); await respond(1, { ok: false, error: "Old error" }, 500);
  await act(async () => { void data.sync.refresh(); });
  await act(async () => data.sync.publish(sync));
  await respond(2, { ok: false, error: "Stale error" }, 500);
  expect(data.sync.status).toBe("ready");
  expect(data.sync.value).toEqual(sync);
  expect(data.sync.error).toBeNull();
});

test("backup refresh events only reload backup state", async () => {
  await mount(); await respond(0, workspace); await respond(1, sync);
  await act(async () => window.dispatchEvent(new Event("cave:backup-sync-refresh")));
  expect(calls.map(c => c.url)).toEqual(["/api/config/workspace-path", "/api/backup/sync", "/api/backup/sync"]);
});

test("leaving General aborts both pending reads", async () => {
  await mount();
  await act(async () => root!.unmount()); root = null;
  expect(calls.every(c => c.signal.aborted)).toBe(true);
});

test("a save from an unmounted provider refreshes a newly opened General instance", async () => {
  await mount(); await respond(0, workspace); await respond(1, sync);
  const finishedSave = data.sync.publish;
  const oldRefresh = data.refresh;
  await act(async () => root!.unmount()); root = null;
  await act(async () => oldRefresh());
  expect(calls).toHaveLength(2);
  await mount(); await respond(2, workspace); await respond(3, sync);
  await act(async () => finishedSave({ ...sync, config: { ...sync.config, enabled: true } }));
  expect(calls).toHaveLength(5);
  expect(calls[4].url).toBe("/api/backup/sync");
  await respond(4, { ...sync, config: { ...sync.config, enabled: true } });
  expect(data.sync.value?.config.enabled).toBe(true);
});
