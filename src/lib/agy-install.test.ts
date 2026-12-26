import assert from "node:assert/strict";
import test from "node:test";
import { agyInstallSource, agySetupGuidance } from "./agy-install.ts";

const mac = { platform: "darwin", home: "/Users/me" };

test("a Caskroom real path is a Homebrew install, whichever bin links to it", () => {
  for (const prefix of ["/opt/homebrew", "/usr/local"]) {
    assert.equal(agyInstallSource({
      ...mac,
      resolvedPath: `${prefix}/bin/agy`,
      realPath: `${prefix}/Caskroom/antigravity-cli/1.5.27,6126849739325440/.homebrew-command-wrappers/agy`,
    }), "homebrew");
  }
});

test("~/.local/bin is the install script; %LOCALAPPDATA%\\agy\\bin is the Windows installer", () => {
  assert.equal(agyInstallSource({ ...mac, resolvedPath: "/Users/me/.local/bin/agy", realPath: "/Users/me/.local/bin/agy" }), "install-script");
  assert.equal(agyInstallSource({
    platform: "win32",
    home: "C:\\Users\\me",
    localAppData: "C:\\Users\\me\\AppData\\Local",
    resolvedPath: "C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe",
    realPath: null,
  }), "windows-script");
});

test("no agy is missing; anything else is another source, never guessed as Homebrew", () => {
  assert.equal(agyInstallSource({ ...mac, resolvedPath: null, realPath: null }), "missing");
  assert.equal(agyInstallSource({ ...mac, resolvedPath: "/opt/homebrew/bin/agy", realPath: "/opt/homebrew/bin/agy" }), "other");
  assert.equal(agyInstallSource({ ...mac, resolvedPath: "/Users/me/bin/agy", realPath: "/Users/me/bin/agy" }), "other");
  // A different cask with a similar name is not AGY's cask.
  assert.equal(agyInstallSource({ ...mac, resolvedPath: "/opt/homebrew/bin/agy", realPath: "/opt/homebrew/Caskroom/antigravity/1.0/agy" }), "other");
});

test("guidance offers the brew command only for Homebrew, and never `agy update`", () => {
  const base = { platform: "darwin", brewAvailable: true, belowFloor: false, minimumVersion: "1.5.22" };
  assert.equal(agySetupGuidance({ ...base, source: "missing" }).manualCommand, "brew install --cask antigravity-cli");
  assert.equal(agySetupGuidance({ ...base, source: "missing", brewAvailable: false }).manualCommand, null);
  assert.equal(agySetupGuidance({ ...base, source: "missing", platform: "linux" }).manualCommand, null);
  assert.equal(agySetupGuidance({ ...base, source: "homebrew" }).manualCommand, "brew upgrade --cask antigravity-cli");
  for (const source of ["install-script", "windows-script", "other"] as const) {
    assert.equal(agySetupGuidance({ ...base, source }).manualCommand, null);
  }
  const outdated = agySetupGuidance({ ...base, source: "install-script", belowFloor: true });
  assert.match(outdated.guidance, /needs 1\.5\.22 or later/);
  for (const source of ["missing", "homebrew", "install-script", "windows-script", "other"] as const) {
    const text = JSON.stringify(agySetupGuidance({ ...base, source, belowFloor: true }));
    assert.doesNotMatch(text, /agy (?:update|install)\b/);
  }
});
