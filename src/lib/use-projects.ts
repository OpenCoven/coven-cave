"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { sortProjectsAlphabetically, type CaveProject } from "@/lib/cave-projects-types";
import {
  LOCAL_PROJECT_CREATION_MESSAGE,
  LOCAL_REQUEST_REQUIRED_CODE,
  ProjectCreationError,
} from "@/lib/project-errors";
import { isCurrentProjectScope, projectScopeKey, projectsForCurrentScope } from "./project-scope.ts";
import { emitProjectRegistryMutation, subscribeProjectRegistryMutation } from "./project-registry-events.ts";
import { applyProjectRegistryMutation } from "./project-registry-mutation.ts";
import { clearProjectsCache, fetchProjectsFromCache, peekProjectsSnapshot, type ProjectsPayload } from "./use-projects-cache.ts";
import type { CreateProjectOptions } from "./chat-add-project.ts";

export type { CreateProjectOptions } from "./chat-add-project.ts";

type ProjectMutationPayload = { ok?: boolean; project?: CaveProject; code?: string; error?: string };
type CreateProjectResult =
  | { ok: true; project: CaveProject }
  | { ok: false; error: string; code?: string };

function reportCreateFailure(options: CreateProjectOptions | undefined, error: ProjectCreationError): void {
  try {
    options?.onError?.(error);
  } catch {
    // Error reporting must not change the nullable creator's existing contract.
  }
}

function fetchProjects(
  familiarId: string | null,
  opts?: { force?: boolean },
): Promise<ProjectsPayload> {
  return fetchProjectsFromCache(familiarId, opts);
}

function mergeLocallyCreatedProjects(
  serverProjects: CaveProject[],
  localProjects: Iterable<CaveProject>,
): CaveProject[] {
  const pendingLocalProjects = [...localProjects];
  return pendingLocalProjects.length > 0
    ? sortProjectsAlphabetically([...serverProjects, ...pendingLocalProjects])
    : serverProjects;
}

/** Test-only: drop the module-level cache between cases. */
export function resetProjectsCacheForTests(): void {
  clearProjectsCache();
}

export type ProjectsState = {
  projects: CaveProject[];
  loading: boolean;
  error: string | null;
  loadedSuccessfully: boolean;
  reload: () => void;
  createProject: (name: string, root: string, options?: CreateProjectOptions) => Promise<CaveProject | null>;
  createProjectOrThrow: (name: string, root: string, options?: CreateProjectOptions) => Promise<CaveProject>;
  renameProject: (id: string, name: string) => Promise<boolean>;
  updateRoot: (id: string, root: string) => Promise<boolean>;
  /** Set an explicit tile tint, or pass null to restore the auto root-hash tint. */
  updateColor: (id: string, color: string | null) => Promise<boolean>;
  /** Tie the project to a GitHub repository link, or pass null to unlink it. */
  updateRepoUrl: (id: string, repoUrl: string | null) => Promise<boolean>;
  /** Pin the project to the folder its root resolves to now (#6215). */
  confirmRoot: (id: string) => Promise<ConfirmProjectRootResult>;
  deleteProject: (id: string) => Promise<boolean>;
};

export type ConfirmProjectRootResult = { ok: true } | { ok: false; error: string; code?: string };

export type UseProjectsOptions = {
  enabled?: boolean;
  /**
   * When set, the list is scoped server-side to the projects this familiar has
   * been granted access to (`/api/projects?familiarId=`). Omit (or pass null)
   * to load every project — the unscoped operator view.
   */
  familiarId?: string | null;
};

export function useProjects({ enabled = true, familiarId = null }: UseProjectsOptions = {}): ProjectsState {
  const [projects, setProjects] = useState<CaveProject[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  // The effect below clears state after render. Keep the scope that produced
  // the successful response so callers can fail closed during that render
  // when familiarId has already changed but the previous list is still held.
  const scopeKey = projectScopeKey(familiarId);
  const [loadedScopeKey, setLoadedScopeKey] = useState<string | null>(null);
  const scopeLoaded = enabled && isCurrentProjectScope(loadedScopeKey, familiarId);
  // On a switch, this scope's own last successful list stands in for the
  // render before the effect seeds it, so the rail never blanks between
  // familiars it has already shown. It is keyed to this scope, so it cannot
  // leak the previous familiar's grants.
  const scopeSnapshot = enabled && !scopeLoaded ? peekProjectsSnapshot(familiarId) : null;
  const loadedSuccessfully = scopeLoaded || scopeSnapshot !== null;
  // Effects cannot clear state until after this render. Mask the prior
  // scope's retained array synchronously so even a consumer that only maps
  // `projects` cannot expose a familiar A result for familiar B.
  const currentScopeProjects = enabled
    ? scopeSnapshot ?? projectsForCurrentScope(projects, loadedScopeKey, familiarId)
    : [];
  // Generation guard: bumped on every load() call, scope change, and disable,
  // so a stale response can't write into newer state. (Replaces the previous
  // per-instance AbortController — the shared, coalesced request can't be
  // aborted by one of its subscribers, so late results are discarded instead.)
  const generationRef = useRef(0);
  // A bundled create may intentionally suppress the registry event while it
  // applies a familiar grant. Keep that local registration in the unscoped
  // view if the GET that was already in flight returns its older snapshot.
  const locallyCreatedProjectsRef = useRef(new Map<string, CaveProject>());

  const load = useCallback(async (opts?: { force?: boolean }) => {
    generationRef.current += 1;
    const gen = generationRef.current;
    setLoading(true);
    setError(null);

    try {
      const data = await fetchProjects(familiarId, opts);
      if (generationRef.current !== gen) return;
      if (data.ok === false) {
        setError(data.error ?? "Failed to load projects");
      } else {
        // Already deduped + sorted by the cache (cave-k0gf), once per fetch
        // rather than once per consumer — do not re-run it here.
        if (familiarId === null && locallyCreatedProjectsRef.current.size > 0) {
          const serverProjects = Array.isArray(data.projects) ? data.projects : [];
          const serverProjectIds = new Set(serverProjects.map((project) => project.id));
          for (const projectId of serverProjectIds) {
            locallyCreatedProjectsRef.current.delete(projectId);
          }
          setProjects(mergeLocallyCreatedProjects(serverProjects, locallyCreatedProjectsRef.current.values()));
        } else {
          setProjects(Array.isArray(data.projects) ? data.projects : []);
        }
        setLoadedScopeKey(scopeKey);
      }
    } catch (err) {
      if (generationRef.current === gen) {
        setError(err instanceof Error ? err.message : "Failed to load projects");
      }
    } finally {
      if (generationRef.current === gen) setLoading(false);
    }
  }, [familiarId, scopeKey]);

  useEffect(() => {
    if (!enabled) {
      generationRef.current += 1;
      setLoading(false);
      return;
    }

    // Drop the previous scope's list before refetching so a familiarId change
    // (or a re-enable) never leaves another familiar's projects visible — and
    // pickable — during the in-flight request. `load` is memoized on familiarId,
    // so this effect only re-runs when the scope or `enabled` actually changes;
    // a manual reload() after a mutation calls load() directly and is
    // unaffected, so an in-place refresh never blanks the list.
    const snapshot = peekProjectsSnapshot(familiarId);
    if (snapshot) {
      setProjects(snapshot);
      setLoadedScopeKey(scopeKey);
    } else {
      setLoadedScopeKey(null);
      setProjects([]);
    }
    load();
    return () => {
      generationRef.current += 1;
    };
  }, [enabled, load, familiarId, scopeKey]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeProjectRegistryMutation(({ mutation }) => {
      if (mutation.kind === "delete") {
        locallyCreatedProjectsRef.current.delete(mutation.projectId);
      }
      setProjects((prev) => applyProjectRegistryMutation(prev, mutation));
      void load();
    });
  }, [enabled, load]);

  // Post-mutation refresh: bypass the microcache so callers always see the
  // just-mutated list.
  const reload = useCallback(() => {
    void load({ force: true });
  }, [load]);

  const applyCreatedProject = useCallback((project: CaveProject, options?: CreateProjectOptions): CaveProject => {
    setProjects((prev) => sortProjectsAlphabetically([...prev, project]));
    // A successful local registration is already authoritative for the
    // unscoped operator view. Surface it even if the initial GET is still
    // pending (or fails), while familiar-scoped views must await their grant-
    // filtered response before becoming ready.
    if (familiarId === null) {
      locallyCreatedProjectsRef.current.set(project.id, project);
      setLoadedScopeKey(scopeKey);
    }
    if (options?.emitMutation !== false) emitProjectRegistryMutation();
    return project;
  }, [familiarId, scopeKey]);

  const requestCreateProject = useCallback(async (name: string, root: string, options?: CreateProjectOptions): Promise<CreateProjectResult> => {
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          root,
          ...(options?.color ? { color: options.color } : {}),
          ...(options?.repoUrl ? { repoUrl: options.repoUrl } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as ProjectMutationPayload | null;
      if (res.ok && data?.ok && data.project) {
        return { ok: true, project: applyCreatedProject(data.project as CaveProject, options) };
      }
      const code = typeof data?.code === "string" ? data.code : undefined;
      const error =
        code === LOCAL_REQUEST_REQUIRED_CODE
          ? LOCAL_PROJECT_CREATION_MESSAGE
          : typeof data?.error === "string"
            ? data.error
            : `Could not create project (HTTP ${res.status})`;
      reportCreateFailure(options, new ProjectCreationError(error, code));
      return {
        ok: false,
        error,
        ...(code ? { code } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not create that project.";
      reportCreateFailure(options, new ProjectCreationError(message));
      return {
        ok: false,
        error: message,
      };
    }
  }, [applyCreatedProject]);

  const createProject = useCallback(async (name: string, root: string, options?: CreateProjectOptions): Promise<CaveProject | null> => {
    const result = await requestCreateProject(name, root, options);
    return result.ok ? result.project : null;
  }, [requestCreateProject]);

  const createProjectOrThrow = useCallback(async (name: string, root: string, options?: CreateProjectOptions): Promise<CaveProject> => {
    const result = await requestCreateProject(name, root, options);
    if (result.ok) return result.project;
    throw new ProjectCreationError(result.error, result.code);
  }, [requestCreateProject]);

  const renameProject = useCallback(async (id: string, name: string): Promise<boolean> => {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (data.ok && data.project) {
      setProjects((prev) =>
        sortProjectsAlphabetically(prev.map((project) => (project.id === id ? data.project : project))),
      );
      emitProjectRegistryMutation();
      return true;
    }
    return false;
  }, []);

  const updateRoot = useCallback(async (id: string, root: string): Promise<boolean> => {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root }),
    });
    const data = await res.json();
    if (data.ok && data.project) {
      setProjects((prev) =>
        sortProjectsAlphabetically(prev.map((project) => (project.id === id ? data.project : project))),
      );
      emitProjectRegistryMutation();
      return true;
    }
    return false;
  }, []);

  const updateColor = useCallback(async (id: string, color: string | null): Promise<boolean> => {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ color }),
    });
    const data = await res.json();
    if (data.ok && data.project) {
      setProjects((prev) =>
        sortProjectsAlphabetically(prev.map((project) => (project.id === id ? data.project : project))),
      );
      emitProjectRegistryMutation();
      return true;
    }
    return false;
  }, []);

  const updateRepoUrl = useCallback(async (id: string, repoUrl: string | null): Promise<boolean> => {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repoUrl }),
    });
    const data = await res.json();
    if (data.ok && data.project) {
      setProjects((prev) =>
        sortProjectsAlphabetically(prev.map((project) => (project.id === id ? data.project : project))),
      );
      emitProjectRegistryMutation();
      return true;
    }
    return false;
  }, []);

  const confirmRoot = useCallback(async (id: string): Promise<ConfirmProjectRootResult> => {
    try {
      const res = await fetch(`/api/projects/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmRoot: true }),
      });
      const data = (await res.json()) as { ok?: boolean; project?: CaveProject; error?: unknown; code?: unknown };
      if (!data.ok || !data.project) {
        return {
          ok: false,
          error: typeof data.error === "string" ? data.error : `request failed (${res.status})`,
          ...(typeof data.code === "string" ? { code: data.code } : {}),
        };
      }
      const confirmed = data.project;
      // Merge rather than replace: a familiar-scoped row carries its access level.
      setProjects((prev) =>
        sortProjectsAlphabetically(prev.map((project) => (project.id === id ? { ...project, ...confirmed } : project))),
      );
      emitProjectRegistryMutation();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "request failed" };
    }
  }, []);

  const deleteProject = useCallback(async (id: string): Promise<boolean> => {
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (data.ok) {
      locallyCreatedProjectsRef.current.delete(id);
      setProjects((prev) => prev.filter((project) => project.id !== id));
      emitProjectRegistryMutation({ kind: "delete", projectId: id });
      return true;
    }
    return false;
  }, []);

  return {
    projects: currentScopeProjects,
    loading,
    error,
    loadedSuccessfully,
    reload,
    createProject,
    createProjectOrThrow,
    renameProject,
    updateRoot,
    updateColor,
    updateRepoUrl,
    confirmRoot,
    deleteProject,
  };
}
