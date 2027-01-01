import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  prepareNativeUpdate,
  type NativeUpdateHandle,
  type PreparationProgress,
} from "../lib/native-update-preparation.ts";
import {
  NativeUpdateCheckSequence,
  adoptNativeUpdateResult,
  NativeUpdateCoordinator,
} from "../lib/native-update-coordinator.ts";

const [src, preparationSrc, layoutSrc] = await Promise.all([
  readFile(new URL("./update-available.tsx", import.meta.url), "utf8"),
  readFile(new URL("../lib/native-update-preparation.ts", import.meta.url), "utf8"),
  readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
]);

// Desktop-only: both surfaces gate on the Tauri desktop hook.
assert.match(src, /useIsTauriDesktop/, "gates the update UI to the Tauri desktop build");
assert.match(src, /import \{ Button \}/, "update row actions use the shared Button primitive");
assert.doesNotMatch(src, /<button\b/, "update row should not hand-roll button controls");
assert.doesNotMatch(
  src,
  /rounded-md|rounded-lg|rounded(?=\s|")|rounded-\[4px\]/,
  "update row controls should use tokenized radii instead of hard-coded rounded classes",
);

// Native updater path: check() → download/signature verification → explicit
// install/relaunch. The old app remains usable until restart is chosen.
assert.match(src, /@tauri-apps\/plugin-updater/, "uses the native Tauri updater plugin");
assert.match(preparationSrc, /update\.download\(/, "downloads through the native updater");
assert.match(src, /update\.install\(\)/, "installs the prepared native update");
assert.doesNotMatch(
  src,
  /updateDaemonForCaveUpdate\(update\.version, \{ confirmInstall: true \}\)/,
  "signed app updates must not silently confirm a global npm daemon install",
);
assert.match(
  src,
  /export async function installPreparedUpdate\([^)]*\): Promise<void> \{[^}]*?const \{ relaunch \} = await import\("@tauri-apps\/plugin-process"\);\s*const disarmRecovery = await armWindowsInstallRecovery\(\);\s*try \{\s*await update\.install\(\);\s*\} catch \(err\) \{\s*await disarmRecovery\(\);\s*throw err;\s*\}/,
  "installs the prepared native update directly: the relaunch code is loaded and Windows install recovery is armed first (no daemon npm install in between), and a failed install() disarms it and still surfaces the error",
);
// install() replaces the bundle that serves this build's chunks, so nothing
// may be loaded between install() and relaunch() (#6470).
assert.doesNotMatch(
  src,
  /await update\.install\(\);[\s\S]*?await import\([\s\S]*?await relaunch\(\);/,
  "nothing is dynamically imported between install() and relaunch()",
);
assert.match(
  src,
  /try \{\s*await relaunch\(\);\s*\} catch \(err\) \{\s*throw new UpdateInstalledRelaunchError\(/,
  "a relaunch failure after a completed install is reported as installed, not as a failed update",
);

// Declined or failed Windows msiexec recovery (#5981): the watcher is armed
// before install(), arming failure aborts the install (fail closed), and the
// relaunched app explains the outcome with a Retry until the user acts.
assert.match(
  src,
  /async function armWindowsInstallRecovery\(\)[\s\S]*?if \(!\(await isWindowsDesktop\(\)\)\) return async \(\) => \{\};[\s\S]*?invoke\("arm_update_install_recovery"\)[\s\S]*?throw new Error\(`couldn't prepare install recovery/,
  "Windows arms install recovery and refuses to install when it cannot",
);
assert.match(src, /invoke\("disarm_update_install_recovery"\)/, "a failed install() disarms recovery");
assert.match(
  src,
  /parseUpdateInstallOutcome\(await invoke<unknown>\("update_install_outcome"\)\)/,
  "the relaunched app reads the native outcome through the validating parser",
);
assert.match(
  src,
  /id: INSTALL_OUTCOME_BANNER_ID,\s*severity: "warning",[\s\S]*?label: "Retry update"[\s\S]*?clearWindowsInstallOutcome\(\)[\s\S]*?runCheck\(\);[\s\S]*?onDismiss: \(\) => \{ void clearWindowsInstallOutcome\(\); \}/,
  "the outcome banner offers Retry and clears the record only when the user acts",
);
assert.doesNotMatch(src, /downloadAndInstall/, "does not combine download with immediate process exit");
assert.match(src, /@tauri-apps\/plugin-process/, "relaunches via the process plugin");
assert.match(src, /relaunch\(\)/, "relaunches the app after install");
assert.match(preparationSrc, /phase: "verifying"/, "shows signature verification as a distinct phase");
assert.match(preparationSrc, /update\.close\(\)/, "releases cancelled or discarded update resources");

// Graceful fallback when no updater-enabled release exists yet.
assert.match(src, /\/api\/app\/latest-release/, "falls back to the server release check");
assert.match(
  src,
  /import \{ openSystemBrowserUrl \} from "@\/lib\/open-external"/,
  "update fallback should use the explicit system-browser URL handoff",
);
assert.doesNotMatch(
  src,
  /openExternalUrl/,
  "update fallback must not use the legacy external-browser name",
);

// Fallback "Download" resolves a direct platform installer (DMG/MSI/AppImage)
// via the OS plugin instead of dead-ending on the release page.
assert.match(src, /pickDownloadUrl/, "fallback resolves a direct platform installer download");
assert.match(src, /@tauri-apps\/plugin-os/, "resolves the running platform/arch to pick an installer");
assert.match(src, /resolveDownloadUrl\(combined\.status\)/, "fallback download URL is the resolved installer, not the release page");

// Both surfaces are exported and resolve native-first.
assert.match(src, /export function UpdateBannerTrigger/, "exports the banner trigger");
// Debug shells register no updater (tauri_setup.rs). The page must read
// that as "off", never as a failure: a failed native check falls through to
// the browser installer, which a dev build must not offer either.
assert.match(
  src,
  /if \(!isTauri\(\)\) return \{ kind: "not-applicable" \};\s*\/\/[^\n]*\n\s*if \(process\.env\.NODE_ENV === "development"\) return \{ kind: "disabled" \};/,
  "a development page skips the native check",
);
assert.match(
  src,
  /return message\.trim\(\) === "plugin updater not found";[\s\S]*if \(isUpdaterUnregistered\(err\)\) return \{ kind: "disabled" \};/,
  "a debug shell serving a production page is recognized by Tauri's own unregistered-plugin rejection",
);
assert.match(
  src,
  /if \(native\.kind === "disabled"\) return \{ kind: "unavailable", message: DEVELOPMENT_UPDATES_OFF \};\s*if \(native\.kind === "available"\)/,
  "a disabled updater resolves to the quiet unavailable state before any fallback lookup",
);
assert.match(src, /export function DaemonReleaseAlignmentTrigger/, "reconciles the daemon after the new Cave version starts");
assert.match(src, /updateCovenCli\(/, "startup reconciliation checks the independently versioned CLI");
assert.doesNotMatch(src, /APP_VERSION/, "the running Cave version is never treated as a CLI version requirement");
assert.match(src, /process\.env\.NODE_ENV !== "production"/, "development launches never mutate the global CLI");
assert.match(src, /const start = \(\) =>/, "startup reconciliation never silently confirms a global install");

// This call site used to be pinned as `updateCovenCli()` with no arguments —
// the guarantee being that a background startup path can never install a
// global package. cave-bqywj keeps that guarantee and makes it stricter rather
// than relaxing it: the ONLY thing that may confirm the install is the user's
// own opt-in preference, read at call time and off by default. A literal
// `true`, or consent from any other source, must fail here.
assert.match(
  src,
  /updateCovenCli\(\{ confirmInstall: readDaemonAutomation\(\)\.autoUpgradeCli \}\)/,
  "startup reconciliation installs only on the user's explicit opt-in preference",
);
assert.doesNotMatch(
  src,
  /confirmInstall:\s*true/,
  "install consent is never hardcoded — it comes from the preference or not at all",
);
assert.match(
  src,
  /import \{ readDaemonAutomation \} from "@\/lib\/daemon-automation-pref"/,
  "the preference is read from its own module, not reconstructed locally",
);
assert.doesNotMatch(src, /Update Coven CLI/, "ordinary CLI update actions stay out of the chat header");
assert.match(src, /updateCovenCli\([\s\S]{0,120}?\)\.then\(\(\) => \{[\s\S]*dismissBanner\(DAEMON_ALIGNMENT_BANNER_ID\)/, "the quiet startup check clears any stale CLI banner");
assert.match(
  layoutSrc,
  /<ShellBannersProvider>[\s\S]{0,100}<DaemonReleaseAlignmentTrigger \/>/,
  "every app route mounts post-update daemon reconciliation inside the banner provider",
);
assert.match(src, /export function UpdateSettingsRow/, "exports the settings row");
assert.match(src, /async function resolveUpdate/, "resolves native-first, then fallback");
assert.match(src, /kind:\s*"native-unavailable"/, "preserves native updater check failures as a distinct update state");
assert.match(src, /native\.kind === "failed" \? native\.message/, "native updater check failures carry the underlying error message");
assert.doesNotMatch(
  src,
  /async function checkNativeUpdate\([\s\S]*?catch\s*\{\s*return null;[\s\S]*?async function prepareNativeUpdate/,
  "native updater check failures must not be silently collapsed into the browser fallback path",
);
assert.match(src, /classifyFallbackReleaseCheck/, "HTTP-200 release error bodies are classified before rendering update state");
assert.match(src, /kind: "unavailable"/, "failed native and fallback checks have a dedicated unavailable state");
assert.match(src, /Last known/, "a failed recheck marks any retained update result as last-known data");
assert.match(src, /status = "Up to date";[\s\S]{0,160}detail = `Checked \$\{relativeTime\(state\.checkedAt\)\}`/, "only a completed successful check can render confirmed currency");
assert.match(
  src,
  /const current = checkSequence\.settle\(sequence\);\s*if \(!mounted\.current\) \{\s*if \(r\.kind === "native"\) void nativeUpdateCoordinator\.release\(owner\);\s*return;\s*\}\s*if \(!current\) return;/,
  "an unmounted Settings row releases an adopted native handle even when its check was superseded",
);

// Banner: long-running desktops re-check periodically — a mount-only check
// would leave always-on instances permanently unaware of new releases.
assert.match(src, /setInterval\(runCheck, RECHECK_INTERVAL_MS\)/, "banner re-checks for updates on an interval");
assert.match(src, /clearInterval\(interval\)/, "banner re-check interval is torn down on unmount");
assert.match(
  src,
  /if \(busy\) return;/,
  "a periodic re-check must not clobber an in-flight install's progress banner",
);

// Banner: dismissible CTA, persisted per version.
assert.match(src, /pushBanner\(/, "pushes a shell banner when an update is available");
assert.match(src, /cave:update:dismissed:/, "persists dismissal keyed by version");
assert.match(src, /onDismiss:\s*\(\)\s*=>\s*markDismissed/, "dismissing the banner records it for that version");
assert.match(
  src,
  /prepareNativeUpdate\([\s\S]*Downloading update v\$\{r\.version\}… \$\{pct\}%/,
  "banner native preparation should surface download progress instead of a static loading state",
);
assert.match(src, /label: "Cancel"/, "banner exposes cooperative cancellation");
assert.match(src, /Update v\$\{r\.version\} is verified and ready/, "banner waits for verification before install");

// Settings row exposes install / in-app fallback / progress / manual recheck.
assert.match(src, /Download update/, "native path prepares the update without exiting the app");
assert.match(src, /Downloading…/, "shows download progress");
assert.match(src, /Verifying signature…/, "shows signature verification progress");
assert.match(src, /Restart &amp; install/, "prepared update offers an explicit restart action");
assert.match(src, /Installing update/, "install state explains that the verified update is being installed");
assert.match(src, />\s*Cancel\s*</, "settings row allows preparation cancellation");
assert.match(src, /Check for updates/, "settings row offers a manual re-check");
assert.match(src, /Open installer in system browser/, "fallback keeps installer recovery in the system browser");
assert.match(src, /status = "Automatic update unavailable"/, "settings row distinguishes native updater failure from a normal installer fallback");
assert.match(src, />\s*Retry update\s*</, "settings row makes retrying native update the primary recovery action");
assert.match(
  src,
  /if \([\s\S]*checkSequence\.inFlight[\s\S]*activeCancellation\.current[\s\S]*preparedUpdate\.current[\s\S]*installInFlight\.current[\s\S]*\)\s*return false;/,
  "an external update check cannot replace checking, preparing, or prepared row state",
);
assert.match(
  src,
  /onCheckAvailabilityChange\?\.\([\s\S]*state\.phase !== "checking"[\s\S]*state\.phase !== "prepared"/,
  "the row tells the hero when checking is safe so the hero action can be disabled",
);
assert.match(
  src,
  /nativeUpdateCoordinator\.subscribe\([\s\S]*checkSequence\.supersede\(\)[\s\S]*setState/,
  "a newer coordinator snapshot supersedes any older row-local check before rendering",
);

// Banner: the native updater is the recommended install path. A native check
// failure (often a transient mid-release latest.json gap) first offers a
// native retry; only after a user-initiated retry also fails does the banner
// escalate to the canonical release page in the Browser surface.
// (Avoid asserting on internal helper variable names; CTA/copy assertions below pin the banner behavior.)
assert.match(src, /Native updater still unavailable/, "banner escalates copy only after a failed native retry");
assert.match(
  src,
  /recommendNativeRetry[\s\S]{0,400}?"Retry native update"[\s\S]{0,200}?"Open release page in system browser"/,
  "banner CTA orders native retry ahead of the browser release page",
);
assert.match(
  src,
  /r\.kind === "native-unavailable"\) \{\s*if \(recommendNativeRetry\) \{\s*nativeRetryFailed\.add\(r\.version\);/,
  "clicking retry records the attempt so a second failure offers browser recovery",
);

// A failed native install must not bypass the signed updater by resolving a
// direct installer asset from release metadata. It captures the reason, keeps
// recovery inside Cave, and sends users to the canonical release page instead.
assert.match(src, /phase: "failed"/, "tracks a dedicated failed state for a thrown install");
assert.match(src, /message: err instanceof Error \? err\.message/, "captures the real failure reason instead of swallowing it");
assert.match(src, /const openReleasePageInBrowser/, "centralizes failed-updater recovery");
assert.match(src, /openUpdateUrl\(RELEASES_PAGE\)/, "failed updater recovery opens the canonical release page");
assert.doesNotMatch(src, /openFallbackUpdateInBrowser/, "updater recovery must not resolve direct installer assets");
assert.doesNotMatch(src, /fetchFallbackStatus\(\)[\s\S]*resolveDownloadUrl[\s\S]*openSystemBrowserUrl\(url\)/, "updater recovery must not open metadata-derived direct installer URLs");
assert.match(src, /Open release page in system browser/, "updater recovery labels the destination as the release page");
assert.match(
  src,
  /state\.phase === "native-unavailable"[\s\S]{0,900}?onClick=\{openReleasePageInBrowser\}/,
  "native-unavailable settings row opens the canonical release page",
);
assert.doesNotMatch(
  src,
  /state\.phase === "native-unavailable"[\s\S]{0,900}?openUpdateUrl\(r\.url\)/,
  "native-unavailable settings row must not reuse a stale installer URL from the initial check",
);
assert.doesNotMatch(src, /download manually/i, "failed updater copy should not imply leaving the app for manual recovery");
assert.match(src, />\s*Retry\s*</, "failed state offers a retry");

{
  const progress: PreparationProgress[] = [];
  let closeCalls = 0;
  let installCalls = 0;
  const update: NativeUpdateHandle = {
    version: "9.9.9",
    async download(onEvent) {
      onEvent?.({ event: "Started", data: { contentLength: 100 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 50 } });
      onEvent?.({ event: "Finished" });
    },
    async install() {
      installCalls += 1;
    },
    async close() {
      closeCalls += 1;
    },
  };

  const result = await prepareNativeUpdate(update, (event) => progress.push(event), {
    cancelled: false,
  });
  assert.equal(result, "ready", "a verified download becomes ready without installing");
  assert.deepEqual(
    progress,
    [
      { phase: "downloading", pct: 0 },
      { phase: "downloading", pct: 50 },
      { phase: "verifying", pct: 99 },
    ],
    "download and signature verification progress stay distinct",
  );
  assert.equal(installCalls, 0, "preparation must not install or exit the running app");
  assert.equal(closeCalls, 0, "ready bytes remain available for explicit install");
}

{
  const cancellation = { cancelled: false };
  let closeCalls = 0;
  const update: NativeUpdateHandle = {
    version: "9.9.9",
    async download(onEvent) {
      onEvent?.({ event: "Started", data: { contentLength: 10 } });
      cancellation.cancelled = true;
      onEvent?.({ event: "Finished" });
    },
    async install() {},
    async close() {
      closeCalls += 1;
    },
  };

  const result = await prepareNativeUpdate(update, () => undefined, cancellation);
  assert.equal(result, "cancelled", "cooperative cancellation settles deterministically");
  assert.equal(closeCalls, 1, "cancelled verified bytes are released exactly once");
}

{
  let closeCalls = 0;
  const update = {
    version: "9.9.9",
    async download() {
      throw new Error("network interrupted");
    },
    async install() {},
    async close() {
      closeCalls += 1;
    },
  };

  await assert.rejects(
    prepareNativeUpdate(update, () => undefined, { cancelled: false }),
    /network interrupted/,
    "real download failures remain actionable errors",
  );
  assert.equal(closeCalls, 0, "the caller owns cleanup for a non-cancellation failure");
}

function mockUpdate(version = "9.9.9") {
  let closeCalls = 0;
  return {
    handle: {
      version,
      async download() {},
      async install() {},
      async close() {
        closeCalls += 1;
      },
    },
    closeCalls: () => closeCalls,
  };
}

{
  const sequence = new NativeUpdateCheckSequence();
  const staleCheck = sequence.begin();
  let rendered = "checking";
  sequence.supersede();
  rendered = "v2 available";
  if (sequence.settle(staleCheck)) rendered = "current";

  assert.equal(
    rendered,
    "v2 available",
    "a stale local check cannot overwrite the newer coordinator-rendered result",
  );
  assert.equal(sequence.inFlight, false, "superseding a check immediately re-enables a fresh check");
  const freshCheck = sequence.begin();
  assert.equal(sequence.inFlight, true);
  assert.equal(sequence.settle(freshCheck), true, "the next unsuperseded check can settle normally");
  assert.equal(sequence.inFlight, false);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const externalOwner = Symbol("newer-external-owner");
  const unmountedRowOwner = Symbol("superseded-unmounted-row");
  const staleCandidate = mockUpdate("1.0.0");
  const retainedUpdate = mockUpdate("2.0.0");
  const staleEpoch = coordinator.beginCheck();
  const sequence = new NativeUpdateCheckSequence();
  const staleSequence = sequence.begin();
  const newerEpoch = coordinator.beginCheck();

  await coordinator.adopt(externalOwner, retainedUpdate.handle, newerEpoch);
  sequence.supersede();
  await coordinator.release(unmountedRowOwner);

  const result = await adoptNativeUpdateResult(
    coordinator,
    unmountedRowOwner,
    staleCandidate.handle,
    staleEpoch,
  );
  const current = sequence.settle(staleSequence);

  assert.equal(current, false, "the row check was superseded before its native result settled");
  assert.equal(result.kind, "available");
  assert.equal(
    result.update,
    retainedUpdate.handle,
    "the stale row check adopts the coordinator's retained newer handle",
  );
  assert.equal(staleCandidate.closeCalls(), 1, "the stale candidate closes during adoption");

  // Mirrors the component's unmounted cleanup branch: this release must run
  // even when `current` is false, or the row's newly acquired lease leaks.
  await coordinator.release(unmountedRowOwner);
  await coordinator.release(externalOwner);
  assert.equal(
    retainedUpdate.closeCalls(),
    1,
    "the retained update closes after the superseded unmounted row and external owner release",
  );
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("dismissed-banner");
  const update = mockUpdate();
  await coordinator.adopt(banner, update.handle);
  await coordinator.release(banner);
  await coordinator.release(banner);
  assert.equal(update.closeCalls(), 1, "a dismissed banner releases its native handle exactly once");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const settings = Symbol("available-settings-row");
  const update = mockUpdate();
  await coordinator.adopt(settings, update.handle);
  await coordinator.release(settings);
  assert.equal(update.closeCalls(), 1, "unmounting an available Settings row releases its native handle");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("banner");
  const settings = Symbol("settings");
  const primary = mockUpdate();
  const duplicate = mockUpdate();
  const bannerHandle = await coordinator.adopt(banner, primary.handle);
  const settingsHandle = await coordinator.adopt(settings, duplicate.handle);

  assert.equal(settingsHandle, bannerHandle, "both surfaces share one retained native update");
  assert.equal(duplicate.closeCalls(), 1, "the redundant native check resource is closed immediately");
  assert.ok(bannerHandle);
  assert.ok(settingsHandle);
  assert.equal(coordinator.beginAction(banner, bannerHandle), true);
  assert.equal(
    coordinator.beginAction(settings, settingsHandle),
    false,
    "only one surface may prepare or install the shared update",
  );
  await coordinator.release(settings);
  assert.equal(primary.closeCalls(), 0, "a participating surface cannot close another surface's action");
  await coordinator.finishAction(banner);
  await coordinator.release(banner);
  assert.equal(primary.closeCalls(), 1, "the shared handle closes when its final owner releases it");
  await coordinator.invalidate(primary.handle);
  assert.equal(primary.closeCalls(), 1, "invalidation remains close-once after release");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("racing-banner");
  const settings = Symbol("racing-settings");
  const primary = mockUpdate();
  let finishDuplicateClose!: () => void;
  const duplicate = {
    version: "9.9.9",
    async download() {},
    async install() {},
    async close() {
      await new Promise<void>((resolve) => {
        finishDuplicateClose = resolve;
      });
    },
  };
  await coordinator.adopt(banner, primary.handle);
  const adoptingSettings = coordinator.adopt(settings, duplicate);
  await Promise.resolve();
  await coordinator.release(banner);
  finishDuplicateClose();
  assert.equal(
    await adoptingSettings,
    primary.handle,
    "a lease acquired during redundant-resource disposal keeps the shared handle alive",
  );
  assert.equal(primary.closeCalls(), 0);
  await coordinator.release(settings);
  assert.equal(primary.closeCalls(), 1);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("version-banner");
  const settings = Symbol("version-settings");
  const v1 = mockUpdate("1.0.0");
  const duplicateV1 = mockUpdate("1.0.0");
  const v2 = mockUpdate("2.0.0");
  const snapshots: (string | null)[] = [];
  coordinator.subscribe((snapshot) => snapshots.push(snapshot.update?.version ?? null));
  await coordinator.adopt(banner, v1.handle);
  await coordinator.adopt(settings, duplicateV1.handle);

  assert.equal(await coordinator.adopt(settings, v2.handle), v2.handle);
  assert.equal(v1.closeCalls(), 1, "replacing v1 closes the retained old handle once");
  assert.equal(duplicateV1.closeCalls(), 1, "the redundant v1 check also closes once");
  assert.deepEqual(snapshots, ["2.0.0"], "both surfaces are notified to replace stale v1 CTAs");
  await coordinator.release(banner);
  assert.equal(v2.closeCalls(), 0, "v2 remains while Settings still owns it");
  await coordinator.release(settings);
  assert.equal(v2.closeCalls(), 1);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const fastSurface = Symbol("fast-newer-check");
  const slowSurface = Symbol("slow-stale-check");
  const v2 = mockUpdate("2.0.0");
  const staleV1 = mockUpdate("1.0.0");
  await coordinator.adopt(fastSurface, v2.handle);
  assert.equal(
    await coordinator.adopt(slowSurface, staleV1.handle),
    v2.handle,
    "a slower stale check cannot replace a newer retained release",
  );
  assert.equal(staleV1.closeCalls(), 1);
  assert.equal(v2.closeCalls(), 0);
  await coordinator.release(fastSurface);
  await coordinator.release(slowSurface);
  assert.equal(v2.closeCalls(), 1);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("current-banner");
  const settings = Symbol("current-settings");
  const v1 = mockUpdate("1.0.0");
  const duplicateV1 = mockUpdate("1.0.0");
  const snapshots: (string | null)[] = [];
  coordinator.subscribe((snapshot) => snapshots.push(snapshot.update?.version ?? null));
  await coordinator.adopt(banner, v1.handle);
  await coordinator.adopt(settings, duplicateV1.handle);
  await coordinator.reportCurrent();

  assert.equal(v1.closeCalls(), 1, "a no-update recheck releases the formerly available handle");
  assert.equal(duplicateV1.closeCalls(), 1);
  assert.deepEqual(snapshots, [null], "all mounted surfaces are told to remove stale update CTAs");
  await coordinator.release(banner);
  await coordinator.release(settings);
  assert.equal(v1.closeCalls(), 1, "later surface cleanup does not double-close v1");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const banner = Symbol("active-banner");
  const settings = Symbol("active-settings");
  const v1 = mockUpdate("1.0.0");
  const duplicateV1 = mockUpdate("1.0.0");
  const v2 = mockUpdate("2.0.0");
  const snapshots: (string | null)[] = [];
  coordinator.subscribe((snapshot) => snapshots.push(snapshot.update?.version ?? null));
  const retainedV1 = await coordinator.adopt(banner, v1.handle);
  await coordinator.adopt(settings, duplicateV1.handle);
  assert.ok(retainedV1);
  assert.equal(coordinator.beginAction(banner, retainedV1), true);

  assert.equal(
    await coordinator.adopt(settings, v2.handle),
    retainedV1,
    "a newer candidate is deferred while v1 preparation/install owns the action",
  );
  assert.equal(v1.closeCalls(), 0);
  assert.equal(v2.closeCalls(), 0, "the deferred v2 resource remains available for promotion");
  assert.deepEqual(snapshots, []);

  await coordinator.finishAction(banner);
  assert.equal(v1.closeCalls(), 1);
  assert.equal(v2.closeCalls(), 0);
  assert.deepEqual(snapshots, ["2.0.0"], "v2 promotion invalidates stale v1 CTAs after the action");
  await coordinator.release(banner);
  await coordinator.release(settings);
  assert.equal(v1.closeCalls(), 1);
  assert.equal(v2.closeCalls(), 1, "the promoted handle closes exactly once after final release");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const staleCurrentSurface = Symbol("slow-current-check");
  const newerSurface = Symbol("fast-newer-check");
  const staleCurrentEpoch = coordinator.beginCheck();
  const newerEpoch = coordinator.beginCheck();
  const v2 = mockUpdate("2.0.0");

  await coordinator.adopt(newerSurface, v2.handle, newerEpoch);
  await coordinator.reportCurrent(staleCurrentEpoch);

  assert.equal(v2.closeCalls(), 0, "a stale no-update result cannot clear a newer adopted release");
  assert.equal(
    coordinator.beginAction(newerSurface, v2.handle),
    true,
    "the newer release remains actionable after the stale result settles",
  );
  await coordinator.finishAction(newerSurface);
  await coordinator.release(newerSurface);
  await coordinator.release(staleCurrentSurface);
  assert.equal(v2.closeCalls(), 1);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const staleAvailableSurface = Symbol("slow-available-check");
  const staleAvailableEpoch = coordinator.beginCheck();
  const newerCurrentEpoch = coordinator.beginCheck();
  const staleV2 = mockUpdate("2.0.0");

  await coordinator.reportCurrent(newerCurrentEpoch);
  assert.equal(
    await coordinator.adopt(staleAvailableSurface, staleV2.handle, staleAvailableEpoch),
    null,
    "an older available result is rejected after a newer no-update result settles",
  );
  assert.equal(staleV2.closeCalls(), 1, "the rejected native handle closes exactly once");
  await coordinator.invalidate(staleV2.handle);
  assert.equal(staleV2.closeCalls(), 1, "later invalidation cannot double-close the stale handle");
  assert.equal(
    coordinator.beginAction(staleAvailableSurface, staleV2.handle),
    false,
    "the stale available result never becomes actionable",
  );
}

{
  const coordinator = new NativeUpdateCoordinator();
  const staleBanner = Symbol("stale-banner-result");
  const newerSettings = Symbol("newer-settings-result");
  const staleEpoch = coordinator.beginCheck();
  const newerEpoch = coordinator.beginCheck();
  const staleV1 = mockUpdate("1.0.0");
  const v2 = mockUpdate("2.0.0");
  await coordinator.adopt(newerSettings, v2.handle, newerEpoch);

  const uiResult = await adoptNativeUpdateResult(
    coordinator,
    staleBanner,
    staleV1.handle,
    staleEpoch,
  );

  assert.equal(uiResult.kind, "available", "the stale UI check still observes retained availability");
  assert.equal(
    uiResult.update,
    v2.handle,
    "the component receives the retained newer handle instead of rendering Up to date",
  );
  assert.equal(staleV1.closeCalls(), 1, "the rejected stale candidate closes exactly once");
  await coordinator.release(newerSettings);
  assert.equal(v2.closeCalls(), 0, "the stale caller owns the retained newer handle it observes");
  await coordinator.release(staleBanner);
  assert.equal(v2.closeCalls(), 1, "the retained handle closes after the UI caller releases ownership");
}

{
  const coordinator = new NativeUpdateCoordinator();
  const activeSurface = Symbol("active-v1-surface");
  const newerSurface = Symbol("pending-v2-surface");
  const v1 = mockUpdate("1.0.0");
  const v2 = mockUpdate("2.0.0");
  const retainedV1 = await coordinator.adopt(activeSurface, v1.handle);
  assert.ok(retainedV1);
  assert.equal(coordinator.beginAction(activeSurface, retainedV1), true);
  const staleCurrentEpoch = coordinator.beginCheck();
  const newerEpoch = coordinator.beginCheck();

  await coordinator.adopt(newerSurface, v2.handle, newerEpoch);
  await coordinator.reportCurrent(staleCurrentEpoch);
  await coordinator.finishAction(activeSurface);

  assert.equal(v1.closeCalls(), 1, "finishing the active action retires v1 once");
  assert.equal(v2.closeCalls(), 0, "a stale no-update result cannot discard deferred v2");
  assert.equal(
    coordinator.beginAction(newerSurface, v2.handle),
    true,
    "the deferred newer release is promoted after the active action",
  );
  await coordinator.finishAction(newerSurface);
  await coordinator.release(activeSurface);
  await coordinator.release(newerSurface);
  assert.equal(v2.closeCalls(), 1);
}

{
  const coordinator = new NativeUpdateCoordinator();
  const activeSurface = Symbol("active-current-wins");
  const staleAvailableSurface = Symbol("stale-pending-available");
  const v1 = mockUpdate("1.0.0");
  const staleV2 = mockUpdate("2.0.0");
  const retainedV1 = await coordinator.adopt(activeSurface, v1.handle);
  assert.ok(retainedV1);
  assert.equal(coordinator.beginAction(activeSurface, retainedV1), true);
  const staleAvailableEpoch = coordinator.beginCheck();
  const newerCurrentEpoch = coordinator.beginCheck();

  await coordinator.reportCurrent(newerCurrentEpoch);
  assert.equal(
    await coordinator.adopt(staleAvailableSurface, staleV2.handle, staleAvailableEpoch),
    null,
    "an older available result cannot override a newer deferred no-update result",
  );
  assert.equal(staleV2.closeCalls(), 1, "the stale deferred candidate closes exactly once");
  await coordinator.finishAction(activeSurface);
  assert.equal(v1.closeCalls(), 1, "the newer no-update result clears v1 after its action finishes");
  assert.equal(
    coordinator.beginAction(staleAvailableSurface, staleV2.handle),
    false,
    "the rejected candidate is never promoted after the action",
  );
  await coordinator.release(activeSurface);
  await coordinator.release(staleAvailableSurface);
  assert.equal(staleV2.closeCalls(), 1);
}

console.log("update-available.test.ts: ok");

{
  // Listeners learn who let an update go, so a surface can ignore its own
  // release instead of checking again for what it just dismissed (#7245).
  const coordinator = new NativeUpdateCoordinator();
  const owner = Symbol("releasing-owner");
  const sources: (symbol | null)[] = [];
  coordinator.subscribe((_snapshot, source) => { sources.push(source); });
  await coordinator.adopt(owner, mockUpdate("1.0.0").handle);
  await coordinator.release(owner);
  assert.deepEqual(sources, [owner]);
  const other = mockUpdate("2.0.0");
  await coordinator.adopt(owner, other.handle);
  await coordinator.invalidate(other.handle);
  assert.deepEqual(sources, [owner, null], "a change nobody released has no source");
}
