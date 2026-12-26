"use client";

import { Button } from "@/components/ui/button";
import { FloatingNotice } from "@/components/ui/floating-notice";

const OFFERED_PROJECTS = 3;

/**
 * A message handed to a new chat waits for a project, because drafts belong to
 * one. This shows the words are safe and what brings them back (#7087).
 */
export function WaitingDraftNotice({
  text,
  familiarName,
  projects,
  problem,
  onPickProject,
  onAddProject,
}: {
  text: string;
  familiarName: string;
  projects: ReadonlyArray<{ id: string; name: string }>;
  /** Why no project can be offered, when the list itself didn't load. */
  problem: string | null;
  onPickProject: (projectId: string) => void;
  onAddProject: () => void;
}) {
  const offered = problem ? [] : projects.slice(0, OFFERED_PROJECTS);
  const detail = problem
    ?? (projects.length === 0
      ? `Add a project ${familiarName} can open, and it moves into the composer.`
      : projects.length > offered.length
        ? "Choose a project, here or under the composer, and it moves into the composer."
        : "Choose a project and it moves into the composer.");
  return (
    <FloatingNotice
      label="Message waiting for a project"
      title="Your message is ready."
      actions={
        <>
          {offered.map((project, index) => (
            <Button key={project.id} variant={index === 0 ? "primary" : "secondary"} size="sm" onClick={() => onPickProject(project.id)}>
              {`Use ${project.name}`}
            </Button>
          ))}
          {!problem && projects.length === 0 ? (
            <Button variant="primary" size="sm" onClick={onAddProject}>Add a project</Button>
          ) : null}
        </>
      }
    >
      <p>{detail}</p>
      <p className="floating-notice__quote">{text}</p>
    </FloatingNotice>
  );
}
