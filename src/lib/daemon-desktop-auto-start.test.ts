import assert from "node:assert/strict";
import {
  createDaemonDesktopAutoStartCoordinator,
  createDaemonStatusRequestGate,
  daemonDesktopAutoStartDecision,
  runWorkspaceDaemonStart,
  DAEMON_RESTART_BACKOFF_MS,
  type DaemonDesktopAutoStartDecision,
  type WorkspaceDaemonStartOutcome,
} from "./daemon-desktop-auto-start.ts";
import type { DaemonStatusPollResult } from "./daemon-status-classification.ts";
import type { TauriPlatform } from "./tauri-platform.ts";

const localOffline: DaemonStatusPollResult = { kind: "offline", targetMode: "local" };
const running: DaemonStatusPollResult = { kind: "running", targetMode: "local" };
const authExpired: DaemonStatusPollResult = { kind: "auth-expired" };
const unavailable: DaemonStatusPollResult = { kind: "unavailable", reason: "daemon timeout" };

const decisions: [string, TauriPlatform, DaemonStatusPollResult | null, DaemonDesktopAutoStartDecision][] = [
  ["desktop local offline", "desktop", localOffline, "start"],
  ["platform still resolving", "unknown", localOffline, "wait"],
  ["status still resolving", "desktop", null, "wait"],
  ["healthy desktop", "desktop", running, "skip"],
  ["desktop auth failure", "desktop", authExpired, "skip"],
  ["desktop unavailable", "desktop", unavailable, "wait"],
  ["unavailable outside the desktop app", "browser", unavailable, "skip"],
  ["plain browser", "browser", localOffline, "skip"],
  ["native iOS", "ios", localOffline, "skip"],
  ["native Android", "android", localOffline, "skip"],
  // @ts-expect-error a later classifier could report a hub as offline; that must not start a local daemon
  ["defensive non-local offline", "desktop", { kind: "offline", targetMode: "hub" }, "skip"],
  ["server already starting the daemon", "desktop", { kind: "transitioning", state: "starting", targetMode: "local" }, "skip"],
];
for (const [name, platform, status, expected] of decisions) {
  assert.equal(
    daemonDesktopAutoStartDecision({ platform, firstStatus: status }),
    expected,
    name,
  );
}

{
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts += 1; });
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 0, "offline status waits for asynchronous platform detection");
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(localOffline);
  coordinator.observePlatform("desktop");
  assert.equal(starts, 1, "re-renders and later polls cannot duplicate the automatic start");
}

{
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => {
    starts += 1;
    coordinator.observeStatus(localOffline);
    coordinator.observePlatform("desktop");
  });
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 1, "the latch is consumed before the start callback can re-enter");
}

{
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts += 1; });
  coordinator.observeStatus(running);
  coordinator.observeStatus(localOffline);
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 0, "a healthy first decision prevents auto-restart after a later crash");
}

const launchSkips: [string, TauriPlatform, DaemonStatusPollResult][] = [
  ["browser", "browser", localOffline],
  ["iOS", "ios", localOffline],
  ["Android", "android", localOffline],
  ["auth", "desktop", authExpired],
];
for (const [name, platform, status] of launchSkips) {
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts += 1; });
  coordinator.observePlatform(platform);
  coordinator.observeStatus(status);
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 0, `${name} consumes the launch decision without starting later`);
}

{
  // A check that got no answer says nothing about the daemon, so it must not
  // spend the one boot decision (#7281).
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts += 1; });
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(unavailable);
  coordinator.observeStatus(unavailable);
  assert.equal(starts, 0, "an unanswered check never starts the daemon by itself");
  coordinator.observeStatus(localOffline);
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 1, "the first definite offline answer starts it, once");
}

{
  let starts = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts += 1; });
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(unavailable);
  coordinator.observeStatus(running);
  coordinator.observeStatus(localOffline);
  assert.equal(starts, 0, "a daemon that was running after a slow check is not restarted when it stops");
}

{
  const gate = createDaemonStatusRequestGate();
  const background = gate.begin();
  const trustedPostStart = gate.begin();
  assert.equal(gate.isLatest(background), false, "an older background result cannot publish after Start");
  assert.equal(gate.isLatest(trustedPostStart), true, "the trusted post-start result remains authoritative");
}

type StartInput = Parameters<typeof runWorkspaceDaemonStart>[0];
type RefreshOptions = Parameters<StartInput["refreshStatus"]>[0];

function response(ok: boolean, payload: { ok: boolean; error?: string; code?: string; }) {
  return Response.json(payload, { status: ok ? 200 : 503 });
}

{
  const requests: Parameters<typeof fetch>[] = [];
  const refreshes: RefreshOptions[] = [];
  let dismissed = 0;
  const errors: string[] = [];
  const outcome = await runWorkspaceDaemonStart({
    fetchImpl: async function (this: unknown, ...args: Parameters<typeof fetch>) {
      assert.equal(this, undefined, "WebView fetch must not receive the dependency object as its receiver");
      requests.push(args);
      return response(true, { ok: true });
    },
    dismissError: () => { dismissed += 1; },
    reportError: (message) => { errors.push(message); },
    refreshStatus: async (opts) => { refreshes.push(opts); },
  });
  assert.equal(outcome, "started");
  assert.deepEqual(requests, [["/api/daemon/start", { method: "POST" }]], "manual start keeps its existing request shape");
  assert.equal(dismissed, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(refreshes, [{ trusted: true }], "success performs the trusted refresh");
}

{
  const refreshes: RefreshOptions[] = [];
  const errors: string[] = [];
  let requests = 0;
  const deps: StartInput = {
    fetchImpl: async () => {
      requests += 1;
      return response(false, { ok: false, error: "Coven CLI missing" });
    },
    dismissError: () => assert.fail("failure must not dismiss its diagnostic"),
    reportError: (message) => { errors.push(message); },
    refreshStatus: async (opts) => { refreshes.push(opts); },
  };
  assert.equal(await runWorkspaceDaemonStart(deps), "failed");
  assert.equal(await runWorkspaceDaemonStart(deps), "failed", "manual retry remains available after failure");
  assert.equal(requests, 2);
  assert.deepEqual(errors, ["Coven CLI missing", "Coven CLI missing"]);
  assert.deepEqual(refreshes, [undefined, undefined], "failure keeps ordinary status authoritative");
}

{
  const errors: string[] = [];
  const outcome = await runWorkspaceDaemonStart({
    fetchImpl: async () => response(false, { ok: false, code: "readiness_timeout", error: "not ready" }),
    dismissError: () => assert.fail("a timeout must not dismiss its diagnostic"),
    reportError: (message) => { errors.push(message); },
    refreshStatus: async () => {},
  });
  assert.equal(outcome, "failed");
  assert.deepEqual(errors, ["not ready"], "a start the user pressed still says it timed out");
}

{
  const requests: Parameters<typeof fetch>[] = [];
  const refreshes: RefreshOptions[] = [];
  const errors: string[] = [];
  const outcome = await runWorkspaceDaemonStart({
    automatic: true,
    fetchImpl: async (...args: Parameters<typeof fetch>) => {
      requests.push(args);
      return response(false, {
        ok: false,
        code: "owner_unreachable",
        error: "automatic recovery deferred",
      });
    },
    dismissError: () => assert.fail("deferred recovery has no prior error to dismiss"),
    reportError: (message) => { errors.push(message); },
    refreshStatus: async (opts) => { refreshes.push(opts); },
  });

  assert.equal(outcome, "deferred");
  assert.deepEqual(requests, [["/api/daemon/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ automatic: true }),
  }]]);
  assert.deepEqual(errors, [], "automatic ownership deferral stays out of the error banner");
  assert.deepEqual(refreshes, [undefined], "deferral immediately rechecks ordinary connection state");
}

{
  const errors: string[] = [];
  const refreshes: RefreshOptions[] = [];
  const outcome = await runWorkspaceDaemonStart({
    automatic: true,
    fetchImpl: async () => response(false, {
      ok: false,
      code: "address_in_use",
      error: "Another process is already using the local Coven daemon address.",
    }),
    dismissError: () => assert.fail("deferred recovery has no prior error to dismiss"),
    reportError: (message) => { errors.push(message); },
    refreshStatus: async (opts) => { refreshes.push(opts); },
  });

  assert.equal(outcome, "deferred", "an address another process holds is not ours to retry against");
  assert.deepEqual(errors, [], "automatic address deferral stays out of the error banner");
  assert.deepEqual(refreshes, [undefined]);
}

for (const code of ["mutation_in_flight", "duplicate_after_timeout"]) {
  // The mutation owner refused because a mutation is running or just timed
  // out (#6298). Automatic recovery waits for it; it is not a failure to show.
  const errors: string[] = [];
  const refreshes: RefreshOptions[] = [];
  const outcome = await runWorkspaceDaemonStart({
    automatic: true,
    fetchImpl: async () => response(false, { ok: false, code, error: "wait" }),
    dismissError: () => assert.fail("deferred recovery has no prior error to dismiss"),
    reportError: (message) => { errors.push(message); },
    refreshStatus: async (opts) => { refreshes.push(opts); },
  });
  assert.equal(outcome, "deferred", `${code} defers automatic recovery`);
  assert.deepEqual(errors, [], `${code} stays out of the error banner`);
  assert.deepEqual(refreshes, [undefined]);
}


// ── Opt-in auto-restart (cave-bqywj) ────────────────────────────────────────
// Boot auto-start has always been one-shot: the coordinator consumes its
// decision and never reconsiders, so a daemon that dies an hour into a session
// stays dead. These pin the second half — and, just as importantly, pin that
// it stays OFF unless the user asked for it.

const OFFLINE: DaemonStatusPollResult = { kind: "offline", targetMode: "local" };
const RUNNING: DaemonStatusPollResult = { kind: "running", targetMode: "local" };

function restartHarness({ enabled = true, startClock = 0 } = {}) {
  let clock = startClock;
  const starts: number[] = [];
  const coordinator = createDaemonDesktopAutoStartCoordinator(
    () => { starts.push(clock); },
    { autoRestartEnabled: () => enabled, now: () => clock },
  );
  return {
    starts,
    coordinator,
    setEnabled(next: boolean) { enabled = next; },
    advance(ms: number) { clock += ms; },
  };
}

{
  // A server-side start, recovery or stop in flight is not an absence (#6298).
  const h = restartHarness();
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  h.advance(60_000);
  h.coordinator.observeStatus({ kind: "transitioning", state: "recovering", targetMode: "local" });
  assert.deepEqual(h.starts, [], "a daemon the server is already recovering is not started again");
  h.coordinator.observeStatus(OFFLINE);
  assert.equal(h.starts.length, 1, "a later definitive offline still restarts");
}
{
  // The behaviour the bead exists for: offline mid-session gets relaunched.
  const h = restartHarness();
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  assert.deepEqual(h.starts, [], "a healthy daemon is left alone");
  h.advance(60_000);
  h.coordinator.observeStatus(OFFLINE);
  assert.equal(h.starts.length, 1, "a daemon that dies mid-session is restarted");
}
{
  // Off by default is the entire safety story — a disabled preference must not
  // restart anything, no matter how many polls report offline.
  const h = restartHarness({ enabled: false });
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  for (let i = 0; i < 10; i += 1) {
    h.advance(600_000);
    h.coordinator.observeStatus(OFFLINE);
  }
  assert.deepEqual(h.starts, [], "opt-out means no unattended restarts at all");
}
{
  // The preference is read at decision time, not captured — turning it off
  // mid-session takes effect on the very next poll.
  const h = restartHarness();
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  h.advance(60_000);
  h.coordinator.observeStatus(OFFLINE);
  assert.equal(h.starts.length, 1);
  h.setEnabled(false);
  h.advance(600_000);
  h.coordinator.observeStatus(OFFLINE);
  assert.equal(h.starts.length, 1, "turning the switch off stops the next restart");
}
{
  // Backoff, a bounded burst, and then MORE attempts after cooling off.
  //
  // This used to assert a permanent ceiling: four attempts and never again. The
  // ceiling was the bug — the only thing that reset the counter was a `running`
  // poll, which for a daemon that is genuinely gone never arrives, so the
  // familiar stayed down for the rest of the session with nothing further tried
  // and nothing on screen saying so. The budget now refills after a cooldown
  // (src/lib/familiar-liveness.ts).
  //
  // What must still hold is the thing the ceiling was protecting against: a
  // broken install must not be relaunched on every 5s poll.
  const h = restartHarness();
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  for (let i = 0; i < 400; i += 1) {
    h.advance(5_000); // the real poll cadence
    h.coordinator.observeStatus(OFFLINE);
  }
  assert.ok(
    h.starts.length > DAEMON_RESTART_BACKOFF_MS.length,
    `the budget refills after cooling off, so a long outage keeps getting attempts (${h.starts.length})`,
  );
  assert.ok(
    h.starts.length < 20,
    `but nowhere near the 400 polls it saw — a crash loop still cannot spin (${h.starts.length})`,
  );
  // Jitter is [0.5, 1.5) of nominal, so the floor is half the scheduled wait.
  // Assert against the smallest in-burst delay: no two attempts are adjacent.
  const gaps = h.starts.slice(1).map((at, i) => at - h.starts[i]);
  for (const [i, gap] of gaps.entries()) {
    assert.ok(
      gap >= DAEMON_RESTART_BACKOFF_MS[1] / 2,
      `attempt ${i + 2} waited at least the jittered floor (${gap})`,
    );
  }
}
{
  // Recovery resets the budget: a later, unrelated outage gets a full set of
  // attempts rather than the exhausted tail of the previous one.
  const h = restartHarness();
  h.coordinator.observePlatform("desktop");
  h.coordinator.observeStatus(RUNNING);
  for (let i = 0; i < 400; i += 1) {
    h.advance(5_000);
    h.coordinator.observeStatus(OFFLINE);
  }
  const exhausted = h.starts.length;
  h.advance(5_000);
  h.coordinator.observeStatus(RUNNING);
  h.advance(5_000);
  h.coordinator.observeStatus(OFFLINE);
  assert.equal(h.starts.length, exhausted + 1, "a recovered daemon restores the attempt budget");
}
{
  // Scope guards: never on mobile, never for a hub target, and never a second
  // start on the same observation that boot already acted on.
  const mobile = restartHarness();
  mobile.coordinator.observePlatform("ios");
  mobile.coordinator.observeStatus(OFFLINE);
  mobile.advance(600_000);
  mobile.coordinator.observeStatus(OFFLINE);
  assert.deepEqual(mobile.starts, [], "mobile never auto-starts a local daemon");

  const boot = restartHarness();
  boot.coordinator.observePlatform("desktop");
  boot.coordinator.observeStatus(OFFLINE);
  assert.equal(boot.starts.length, 1, "boot start fires exactly once, not twice");
}
// ── A deferred boot start is still owed (#7281) ─────────────────────────────
// On a slow launch the ownership check can time out, and the server then defers
// the start. That start never ran, so the boot promise is kept on later polls,
// with the restart preference off.
function bootHarness(outcomes: WorkspaceDaemonStartOutcome[]) {
  let clock = 0;
  const starts: number[] = [];
  const coordinator = createDaemonDesktopAutoStartCoordinator(
    async () => {
      starts.push(clock);
      return outcomes[starts.length - 1] ?? "started";
    },
    { autoRestartEnabled: () => false, now: () => clock },
  );
  coordinator.observePlatform("desktop");
  return {
    starts,
    async poll(status: DaemonStatusPollResult, ms = 5_000) {
      clock += ms;
      coordinator.observeStatus(status);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}
{
  const h = bootHarness(["deferred", "started"]);
  await h.poll(OFFLINE);
  assert.equal(h.starts.length, 1);
  for (let i = 0; i < 10; i += 1) await h.poll(OFFLINE);
  assert.equal(h.starts.length, 2, "a deferred boot start is tried again, and a started one is not");
  assert.ok(h.starts[1] - h.starts[0] >= DAEMON_RESTART_BACKOFF_MS[1] / 2, "after a wait");
}
{
  const h = bootHarness(["failed"]);
  for (let i = 0; i < 20; i += 1) await h.poll(OFFLINE);
  assert.equal(h.starts.length, 1, "a failed boot start is reported, not repeated");
}
{
  // On a slow computer the first start can run out of time before Coven answers
  // and is then cleaned up. Cave tries again once the computer catches up.
  let clock = 0;
  const starts: number[] = [];
  const errors: string[] = [];
  const coordinator = createDaemonDesktopAutoStartCoordinator(
    () => runWorkspaceDaemonStart({
      automatic: true,
      fetchImpl: async () => {
        starts.push(clock);
        return starts.length === 1
          ? response(false, { ok: false, code: "readiness_timeout", error: "not ready within 8 seconds" })
          : response(true, { ok: true });
      },
      dismissError: () => {},
      reportError: (message) => { errors.push(message); },
      refreshStatus: async () => {},
    }),
    { autoRestartEnabled: () => false, now: () => clock },
  );
  coordinator.observePlatform("desktop");
  for (let i = 0; i < 20; i += 1) {
    clock += 5_000;
    coordinator.observeStatus(OFFLINE);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(starts.length, 2, "a boot start that ran out of time is tried again, and a started one is not");
  assert.ok(starts[1] - starts[0] >= DAEMON_RESTART_BACKOFF_MS[1] / 2, "after a wait");
  assert.deepEqual(errors, [], "no error is shown while Cave is still trying");
}
{
  const h = bootHarness(["deferred"]);
  await h.poll(OFFLINE);
  await h.poll(RUNNING);
  for (let i = 0; i < 20; i += 1) await h.poll(OFFLINE);
  assert.equal(h.starts.length, 1, "once Coven has run, stopping it is left alone");
}
{
  // The status refresh inside a start can see Coven running before the
  // start's own outcome arrives.
  const { promise: outcome, resolve: settle } = Promise.withResolvers<WorkspaceDaemonStartOutcome>();
  let starts = 0;
  let clock = 0;
  const coordinator = createDaemonDesktopAutoStartCoordinator(
    () => { starts += 1; return outcome; },
    { autoRestartEnabled: () => false, now: () => clock },
  );
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(OFFLINE);
  coordinator.observeStatus(RUNNING);
  settle("deferred");
  await new Promise((resolve) => setImmediate(resolve));
  clock += 600_000;
  coordinator.observeStatus(OFFLINE);
  assert.equal(starts, 1, "a late deferral cannot revive a daemon that already ran");
}
{
  // No options → the old one-shot coordinator, byte for byte in behaviour.
  const starts: number[] = [];
  const coordinator = createDaemonDesktopAutoStartCoordinator(() => { starts.push(1); });
  coordinator.observePlatform("desktop");
  coordinator.observeStatus(RUNNING);
  for (let i = 0; i < 5; i += 1) coordinator.observeStatus(OFFLINE);
  assert.deepEqual(starts, [], "without opt-in wiring the coordinator stays one-shot");
}

console.log("daemon-desktop-auto-start.test.ts: ok");
