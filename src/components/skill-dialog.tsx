"use client";

/**
 * Find, add and use a skill without leaving the chat (#7312).
 *
 * One list: the skills this computer has, then what the directory offers for
 * the search. Adding runs the same install the Skills tab uses. Using one puts
 * `/skill <id>` in the message box; nothing is sent.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { refreshSkillLists } from "@/lib/composer-add-menu-data";
import type { SkillDirectoryEntry, SkillDirectoryListResponse } from "@/lib/server/skills-directory";
import type { SkillOption } from "@/lib/slash-skill";
import "@/styles/skill-dialog.css";

const SEARCH_WAIT_MS = 250;
const PAGE = 12;

type Found = { query: string; entries: SkillDirectoryEntry[]; directory: boolean } | { query: string; failed: true };
type Adding = "working" | "done" | { error: string };

/** The publisher, which is also what the install route matches on. */
function publisher(entry: SkillDirectoryEntry): string | undefined {
  return entry.owner && entry.repo ? `${entry.owner}/${entry.repo}` : entry.packageName;
}
const rowKey = (entry: SkillDirectoryEntry) => `${publisher(entry) ?? entry.local?.path ?? ""}:${entry.id}`;

export function SkillDialog({ onClose, onUse }: { onClose: () => void; onUse: (skill: SkillOption) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [adding, setAdding] = useState<Record<string, Adding>>({});
  const [limit, setLimit] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const aboutId = useId();
  const { announce } = useAnnouncer();

  useEffect(() => {
    const asked = query.trim();
    const stop = new AbortController();
    const wait = window.setTimeout(() => {
      fetch(`/api/skills/directory${asked ? `?${new URLSearchParams({ q: asked })}` : ""}`, { cache: "no-store", signal: stop.signal })
        .then(async (response) => {
          const body = (await response.json()) as SkillDirectoryListResponse;
          if (!response.ok || !body.ok || !Array.isArray(body.entries)) throw new Error("unreadable");
          // Without the directory the route lists bundled samples. They can't
          // be added, so only what is really on this computer is shown.
          const directory = body.source !== "fallback";
          setFound({ query: asked, directory, entries: body.entries.filter((entry) => entry.installed || (directory && publisher(entry))) });
          setLimit(PAGE);
        })
        .catch(() => { if (!stop.signal.aborted) setFound({ query: asked, failed: true }); });
    }, asked ? SEARCH_WAIT_MS : 0);
    return () => { window.clearTimeout(wait); stop.abort(); };
  }, [query, attempt]);

  const add = useCallback(async (entry: SkillDirectoryEntry) => {
    const key = rowKey(entry);
    setAdding((all) => ({ ...all, [key]: "working" }));
    let result: Adding = { error: "Cave didn’t answer. Try again." };
    try {
      const response = await fetch("/api/skills/directory/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: entry.id, source: publisher(entry) }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string };
      result = body.ok ? "done"
        : { error: response.status === 403 ? "Skills can only be added on the computer that runs Cave."
          : body.error === "npx unavailable" ? "Adding a skill needs Node.js, and Cave can’t find it. Install Node.js, then try again."
          : "It couldn’t be added. Check your connection, then try again." };
    } catch { /* the default says it */ }
    if (result === "done") refreshSkillLists();
    setAdding((all) => ({ ...all, [key]: result }));
    announce(result === "done" ? `${entry.name} added.` : `${entry.name}: ${(result as { error: string }).error}`, result === "done" ? "polite" : "assertive");
  }, [announce]);

  // Closing gives focus back to the menu button, so the message box takes it after.
  const use = (entry: SkillDirectoryEntry) => {
    onClose();
    window.setTimeout(() => onUse({ id: entry.id, name: entry.name, description: entry.description }), 0);
  };

  const searching = found?.query !== query.trim();
  const entries = found && "entries" in found ? found.entries : [];
  const failed = found && "failed" in found;

  return (
    <Modal open onClose={onClose} title="Find a skill" ariaDescribedBy={aboutId} initialFocusRef={searchRef}>
      <div className="skill-dialog">
        <p id={aboutId} className="skill-dialog__quiet">A skill teaches a familiar how to do one kind of work. Add ones from publishers you trust.</p>
        <SearchInput ref={searchRef} value={query} onValueChange={setQuery} clearable placeholder="Search skills…" aria-label="Search skills" />
        <div className="skill-dialog__results" aria-busy={searching}>
          {failed ? (
            <p role="alert" className="skill-dialog__note">Skills couldn’t be loaded. <Button variant="secondary" size="sm" onClick={() => { setFound(null); setAttempt((n) => n + 1); }}>Try again</Button></p>
          ) : !found ? (
            <p role="status" className="skill-dialog__note">Loading skills…</p>
          ) : (
            <>
              {"directory" in found && !found.directory ? (
                <p className="skill-dialog__note">The skill directory didn’t answer, so this lists only skills on this computer. <Button variant="ghost" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></p>
              ) : null}
              {entries.length === 0 ? <p className="skill-dialog__note">{found.query ? `No skill matches “${found.query}”.` : "No skills on this computer yet."}</p> : null}
              <ul className="skill-dialog__list" aria-label="Skills">
                {entries.slice(0, limit).map((entry) => {
                  const state = adding[rowKey(entry)];
                  const ready = entry.installed || state === "done";
                  const from = publisher(entry);
                  return (
                    <li key={rowKey(entry)} className="skill-dialog__row">
                      <div className="skill-dialog__about">
                        <span className="skill-dialog__name">{entry.name}</span>
                        {entry.description ? <span className="skill-dialog__quiet skill-dialog__text">{entry.description}</span> : null}
                        {!ready && from ? <span className="skill-dialog__quiet">From {from}</span> : null}
                        {typeof state === "object" ? <span className="skill-dialog__problem">{state.error}</span> : null}
                      </div>
                      {ready ? (
                        <Button variant="secondary" size="sm" aria-label={`Use ${entry.name}`} onClick={() => use(entry)}>Use</Button>
                      ) : (
                        <Button variant="secondary" size="sm" loading={state === "working"} aria-label={`${typeof state === "object" ? "Try adding again:" : "Add"} ${entry.name}`} onClick={() => void add(entry)}>
                          {typeof state === "object" ? "Try again" : "Add"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {entries.length > limit ? <Button variant="ghost" size="sm" onClick={() => setLimit((shown) => shown + PAGE)}>Show more ({entries.length - limit})</Button> : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
