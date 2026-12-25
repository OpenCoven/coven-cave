export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  let caveHomeReady: Promise<unknown> = Promise.resolve();
  // Load independent startup modules in parallel so Next route registration
  // avoids a serial waterfall of 13 dynamic imports on cold boot.
  const [
    migrationResult,
    resourcesResult,
    claudeAuthorityResult,
    shutdownResult,
    researchResult,
    xSourcesResult,
    xRuntimeResult,
    inboxResult,
    scheduledChatResult,
    watcherResult,
    backupSyncResult,
    eventPlaneProtocolResult,
    routineScriptsResult,
  ] = await Promise.allSettled([
    import("@/lib/server/cave-home-migration"),
    import("@/lib/server/research-resource-recovery"),
    import("@/lib/claude-write-scope"),
    import("@/lib/server/startup-worker-shutdown"),
    import("@/lib/server/research-package"),
    import("@/lib/server/x-sources"),
    import("@/lib/server/research-runtime-privacy"),
    import("@/lib/inbox-scheduler"),
    import("@/lib/server/scheduled-chat-scheduler"),
    import("@/lib/github-watcher"),
    import("@/lib/server/backup-sync"),
    import("@/lib/cave-event-plane-protocol"),
    import("@/lib/server/routine-scripts"),
  ]);

  // Move legacy ~/.coven/cave-*.json state into ~/.coven/cave/ before anything
  // reads it. Store reads remain gated on this same promise, but the route
  // registry must not await it: shell delivery is independent of persistence.
  try {
    if (migrationResult.status === "rejected") throw migrationResult.reason;
    const migration = migrationResult.value;
    caveHomeReady = migration.migrateCaveHomeOnce();
    void caveHomeReady.catch((error) => {
      console.warn("[instrumentation] cave home migration failed:", error);
    });
  } catch (error) {
    console.warn("[instrumentation] cave home migration could not start:", error);
  }
  try {
    if (resourcesResult.status === "rejected") throw resourcesResult.reason;
    const resources = resourcesResult.value;
    void caveHomeReady
      .then(() => resources.recoverInterruptedResearchResourceRestore())
      .catch((error) => {
        console.warn("[instrumentation] Research Resource restore recovery failed:", error);
      });
  } catch (error) {
    console.warn("[instrumentation] Research Resource restore recovery could not start:", error);
  }
  try {
    if (claudeAuthorityResult.status === "rejected") throw claudeAuthorityResult.reason;
    const claudeAuthority = claudeAuthorityResult.value;
    void caveHomeReady
      .then(() => claudeAuthority.retireAbandonedClaudeAuthorityFiles())
      .catch((error) => {
        console.warn("[instrumentation] abandoned Claude authority sweep failed:", error);
      });
  } catch (error) {
    console.warn("[instrumentation] abandoned Claude authority sweep could not start:", error);
  }
  try {
    // Saved routines run a script Cave installed. Put the current one back, so
    // an update's fix reaches them and an edited copy is repaired (#6583).
    if (routineScriptsResult.status === "rejected") throw routineScriptsResult.reason;
    const routineScripts = routineScriptsResult.value;
    void caveHomeReady
      .then(() => routineScripts.refreshRoutineScripts())
      .catch((error) => {
        console.warn("[instrumentation] routine script refresh failed:", error);
      });
  } catch (error) {
    console.warn("[instrumentation] routine script refresh could not start:", error);
  }
  if (shutdownResult.status === "rejected") throw shutdownResult.reason;
  const shutdown = shutdownResult.value;
  try {
    // The optional Research runtime has one activation owner (#6332): it
    // drains beside the other startup workers, and a hot disable over the
    // capability route closes admission before anything loads.
    if (researchResult.status === "rejected") throw researchResult.reason;
    const research = researchResult.value;
    if (shutdown.registerStartupWorker("research", research.stopOptionalResearchForShutdown)) {
      void research.startOptionalResearch().catch((error) => {
        console.warn("[instrumentation] research media jobs failed to start:", error);
      });
    }
  } catch (error) {
    console.warn("[instrumentation] research media jobs could not start:", error);
  }
  try {
    // The application-startup sweep for the bounded X post cache. Read-time
    // expiry only reaches a post someone looks up again, so without this an
    // abandoned entry keeps its text, author id and handle on disk forever
    // (cave-1tu16). Best-effort and detached: a stale cache file must never
    // hold up shell delivery, and the Research Desk load sweeps as well.
    if (xSourcesResult.status === "rejected") throw xSourcesResult.reason;
    const xSources = xSourcesResult.value;
    void xSources.sweepExpiredXCache().catch((error) => {
      console.warn("[instrumentation] X cache sweep failed:", error);
    });
  } catch (error) {
    console.warn("[instrumentation] X cache sweep could not start:", error);
  }
  try {
    // Crash residue sweep for just-in-time X mission hydration. Every in-process
    // path removes `<mission>/runtime/x` when a run settles, but a process that
    // is killed mid-iteration never reaches one — and that temporary post text
    // must not survive on disk. Age-gated inside the sweep so a run started by
    // another live process is never robbed (cave-v3ajh). Detached and
    // best-effort: the next launch purges before it hydrates, so a failure here
    // is retried rather than fatal to shell delivery.
    if (xRuntimeResult.status === "rejected") throw xRuntimeResult.reason;
    const xRuntime = xRuntimeResult.value;
    void xRuntime.sweepResearchMissionXRuntime().catch((error) => {
      console.warn("[instrumentation] X mission runtime sweep failed:", error);
    });
  } catch (error) {
    console.warn("[instrumentation] X mission runtime sweep could not start:", error);
  }
  if (inboxResult.status === "rejected") throw inboxResult.reason;
  const inbox = inboxResult.value;
  if (shutdown.registerStartupWorker("inbox-reminders", inbox.stopScheduler)) {
    void inbox.startScheduler().catch(error => {
      console.warn("[instrumentation] inbox reminders failed to start:", error);
    });
  }
  if (scheduledChatResult.status === "rejected") throw scheduledChatResult.reason;
  const scheduledChat = scheduledChatResult.value;
  if (shutdown.registerStartupWorker("scheduled-chat", scheduledChat.stopScheduledChatScheduler)) {
    void scheduledChat.startScheduledChatScheduler().catch(error => {
      console.warn("[instrumentation] scheduled chat failed to start:", error);
    });
  }
  try {
    // The watcher is its own admission point (#6350): every activation
    // registers `stopGithubWatcher` as the `github-watcher` drain and owns no
    // timer once shutdown began, so the subscriptions route's module-load
    // start shares this drain. Wrapped like Research: a failed optional
    // feature must not stop backup from registering.
    if (watcherResult.status === "rejected") throw watcherResult.reason;
    const watcher = watcherResult.value;
    void watcher.startGithubWatcher().catch((error) => {
      console.warn("[instrumentation] GitHub watcher failed to start:", error);
    });
  } catch (error) {
    console.warn("[instrumentation] GitHub watcher could not start:", error);
  }
  if (backupSyncResult.status === "rejected") throw backupSyncResult.reason;
  const backupSync = backupSyncResult.value;
  if (shutdown.registerStartupWorker("backup-sync", () => backupSync.stopBackupSyncScheduler({ pushOnQuit: true }))) {
    void backupSync.startBackupSyncScheduler().catch(error => {
      console.warn("[instrumentation] backup sync failed to start:", error);
    });
  }
  try {
    // The event plane's server-side watchers (#5843). They start only when
    // the plane is switched on with COVEN_CAVE_EVENT_PLANE_ENABLED=1; with it
    // off there is no daemon poll and no file watch. They publish through the
    // bridge server.ts installs before Next starts.
    if (eventPlaneProtocolResult.status === "rejected") throw eventPlaneProtocolResult.reason;
    const { isEventPlaneEnabled } = eventPlaneProtocolResult.value;
    if (isEventPlaneEnabled(process.env)) {
      const [daemonMod, familiarMod, boardMod] = await Promise.all([
        import("@/lib/server/daemon-event-watcher"),
        import("@/lib/server/familiar-roster-watch"),
        import("@/lib/server/board-file-watch"),
      ]);
      daemonMod.startDaemonEventWatcher();
      familiarMod.startFamiliarRosterWatch();
      boardMod.startBoardFileWatch();
    }
  } catch (error) {
    console.warn("[instrumentation] event plane watchers could not start:", error);
  }
}
