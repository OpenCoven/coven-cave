/**
 * Project sources store: one JSON file per project in Cave's home, beside the
 * grants file (`<caveHome>/project-sources/<projectId>.json`).
 *
 * Familiars reach these files only through the API route, which checks the
 * caller's Full access to the project on every call.
 */

import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { caveHome } from "../coven-paths.ts";
import {
  PROJECT_SOURCE_LIMITS,
  isValidProjectIdForSources,
  isValidProjectSourceId,
  normalizeProjectSourcesFile,
  normalizeStoredSource,
  validateProjectSourceDraft,
  type ProjectSource,
  type ProjectSourceAuthor,
  type ProjectSourceDraftResult,
  type ProjectSourcesFile,
} from "../project-sources.ts";
import { writeJsonAtomic } from "./atomic-write.ts";
import { runProcessWrite } from "./keyed-transaction-lock.ts";

export function projectSourcesRoot(): string {
  return process.env.COVEN_PROJECT_SOURCES_DIR || path.join(/* turbopackIgnore: true */ caveHome(), "project-sources");
}

function sourcesPath(projectId: string): string {
  if (!isValidProjectIdForSources(projectId)) throw new Error("invalid project id");
  const root = path.resolve(/* turbopackIgnore: true */ projectSourcesRoot());
  const resolved = path.resolve(/* turbopackIgnore: true */ root, `${projectId}.json`);
  if (path.dirname(resolved) !== root) throw new Error("invalid project id");
  return resolved;
}

export class ProjectSourcesUnreadableError extends Error {
  status = 500;
  constructor() {
    super("The file that holds this project’s sources is damaged. Cave can’t read it and has left it as it is.");
    this.name = "ProjectSourcesUnreadableError";
  }
}

/** `kept` holds records Cave can't use, so that a write puts them back. */
type LoadedSources = ProjectSourcesFile & { kept: unknown[] };

async function readFileFor(projectId: string): Promise<LoadedSources> {
  let raw: string;
  try {
    raw = await readFile(/* turbopackIgnore: true */ sourcesPath(projectId), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { version: 1, sources: [], kept: [] };
    throw error;
  }
  let records: unknown;
  try {
    records = (JSON.parse(raw) as { sources?: unknown } | null)?.sources;
  } catch {
    throw new ProjectSourcesUnreadableError();
  }
  // Reading damage as "no sources" would let the next write erase them all.
  if (!Array.isArray(records)) throw new ProjectSourcesUnreadableError();
  return { ...normalizeProjectSourcesFile({ sources: records }), kept: records.filter((record) => !normalizeStoredSource(record)) };
}

/** Every source for a project, newest first. */
export async function listProjectSources(projectId: string): Promise<ProjectSource[]> {
  if (!isValidProjectIdForSources(projectId)) return [];
  const file = await readFileFor(projectId);
  return file.sources.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function mutate<T>(projectId: string, update: (file: ProjectSourcesFile) => T): Promise<T> {
  return runProcessWrite("__projectSourcesWriteChain", async () => {
    const file = await readFileFor(projectId);
    const result = update(file);
    await mkdir(projectSourcesRoot(), { recursive: true });
    await writeJsonAtomic(sourcesPath(projectId), { version: file.version, sources: [...file.sources, ...file.kept] });
    return result;
  });
}

export class ProjectSourceLimitError extends Error {
  status = 409;
  constructor() {
    super(`A project can hold up to ${PROJECT_SOURCE_LIMITS.perProject} sources. Remove one first.`);
    this.name = "ProjectSourceLimitError";
  }
}

export class ProjectSourceNotFoundError extends Error {
  status = 404;
  constructor() {
    super("source not found");
    this.name = "ProjectSourceNotFoundError";
  }
}

export async function addProjectSource(
  projectId: string,
  input: Record<string, unknown>,
  addedBy: ProjectSourceAuthor,
): Promise<ProjectSourceDraftResult & { source?: ProjectSource }> {
  const checked = validateProjectSourceDraft(input);
  if (!checked.ok) return checked;
  return mutate(projectId, (file) => {
    if (file.sources.length >= PROJECT_SOURCE_LIMITS.perProject) throw new ProjectSourceLimitError();
    const now = new Date().toISOString();
    const source: ProjectSource = {
      id: randomUUID(),
      ...checked.draft,
      addedBy,
      createdAt: now,
      updatedAt: now,
    };
    file.sources.push(source);
    return { ...checked, source };
  });
}

export async function updateProjectSource(
  projectId: string,
  sourceId: string,
  input: Record<string, unknown>,
): Promise<ProjectSourceDraftResult & { source?: ProjectSource }> {
  if (!isValidProjectSourceId(sourceId)) throw new ProjectSourceNotFoundError();
  return mutate(projectId, (file) => {
    const index = file.sources.findIndex((source) => source.id === sourceId);
    if (index === -1) throw new ProjectSourceNotFoundError();
    const existing = file.sources[index];
    const checked = validateProjectSourceDraft(input, existing);
    if (!checked.ok) return checked;
    const source: ProjectSource = {
      ...existing,
      ...checked.draft,
      ...(checked.draft.kind === "note" ? { url: undefined } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (!source.url) delete source.url;
    file.sources[index] = source;
    return { ...checked, source };
  });
}

export async function removeProjectSource(projectId: string, sourceId: string): Promise<boolean> {
  if (!isValidProjectSourceId(sourceId)) return false;
  return mutate(projectId, (file) => {
    const before = file.sources.length;
    file.sources = file.sources.filter((source) => source.id !== sourceId);
    return file.sources.length !== before;
  });
}

/** Drop a removed project's sources. Best-effort: a missing file is fine. */
export async function removeAllProjectSources(projectId: string): Promise<void> {
  if (!isValidProjectIdForSources(projectId)) return;
  await runProcessWrite("__projectSourcesWriteChain", () => rm(sourcesPath(projectId), { force: true }));
}
