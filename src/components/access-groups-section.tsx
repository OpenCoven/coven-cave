"use client";

import "@/styles/access-groups.css";

import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { useOptionalConfirm } from "@/components/ui/confirm-dialog";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem } from "@/components/ui/popover";
import { SkeletonRows } from "@/components/ui/skeleton";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import {
  accessLevelMeta,
  accessRollupLabel,
  isSupreme,
  rollupAccessLevels,
  type ConsoleAccessGroup,
  type ConsoleProject,
} from "@/lib/permissions-console";
import type { ProjectAccessLevel } from "@/lib/project-access-levels";
import { publishProjectAccessChanged } from "@/lib/project-access-events";
import { PRIVATE_STATE_WRITE_NOTE, privateStateProjectIdsFrom, privateStateRefusal } from "@/lib/private-state-access";

const FACES_SHOWN = 5;

/**
 * Settings → Familiars → Access groups — manage named groups of familiars that
 * share a base set of project grants (each at read or write level).
 *
 * Groups are the role-shaped layer of the project-permissions protocol:
 * membership is by explicit familiar id (never the editable `role` display
 * label), and a member's effective access to a project is the most permissive
 * of its direct grant and every group grant it inherits (union-max — enforced
 * server-side by the same resolver the Familiar Studio Projects tab renders
 * with). Mutations go to /api/access-groups, which rejects relayed approvals:
 * only the human, acting directly, can move a group's reach.
 */
export function AccessGroupsSection({ familiars }: { familiars: ResolvedFamiliar[] }) {
  const [groups, setGroups] = useState<ConsoleAccessGroup[]>([]);
  const [projects, setProjects] = useState<ConsoleProject[]>([]);
  const [supremeFamiliarId, setSupremeFamiliarId] = useState<string | null>(null);
  // Projects whose folder holds Cave's private state: never Write (#6451).
  const [writeBlocked, setWriteBlocked] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  // Group ids with a mutation mid-flight, so rows can't be double-submitted.
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const confirm = useOptionalConfirm();
  const newNameId = useId();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const readResponse = async (response: Response) => {
        if (!response.ok) throw new Error("Access groups request failed");
        return response.json();
      };
      const [groupRes, projRes, grantRes] = await Promise.all([
        fetch("/api/access-groups", { cache: "no-store" }).then(readResponse),
        fetch("/api/projects", { cache: "no-store" }).then(readResponse),
        fetch("/api/project-grants", { cache: "no-store" }).then(readResponse),
      ]);
      if (groupRes?.ok !== true || !Array.isArray(groupRes.accessGroups)
        || projRes?.ok !== true || !Array.isArray(projRes.projects)
        || grantRes?.ok !== true) {
        throw new Error("Access groups response is invalid");
      }
      setGroups(groupRes.accessGroups);
      setProjects(projRes.projects);
      setSupremeFamiliarId(
        typeof grantRes?.supremeFamiliarId === "string" ? grantRes.supremeFamiliarId : null,
      );
      setWriteBlocked(privateStateProjectIdsFrom(grantRes));
      setError(null);
    } catch {
      setError("Couldn’t load access groups. Is the desktop reachable?");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const withBusy = useCallback(
    async (
      groupId: string,
      affectedProjectIds: readonly string[],
      run: () => Promise<Response>,
    ) => {
      setBusy((prev) => new Set(prev).add(groupId));
      try {
        const res = await run();
        if (!res.ok) {
          // The server says why it refused a Write grant; keep its words.
          const refusal = await privateStateRefusal(res);
          if (refusal) {
            setError(refusal);
            return;
          }
          throw new Error(String(res.status));
        }
        setError(null);
        for (const projectId of new Set(affectedProjectIds)) {
          publishProjectAccessChanged(projectId);
        }
        await load();
      } catch {
        setError("Couldn’t update that access group.");
      } finally {
        setBusy((prev) => {
          const copy = new Set(prev);
          copy.delete(groupId);
          return copy;
        });
      }
    },
    [load],
  );

  const createGroup = useCallback(async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/access-groups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const json = await res.json().catch(() => null);
      setNewName("");
      setError(null);
      await load();
      if (typeof json?.group?.id === "string") setExpanded(json.group.id);
    } catch {
      setError("Couldn’t create that access group.");
    } finally {
      setCreating(false);
    }
  }, [newName, creating, load]);

  const toggleMember = useCallback(
    (group: ConsoleAccessGroup, familiarId: string) => {
      const isMember = group.memberFamiliarIds.includes(familiarId);
      const memberFamiliarIds = isMember
        ? group.memberFamiliarIds.filter((id) => id !== familiarId)
        : [...group.memberFamiliarIds, familiarId];
      void withBusy(group.id, group.projectGrants.map((grant) => grant.projectId), () =>
        fetch(`/api/access-groups/${group.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ memberFamiliarIds }),
        }),
      );
    },
    [withBusy],
  );

  // Off → Read → Write → Off, one click per step. A folder holding Cave's
  // private state skips Write: Off → Read → Off.
  const cycleProjectGrant = useCallback(
    (group: ConsoleAccessGroup, projectId: string) => {
      const current = group.projectGrants.find((grant) => grant.projectId === projectId);
      const currentLevel: ProjectAccessLevel | null = current
        ? current.access === "read"
          ? "read"
          : "write"
        : null;
      const nextLevel: ProjectAccessLevel | null =
        currentLevel === null ? "read" : currentLevel === "read" && !writeBlocked.has(projectId) ? "write" : null;
      const projectGrants = group.projectGrants
        .filter((grant) => grant.projectId !== projectId)
        .map((grant) => ({ projectId: grant.projectId, access: grant.access ?? "write" }));
      if (nextLevel) projectGrants.push({ projectId, access: nextLevel });
      void withBusy(group.id, [projectId], () =>
        fetch(`/api/access-groups/${group.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectGrants }),
        }),
      );
    },
    [withBusy, writeBlocked],
  );

  const deleteGroup = useCallback(
    (group: ConsoleAccessGroup) => {
      void withBusy(group.id, group.projectGrants.map((grant) => grant.projectId), () =>
        fetch(`/api/access-groups/${group.id}`, { method: "DELETE" }),
      );
    },
    [withBusy],
  );

  // Deleting a group takes its base projects away from every member at once,
  // so it names the group and that consequence first. Without a provider
  // (tests, controlled renders) there is nobody to ask, so it runs.
  const requestDelete = useCallback(
    async (group: ConsoleAccessGroup) => {
      if (confirm) {
        const members = group.memberFamiliarIds.length;
        const confirmed = await confirm({
          title: `Delete the ${group.name} group?`,
          body: (
            <>
              {members === 1 ? "Its member loses" : `Its ${members} members lose`} the base
              projects they inherit from it. Their own grants stay as they are.
            </>
          ),
          confirmLabel: "Delete group",
          danger: true,
        });
        if (!confirmed) return;
      }
      deleteGroup(group);
    },
    [confirm, deleteGroup],
  );

  // Supreme is all-access already; listing it as a pickable member would only
  // suggest its reach is governed here.
  const memberCandidates = useMemo(
    () => familiars.filter((familiar) => !isSupreme(familiar.id, supremeFamiliarId)),
    [familiars, supremeFamiliarId],
  );
  const familiarName = useCallback(
    (id: string) => familiars.find((familiar) => familiar.id === id)?.display_name ?? id,
    [familiars],
  );

  if (loading) {
    return (
      <div className="access-groups__skeleton" role="status" aria-busy="true">
        <SkeletonRows count={3} />
      </div>
    );
  }

  return (
    <div className="access-groups">
      {error && (
        <ErrorState
          compact
          headline={error}
          actions={(
            <Button size="xs" leadingIcon="ph:arrows-clockwise" onClick={() => { void load(); }}>
              Retry
            </Button>
          )}
        />
      )}

      {/* The page heading above already says what a group is for. */}
      <section className="access-groups__list" aria-label="Access groups">
        {!error && groups.length === 0 && (
          <EmptyState
            compact
            icon="ph:users-three"
            headline="No access groups yet."
            subtitle="Create one to grant a base set of projects to several familiars at once — e.g. “Researchers” with read access to your docs."
          />
        )}

        {groups.map((group) => {
          const open = expanded === group.id;
          const groupBusy = busy.has(group.id);
          // The group's own base-project grants, rolled up into read vs write
          // (legacy level-less grants mean write). Shown in the header so a
          // collapsed group still answers "read-only or mixed?" at a glance.
          const grantRollup = rollupAccessLevels(
            group.projectGrants.map((grant) => (grant.access === "read" ? "read" : "write")),
          );
          const orphanMembers = group.memberFamiliarIds.filter(
            (id) => !familiars.some((familiar) => familiar.id === id),
          );
          return (
            <div key={group.id} className="access-groups__card">
              <div className="access-groups__head">
                <button data-disclosure-trigger="verb"
                  type="button"
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? null : group.id)}
                  className="focus-ring-inset access-groups__toggle"
                >
                  <span className="access-groups__mark">
                    <Icon name="ph:users-three" width={16} height={16} aria-hidden />
                  </span>
                  <span className="access-groups__text">
                    <span className="access-groups__name">{group.name}</span>
                    <span className="access-groups__summary">
                      {group.memberFamiliarIds.length === 1
                        ? "1 member"
                        : `${group.memberFamiliarIds.length} members`}
                      {" · "}
                      {group.projectGrants.length === 1
                        ? "1 project"
                        : `${group.projectGrants.length} projects`}
                      {group.projectGrants.length > 0
                        ? ` · ${accessRollupLabel(grantRollup)}`
                        : ""}
                    </span>
                  </span>
                  {/* Who is in it, by face. The count beside it is the text. */}
                  <span className="access-groups__faces" aria-hidden>
                    {familiars.filter((familiar) => group.memberFamiliarIds.includes(familiar.id)).slice(0, FACES_SHOWN).map((familiar) => (
                      <span key={familiar.id}><FamiliarAvatar familiar={familiar} size="md" /></span>
                    ))}
                  </span>
                </button>
                <div className="access-groups__menu">
                  <OverflowMenu
                    ariaLabel={`Options for the ${group.name} access group`}
                    size="xs"
                    disabled={groupBusy}
                  >
                    <PopoverItem icon="ph:trash" danger onSelect={() => { void requestDelete(group); }}>
                      Delete group
                    </PopoverItem>
                  </OverflowMenu>
                </div>
              </div>

              {open && (
                <div data-disclosure-content="" className="access-groups__well">
                  {/* Members */}
                  <div>
                    <p className="access-groups__eyebrow">Members</p>
                    {memberCandidates.length === 0 ? (
                      <p className="access-groups__note">No familiars to add.</p>
                    ) : (
                      <div className="access-groups__chips">
                        {memberCandidates.map((familiar) => {
                          const member = group.memberFamiliarIds.includes(familiar.id);
                          return (
                            <button
                              key={familiar.id}
                              type="button"
                              role="checkbox"
                              aria-checked={member}
                              disabled={groupBusy}
                              onClick={() => toggleMember(group, familiar.id)}
                              className="focus-ring access-groups__chip"
                            >
                              <FamiliarAvatar familiar={familiar} size="sm" />
                              {familiar.display_name}
                              {member && <Icon name="ph:check-bold" width={11} height={11} aria-hidden />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {orphanMembers.length > 0 && (
                      <p className="access-groups__note access-groups__orphans">
                        Includes familiars no longer in the roster:{" "}
                        {orphanMembers.map(familiarName).join(", ")}
                      </p>
                    )}
                  </div>

                  {/* Base projects */}
                  <div>
                    <p className="access-groups__eyebrow">Base projects</p>
                    {projects.length === 0 ? (
                      <p className="access-groups__note">No projects registered yet.</p>
                    ) : (
                      <div className="access-groups__grants">
                        {projects.map((project) => {
                          const grant = group.projectGrants.find(
                            (candidate) => candidate.projectId === project.id,
                          );
                          const level: ProjectAccessLevel | null = grant
                            ? grant.access === "read"
                              ? "read"
                              : "write"
                            : null;
                          const meta = level ? accessLevelMeta(level) : null;
                          // An existing Write grant here blocks Claude Build turns (#6451).
                          const blocked = writeBlocked.has(project.id);
                          const risky = level === "write" && blocked;
                          const note = risky
                            ? ` ${PRIVATE_STATE_WRITE_NOTE}`
                            : level === "read" && blocked
                              ? " This folder holds Cave’s private state, so it can’t get write access: the next click removes access."
                              : "";
                          return (
                            <div key={project.id} className="access-groups__grant">
                              <span className="access-groups__project">
                                <span
                                  aria-hidden
                                  className="access-groups__project-dot"
                                  style={{ background: project.color || "var(--text-muted)" }}
                                />
                                <span className="access-groups__project-name" title={project.root}>
                                  {project.name}
                                </span>
                              </span>
                              <button
                                type="button"
                                disabled={groupBusy}
                                data-level={level ?? "off"}
                                data-private-state={risky ? "true" : undefined}
                                title={`${meta ? meta.title : "Not granted — click to grant read access"}${note}`}
                                aria-label={`${project.name} access for ${group.name}: ${meta ? meta.label : "off"}. Click to change.${note}`}
                                onClick={() => cycleProjectGrant(group, project.id)}
                                className="focus-ring access-groups__level"
                              >
                                {meta && <Icon name={risky ? "ph:warning-fill" : meta.icon} width={11} height={11} aria-hidden />}
                                {meta ? meta.label : "Off"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Create */}
        <form
          className="access-groups__create"
          onSubmit={(event) => {
            event.preventDefault();
            void createGroup();
          }}
        >
          <label htmlFor={newNameId} className="access-groups__create-label">New group</label>
          <input
            id={newNameId}
            type="text"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="e.g. Researchers"
            className="focus-ring access-groups__input"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            leadingIcon="ph:plus"
            aria-label="Create access group"
            loading={creating}
            disabled={creating || !newName.trim()}
          >
            Create group
          </Button>
        </form>
      </section>
    </div>
  );
}
