"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ProjectAvatar } from "@/components/project-avatar";
import { Button } from "@/components/ui/button";
import { Popover, usePopoverInitialFocus } from "@/components/ui/popover";
import { Icon } from "@/lib/icon";
import { compareProjectsAlphabetically, type CaveProject } from "@/lib/cave-projects-types";

export function OpenProjectPicker({ projects, openIds, currentId, disabled, onPick }: {
  projects: CaveProject[];
  openIds: string[];
  currentId?: string;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  usePopoverInitialFocus(open, ".open-project-picker");
  const groups = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/);
    const opened = new Set(openIds);
    const result = { Open: [] as CaveProject[], "Familiar workspaces": [] as CaveProject[], Projects: [] as CaveProject[] };
    for (const project of [...projects].sort(compareProjectsAlphabetically)) {
      const searchable = [project.name, project.root, project.repoUrl].join(" ").toLowerCase();
      if (!terms.every(term => searchable.includes(term))) continue;
      const group = opened.has(project.id) ? "Open" : project.workspaceFamiliarIds?.length ? "Familiar workspaces" : "Projects";
      result[group].push(project);
    }
    return Object.entries(result).filter(([, rows]) => rows.length);
  }, [projects, openIds, query]);
  const rows = groups.flatMap(([, entries]) => entries);
  const active = rows.find(project => project.id === activeId) ?? rows[0];
  const optionId = (id: string) => listId + "-" + id;
  useEffect(() => {
    if (open && active) document.getElementById(listId + "-" + active.id)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);
  function pick(project: CaveProject) {
    setOpen(false);
    onPick(project.id);
  }
  return <>
    <Button ref={trigger} variant="ghost" className="chat-project-nav__open" leadingIcon="ph:folder-plus"
      disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setQuery(""); setActiveId(currentId ?? ""); setOpen(!open); }}>Open project</Button>
    <Popover open={open} onOpenChange={setOpen} anchorRef={trigger} placement="top-start" minWidth={340}
      scrollStrategy="content" ariaLabel="Open project" className="open-project-picker">
      <div className="open-project-picker__search">
        <Icon name="ph:magnifying-glass" width={16} aria-hidden />
        <input role="combobox" aria-label="Find a project" placeholder="Find a project by name or path…"
          aria-controls={listId} aria-expanded={open} aria-autocomplete="list"
          aria-activedescendant={active ? optionId(active.id) : undefined} value={query}
          onChange={event => { setQuery(event.target.value); setActiveId(""); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !active) return;
            if (event.key === "Enter") { event.preventDefault(); pick(active); return; }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const index = rows.indexOf(active) + (event.key === "ArrowDown" ? 1 : -1);
            setActiveId(rows[(index + rows.length) % rows.length].id);
          }} />
      </div>
      <div id={listId} role="listbox" aria-label="Projects" className="open-project-picker__list">
        {groups.map(([label, entries]) => <div role="group" aria-label={label} key={label}>
          <div aria-hidden="true" className="open-project-picker__group">{label}<span>{entries.length}</span></div>
          {entries.map(project => <div role="option" key={project.id} id={optionId(project.id)}
            aria-selected={project.id === active?.id} aria-current={currentId === project.id ? "true" : undefined}
            className="open-project-picker__row" title={project.root} onMouseDown={event => event.preventDefault()} onClick={() => pick(project)}>
            <ProjectAvatar name={project.name} root={project.root} color={project.color} size="lg" />
            <span className="open-project-picker__identity"><strong>{project.name}</strong><small>{project.root.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "~")}</small></span>
            {currentId === project.id && <Icon name="ph:check" width={16} aria-label="Current project" />}
          </div>)}
        </div>)}
      </div>
      {!rows.length && <p role="status" className="open-project-picker__empty">No projects match your search.</p>}
    </Popover>
  </>;
}
