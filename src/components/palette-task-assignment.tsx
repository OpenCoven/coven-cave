"use client";

import { useRef, useState } from "react";
import { Input } from "@opencoven/ui/components/ui/input";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { StandardSelect } from "@/components/ui/select";
import { FamiliarIcon } from "@/components/familiar-icon";
import { useFirstUse } from "@/components/first-use-provider";
import { useProjects } from "@/lib/use-projects";
import { useFamiliarProjectPreferences } from "@/lib/use-familiar-project-preferences";
import { defaultFamiliarProject } from "@/lib/cave-projects-types";
import type { Familiar } from "@/lib/types";

export type AssignmentDraft = { title: string; familiarId?: string };

export function PaletteTaskAssignment({ draft, familiars, verifyProject, onClose, onCreated, onCheckTasks }: {
  draft: AssignmentDraft;
  familiars: Familiar[];
  verifyProject: (familiarId: string, projectId: string, root?: string) => Promise<boolean | null>;
  onClose: () => void;
  onCreated: (id: string, familiar: Familiar) => void;
  onCheckTasks: () => void;
}) {
  const firstUse = useFirstUse();
  const [title, setTitle] = useState(draft.title);
  const [chosen, setChosen] = useState(draft.familiarId);
  const [projectChoice, setProjectChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const submitting = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const defaults = firstUse.payload?.state.defaults;
  const familiarId = chosen ?? defaults?.actingFamiliarId ?? (familiars.length === 1 ? familiars[0].id : "");
  const familiar = familiars.find(entry => entry.id === familiarId);
  const { defaultId } = useFamiliarProjectPreferences(familiarId);
  const projects = useProjects({ familiarId, enabled: Boolean(familiar) });
  const projectId = projectChoice ?? defaultFamiliarProject(projects.projects, familiarId, defaultId)?.id ?? "";
  const ready = firstUse.loaded && firstUse.payload?.state.step === "complete" && firstUse.payload.resolution.kind === "ready" && familiars.length > 0;
  const project = projects.projects.find(entry => entry.id === projectId);
  const valid = Boolean(project && ready && title.trim() && familiar && projects.loadedSuccessfully && !projects.error && !uncertain);
  async function assign() {
    if (!valid || !familiar || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    let posting = false;
    try {
      const journey = await firstUse.refresh();
      if (!journey || journey.state.step !== "complete" || journey.resolution.kind !== "ready") {
        firstUse.openGuide();
        return;
      }
      if (!await verifyProject(familiar.id, projectId, project?.root)) {
        projects.reload();
        setError("Project access could not be confirmed. Choose an available workspace and try again.");
        return;
      }
      posting = true;
      const response = await fetch("/api/board", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: title.trim(), familiarId: familiar.id, projectId }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok && response.status < 500) posting = false;
      const result = await response.json();
      if (!response.ok || !result.ok || !result.card?.id) throw new Error(result.error || "Couldn’t save the task.");
      onCreated(result.card.id, familiar);
    } catch (cause) {
      setUncertain(posting);
      setError(posting ? "The save could not be confirmed. Check Tasks before assigning again." : cause instanceof Error ? cause.message : "Couldn’t save the task.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }
  return <Modal open={!firstUse.open} title="Assign a task" initialFocusRef={titleInput} onClose={() => { if (!submitting.current) onClose(); }} dismissOnEscape={!busy} dismissOnBackdrop={!busy} cycleTabFocus>
    <form className="palette-assignment" onSubmit={event => { event.preventDefault(); void assign(); }}>
      <label htmlFor="palette-task-title">Task</label>
      <Input id="palette-task-title" value={title} onChange={event => setTitle(event.target.value)} placeholder="What needs to be done?" disabled={busy || uncertain} ref={titleInput} />
      {familiars.length > 0 && <>
        <label htmlFor="palette-task-familiar">Familiar</label>
        <StandardSelect id="palette-task-familiar" label="Assigned familiar" value={familiar?.id ?? ""} placeholder="Choose a familiar" disabled={busy || uncertain}
          onChange={id => { setChosen(id); setProjectChoice(null); setError(""); }}
          options={familiars.map(entry => ({ value: entry.id, label: entry.display_name, detail: entry.role, leading: <FamiliarIcon familiar={entry} /> }))} />
      </>}
      {ready && familiar && <>
        <label htmlFor="palette-task-project">Workspace</label>
        <StandardSelect id="palette-task-project" label="Task workspace" value={projectId} onChange={setProjectChoice} disabled={busy || uncertain || !projects.loadedSuccessfully}
          placeholder="Choose a project" options={projects.projects.map(project => ({ value: project.id, label: project.name }))} />
        {projects.error && <div role="alert">{projects.error} <Button size="sm" variant="ghost" onClick={projects.reload}>Retry</Button></div>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="palette-assignment-footer">
        <span>{ready ? "Saves to Tasks." : "Finish familiar setup to assign this task."}</span>
        {uncertain ? <Button onClick={onCheckTasks}>Check Tasks</Button> : ready
          ? <Button variant="primary" type="submit" disabled={busy || !valid} loading={busy}>Assign task</Button>
          : <Button variant="primary" type="button" onClick={firstUse.openGuide}>Set up familiar</Button>}
      </div>
    </form>
  </Modal>;
}
