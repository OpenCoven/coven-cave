/**
 * Every place in Cave that starts a program or opens a socket or pipe (#6303).
 *
 * `process-inventory.test.mjs` reads the source and fails when a place is
 * missing here, when a file starts more or fewer than it says, or when a risky
 * place names no test. To fix it, decide what could reach the new place, then
 * list it. `docs/process-inventory.md` explains how.
 */

/** What could reach the program or socket. `needsTest`: a test must run it. */
export const KINDS = {
  fixed: { about: "Cave's own command and arguments. At most, a project decides the folder it runs in." },
  known: { about: "Also passes an id, a path or a setting that Cave or Coven wrote or checked before." },
  input: { about: "Passes on something from a request, a message, a project or the internet.", needsTest: true },
  listens: { about: "Takes connections from another program or device.", needsTest: true },
  connects: { about: "Opens a connection to an address Cave or a saved setting chose." },
  fixture: { about: "Only tests load it." },
};

/** The app: its server, its pages' routes and the desktop shell. */
export const PLACES = {
  "server.ts": {
    kind: "listens", programs: 1, sockets: 3,
    does: "Cave's own server and its two live connections, and `tailscale status`.",
    tests: ["src/server-connections.integration.test.ts"],
  },
  "src-tauri/src/desktop_reachability/daemon.rs": {
    kind: "fixed", programs: 1, sockets: 2,
    does: "Starts Cave's background server and picks its port.",
  },
  "src-tauri/src/desktop_reachability/launch_agent.rs": {
    kind: "fixed", programs: 2,
    does: "Adds and removes Cave's own background item on macOS.",
  },
  "src-tauri/src/desktop_reachability/mod.rs": {
    kind: "fixed", programs: 2,
    does: "Reads and holds the Mac's sleep setting.",
  },
  "src-tauri/src/desktop_reachability/process.rs": {
    kind: "known", programs: 1,
    does: "Stops the background server Cave started.",
    tests: ["src-tauri/src/desktop_reachability/tests.rs"],
  },
  "src-tauri/src/desktop_reachability/tailscale.rs": {
    kind: "known", programs: 1, sockets: 2,
    does: "Runs Tailscale to share Cave, and checks its own port.",
    tests: ["src-tauri/src/desktop_reachability/tests.rs"],
  },
  "src-tauri/src/microphone.rs": {
    kind: "fixed", programs: 1,
    does: "Opens the microphone page in System Settings.",
  },
  "src-tauri/src/platform_lifecycle.rs": {
    kind: "fixed", programs: 4,
    does: "Shows a message when Cave can't start.",
  },
  "src-tauri/src/pty.rs": {
    kind: "known", programs: 4,
    does: "Opens the person's own shell in a terminal.",
    tests: ["src-tauri/src/pty.rs"],
  },
  "src-tauri/src/shell_open_commands.rs": {
    kind: "input", programs: 10,
    does: "Opens a link, a file or a folder in the system's own app.",
    tests: ["src-tauri/src/shell_open_tests.rs"],
  },
  "src-tauri/src/sidecar_discovery.rs": {
    kind: "fixed", programs: 1,
    does: "Asks the login shell where Node is.",
  },
  "src-tauri/src/sidecar_startup.rs": {
    kind: "fixed", programs: 1, sockets: 3,
    does: "Starts Cave's own server and waits for it to answer.",
  },
  "src-tauri/src/windows_command.rs": {
    kind: "known", programs: 1,
    does: "Builds every Windows command without a console window.",
    tests: ["src-tauri/src/windows_command.rs"],
  },
  "src-tauri/src/windows_process_job.rs": {
    kind: "known", programs: 3,
    does: "Starts a program on Windows so that it stops with Cave.",
    tests: ["src-tauri/src/windows_process_job.rs"],
  },
  "src-tauri/src/windows_update_recovery.rs": {
    kind: "fixed", programs: 1,
    does: "Opens the installed Cave after an update that failed.",
  },
  "src/app/api/canvas/project-file/route.ts": {
    kind: "input", programs: 1,
    does: "Asks Git whether the file a sketch replaces has local changes.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/changes/route.ts": {
    kind: "input", programs: 1,
    does: "Git and `gh` for the changes panel: files, branches and commit messages.",
    tests: ["src/app/api/changes/route-boundaries.test.ts", "src/app/api/changes/route-staged.test.ts"],
  },
  "src/app/api/chat/send/chat-send-attempt.ts": {
    kind: "input", programs: 3,
    does: "Runs the familiar's runtime with the message, here or over SSH.",
    tests: ["src/app/api/chat/send/route-hermes-boundaries.integration.test.ts", "src/app/api/chat/send/route-claude-write-scope.integration.test.ts"],
  },
  "src/app/api/chat/send/chat-send-capabilities.ts": {
    kind: "fixed", programs: 3,
    does: "Asks an installed runtime what it supports, and stops it when it takes too long.",
  },
  "src/app/api/chat/send/openclaw-chat-response.ts": {
    kind: "input", programs: 1,
    does: "Runs OpenClaw with the message.",
    tests: ["src/app/api/chat/send/route-openclaw-bridge.integration.test.ts"],
  },
  "src/app/api/coven/exec/route.ts": {
    kind: "input", programs: 1,
    does: "Runs one of two `coven` commands a request names.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/harnesses/route.ts": {
    kind: "fixed", programs: 1,
    does: "Asks each installed runtime for its version.",
  },
  "src/app/api/hermes-profiles/route.ts": {
    kind: "fixed", programs: 1,
    does: "Lists Hermes profiles.",
  },
  "src/app/api/hosts/route.ts": {
    kind: "input", programs: 1,
    does: "Checks that an SSH host a person typed answers.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/launch/route.ts": {
    kind: "input", programs: 1,
    does: "Opens Terminal in a folder the request names.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/onboarding/install/install-process.ts": {
    kind: "fixed", programs: 1,
    does: "Runs an installer from Cave's own list.",
  },
  "src/app/api/onboarding/install/install-service.ts": {
    kind: "fixed", programs: 2,
    does: "Finds npm, then runs an installer from Cave's own list.",
  },
  "src/app/api/onboarding/ssh-check/route.ts": {
    kind: "input", programs: 1,
    does: "Checks an SSH host a person typed, and whether it has Coven.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/onboarding/status/route.ts": {
    kind: "fixed", programs: 1,
    does: "Finds installed tools and reads Coven's runtime list.",
  },
  "src/app/api/project/files/route.ts": {
    kind: "input", programs: 2,
    does: "Lists the files Git knows in a folder the request names.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/project/search/route.ts": {
    kind: "input", programs: 2,
    does: "Runs ripgrep with the text a person searched for.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/sessions/prune/route.ts": {
    kind: "known", programs: 1,
    does: "Removes old sessions by the ids Coven listed.",
  },
  "src/app/api/skills/directory/install/route.ts": {
    kind: "input", programs: 1,
    does: "Installs a skill named by the online list.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/app/api/skills/directory/use/route.ts": {
    kind: "input", programs: 1,
    does: "Reads a skill named by the online list.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/agy-bin.ts": {
    kind: "fixed", programs: 1,
    does: "Asks AGY for its version and help.",
  },
  "src/lib/branch-pr-context.ts": {
    kind: "input", programs: 3,
    does: "Finds the pull request of a branch, by its name.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/codex-compatibility.ts": {
    kind: "fixed", programs: 1,
    does: "Reads Codex's version and help.",
  },
  "src/lib/codex-runtime-availability.ts": {
    kind: "fixed", programs: 1,
    does: "Reads Coven's runtime list.",
  },
  "src/lib/copilot-bin.ts": {
    kind: "fixed", programs: 1,
    does: "Finds Copilot on Windows.",
  },
  "src/lib/coven-bin.ts": {
    kind: "fixed", programs: 5,
    does: "Finds Coven and Node, and asks the login shell for its PATH.",
  },
  "src/lib/coven-daemon.ts": {
    kind: "connects", sockets: 2,
    does: "Calls the Coven daemon on its socket, or the hub address in Settings.",
  },
  "src/lib/coven-version.ts": {
    kind: "fixed", programs: 1,
    does: "Runs `coven --version`.",
  },
  "src/lib/daemon-fault-harness.ts": {
    kind: "fixture", sockets: 1,
    does: "A daemon that fails on purpose.",
  },
  "src/lib/daemon-service-manager.ts": {
    kind: "fixed", programs: 2,
    does: "Asks launchd about the Coven service, and restarts it.",
  },
  "src/lib/daemon-socket-occupancy.ts": {
    kind: "connects", sockets: 1,
    does: "Checks whether anything answers on the daemon's socket.",
  },
  "src/lib/daemon-start.ts": {
    kind: "fixed", programs: 2,
    does: "Starts and stops the Coven daemon.",
  },
  "src/lib/github-pr-target.ts": {
    kind: "known", programs: 2,
    does: "Reads a project's `origin` and asks GitHub for its parent.",
    tests: ["src/lib/github-pr-target.test.ts"],
  },
  "src/lib/grok-bin.ts": {
    kind: "fixed", programs: 1,
    does: "Finds Grok on Windows.",
  },
  "src/lib/grok-compatibility.ts": {
    kind: "fixed", programs: 2,
    does: "Reads Grok's version and help, and stops it when it takes too long.",
  },
  "src/lib/mobile-handoff.ts": {
    kind: "known", programs: 2, sockets: 1,
    does: "Runs Tailscale to share Cave with a phone, and holds a port while it does.",
    tests: ["src/lib/mobile-handoff.test.ts"],
  },
  "src/lib/omnigent/token.ts": {
    kind: "known", programs: 1,
    does: "Asks the Databricks tool for a token, for the server in Settings.",
  },
  "src/lib/openclaw-bridge.ts": {
    kind: "fixed", programs: 1,
    does: "Lists OpenClaw's agents.",
  },
  "src/lib/opencoven-tools-resolve.ts": {
    kind: "fixed", programs: 1,
    does: "Finds npm and reads the installed tools' versions.",
  },
  "src/lib/opencoven-tools-status.ts": {
    kind: "fixed", programs: 1,
    does: "Finds each OpenCoven tool and reads its version.",
  },
  "src/lib/process-execution.ts": {
    kind: "known", programs: 1,
    does: "Stops a program Cave started, and everything it started.",
    tests: ["src/lib/process-execution.test.ts"],
  },
  "src/lib/queue-project-readiness.ts": {
    kind: "fixed", programs: 1,
    does: "Finds the top folder of a project's repository.",
  },
  "src/lib/search-file-provider.ts": {
    kind: "input", programs: 1,
    does: "Runs ripgrep with the text a person searched for.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/server/agy-models.ts": {
    kind: "fixed", programs: 1,
    does: "Lists AGY's models.",
  },
  "src/lib/server/assist-runner.ts": {
    kind: "input", programs: 1,
    does: "Runs Codex, read-only, on text from a page or a file.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/server/chat-work-branch.ts": {
    kind: "fixed", programs: 1,
    does: "Reads the branch a project is on.",
  },
  "src/lib/server/checkpoint-restore.ts": {
    kind: "input", programs: 4,
    does: "Restores the files of an earlier message with Git.",
    tests: ["src/lib/server/checkpoint-restore.test.ts"],
  },
  "src/lib/server/claude-models.ts": {
    kind: "fixed", programs: 1,
    does: "Reads Claude's version.",
  },
  "src/lib/server/claude-runtime-compatibility.ts": {
    kind: "fixed", programs: 1,
    does: "Reads Claude's version and help.",
  },
  "src/lib/server/cli-runtime-models.ts": {
    kind: "fixed", programs: 1,
    does: "Lists a runtime's models.",
  },
  "src/lib/server/client-v1/path-ownership.ts": {
    kind: "known", programs: 1,
    does: "Checks who owns a private Cave folder on Windows.",
    tests: ["src/lib/server/client-v1/path-ownership.test.ts"],
  },
  "src/lib/server/codex-app-server-pool.ts": {
    kind: "input", programs: 1,
    does: "Keeps a Codex process ready and sends it messages.",
    tests: ["src/lib/server/codex-app-server-pool.test.ts"],
  },
  "src/lib/server/codex-login-status.ts": {
    kind: "fixed", programs: 1,
    does: "Asks Codex whether it is signed in.",
  },
  "src/lib/server/codex-oauth-port.ts": {
    kind: "fixed", programs: 1, sockets: 1,
    does: "Checks whether Codex's sign-in port is free, and what holds it.",
  },
  "src/lib/server/commit-rollback.ts": {
    kind: "input", programs: 2,
    does: "Commits, and undoes a commit that failed part-way.",
    tests: ["src/lib/server/commit-rollback.test.ts"],
  },
  "src/lib/server/copilot-capability-probe.ts": {
    kind: "fixed", programs: 1,
    does: "Reads Copilot's version and abilities.",
  },
  "src/lib/server/copilot-models.ts": {
    kind: "fixed", programs: 1,
    does: "Lists Copilot's models.",
  },
  "src/lib/server/coven-agy-support.ts": {
    kind: "fixed", programs: 1,
    does: "Asks Coven whether it can run AGY.",
  },
  "src/lib/server/coven-oneshot.ts": {
    kind: "input", programs: 1,
    does: "Runs a familiar once on text from a page or a task.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/server/coven-process-supervisor.ts": {
    kind: "fixed", programs: 1,
    does: "Asks Coven where its program file is.",
  },
  "src/lib/server/craft-install.ts": {
    kind: "input", programs: 1,
    does: "Installs a craft into Codex or Claude, by its id.",
    tests: ["src/lib/server/craft-install.test.ts"],
  },
  "src/lib/server/dev-server-monitor.ts": {
    kind: "fixed", programs: 1,
    does: "Measures the development server's memory.",
  },
  "src/lib/server/device-access/peers.ts": {
    kind: "fixed", programs: 1,
    does: "Reads the devices on the tailnet.",
  },
  "src/lib/server/flow-copilot-session.ts": {
    kind: "input", programs: 1,
    does: "Runs a workflow step in Copilot.",
    tests: ["src/lib/server/flow-copilot-session.test.ts"],
  },
  "src/lib/server/gh-login-status.ts": {
    kind: "fixed", programs: 1,
    does: "Asks `gh` whether it is signed in.",
  },
  "src/lib/server/git-operation-in-progress.ts": {
    kind: "fixed", programs: 1,
    does: "Looks for a paused merge or rebase.",
  },
  "src/lib/server/github-issue-queue.ts": {
    kind: "known", programs: 1,
    does: "Lists a project's GitHub issues.",
    tests: ["src/lib/server/github-issue-queue.test.ts"],
  },
  "src/lib/server/grok-models.ts": {
    kind: "fixed", programs: 1,
    does: "Lists Grok's models.",
  },
  "src/lib/server/harness-worker-pool.ts": {
    kind: "input", programs: 1,
    does: "Keeps a runtime ready and sends it messages.",
    tests: ["src/lib/server/harness-worker-pool.test.ts"],
  },
  "src/lib/server/home-browse.ts": {
    kind: "fixed", programs: 3,
    does: "Reads folder and drive names on Windows.",
  },
  "src/lib/server/issue-worktree-provision.ts": {
    kind: "input", programs: 1,
    does: "Makes a worktree and a branch for an issue.",
    tests: ["src/lib/server/issue-worktree-provision.test.ts"],
  },
  "src/lib/server/lmstudio-devices.ts": {
    kind: "fixed", programs: 1,
    does: "Asks LM Studio for its linked devices.",
  },
  "src/lib/server/managed-node-toolchain.ts": {
    kind: "fixed", programs: 1,
    does: "Unpacks and checks the Node that Cave downloads.",
  },
  "src/lib/server/native-folder-authentication.ts": {
    kind: "fixed", programs: 1,
    does: "Runs Cave's own helper that asks for Touch ID.",
  },
  "src/lib/server/onboarding-prerequisite-probes.ts": {
    kind: "fixed", programs: 1,
    does: "Looks for Git, SSH and system libraries.",
  },
  "src/lib/server/openclaw-device-credentials.ts": {
    kind: "known", programs: 1,
    does: "Reads and saves a device key in the macOS keychain.",
    tests: ["src/lib/server/openclaw-device-credentials.test.ts"],
  },
  "src/lib/server/opencode-models.ts": {
    kind: "fixed", programs: 1,
    does: "Lists OpenCode's models.",
  },
  "src/lib/server/pin-sources.ts": {
    kind: "input", sockets: 2,
    does: "Reads a web page a person pinned. Private addresses are refused.",
    tests: ["src/lib/server/pin-sources.test.ts"],
  },
  "src/lib/server/process-intent-lock.ts": {
    kind: "known", programs: 1,
    does: "Asks when a process started, to tell a live lock from an old one.",
    tests: ["src/lib/server/process-intent-lock.test.ts"],
  },
  "src/lib/server/repository-lock-key.ts": {
    kind: "fixed", programs: 1,
    does: "Finds the top folder of a project's repository.",
  },
  "src/lib/server/server-pty-manager.ts": {
    kind: "known", programs: 2,
    does: "Opens the person's own shell in the terminal panel.",
    tests: ["src/server-connections.integration.test.ts"],
  },
  "src/lib/server/staged-changes.ts": {
    kind: "input", programs: 1,
    does: "Stages, unstages and commits the files a person picked.",
    tests: ["src/app/api/changes/route-staged.test.ts"],
  },
  "src/lib/server/standalone-client-v1-discovery.ts": {
    kind: "fixed", programs: 1,
    does: "Checks who may read Cave's discovery file on Windows.",
  },
  "src/lib/server/stuck-created-sweep.ts": {
    kind: "known", programs: 1,
    does: "Removes sessions that never started, by the ids Coven listed.",
    tests: ["src/lib/server/stuck-created-sweep.test.ts"],
  },
  "src/lib/server/tailscale-devices.ts": {
    kind: "fixed", programs: 1,
    does: "Reads the devices on the tailnet.",
  },
  "src/lib/server/warm-worker-governor.ts": {
    kind: "fixed", programs: 1,
    does: "Measures the memory of the processes Cave keeps ready.",
  },
  "src/lib/server/x-oauth.ts": {
    kind: "listens", sockets: 1,
    does: "Waits on this computer for X to send a person back after sign-in.",
    tests: ["src/lib/server/x-oauth.test.ts"],
  },
  "src/lib/session-git-enrich.ts": {
    kind: "known", programs: 1,
    does: "Reads the branch and state of each chat's folder.",
    tests: ["src/lib/session-git-enrich.test.ts"],
  },
  "src/lib/testing/daemon-endpoint-fixture.ts": {
    kind: "fixture", sockets: 1,
    does: "A stand-in daemon socket.",
  },
  "src/lib/vault.ts": {
    kind: "input", programs: 2,
    does: "Reads a secret from 1Password or Dashlane by its saved reference.",
    tests: ["src/app/api/request-to-program.integration.test.ts"],
  },
  "src/lib/voice/local-tts-server.ts": {
    kind: "known", programs: 3,
    does: "Runs the local voice program with the voice a person installed.",
    tests: ["src/lib/voice/local-tts-server.test.ts"],
  },
  "src/lib/voice/sidecar-whisper.ts": {
    kind: "known", programs: 1,
    does: "Turns a recording into text with the local program.",
    tests: ["src/lib/voice/sidecar-whisper.test.ts"],
  },
};

/**
 * Tools for building, checking and releasing Cave, as `[programs, sockets]`.
 * People who use Cave never run them, so a count is enough.
 */
export const TOOLS = {
  "scripts/app-store-connect.mjs": [1, 0],
  "scripts/browser-control-verify.mjs": [1, 0],
  "scripts/browser-performance-launch.mjs": [1, 0],
  "scripts/build-conformance.mjs": [1, 0],
  "scripts/build-folder-confirmation.mjs": [2, 0],
  "scripts/build-threads-live-daemon.mjs": [1, 0],
  "scripts/build-with-retry.mjs": [1, 0],
  "scripts/cancel-stuck-action-runs.mjs": [1, 0],
  "scripts/canonical-ui-proposal-state.mjs": [1, 0],
  "scripts/capture-ci-base-snapshot.mjs": [1, 0],
  "scripts/capture-screenshots.mjs": [1, 1],
  "scripts/cave-performance-report.mjs": [2, 0],
  "scripts/check-conflict-markers.mjs": [1, 0],
  "scripts/check-merge-tree-freshness.mjs": [1, 0],
  "scripts/check-security-policy.mjs": [1, 0],
  "scripts/check-version-continuity.mjs": [1, 0],
  "scripts/ci-paths.mjs": [3, 0],
  "scripts/ci-schedule-gate.mjs": [4, 0],
  "scripts/client-v1-authority-takeover.mjs": [0, 1],
  "scripts/client-v1-conformance.mjs": [3, 4],
  "scripts/codeql-languages.mjs": [3, 0],
  "scripts/coven-automations-release-canary.ts": [3, 0],
  "scripts/covenwiki-generate.ts": [1, 0],
  "scripts/covenwiki-regen.ts": [2, 0],
  "scripts/daemon-lifecycle-probe.mjs": [3, 1],
  "scripts/dev-canonical-ui.mjs": [1, 0],
  "scripts/event-plane-request-count.mjs": [1, 0],
  "scripts/event-plane-runtime-conformance.mjs": [1, 1],
  "scripts/export-client-v1-contract.mjs": [1, 0],
  "scripts/export-client-v1-hpke-vectors.mjs": [1, 0],
  "scripts/generate-daily-notes.mjs": [0, 1],
  "scripts/generate-latest-json.mjs": [1, 0],
  "scripts/ios-performance-capture.mjs": [5, 0],
  "scripts/ios-xctest-summary.mjs": [1, 0],
  "scripts/local-maintenance-gate.mjs": [1, 0],
  "scripts/maintenance-gate.mjs": [1, 0],
  "scripts/mobile-process-ownership.ts": [6, 0],
  "scripts/native-harness-command.mjs": [2, 0],
  "scripts/native-harness-teardown.mjs": [1, 0],
  "scripts/next-build.mjs": [3, 0],
  "scripts/playwright-ci-evidence.mjs": [1, 0],
  "scripts/qualify-submissions-absence.mjs": [4, 1],
  "scripts/release-lane-evidence.mjs": [2, 0],
  "scripts/release-promotion.mjs": [1, 0],
  "scripts/release-train.mjs": [3, 0],
  "scripts/remote-hygiene.mjs": [1, 0],
  "scripts/run-doctor-performance.mjs": [1, 0],
  "scripts/run-lint.mjs": [1, 0],
  "scripts/run-tests.mjs": [6, 0],
  "scripts/runtime-activity-browser-fixture.mjs": [4, 1],
  "scripts/runtime-activity-canary.mjs": [8, 0],
  "scripts/runtime-activity-client-fixture.mjs": [7, 3],
  "scripts/runtime-activity-effect-recovery.mjs": [9, 1],
  "scripts/runtime-activity-native-provider.mjs": [4, 1],
  "scripts/runtime-activity-native-transport.mjs": [11, 1],
  "scripts/runtime-activity-runtime-matrix.mjs": [2, 0],
  "scripts/sidecar-runtime-smoke.mjs": [6, 2],
  "scripts/stamp-release.mjs": [1, 0],
  "scripts/startup-worker-lifecycle-probe.mjs": [3, 2],
  "scripts/tailnet-allowlist.mjs": [1, 0],
  "scripts/test-canonical-ui-browser.mjs": [1, 0],
  "scripts/ui-consistency.mjs": [1, 0],
  "scripts/update-canonical-ui.mjs": [3, 0],
  "scripts/work-queue.mjs": [1, 0],
  "scripts/worktree-autolock.mjs": [1, 0],
  "scripts/worktree-guard.mjs": [7, 0],
  "scripts/worktree-hygiene-schedule.mjs": [1, 0],
  "scripts/worktree-hygiene.contract.mjs": [4, 0],
  "scripts/worktree-hygiene.mjs": [1, 0],
  "scripts/worktree-retention-push.mjs": [1, 0],
  "scripts/worktree-status.mjs": [1, 0],
};
