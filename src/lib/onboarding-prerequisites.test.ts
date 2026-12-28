import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { probeLinuxDesktop } from "./server/onboarding-prerequisite-probes.ts";
import {
  MANAGED_NODE_VERSION,
  nodeArchiveFor,
  prerequisiteById,
  resolvePrerequisites,
} from "./onboarding-prerequisites.ts";

test("desktop runtime resolution never makes host Node, Corepack, or pnpm a launch requirement", () => {
  const resolved = resolvePrerequisites({ platform: "win32", architecture: "x64", capabilities: [] });
  assert.deepEqual(resolved.map((entry) => entry.id), ["windows-webview2"]);
});

test("local familiar resolution establishes managed Node before Coven", () => {
  const resolved = resolvePrerequisites({
    platform: "linux",
    architecture: "arm64",
    capabilities: ["local-familiar"],
  });
  assert.deepEqual(resolved.map((entry) => entry.id), ["linux-desktop-runtime", "managed-node", "coven-cli"]);
});

test("runtime selection depends on the complete managed local-runtime lane", () => {
  const resolved = resolvePrerequisites({
    platform: "darwin",
    architecture: "x64",
    capabilities: ["runtime"],
  });
  assert.deepEqual(resolved.map((entry) => entry.id), ["macos-app-runtime", "managed-node", "coven-cli", "runtime-claude", "runtime-codex", "runtime-copilot", "runtime-openclaw"]);
});

test("mobile resolves the remote daemon path rather than local Node or Coven", () => {
  const resolved = resolvePrerequisites({ platform: "ios", architecture: "arm64", capabilities: ["phone-handoff"] });
  assert.deepEqual(resolved.map((entry) => entry.id), ["mobile-remote-daemon", "tailscale"]);
});

test("Node archives exactly match the reviewed Node.js 24.18.0 release manifest", () => {
  const expected = {
    "win32-x64": ["zip", "0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821"],
    "win32-arm64": ["zip", "f274669adb93b1fd0fbf8f21fd078609e9dcc84333d4f2718d2dde3f9a161a01"],
    "darwin-x64": ["tar.gz", "dfd0dbd3e721503434df7b7205e719f61b3a3a31b2bcf9729b8b91fea240f080"],
    "darwin-arm64": ["tar.gz", "e1a97e14c99c803e96c7339403282ea05a499c32f8d83defe9ef5ec66f979ed1"],
    "linux-x64": ["tar.gz", "783130984963db7ba9cbd01089eaf2c2efb055c7c1693c943174b967b3050cb8"],
    "linux-arm64": ["tar.gz", "6b4484c2190274175df9aa8f28e2d758a819cb1c1fe6ab481e2f95b463ab8508"],
  } as const;

  for (const [target, [format, sha256]] of Object.entries(expected)) {
    const [platform, architecture] = target.split("-") as ["win32" | "darwin" | "linux", "x64" | "arm64"];
    const archive = nodeArchiveFor(platform, architecture);
    assert.ok(archive, `expected an archive for ${target}`);
    const archivePlatform = platform === "win32" ? "win" : platform;
    assert.equal(archive.url, `https://nodejs.org/dist/v${MANAGED_NODE_VERSION}/node-v${MANAGED_NODE_VERSION}-${archivePlatform}-${architecture}.${format}`);
    assert.equal(archive.sha256, sha256);
    assert.equal(archive.maxBytes, 128_000_000);
  }

  assert.equal(nodeArchiveFor("ios", "arm64"), null);
});

test("npm installers are exact manifest records and Hermes remains manual-only", () => {
  const coven = prerequisiteById("coven-cli");
  assert.equal(coven.install.kind, "managed-npm");
  if (coven.install.kind === "managed-npm") {
    assert.equal(coven.install.package.packageName, "@opencoven/cli");
    assert.equal(coven.install.package.version, "0.5.3");
    assert.equal(
      coven.install.package.integrity,
      "sha512-7qETqqgHo5zJltvsyO2Uhngv1vN6vY8pGUbBS5aid0BTiDF2CnakuOzIWRZ1O5i8D/GT4J7+2JA1AQkKBGCXQA==",
    );
  }
  assert.equal(prerequisiteById("runtime-codex").dependsOn?.includes("coven-cli"), true);
});

test("setup installs the Coven release that the release canary drives", () => {
  const lock = JSON.parse(readFileSync(
    new URL("../../fixtures/coven-automations-release/package-lock.json", import.meta.url),
    "utf8",
  ));
  const tested = lock.packages["node_modules/@opencoven/cli"];
  const { install } = prerequisiteById("coven-cli");
  assert.equal(install.kind, "managed-npm");
  if (install.kind !== "managed-npm") return;
  assert.deepEqual(
    { version: install.package.version, integrity: install.package.integrity },
    { version: tested.version, integrity: tested.integrity },
    "move the setup pin and fixtures/coven-automations-release together",
  );
});

const webkit = "\tlibwebkit2gtk-4.1.so.0 (libc6,x86-64) => /lib/libwebkit2gtk-4.1.so.0";

test("an extracted Linux desktop works without the AppImage library", async () => {
  const report = await probeLinuxDesktop(":1", async () => [
    webkit,
    "libfuse3.so.4 (libc6,x86-64) => /lib/libfuse3.so.4",
    "libfuse.so.20 (libc6,x86-64) => /lib/libfuse.so.20",
    "libother.so (libc6,x86-64) => /other/libfuse.so.2",
  ].join("\n"));
  assert.equal(report.state, "pass");
  assert.match(report.detail, /does not list libfuse\.so\.2/);
  assert.match(report.detail, /AppImage/);
  assert.doesNotMatch(report.detail, /FUSE support detected/);
});

test("a FUSE 2 library listing does not prove a mount", async () => {
  const report = await probeLinuxDesktop("wayland-0", async () =>
    `${webkit}\n\tlibfuse.so.2 (libc6,x86-64) => /lib/libfuse.so.2`);
  assert.equal(report.state, "pass");
  assert.match(report.detail, /lists libfuse\.so\.2/);
  assert.doesNotMatch(report.detail, /FUSE support detected/);
});

test("an unavailable library cache, missing WebKit and missing display have distinct recovery", async () => {
  const unavailable = await probeLinuxDesktop(":1", async () => { throw new Error("ENOENT"); });
  assert.equal(unavailable.state, "unknown");
  const missing = await probeLinuxDesktop(":1", async () => "libwebkit2gtk-4.10.so.0 (libc6) => /lib/other");
  assert.equal(missing.state, "fail");
  assert.match(missing.detail, /WebKitGTK 4\.1/);
  assert.doesNotMatch(missing.detail, /fuse/i);
  const headless = await probeLinuxDesktop(undefined, async () => webkit);
  assert.equal(headless.state, "fail");
  assert.match(headless.detail, /graphical/);
  assert.doesNotMatch(headless.detail, /install/i);
});
