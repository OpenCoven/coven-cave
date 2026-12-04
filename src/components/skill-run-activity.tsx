"use client";

import "@/styles/skill-run-activity.css";
import { Badge } from "@opencoven/ui/components/ui/badge";
import { Button } from "@opencoven/ui/components/ui/button";
import { Disclosure } from "@opencoven/ui/components/ui/disclosure";
import { ListRow } from "@opencoven/ui/components/ui/list-row";
import { StatusIndicator } from "@opencoven/ui/components/status-indicator";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Icon } from "@/lib/icon";
import type { SkillStage, SkillStageUpdate } from "@/lib/skill-blocks";

const stageLabels = {
  loaded: "Loaded",
  running: "Running",
  done: "Completed",
  error: "Failed",
} satisfies Record<SkillStage, string>;

const indicatorStatus = {
  loaded: "pending",
  running: "active",
  done: "complete",
} as const;

function SkillStatus({ stage }: { stage: SkillStage }) {
  return stage === "error" ? (
    <Badge variant="destructive">{stageLabels[stage]}</Badge>
  ) : (
    <StatusIndicator status={indicatorStatus[stage]} label={stageLabels[stage]} />
  );
}

function SkillOutcome({ name, note }: Pick<SkillStageUpdate, "name" | "note">) {
  if (!note) return <p className="cave-skill-run__note">No execution detail reported.</p>;
  if (note.length <= 240 && !note.includes("\n")) {
    return <p className="cave-skill-run__note">{note}</p>;
  }
  return (
    <Disclosure
      summary="Execution detail"
      className="cave-skill-run__disclosure border-0 bg-transparent"
      summaryClassName="px-0"
      bodyClassName="px-0"
      aria-label={`Execution detail for ${name}`}
    >
      <p className="cave-skill-run__note">{note}</p>
    </Disclosure>
  );
}

function skillCounts(skills: SkillStageUpdate[]): string {
  const counts = { loaded: 0, running: 0, done: 0, error: 0 };
  for (const skill of skills) counts[skill.stage]++;
  return (["done", "running", "error", "loaded"] as const)
    .filter((stage) => counts[stage] > 0)
    .map((stage) => `${counts[stage]} ${stageLabels[stage].toLowerCase()}`)
    .join(" · ");
}

function useSkillAnnouncement(skills: SkillStageUpdate[], live: boolean) {
  const previousSkills = useRef<Map<string, SkillStageUpdate> | null>(null);
  const liveRegion = useRef<HTMLSpanElement>(null);
  const frame = useRef(0);

  useEffect(() => () => {
    if (frame.current) cancelAnimationFrame(frame.current);
  }, []);

  useEffect(() => {
    const previous = previousSkills.current;
    previousSkills.current = new Map(skills.map((skill) => [skill.name, skill]));
    if (!previous && !live) return;
    const changed = skills.filter(({ name, stage, note }) => {
      const previousSkill = previous?.get(name);
      if (stage === "done" && !previousSkill) return false;
      return previousSkill?.stage !== stage || previousSkill.note !== note;
    });
    if (!changed.length || !liveRegion.current) return;

    const message = changed.map(({ name, stage, note }) => {
      const outcome = stage !== "done" && note && note.length <= 240 && !note.includes("\n") ? ` ${note}` : "";
      return `${name}. ${stageLabels[stage]}.${outcome}`;
    }).join(" ");

    // Give the empty region a paint before its first update so assistive
    // technology can register it when the first skill marker arrives.
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => {
        if (liveRegion.current) liveRegion.current.textContent = message;
      });
    });
  }, [live, skills]);

  return liveRegion;
}

export function SkillRunSummary({
  skills,
  live = false,
  onRetryResponse,
}: {
  skills: SkillStageUpdate[];
  live?: boolean;
  onRetryResponse?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const liveRegionRef = useSkillAnnouncement(skills, live);
  const activeSkills = skills.filter(({ stage }) => stage !== "done");
  const firstFailed = activeSkills.find(({ stage }) => stage === "error");
  const liveRegion = (
    <span ref={liveRegionRef} className="sr-only" role="status" aria-live="polite" aria-atomic="true" />
  );
  if (!skills.length) return null;

  return (
    <div className="cave-skill-run">
      {!open ? liveRegion : null}
      {activeSkills.length > 0 ? (
        <ul className="cave-skill-run__list cave-skill-run__list--inline" aria-label="Skills needing attention">
          {activeSkills.map((skill) => (
            <ListRow key={skill.name} className="cave-skill-run__row" data-skill-stage={skill.stage}>
              <div className="cave-skill-run__heading">
                <span className="cave-skill-run__name">{skill.name}</span>
                <SkillStatus stage={skill.stage} />
              </div>
              {skill.note ? <SkillOutcome name={skill.name} note={skill.note} /> : null}
              {onRetryResponse && skill === firstFailed ? (
                <Button density="compact" variant="outline" onClick={onRetryResponse}>Retry response</Button>
              ) : null}
            </ListRow>
          ))}
        </ul>
      ) : null}
      <Button
        ref={triggerRef}
        type="button"
        density="compact"
        variant="ghost"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="ph:sparkle" width={14} aria-hidden />
        Run activity
      </Button>
      <Modal open={open} title="Run skills" onClose={() => setOpen(false)} returnFocusTo={triggerRef} cycleTabFocus>
        {liveRegion}
        {skills.length > 1 ? <p className="cave-skill-run__counts">{skillCounts(skills)}</p> : null}
        <ul className="cave-skill-run__list" aria-label="Run skill details">
          {skills.map((skill) => (
            <ListRow key={skill.name} className="cave-skill-run__row" data-skill-stage={skill.stage}>
              <div className="cave-skill-run__heading">
                <strong className="cave-skill-run__name">{skill.name}</strong>
                <SkillStatus stage={skill.stage} />
              </div>
              <SkillOutcome name={skill.name} note={skill.note} />
            </ListRow>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
