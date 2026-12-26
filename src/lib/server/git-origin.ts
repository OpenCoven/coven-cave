/**
 * git-origin.ts
 *
 * Reads a folder's `origin` remote for the New project dialog (#6845), so the
 * GitHub repository can be filled in for you. Read-only: it reads the git
 * config file and never runs git, so a hostile repository's hooks or config
 * can't execute anything.
 */

import fs from "node:fs";
import path from "node:path";

/** Config files past this are not a real repository's; they are not read. */
const MAX_CONFIG_BYTES = 256 * 1024;

/** The `origin` remote's url in a git config file's text, or null. Pure. */
export function originUrlFromGitConfig(text: string): string | null {
  let inOrigin = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[")) {
      inOrigin = /^\[\s*remote\s+"origin"\s*\]$/.test(line);
      continue;
    }
    if (!inOrigin) continue;
    const match = /^url\s*=\s*(.+)$/i.exec(line);
    if (match) return match[1].trim().replace(/^"(.*)"$/, "$1") || null;
  }
  return null;
}

/**
 * The config file for the repository at `dir`: `.git/config`, or for a linked
 * worktree (where `.git` is a file) the shared one in its common directory.
 */
export function gitConfigPath(dir: string): string | null {
  const dotGit = path.join(/* turbopackIgnore: true */ dir, ".git");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(/* turbopackIgnore: true */ dotGit);
  } catch {
    return null;
  }
  let gitDir = dotGit;
  if (stat.isFile()) {
    let pointer: string;
    try {
      pointer = fs.readFileSync(/* turbopackIgnore: true */ dotGit, "utf8");
    } catch {
      return null;
    }
    const match = /^gitdir:\s*(.+)$/m.exec(pointer);
    if (!match) return null;
    gitDir = path.resolve(/* turbopackIgnore: true */ dir, match[1].trim());
    try {
      const common = fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ gitDir, "commondir"), "utf8").trim();
      if (common) gitDir = path.resolve(/* turbopackIgnore: true */ gitDir, common);
    } catch {
      // Not a linked worktree: the gitdir holds its own config.
    }
  }
  const config = path.join(/* turbopackIgnore: true */ gitDir, "config");
  try {
    return fs.statSync(/* turbopackIgnore: true */ config).isFile() ? config : null;
  } catch {
    return null;
  }
}

/** The folder's `origin` url, or null when it has none or isn't a repository. */
export function readGitOriginUrl(dir: string): string | null {
  const config = gitConfigPath(dir);
  if (!config) return null;
  try {
    if (fs.statSync(/* turbopackIgnore: true */ config).size > MAX_CONFIG_BYTES) return null;
    return originUrlFromGitConfig(fs.readFileSync(/* turbopackIgnore: true */ config, "utf8"));
  } catch {
    return null;
  }
}
