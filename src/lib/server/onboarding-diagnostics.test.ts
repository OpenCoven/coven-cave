import assert from "node:assert/strict";
import test from "node:test";
import {
  createOnboardingSetupDiagnostics,
  diagnosticInstaller,
  normalizePersistedOnboardingSetupDiagnostics,
  sanitizeOnboardingDiagnosticLines,
} from "./onboarding-diagnostics.ts";

test("diagnostic installer output removes secrets and machine-local paths", () => {
  const lines = sanitizeOnboardingDiagnosticLines([
    "@opencoven/cli EUNKNOWN",
    "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz123456",
    "NPM_TOKEN=npm_super_secret_value",
    "/home/sage/private/project/node_modules failed",
    "C:\\Users\\Sage\\AppData\\Local\\OpenCoven\\secret failed",
    "cwd=/home/sage/private/project",
    "cache=C:\\Users\\Sage\\AppData\\Local\\OpenCoven",
    "https://registry.example.test/pkg?token=secret#private",
  ].join("\n"));
  const text = lines.join("\n");

  assert.match(text, /@opencoven\/cli EUNKNOWN/);
  assert.match(text, /registry\.example\.test\/pkg/);
  assert.doesNotMatch(
    text,
    /ghp_|npm_super_secret|token=secret|\/home\/sage|C:\\Users\\Sage|#private/,
  );
  assert.match(text, /local path omitted|redacted/i);
});

test("diagnostic installer output strips ANSI and OSC control sequences", () => {
  const lines = sanitizeOnboardingDiagnosticLines([
    "npm ERR! \u001b[31mfailed\u001b[0m",
    "\u001b]8;;file://server/share/secret\u0007open support docs\u001b]8;;\u0007",
  ].join("\n"));
  const text = lines.join("\n");

  assert.match(text, /npm ERR! failed/);
  assert.match(text, /open support docs/);
  assert.doesNotMatch(text, /file:\/\/server\/share\/secret/);
  assert.equal(
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/.test(lines.join("")),
    false,
    "copied diagnostic lines contain no terminal control characters",
  );
});

test("fail-closed paths retain only allowlisted trailing installer codes", () => {
  const lines = sanitizeOnboardingDiagnosticLines([
    "/home/sage/private/tool failed with EUNKNOWN",
    "/home/sage/private/tool token SUPERSECRET",
  ].join("\n"));
  const text = lines.join("\n");

  assert.match(text, /EUNKNOWN/);
  assert.doesNotMatch(text, /\/home\/sage|failed with|SUPERSECRET/);
  assert.ok(lines.every((line) => line.length <= 280));
});

test("diagnostic output enforces independent line and character budgets", () => {
  const value = Array.from(
    { length: 20 },
    (_, index) => `line-${index} ${"package verification failed ".repeat(20)}`,
  ).join("\n");
  const lines = sanitizeOnboardingDiagnosticLines(value);

  assert.equal(lines.length, 6);
  assert.match(lines[0] ?? "", /^line-14 /);
  assert.match(lines.at(-1) ?? "", /^line-19 /);
  assert.ok(lines.join("\n").length <= 1_600);
  assert.ok(lines.every((line) => line.length <= 280));
});

test("installer diagnostics retain allowlisted codes without raw job internals", () => {
  const unsafeView = {
    status: "done",
    code: 17,
    elapsedMs: 321.4,
    tail: "Node archive digest failed with ECHK",
    binaryPath: "/home/sage/.local/share/private/node",
    verification: { token: "secret" },
    daemon: { path: "/home/sage/private" },
  };
  const installer = diagnosticInstaller("coven-cli", unsafeView);

  assert.deepEqual(installer, {
    target: "coven-cli",
    status: "done",
    elapsedMs: 321,
    exitCode: 17,
    outputTail: ["Node archive digest failed with ECHK"],
  });
});

test("managed Node diagnostics omit synthetic process exit codes", () => {
  const installer = diagnosticInstaller("managed-node", {
    status: "done",
    code: 1,
    tail: "Node archive download failed",
  });

  assert.equal(installer.exitCode, null);
});

test("long installer output cannot erase stable lifecycle trace facts", () => {
  const installer = diagnosticInstaller("coven-cli", {
    status: "done",
    code: 1,
    diagnosticTrace: [
      "Managed toolchain/install lane: reserved.",
      "Installer process: exited with code 1.",
    ],
    tail: Array.from(
      { length: 20 },
      (_, index) => `npm output line ${index}`,
    ).join("\n"),
  });

  assert.equal(installer.outputTail.length, 6);
  assert.match(installer.outputTail[0] ?? "", /lane: reserved/);
  assert.match(installer.outputTail[1] ?? "", /exited with code 1/);
  assert.match(installer.outputTail.at(-1) ?? "", /npm output line 19/);
  assert.ok(installer.outputTail.join("\n").length <= 1_600);
});

test("combined trace and output charge their separating newline to the shared cap", () => {
  const installer = diagnosticInstaller("coven-cli", {
    status: "done",
    code: 1,
    diagnosticTrace: Array.from(
      { length: 4 },
      (_, index) => `trace ${index} ${"reserved lane ".repeat(40)}`,
    ),
    tail: Array.from(
      { length: 8 },
      (_, index) => `output ${index} ${"package failure ".repeat(40)}`,
    ).join("\n"),
  });

  assert.ok(installer.outputTail.join("\n").length <= 1_600);
});

test("persisted diagnostic snapshots are rebuilt from a strict safe allowlist", () => {
  const normalized = normalizePersistedOnboardingSetupDiagnostics({
    version: 1,
    capturedAt: "2026-08-10T12:34:56.000Z",
    stage: "core-tools",
    code: "download_failed",
    summary: "token=secret and /home/sage/private",
    nextStep: "run rm -rf",
    environment: {
      appVersion: "malicious-build-/home/sage",
      platform: "linux",
      architecture: "x64",
      env: { NPM_TOKEN: "secret" },
    },
    applicationData: {
      displayLocation: "/home/sage/private",
      exists: true,
      writeProbe: "passed",
    },
    components: {
      managedNode: "missing",
      covenCli: "unknown",
      localService: "not_checked",
    },
    installer: {
      target: "managed-node",
      status: "done",
      elapsedMs: 500,
      exitCode: 1,
      outputTail: [
        "download EAI_AGAIN",
        "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz123456",
        "/home/sage/private/cache failed",
      ],
      rawEnvironment: { NPM_TOKEN: "secret" },
    },
    rawLog: "token=secret",
  });

  assert.ok(normalized);
  assert.equal(normalized.summary, "Cave couldn’t download its local components.");
  assert.equal(normalized.applicationData.displayLocation, "Cave application data");
  assert.equal(normalized.installer?.exitCode, null);
  const serialized = JSON.stringify(normalized);
  assert.doesNotMatch(
    serialized,
    /malicious-build|Authorization|ghp_|NPM_TOKEN|\/home\/sage|rawLog/,
  );
  assert.match(serialized, /EAI_AGAIN/);
});

test("persisted diagnostics reject invalid timestamps instead of making stale evidence current", () => {
  const normalized = normalizePersistedOnboardingSetupDiagnostics({
    version: 1,
    capturedAt: "not-a-timestamp",
    stage: "core-tools",
    code: "unknown_failure",
    environment: {},
    applicationData: { exists: null, writeProbe: "not_run" },
    components: {},
  });

  assert.equal(normalized, null);
});

for (const writeProbe of ["passed", "not_run", undefined] as const) {
  test(`persisted application-data claims require a failed write probe (${String(writeProbe)})`, () => {
    const normalized = normalizePersistedOnboardingSetupDiagnostics({
      version: 1,
      capturedAt: "2026-08-10T12:34:56.000Z",
      stage: "core-tools",
      code: "application_data_not_writable",
      environment: { platform: "linux", architecture: "x64" },
      applicationData: { exists: true, ...(writeProbe ? { writeProbe } : {}) },
      components: {},
    });

    assert.equal(normalized?.code, "filesystem_failed");
    assert.doesNotMatch(normalized?.summary ?? "", /application-data folder/i);
  });
}

test("generated snapshots persist only the bounded diagnostic contract", () => {
  const diagnostics = createOnboardingSetupDiagnostics({
    stage: "workspace",
    code: "application_data_not_writable",
    capturedAt: "2026-08-10T12:34:56.000Z",
    applicationData: { exists: true, writeProbe: "failed" },
  });
  const serialized = JSON.stringify({ failure: { diagnostics } });
  const persisted = JSON.parse(serialized).failure.diagnostics;

  assert.match(serialized, /application_data_not_writable/);
  assert.deepEqual(Object.keys(persisted).sort(), [
    "applicationData",
    "capturedAt",
    "code",
    "components",
    "environment",
    "nextStep",
    "stage",
    "summary",
    "version",
  ]);
  assert.doesNotMatch(serialized, /"(?:stack|environmentVariables|rawLog)"\s*:/i);
});

console.log("onboarding-diagnostics.test.ts: ok");

test("service startup facts survive normalization without raw process data", () => {
  const service = {
    code: "owner_unreachable",
    launchMode: "none",
    readinessAttempts: 2,
    elapsedMs: 2500,
    exitCode: null,
    error: "token=PRIVATE /Users/val/private",
    stderr: "PRIVATE",
  };
  const snapshot = createOnboardingSetupDiagnostics({
    stage: "daemon",
    code: "local_service_failed",
    service,
  });
  const persisted = normalizePersistedOnboardingSetupDiagnostics(snapshot)!;
  assert.deepEqual(persisted.service, {
    code: "owner_unreachable", launchMode: "none",
    readinessAttempts: 2, elapsedMs: 2500, exitCode: null,
  });
  assert.doesNotMatch(JSON.stringify(persisted), /PRIVATE|Users/);
  assert.match(persisted.nextStep, /owner/i);
});

test("service facts reject untrusted codes and numeric values", () => {
  const base = createOnboardingSetupDiagnostics({ stage: "daemon", code: "local_service_failed" });
  const normalized = normalizePersistedOnboardingSetupDiagnostics({
    ...base, service: { code: "address_in_use", launchMode: "/Users/private", elapsedMs: -1, readinessAttempts: Infinity, exitCode: 1.5 },
  })!;
  assert.deepEqual(normalized.service, { code: "address_in_use", launchMode: "none", elapsedMs: null, readinessAttempts: null, exitCode: null });
  assert.match(normalized.nextStep, /socket or port/);
  assert.equal(normalizePersistedOnboardingSetupDiagnostics({ ...base, service: { code: "secret" } })!.service, undefined);
});

test("copied service report retains failure facts and supports legacy reports", async () => {
  const { formatOnboardingSetupDiagnostics } = await import("../../components/onboarding-setup-diagnostics.tsx");
  const base = { stage: "daemon", code: "local_service_failed" } as const;
  const report = formatOnboardingSetupDiagnostics(createOnboardingSetupDiagnostics({
    ...base,
    service: { code: "runner_exited", launchMode: "direct", readinessAttempts: 3, elapsedMs: 15000, exitCode: 1 },
  }));
  assert.match(report, /Service failure code: runner_exited/);
  assert.match(report, /Service launch mode: direct/);
  assert.match(report, /Service readiness attempts: 3/);
  assert.match(report, /Service elapsed ms: 15000/);
  assert.match(report, /Service exit code: 1/);
  assert.match(report, /Next step: .*launcher exited/);
  assert.doesNotMatch(formatOnboardingSetupDiagnostics(createOnboardingSetupDiagnostics(base)), /Service failure code/);
});

test("the persisted and copied setup report gives mobile gateway recovery without child output", async () => {
  const { formatOnboardingSetupDiagnostics } = await import("../../components/onboarding-setup-diagnostics.tsx");
  for (const [code, action] of [
    ["mobile_gateway_failed", /Tailscale/],
    ["mobile_gateway_configuration", /configuration/i],
  ] as const) {
    const diagnostics = createOnboardingSetupDiagnostics({
      stage: "daemon", code: "local_service_failed",
      service: { code, launchMode: "direct", exitCode: 1, stderr: "secret-from-runner" },
    });
    const saved = normalizePersistedOnboardingSetupDiagnostics(JSON.parse(JSON.stringify(diagnostics)));
    assert.ok(saved);
    assert.equal(saved.service?.code, code);
    assert.match(saved.nextStep, action);
    const report = formatOnboardingSetupDiagnostics(saved);
    assert.ok(report.includes(saved.nextStep));
    assert.doesNotMatch(report, /secret-from-runner/);
  }
});
