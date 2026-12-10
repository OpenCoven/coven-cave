// Antigravity CLI setup: where AGY was installed from, and how Cave installs
// or updates it (#6857). Client-safe: no Node imports.
//
// - Homebrew cask `antigravity-cli` (macOS 12+): `agy` on PATH is a symlink
//   into `Caskroom/antigravity-cli/<version>/.homebrew-command-wrappers/agy`,
//   a wrapper that turns off AGY's own self-update. Only Homebrew can update
//   it, so Cave runs `brew upgrade --cask antigravity-cli`.
// - install.sh (`~/.local/bin/agy`) and install.ps1 (`%LOCALAPPDATA%\agy\bin`)
//   installs keep AGY's own updater. Cave gives instructions for them.
// - Cave never runs `agy update` or `agy install`.

export const AGY_CASK = "antigravity-cli";
export const AGY_HOMEPAGE = "https://antigravity.google/product/antigravity-cli";

export type AgyInstallSource = "homebrew" | "install-script" | "windows-script" | "other" | "missing";

export type AgySignIn = "signed-in" | "signed-out" | "unknown";

export type AgySetupStatus = {
  installed: boolean;
  source: AgyInstallSource;
  version: string | null;
  minimumVersion: string;
  belowFloor: boolean;
  signIn: AgySignIn;
  /** Cave can install the Homebrew cask here (macOS with Homebrew). */
  canInstall: boolean;
  /** Cave can update this install (a Homebrew cask install). */
  canUpdate: boolean;
  /** A command a person can run instead, when Cave cannot. */
  manualCommand: string | null;
  /** What to do, in a sentence, for this install. */
  guidance: string;
};

export type AgySetupAction = "install" | "update";

function normalized(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * Where an `agy` came from, from the path Cave resolved and its real path.
 * A Caskroom real path wins: the cask links into `/opt/homebrew/bin` or
 * `/usr/local/bin`, which an install script never uses.
 */
export function agyInstallSource(input: {
  resolvedPath: string | null;
  realPath: string | null;
  platform: string;
  home: string;
  localAppData?: string | null;
}): AgyInstallSource {
  if (!input.resolvedPath) return "missing";
  const real = normalized(input.realPath ?? input.resolvedPath);
  if (real.includes(`/caskroom/${AGY_CASK}/`)) return "homebrew";
  const dir = normalized(input.resolvedPath).replace(/\/[^/]+$/, "");
  if (input.platform === "win32") {
    const localAppData = input.localAppData ? normalized(input.localAppData) : null;
    if (localAppData && dir === `${localAppData}/agy/bin`) return "windows-script";
    return "other";
  }
  if (dir === `${normalized(input.home)}/.local/bin`) return "install-script";
  return "other";
}

/** The sentence and fallback command for one install source. */
export function agySetupGuidance(input: {
  source: AgyInstallSource;
  platform: string;
  brewAvailable: boolean;
  belowFloor: boolean;
  minimumVersion: string;
}): { manualCommand: string | null; guidance: string } {
  const floor = input.belowFloor ? ` Cave needs ${input.minimumVersion} or later.` : "";
  switch (input.source) {
    case "missing":
      if (input.platform === "darwin") {
        return input.brewAvailable
          ? { manualCommand: `brew install --cask ${AGY_CASK}`, guidance: "Install the Antigravity CLI with Homebrew, then sign in." }
          : { manualCommand: null, guidance: "Install Homebrew, or install the Antigravity CLI from antigravity.google, then sign in." };
      }
      return { manualCommand: null, guidance: "Install the Antigravity CLI from antigravity.google, then sign in." };
    case "homebrew":
      return {
        manualCommand: `brew upgrade --cask ${AGY_CASK}`,
        guidance: `Installed with Homebrew, which keeps it up to date.${floor}`,
      };
    case "install-script":
    case "windows-script":
      return {
        manualCommand: null,
        guidance: `Installed with the Antigravity installer, which updates the CLI itself. To update now, run the installer from antigravity.google again.${floor}`,
      };
    case "other":
      return {
        manualCommand: null,
        guidance: `Update it the way it was installed.${floor}`,
      };
  }
}
