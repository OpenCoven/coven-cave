"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Card } from "@opencoven/ui/components/ui/card";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { resolveFamiliar } from "@/lib/familiar-resolve";
import { ChatView } from "@/components/chat-view";
import { Button } from "@/components/ui/button";
import { CollapsedInnerRail } from "@/components/ui/collapsed-inner-rail";
import { FocusViewButton } from "@/components/ui/focus-view-button";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/lib/icon";
import { Tabs } from "@/components/ui/tabs";
import { StandardSelect } from "@/components/ui/select";
import { useAnnouncer } from "@/components/ui/live-region";
import { deriveChatProjectGroups } from "@/lib/chat-projects";
import { useFocusTrap } from "@/lib/use-focus-trap";
import "@/styles/empty-workspace.css";
import { useFamiliarProjectPreferences } from "@/lib/use-familiar-project-preferences";
import { defaultFamiliarProject, type CaveProject } from "@/lib/cave-projects-types";
import { sessionRailTitle } from "@/lib/session-rail-title";
import type { SessionRow } from "@/lib/types";
import { useProjectFamiliars, type ProjectFamiliarsState } from "@/lib/use-project-familiars";
import "@/styles/chat-project-workspace.css";

type ChatProps = Pick<
  ComponentProps<typeof ChatView>,
  | "daemonRunning"
  | "activeFamiliarId"
  | "onSessionsChanged"
  | "onSessionsDeleted"
  | "onOpenTask"
  | "onOpenUrl"
  | "onOpenPreview"
  | "onOpenOnboarding"
  | "onSlashCommand"
>;
type Pane = { id: string; familiarId: string; sessionId: string | null };
const MAX_PROJECT_CHATS = 12;
const GRID_CAPACITY = 4;
const workspaceTab = "__familiar_workspaces__";
const layouts = [
  { value: "left", label: "One left, two right" },
  { value: "columns", label: "Three columns" },
  { value: "right", label: "Two left, one right" },
  { value: "above", label: "Two above, one below" },
  { value: "below", label: "One above, two below" },
] as const;
type Arrangement = (typeof layouts)[number]["value"];
type Room = { projectId: string; panes: Pane[]; arrangement?: Arrangement; focus: string };
type Layout = { rooms: Room[]; active: string };
const empty: Layout = { rooms: [], active: "" };

// Split older, mixed-familiar rooms by their actual workspace. Retain unresolved
// panes in storage so a delayed roster or temporarily absent mount loses no work.
function resolveWorkspaceRooms(layout: Layout, projects: CaveProject[], initial?: CaveProject): Layout {
  const legacy = layout.rooms.find(room => room.projectId === workspaceTab);
  if (!legacy && (layout.rooms.length || !initial)) return layout;
  const rooms = layout.rooms.filter(room => room !== legacy);
  const pending: Pane[] = [];
  let active = layout.active;
  for (const pane of legacy?.panes ?? []) {
    const project = defaultFamiliarProject(projects, pane.familiarId);
    if (!project) { pending.push(pane); continue; }
    const index = rooms.findIndex(room => room.projectId === project.id);
    const room = rooms[index] ?? { projectId: project.id, panes: [], focus: pane.id, arrangement: legacy?.arrangement };
    if (room.panes.length >= MAX_PROJECT_CHATS) { pending.push(pane); continue; }
    const focus = pane.id === legacy?.focus ? pane.id : room.focus;
    rooms[index < 0 ? rooms.length : index] = { ...room, panes: [...room.panes, pane], focus };
    if (layout.active === workspaceTab && pane.id === legacy?.focus) active = project.id;
  }
  if (!rooms.length && initial) rooms.push({ projectId: initial.id, panes: [], focus: "" });
  if (!rooms.some(room => room.projectId === active)) active = rooms[0]?.projectId ?? "";
  if (pending.length && legacy) rooms.push({ ...legacy, panes: pending });
  if (legacy && pending.length === legacy.panes.length && rooms.length === layout.rooms.length && active === layout.active && pending.length) return layout;
  return { rooms, active };
}

function readLayout(key: string): Layout {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as Layout | null;
    if (!saved || !Array.isArray(saved.rooms)) return empty;
    const seen = new Set<string>();
    const rooms = saved.rooms
      .filter((room) => {
        if (!room || typeof room.projectId !== "string" || seen.has(room.projectId) || !Array.isArray(room.panes))
          return false;
        seen.add(room.projectId);
        return true;
      })
      .map((room) => {
        const ids = new Set<string>();
        const panes = room.panes
          .filter((pane) => {
            if (
              !pane ||
              typeof pane.id !== "string" ||
              !pane.id ||
              ids.has(pane.id) ||
              typeof pane.familiarId !== "string" ||
              !(pane.sessionId === null || typeof pane.sessionId === "string")
            )
              return false;
            ids.add(pane.id);
            return true;
          })
          .slice(0, MAX_PROJECT_CHATS);
        return {
          ...room,
          arrangement: layouts.find((item) => item.value === room.arrangement)?.value,
          panes,
          focus: panes.some((p) => p.id === room.focus) ? room.focus : (panes[0]?.id ?? ""),
        };
      });
    return {
      rooms,
      active: rooms.some((r) => r.projectId === saved.active) ? saved.active : (rooms[0]?.projectId ?? ""),
    };
  } catch {
    return empty;
  }
}

type Props = ChatProps & {
  sectionHeader: ReactNode;
  projects: CaveProject[];
  sessions: SessionRow[];
  workspaceCrew: ProjectFamiliarsState;
  loadError: string | null;
  retry: () => void;
  storageKey: string;
  visible: boolean;
  onFocusedSessionChange: (sessionId: string | null) => void;
};

export function ChatProjectWorkspace({
  sectionHeader,
  projects,
  sessions,
  workspaceCrew,
  loadError,
  retry,
  storageKey,
  visible,
  onFocusedSessionChange,
  ...chat
}: Props) {
  const [layout, setLayout] = useState<Layout>(empty);
  const [ready, setReady] = useState(false);
  const [previews, setPreviews] = useState<Record<string, Record<string, string>>>({});
  const setPanePreview = useCallback((roomId: string, key: string, text: string) => {
    setPreviews(previous => {
      const room = previous[roomId];
      if ((room?.[key] ?? "") === text) return previous;
      return { ...previous, [roomId]: { ...room, [key]: text } };
    });
  }, []);
  const prefix = useId();
  const { announce } = useAnnouncer();
  useEffect(() => {
    setLayout(readLayout(storageKey));
    setReady(true);
  }, [storageKey]);
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      /* Keep the live layout in private browsing. */
    }
  }, [ready, storageKey, layout]);
  const actorId = chat.activeFamiliarId ?? workspaceCrew.familiars[0]?.id;
  const { defaultId } = useFamiliarProjectPreferences(actorId);
  const initial = defaultFamiliarProject(projects, actorId, defaultId);
  useEffect(() => {
    if (ready) setLayout(previous => resolveWorkspaceRooms(previous, projects, initial));
  }, [ready, projects, initial, layout.rooms]);
  const opened = layout.rooms.flatMap((room) => {
    const project = projects.find((p) => p.id === room.projectId);
    return project ? [{ room, project }] : [];
  });
  const current = opened.find((entry) => entry.room.projectId === layout.active) ?? opened[0];

  const [focusMode, setFocusMode] = useState<"grid" | "single" | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [compactRail, setCompactRail] = useState(false);
  const [railOverride, setRailOverride] = useState<boolean | null>(null);
  const railOpen = railOverride ?? !compactRail;
  const railHeading = useRef<HTMLButtonElement>(null);
  const railTrigger = useRef<HTMLButtonElement>(null);
  function toggleRail(open: boolean) {
    setRailOverride(open);
    requestAnimationFrame(() => (open ? railHeading : railTrigger).current?.focus({ preventScroll: true }));
  }
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const measure = () => setCompactRail(node.clientWidth < 1024);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const opener = useRef<HTMLElement | null>(null);
  const focusTrigger = useRef<HTMLButtonElement>(null);
  const expanded = visible && !!current && focusMode !== null;
  const projectId = current?.room.projectId;
  useFocusTrap(expanded, host, {
    focusFirst: false,
    returnFocusTo: opener,
    onEscape: () => setFocusMode(null),
  });
  useLayoutEffect(() => {
    if (expanded) focusTrigger.current?.focus({ preventScroll: true });
  }, [expanded]);
  useLayoutEffect(() => {
    if (!visible || !projectId) setFocusMode(null);
  }, [visible, projectId]);
  function expand(mode: "grid" | "single", trigger: HTMLElement) {
    if (!expanded) opener.current = trigger;
    setFocusMode(mode);
  }

  const focusedSession = current?.room.panes.find((p) => p.id === current.room.focus)?.sessionId ?? null;
  useEffect(() => {
    if (visible) onFocusedSessionChange(focusedSession);
  }, [visible, focusedSession, onFocusedSessionChange]);

  function openProject(id: string, paneId?: string) {
    if (compactRail) setRailOverride(false);
    setLayout((previous) => ({
      rooms: previous.rooms.some((r) => r.projectId === id)
        ? previous.rooms.map(room => room.projectId === id && paneId ? { ...room, focus: paneId } : room)
        : [...previous.rooms, { projectId: id, panes: [], focus: "" }],
      active: id,
    }));
  }
  function closeProject(id: string) {
    setPreviews(previous => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
    setLayout((previous) => {
      const index = previous.rooms.findIndex((r) => r.projectId === id);
      const rooms = previous.rooms.filter((r) => r.projectId !== id);
      return { rooms, active: previous.active === id ? (rooms[Math.min(index, rooms.length - 1)]?.projectId ?? "") : previous.active };
    });
    announce("Project group closed.");
  }
  return (
    <section className="chat-project-space" hidden={!visible} aria-label="CMUX">
      <div
        className="chat-project-space__frame"
        ref={host}
        role={expanded ? "dialog" : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? `${current?.project.name ?? "Project"} focused chats` : undefined}
        tabIndex={-1}
      >
        {!railOpen && (
          <CollapsedInnerRail
            ref={railTrigger}
            label="Projects"
            action="Open project rail"
            controls={prefix + "-projects"}
            onOpen={() => toggleRail(true)}
          />
        )}
        <aside className="chat-project-nav" aria-label="Projects and panes" hidden={!railOpen} id={prefix + "-projects"}>
          <Button variant="ghost" ref={railHeading} className="chat-project-nav__heading" aria-label="Collapse project rail"
            aria-expanded={railOpen} aria-controls={prefix + "-projects"} onClick={() => toggleRail(false)}>
            Projects <Icon name="ph:sidebar-simple" width={16} aria-hidden />
          </Button>
          <div className="chat-project-nav__groups">
            {opened.map(({ room, project }) => {
              const active = room.projectId === current?.room.projectId;
              const label = project.name;
              return <section key={room.projectId} aria-label={label} className="chat-project-nav__group">
                <div className="chat-project-nav__project">
                  <Button variant="ghost" leadingIcon="ph:folder" aria-current={active ? "true" : undefined}
                    aria-label={label} title={project?.root ?? label} onClick={() => openProject(room.projectId)}>
                    <span>{label}</span><small>{room.panes.length}</small>
                  </Button>
                  {project && <IconButton size="sm" icon="ph:x" aria-label={`Close ${label} group`} onClick={() => closeProject(room.projectId)} />}
                </div>
                {room.panes.length > 0 && <ul>
                  {room.panes.map((pane, index) => {
                    const session = sessions.find(s => s.id === pane.sessionId);
                    const name = workspaceCrew.familiars.find(f => f.id === pane.familiarId)?.display_name ?? session?.familiarId ?? pane.familiarId;
                    const title = session ? sessionRailTitle(session) : previews[room.projectId]?.[`split-view:${pane.id}`] || "New chat";
                    return <li key={pane.id}><Button variant="ghost" aria-current={active && room.focus === pane.id ? "true" : undefined}
                      onClick={() => openProject(room.projectId, pane.id)}>
                      <small>{index + 1}</small><span className="chat-project-nav__identity"><strong>{title}</strong><small>{name}</small></span>
                    </Button></li>;
                  })}
                </ul>}
              </section>;
            })}
          </div>
          <StandardSelect
            label="Open project"
            value=""
            title="Open project"
            className="chat-project-nav__open"
            showCaret={false}
            renderValue={() => <><Icon name="ph:folder-plus" width={16} aria-hidden /> Open project</>}
            disabled={!ready || !projects.length}
            options={projects.map((p) => ({ value: p.id, label: p.name, detail: p.root }))}
            onChange={openProject}
          />
        </aside>
        <div className="chat-project-space__main">
          {visible && !expanded && sectionHeader}
          {!current && (
            <div className="chat-project-space__empty">
              <h2>Open a project</h2>
              <p>Choose a project to start a chat pane.</p>
            </div>
          )}
          {loadError && (
            <div role="status">
              {loadError}{" "}
              <Button size="sm" onClick={retry}>
                Retry projects
              </Button>
            </div>
          )}
          {opened.map(({ room, project }) => (
            <ProjectRoom
              key={room.projectId}
              room={room}
              project={project}
              workspaceFocus={current?.room.projectId === room.projectId && (expanded || room.panes.length > 0) && (
                <FocusViewButton
                  expanded={expanded}
                  aria-label={expanded ? "Exit focus" : "Focus panes"}
                  title={expanded ? "Exit focus (Esc)" : "Focus panes"}
                  ref={focusTrigger}
                  onClick={(event) => expanded ? setFocusMode(null) : expand("grid", event.currentTarget)}
                />
              )}
              focusMode={expanded ? focusMode : null}
              expand={expand}
              tabPrefix={prefix}
              selected={current?.room.projectId === room.projectId}
              visible={visible}
              sessions={sessions}
              chat={chat}
              excerpts={previews[room.projectId] ?? {}}
              setPanePreview={setPanePreview}
              update={(change) =>
                setLayout((previous) => ({
                  ...previous,
                  rooms: previous.rooms.map((r) => (r.projectId === room.projectId ? change(r) : r)),
                }))
              }
            />
          ))}
        </div>
      </div>
    </section>
  );
}

// Restore large rooms on demand. Once visited, a pane stays mounted so its
// drafts, terminal ownership and in-flight reply survive navigation.
function PaneContent({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(visible);
  if (visible && !visited) setVisited(true);
  return visible || visited ? children : null;
}

function ProjectRoom({
  room,
  project,
  workspaceFocus,
  focusMode,
  expand,
  selected,
  visible,
  tabPrefix,
  sessions,
  chat,
  update,
  excerpts,
  setPanePreview,
}: {
  room: Room;
  project: CaveProject;
  workspaceFocus: ReactNode;
  focusMode: "grid" | "single" | null;
  expand: (mode: "grid" | "single", trigger: HTMLElement) => void;
  selected: boolean;
  visible: boolean;
  tabPrefix: string;
  sessions: SessionRow[];
  chat: ChatProps;
  excerpts: Record<string, string>;
  setPanePreview: (roomId: string, key: string, text: string) => void;
  update: (change: (room: Room) => Room) => void;
}) {
  const crew = useProjectFamiliars({ projectId: project.id });
  const { announce } = useAnnouncer();
  const group = deriveChatProjectGroups(sessions, [project]).find(g => g.projectId === project.id && !g.runtimeHost);
  const projectSessions = (group?.sessions ?? []).filter(s => !s.archived_at && crew.familiars.some(f => f.id === s.familiarId));
  const panePrefix = useId();
  const updatePreview = useCallback((key: string, text: string) => {
    setPanePreview(room.projectId, key, text);
  }, [room.projectId, setPanePreview]);
  const [voice, setVoice] = useState<{ paneId: string; sessionId: string; nonce: number } | null>(null);
  const expanded = visible && selected && focusMode !== null;
  const host = useRef<HTMLDivElement>(null);
  const overGrid = room.panes.length > GRID_CAPACITY;
  const single = overGrid || (expanded && focusMode === "single");
  const full = room.panes.length >= MAX_PROJECT_CHATS;
  const arrangement =
    room.panes.length === 2
      ? room.arrangement === "right" || room.arrangement === "left"
        ? room.arrangement
        : "columns"
      : (room.arrangement ?? "left");
  function movePane(id: string, targetId: string) {
    if (id === targetId) return;
    update((r) => {
      const index = r.panes.findIndex((p) => p.id === id);
      const target = r.panes.findIndex((p) => p.id === targetId);
      if (index < 0 || target < 0) return r;
      const panes = [...r.panes];
      panes.splice(target, 0, ...panes.splice(index, 1));
      return { ...r, panes, focus: id };
    });
    announce("Pane moved.");
  }
  function add(value: string) {
    const existing = value.startsWith("session:") ? projectSessions.find((s) => s.id === value.slice(8)) : null;
    const familiar = crew.familiars.find(
      (f) => f.id === (existing?.familiarId ?? (value.startsWith("new:") ? value.slice(4) : null)),
    );
    if (!familiar) return;
    const pane: Pane = { id: crypto.randomUUID(), familiarId: familiar.id, sessionId: existing?.id ?? null };
    update((r) => {
      const already = pane.sessionId && r.panes.find((p) => p.sessionId === pane.sessionId);
      if (already) return { ...r, focus: already.id };
      return r.panes.length >= MAX_PROJECT_CHATS ? r : { ...r, panes: [...r.panes, pane], focus: pane.id };
    });
    if (room.panes.length === GRID_CAPACITY && !(existing && room.panes.some(p => p.sessionId === existing.id)) && host.current) expand("single", document.activeElement instanceof HTMLElement ? document.activeElement : host.current);
    announce(`Chat with ${familiar.display_name} opened.`);
    return pane.id;
  }
  const keyboardPane = useRef<string | null>(null);
  const handleAddShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      !event.metaKey ||
      !event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.key.toLowerCase() !== "d" ||
      event.defaultPrevented ||
      event.isComposing ||
      !host.current?.getClientRects().length
    )
      return;
    const overlay = Array.from(
      document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="menu"], [role="listbox"]'),
    ).some((el) => el !== host.current?.closest('[aria-modal="true"]') && el.getClientRects().length > 0);
    if (overlay) return;
    event.preventDefault();
    if (event.repeat) return;
    if (full) {
      if (focusMode !== "single" && host.current) {
        expand("single", event.target instanceof HTMLElement ? event.target : host.current);
      }
      announce("All 12 panes are open. Choose a pane to continue.");
      return;
    }
    const current = room.panes.find((p) => p.id === room.focus)?.familiarId;
    const actor =
      [current, chat.activeFamiliarId].map((id) => crew.familiars.find((f) => f.id === id)).find(Boolean) ??
      crew.familiars[0];
    if (!actor) {
      announce("Choose an available familiar to open a pane.");
      return;
    }
    keyboardPane.current = add(`new:${actor.id}`) ?? null;
  });
  useEffect(() => {
    if (!visible || !selected) return;
    const keydown = (event: KeyboardEvent) => handleAddShortcut(event);
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [visible, selected]);
  useLayoutEffect(() => {
    if (keyboardPane.current !== room.focus) return;
    keyboardPane.current = null;
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`${panePrefix}-panel-${room.focus}`)
        ?.querySelector<HTMLTextAreaElement>("textarea.cave-composer-input")
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [panePrefix, room.focus]);
  function close(id: string) {
    updatePreview(`split-view:${id}`, "");
    update((r) => {
      const index = r.panes.findIndex((p) => p.id === id);
      const panes = r.panes.filter((p) => p.id !== id);
      return {
        ...r,
        panes,
        focus: r.focus === id ? (panes[Math.min(index, panes.length - 1)]?.id ?? "") : r.focus,
      };
    });
    announce("Chat pane closed.");
  }
  function focus(id: string) {
    if (room.focus !== id) update((r) => ({ ...r, focus: id }));
  }
  function adopt(id: string, expected: string | null, next: string | null) {
    update((r) => ({
      ...r,
      panes: r.panes.map((p) => (p.id === id && p.sessionId === expected ? { ...p, sessionId: next } : p)),
    }));
    chat.onSessionsChanged?.();
  }
  const paneName = (pane: Pane) =>
    crew.familiars.find((f) => f.id === pane.familiarId)?.display_name ?? pane.familiarId;
  const controls = (
    <div className="chat-project-room__bar" role="group" aria-label="CMUX controls">
      <span
        className="chat-project-room__count"
        title={`${room.panes.length} of ${MAX_PROJECT_CHATS} chat panes open`}
        aria-label={`${room.panes.length} of ${MAX_PROJECT_CHATS} panes open`}
      >
        <span>{room.panes.length}</span><small> {room.panes.length === 1 ? "pane" : "panes"}</small>
      </span>

      {room.panes.length >= 2 && room.panes.length < GRID_CAPACITY && !single && (
        <StandardSelect
          label="Pane layout"
          title="Change pane layout"
          className="chat-project-tool chat-project-tool--layout"
          showCaret={false}
          renderValue={() => <Icon name="ph:columns" width={16} aria-hidden />}
          value={arrangement}
          options={
            room.panes.length === 2
              ? [
                  { value: "columns", label: "Equal columns" },
                  { value: "right", label: "Wide left" },
                  { value: "left", label: "Wide right" },
                ]
              : [...layouts]
          }
          onChange={(arrangement: Arrangement) => update((r) => ({ ...r, arrangement }))}
        />
      )}
      {!full && <StandardSelect
        label="Add chat pane"
        value=""
        title="Add chat pane (⌘⇧D)"
        aria-keyshortcuts="Meta+Shift+D"
        className="chat-project-tool chat-project-tool--add"
        showCaret={!room.panes.length}
        renderValue={() => (
          <>
            <Icon name="ph:plus-bold" width={14} aria-hidden />
            <span>Add pane</span>
          </>
        )}
        disabled={!crew.familiars.length}
        options={[
          {
            label: "New chat with",
            options: crew.familiars.map((f) => ({ value: `new:${f.id}`, label: f.display_name })),
          },
          ...(projectSessions.length
            ? [
                {
                  label: "Resume conversation",
                  options: projectSessions.map((s) => ({
                    value: `session:${s.id}`,
                    label: sessionRailTitle(s),
                    detail: crew.familiars.find((f) => f.id === s.familiarId)?.display_name,
                  })),
                },
              ]
            : []),
        ]}
        onChange={add}
      />}
    </div>
  );
  return (
    <div
      className={room.panes.length ? "chat-project-room" : "chat-project-room workspace-empty-field"}
      ref={host}
      role="region"
      data-focus-mode={single ? "single" : expanded ? focusMode : undefined}
      tabIndex={-1}
      id={`${tabPrefix}-panel-${room.projectId}`}
      aria-label={`${project.name} panes`}
      hidden={!selected}
    >
      {crew.error && (
        <div role="status">
          {crew.error}{" "}
          <Button size="sm" onClick={crew.reload}>
            Retry
          </Button>
        </div>
      )}
      {!room.panes.length && (
        <>
          {workspaceFocus && (
            <div className="chat-project-room__navigation">
              {workspaceFocus}
            </div>
          )}
          <div className="chat-project-start">
            <Card className="chat-project-start__card">
              <Icon className="chat-project-start__symbol" name="ph:chats-circle" width={24} aria-hidden />
              <h2>{crew.loading ? "Loading familiars…" : "Start a conversation"}</h2>
              {crew.familiars.length > 0 ? (
                <p>{projectSessions.length ? "Choose a familiar or resume a chat" : "Choose a familiar to chat with"} in {project.name}.</p>
              ) : crew.loadedSuccessfully && (
                <p>Give a familiar access to this project to start chatting.</p>
              )}
              {controls}
            </Card>
          </div>
        </>
      )}
      <div className="chat-project-room__stage" hidden={!room.panes.length}>
        <div className="chat-project-grid" data-count={room.panes.length} data-arrangement={arrangement}>
          {room.panes.map((pane, i) => {
            const familiar = crew.familiars.find((f) => f.id === pane.familiarId);
            const session = sessions.find((s) => s.id === pane.sessionId);
            const title = session ? sessionRailTitle(session) : "New chat";
            const name = paneName(pane);
            return (
              <section
                key={pane.id}
                id={`${panePrefix}-panel-${pane.id}`}
                className="chat-project-pane"
                data-focused={pane.id === room.focus}
                data-draft={!pane.sessionId}
                aria-label={`Pane ${i + 1}, ${name}`}
                onDragOver={(event) => {
                  if (!expanded && event.dataTransfer.types.includes("application/x-cave-pane"))
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  if (!expanded && event.dataTransfer.types.includes("application/x-cave-pane")) {
                    event.preventDefault();
                    movePane(event.dataTransfer.getData("application/x-cave-pane"), pane.id);
                  }
                }}
                onPointerDownCapture={() => focus(pane.id)}
                onFocusCapture={() => focus(pane.id)}
              >
                <header>
                  {!expanded && !single && room.panes.length > 1 && (
                    <span
                      className="chat-project-pane__move"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("application/x-cave-pane", pane.id);
                      }}
                    >
                      <StandardSelect
                        label={`Move pane ${i + 1}`}
                        title="Drag or choose a position"
                        value={pane.id}
                        showCaret={false}
                        renderValue={() => <Icon name="ph:dots-six-vertical" width={16} />}
                        options={room.panes.map((p, n) => ({
                          value: p.id,
                          label: `Position ${n + 1} · ${paneName(p)}`,
                        }))}
                        onChange={(id) => movePane(pane.id, id)}
                      />
                    </span>
                  )}
                  {familiar && <FamiliarAvatar familiar={resolveFamiliar(familiar, { archived: false })} size="md" />}
                  <div className="chat-project-pane__identity">
                    <span>{!session && name}<span className="chat-project-pane__ordinal">Pane {i + 1}</span></span>
                    <h2 title={title}>{session ? name : title}</h2>
                  </div>
                  {pane.id === room.focus && workspaceFocus}
                  <IconButton
                    hidden={expanded && !overGrid}
                    icon="ph:x"
                    aria-label={`Close pane ${i + 1}`}
                    onClick={() => close(pane.id)}
                  />
                </header>
                <PaneContent visible={visible && selected && (!single || pane.id === room.focus)}>
                {familiar && (!session || session.familiarId === familiar.id) ? (
                  <ChatView
                    {...chat}
                    projectsRetryPassive
                    paneFocused={visible && selected && room.focus === pane.id}
                    composerDraftKey={`split-view:${pane.id}`}
                    onPanePreview={updatePreview}
                    familiar={familiar}
                    familiars={crew.familiars}
                    projectRoot={project?.root}
                    sessionId={pane.sessionId}
                    session={session}
                    sessions={projectSessions}
                    onVoiceSessionCreated={(sid) => {
                      setVoice({ paneId: pane.id, sessionId: sid, nonce: Date.now() });
                      adopt(pane.id, null, sid);
                    }}
                    openVoiceSessionId={voice?.paneId === pane.id ? voice.sessionId : undefined}
                    openVoiceNonce={voice?.paneId === pane.id ? voice.nonce : undefined}
                    onVoiceSessionDiscarded={(sid) => adopt(pane.id, sid, null)}
                    onSessionStarted={(request) => adopt(pane.id, request.expectedSessionId, request.newSessionId)}
                    onSessionRemoved={(sid) => adopt(pane.id, sid, null)}
                    onBack={() => close(pane.id)}
                  />
                ) : (
                  <p className="chat-project-pane__notice">
                    {crew.loading ? "Loading familiar…" : "This familiar is unavailable for this project."}
                  </p>
                )}
                </PaneContent>
              </section>
            );
          })}
        </div>
        {room.panes.length > 0 && (
          <aside className="chat-project-thumbnails" aria-label="Pane navigator">
            {controls}
            <Tabs
              ariaLabel="Chat pane previews"
              orientation="vertical"
              activateOnFocus
              idPrefix={panePrefix}
              bordered={false}
              value={room.focus}
              onChange={focus}
              items={room.panes.map((pane, i) => {
                const name = paneName(pane);
                const session = sessions.find((s) => s.id === pane.sessionId);
                const title =
                  excerpts[`split-view:${pane.id}`] || (session ? sessionRailTitle(session) : "New chat");
                return {
                  id: pane.id,
                  title: `Pane ${i + 1} · ${name} · ${title}`,
                  label: (
                    <span className="chat-project-thumbnail">
                      <span className="chat-project-thumbnail__index">
                        <span>{i + 1}</span>
                      </span>
                      <span className="chat-project-thumbnail__text"><strong>{title}</strong><small>{name}</small></span>
                    </span>
                  ),
                };
              })}
            />
            {room.panes.length > 1 && !overGrid && (
              <Button size="sm" variant="ghost" className="chat-project-room__view" leadingIcon={single ? "ph:squares-four" : "ph:arrows-out"}
                aria-label={single ? "Show all panes" : `Expand pane ${room.panes.findIndex(p => p.id === room.focus) + 1}`}
                title={single ? "Show all panes" : "Isolate selected pane"}
                onClick={event => expand(single ? "grid" : "single", event.currentTarget)}>
                <span>{single ? "Show grid" : "Isolate pane"}</span>
              </Button>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
