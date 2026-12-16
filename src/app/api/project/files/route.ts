import { BoundedLruCache } from "@/lib/server/bounded-lru-cache";
import { NextRequest, NextResponse } from "next/server";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { resolveAllowedProjectPath } from "@/lib/server/project-paths";
import {
  assertProjectApiAccess,
  projectAccessDeniedBody,
  projectPermissionSurfaceForRequest,
} from "@/lib/server/project-permission-requests";
import { ProjectAccessDeniedError } from "@/lib/project-permissions";

export const dynamic = "force-dynamic";

/**
 * Workspace file index for the chat composer's `@`-mention picker
 * (CHAT-D1-04).
 *
 * GET ?root=<abs> → { ok, repo, root, files, truncated }
 *
 * Lists git-visible files under the requested root: tracked plus
 * untracked-but-not-ignored (`git ls-files --cached --others
 * --exclude-standard`), capped at MAX_FILES with a `truncated` flag. Paths
 * are relative to the requested root (the chat's project root — the same
 * directory the harness boots in), so the composer can insert them verbatim.
 *
 * Security posture mirrors /api/changes: every git invocation goes through
 * execFile with an argument array — no shell, so the root is never
 * string-interpolated into a command. The root must be an absolute path,
 * is realpath-resolved before use, and must be a directory inside a git
 * work tree. A non-repo root is a distinct non-error state
 * (`{ ok: true, repo: false }`) the composer can render or skip.
 */

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 10_000;
const MAX_GIT_BUFFER = 16 * 1024 * 1024;
/** Cap the index so a monorepo can't flood the client; the picker only ever
 * shows a dozen fuzzy matches, so the tail matters less than the bound. */
const MAX_FILES = 5000;
/** Module-level response cache: repeated keystrokes re-open the picker, but
 * the index only needs refreshing every few seconds. Keyed by realpathed
 * root. */
const CACHE_TTL_MS = 10_000;

type FilesPayload = {
  ok: true;
  repo: true;
  root: string;
  files: string[];
  truncated: boolean;
};

const cache = new BoundedLruCache<string, FilesPayload>({
  maxEntries: 32,
  maxBytes: 16 * 1024 * 1024,
  ttlMs: CACHE_TTL_MS,
  sizeOf: (payload) => payload.files.reduce((sum, f) => sum + f.length * 2 + 16, 256),
});

/** Run git via execFile (argument array, no shell interpolation). */
function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, {
    windowsHide: true,
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_GIT_BUFFER,
  });
}

type RootResolution =
  | { ok: true; root: string }
  | { ok: false; status: number; error: string; notARepo?: boolean };

/** Validate root: absolute, exists (realpath), is a directory, and sits
 * inside a git work tree. Unlike /api/changes we keep the REQUESTED dir
 * (not the repo toplevel) so listed paths stay relative to the chat root. */
async function resolveIndexRoot(root: string): Promise<RootResolution> {
  if (!path.isAbsolute(root)) {
    return { ok: false, status: 400, error: "root must be an absolute path" };
  }
  const allowedRoot = resolveAllowedProjectPath(root);
  if (!allowedRoot) {
    return { ok: false, error: "path not allowed", status: 403 };
  }
  let real: string;
  let stat: fs.Stats;
  try {
    real = fs.realpathSync(allowedRoot);
    stat = fs.statSync(real);
  } catch {
    return { ok: false, status: 404, error: "root does not exist" };
  }
  if (!stat.isDirectory()) {
    return { ok: false, status: 400, error: "root is not a directory" };
  }
  try {
    const { stdout } = await git(real, ["rev-parse", "--is-inside-work-tree"]);
    if (stdout.trim() !== "true") {
      return { ok: false, status: 422, error: "not a git repository", notARepo: true };
    }
    return { ok: true, root: real };
  } catch (err) {
    // A machine without git must not masquerade as "not a repo" — surface
    // the missing dependency so the UI can point at the install fix.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, status: 500, error: "git unavailable — install Git to browse project files" };
    }
    return { ok: false, status: 422, error: "not a git repository", notARepo: true };
  }
}

/** Read one name past the cap so an exact fit is distinguishable from truncation. */
async function readFileNames(root: string): Promise<string[]> {
  const child = spawn("git", [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ], {
    cwd: root,
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const names: string[] = [];
  let pending = "";
  let diagnostic = "";
  return new Promise((resolve, reject) => {
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      diagnostic += chunk.slice(0, 4096 - diagnostic.length);
    });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (names.length > MAX_FILES) return;
      const entries = (pending + chunk).split("\0");
      pending = entries.pop() ?? "";
      for (const name of entries) {
        names.push(name);
        if (names.length > MAX_FILES) {
          child.kill();
          break;
        }
      }
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0 || (names.length > MAX_FILES && signal === "SIGTERM")) {
        resolve(names);
      } else {
        reject(new Error(diagnostic.trim() || `git ls-files stopped (${signal ?? code})`));
      }
    });
  });
}

async function listFiles(root: string): Promise<FilesPayload> {
  const now = Date.now();
  const cached = cache.getCached(root, now);
  if (cached) return cached;

  const all = await readFileNames(root);
  const truncated = all.length > MAX_FILES;
  const payload: FilesPayload = {
    ok: true,
    repo: true,
    root,
    files: truncated ? all.slice(0, MAX_FILES) : all,
    truncated,
  };
  cache.setCached(root, payload, now);
  return payload;
}

export async function GET(req: NextRequest) {
  const root = req.nextUrl.searchParams.get("root");
  if (!root) {
    return NextResponse.json({ ok: false, error: "missing root param" }, { status: 400 });
  }
  try {
    await assertProjectApiAccess({
      familiarId: req.nextUrl.searchParams.get("familiarId"),
      path: root,
      surface: projectPermissionSurfaceForRequest(req, "project-api"),
      request: req,
    });
  } catch (error) {
    if (error instanceof ProjectAccessDeniedError) {
      const result = projectAccessDeniedBody(error);
      return NextResponse.json(result.body, { status: result.status });
    }
    throw error;
  }

  const resolved = await resolveIndexRoot(root);
  if (!resolved.ok) {
    if (resolved.notARepo) {
      // Distinct, non-error state — the composer hides the picker.
      return NextResponse.json({ ok: true, repo: false, error: resolved.error });
    }
    return NextResponse.json({ ok: false, error: resolved.error }, { status: resolved.status });
  }

  try {
    return NextResponse.json(await listFiles(resolved.root));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
