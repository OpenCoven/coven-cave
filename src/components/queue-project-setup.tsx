"use client";

import { useRef, useState } from "react";
import { ProjectPicker } from "@/components/project-picker";
import { Button } from "@/components/ui/button";
import { useProjects } from "@/lib/use-projects";
import { publishQueueProjectSelection } from "@/lib/queue-project-selection";

type QueueReadinessView = {
  ok: boolean;
  message: string;
  project: { id: string; name: string; root: string } | null;
};

/** The Queue always starts with a concrete, host-native project selection.
 * Setup lives on the Tasks page's Queue tab — not the onboarding wizard — so
 * the choice is only asked for when the Queue is actually opened. This
 * component deliberately uses the same project picker as the rest of Cave,
 * including the native folder chooser used to register a new root. A saved
 * selection is published so every mounted Queue surface reloads together. */
export function QueueProjectSetup({
  selectedProjectId,
  onSelected,
}: {
  /** The currently persisted Queue project id, if any. */
  selectedProjectId?: string | null;
  onSelected?: (readiness: QueueReadinessView) => void;
}) {
  const { projects, loading, error: projectsError, reload, createProject, createProjectOrThrow } = useProjects();
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestGeneration = useRef(0);

  const selectProject = async (projectId: string) => {
    const generation = ++requestGeneration.current;
    setSelecting(true);
    setError(null);
    try {
      const response = await fetch("/api/queue/readiness", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "select", projectId }),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        readiness?: QueueReadinessView;
        error?: string;
      };
      if (!response.ok || !body.ok || !body.readiness) {
        throw new Error(body.error ?? "Couldn’t save the Queue project.");
      }
      if (generation !== requestGeneration.current) return;
      publishQueueProjectSelection(body.readiness.project);
      onSelected?.(body.readiness);
    } catch (cause) {
      if (generation === requestGeneration.current) {
        setError(cause instanceof Error ? cause.message : "Couldn’t save the Queue project.");
      }
    } finally {
      if (generation === requestGeneration.current) setSelecting(false);
    }
  };

  return (
    <div className="fwq-project-setup">
      <ProjectPicker
        projects={projects}
        value={selectedProjectId ?? null}
        defaultToFirst={false}
        onChange={(projectId) => void selectProject(projectId)}
        createProject={createProject}
        createProjectOrThrow={createProjectOrThrow}
        disabled={loading || selecting}
        ariaLabel="Choose Queue project"
      />
      {loading || selecting ? <p role="status">{selecting ? "Checking repository…" : "Loading projects…"}</p> : null}
      {projectsError ? (
        <div role="alert">
          <p>{projectsError}</p>
          <Button size="sm" variant="ghost" leadingIcon="ph:arrow-clockwise" onClick={reload}>Retry project list</Button>
        </div>
      ) : !loading && !projects.length ? <p>Choose “Add project” in the picker to select a repository folder.</p> : null}
      {error ? (
        <p className="text-[length:var(--text-xs)] text-[var(--color-danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
