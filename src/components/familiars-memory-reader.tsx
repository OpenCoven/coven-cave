"use client";

import "@/styles/document-reader.css";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { copyText } from "@/lib/clipboard";
import { DocumentReader } from "@/components/document-reader";
import { MarkdownReaderBlock } from "@/components/document-reader-markdown";
import { useMemoryFile } from "@/lib/use-memory-file";
import { MemoryMdEditor } from "@/components/md-editor/memory-md-editor";
import { openGrimoireDoc } from "@/lib/grimoire-link";
import type { FileMemoryRow } from "@/lib/memory-rows";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem } from "@/components/ui/popover";
import { useAnnouncer } from "@/components/ui/live-region";
import { parseMarkdownReaderDocument } from "@/lib/document-reader";

function compactPath(path: string): string {
  const collapsed = path.replace(/^\/Users\/[^/]+/, "~");
  if (collapsed.length <= 52) return collapsed;
  const segments = collapsed.split("/").filter(Boolean);
  if (segments.length <= 4) return collapsed;
  const first = collapsed.startsWith("~") ? "~" : `/${segments[0]}`;
  return `${first}/…/${segments.slice(-3).join("/")}`;
}

export function MemoryReaderPane({
  row,
  age,
  sizeLabel,
  onOpenFile,
  onExpand,
  onBack,
}: {
  row: FileMemoryRow | null;
  age: string;
  sizeLabel: string;
  onOpenFile: (path: string) => void;
  onExpand: (row: FileMemoryRow) => void;
  onBack?: () => void;
}) {
  const { announce } = useAnnouncer();
  const [mode, setMode] = useState<"rendered" | "raw">("rendered");
  const [copied, setCopied] = useState(false);
  // Dirty editors stay mounted while reading or selecting another file.
  // Each path owns its draft and its visual editor lifecycle queue.
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [dirtyRows, setDirtyRows] = useState<Record<string, FileMemoryRow>>({});
  const [refreshToken, setRefreshToken] = useState(0);
  const visualLifecycleQueuesRef = useRef(new Map<string, MutableRefObject<Promise<void>>>());
  // File rows always carry the absolute allow-listed content path.
  const fetchPath = row?.contentPath ?? null;
  const editing = fetchPath !== null && editingPath === fetchPath;
  const { text, error, loading } = useMemoryFile(fetchPath, { refreshToken });
  const content = text ?? "";
  const readerDocument = useMemo(
    () => parseMarkdownReaderDocument(content, row?.title ?? "Memory"),
    [content, row?.title],
  );

  // Leaving a row ends its edit session — a new selection opens in read mode.
  useEffect(() => {
    setEditingPath(null);
  }, [fetchPath]);

  const copyPath = async () => {
    if (!row) return;
    const ok = await copyText(row.path);
    setCopied(ok);
    announce(ok ? "Memory path copied." : "Memory path could not be copied.", ok ? "polite" : "assertive");
    if (ok) window.setTimeout(() => setCopied(false), 1500);
  };

  const isFileLoading = loading || text === null;
  const fileError = error;

  const editorRows = { ...dirtyRows, ...(editing && row ? { [row.contentPath]: row } : {}) };

  return (
    <div className="fm-reader-shell flex h-full min-h-0 flex-col">
      {!row ? (
        <div className="fm-reader-empty">
          <EmptyState
            icon="ph:book-open"
            headline="Choose a memory"
            subtitle="Select an entry to read its contents, provenance, and freshness."
          />
        </div>
      ) : (
        <>
          <div className="fm-reader-header shrink-0">
            <div className="flex items-start justify-between gap-2">
              {onBack ? (
                <IconButton
                  icon="ph:arrow-left"
                  size="md"
                  onClick={onBack}
                  aria-label="Back to list"
                  className="@min-[1024px]/memview:hidden!"
                />
              ) : null}
              <h3
                className="min-w-0 flex-1 truncate text-[length:var(--text-md)] font-semibold text-[var(--text-primary)]"
                title={row.title}
              >
                {row.title}
              </h3>
              <div className="fm-reader-actions flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant={editing ? "primary" : "secondary"}
                  leadingIcon="ph:pencil-simple"
                  onClick={() => {
                    if (editing) setRefreshToken((current) => current + 1);
                    setEditingPath(editing ? null : row.contentPath);
                  }}
                  aria-pressed={editing}
                  aria-label={editing ? "Stop editing" : "Edit memory file"}
                  title={editing ? "Stop editing" : "Edit"}
                >
                  {editing ? "Done" : "Edit"}
                </Button>
                {!editing ? (
                  <>
                    <SegmentedControl
                      aria-label="Memory display"
                      density="compact"
                      value={mode}
                      onValueChange={setMode}
                      options={[
                        { value: "rendered", label: "Rendered" },
                        { value: "raw", label: "Raw" },
                      ]}
                    />
                    <IconButton
                      icon="ph:arrows-out"
                      size="md"
                      onClick={() => onExpand(row)}
                      aria-label="Expand to fullscreen reader"
                      title="Fullscreen"
                    />
                    <OverflowMenu ariaLabel="More memory actions" size="xs">
                      <PopoverItem onSelect={() => void copyPath()}>
                        {copied ? "Path copied" : "Copy path"}
                      </PopoverItem>
                      <PopoverItem onSelect={() => onOpenFile(row.path)}>
                        Open file
                      </PopoverItem>
                      <PopoverItem onSelect={() => openGrimoireDoc("memory", row.contentPath)}>
                        Open in Memories
                      </PopoverItem>
                    </OverflowMenu>
                  </>
                ) : null}
              </div>
            </div>
            <div className="fm-reader-meta">
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                File
              </span>
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{row.sourceLabel}</span>
              {sizeLabel ? (
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{sizeLabel}</span>
              ) : null}
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{age}</span>
              {row.stale ? (
                <span className="rounded bg-[var(--color-warning)]/15 px-1.5 py-0.5 text-[var(--color-warning)]">
                  Stale
                </span>
              ) : null}
            </div>
            <div className="fm-reader-path">
              <code
                className="min-w-0 flex-1 truncate font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]"
                title={row.path}
              >
                {compactPath(row.path)}
              </code>
            </div>
          </div>
          {!editing ? (
            <div className="fm-reader-body min-h-0 flex-1">
              {fileError ? (
                <div className="p-4">
                  <ErrorState
                    compact
                    headline="Couldn't load this memory"
                    subtitle={fileError}
                  />
                </div>
              ) : isFileLoading ? (
                <div
                  className="space-y-2.5 p-4"
                  aria-label="Loading memory"
                  aria-busy="true"
                >
                  {["92%", "85%", "97%", "78%", "90%", "70%"].map(
                    (width, index) => (
                      <Skeleton key={index} variant="text" width={width} />
                    ),
                  )}
                </div>
              ) : content.trim() === "" ? (
                <p className="p-4 text-[length:var(--text-sm)] text-[var(--text-muted)]">
                  Empty file.
                </p>
              ) : mode === "rendered" ? (
                <DocumentReader
                  document={readerDocument}
                  navigation="compact"
                  renderLede={(block) => (
                    <MarkdownReaderBlock block={block} blockKey="memory-lede" />
                  )}
                  renderBlock={(block, key) => (
                    <MarkdownReaderBlock block={block} blockKey={key} />
                  )}
                />
              ) : (
                <pre className="h-full overflow-y-auto whitespace-pre-wrap break-words p-4 font-mono text-[length:var(--text-xs)] leading-5 text-[var(--text-secondary)]">
                  {content}
                </pre>
              )}
            </div>
          ) : null}
        </>
      )}
      {Object.values(editorRows).map((editorRow) => {
        const path = editorRow.contentPath;
        const active = editing && path === fetchPath;
        let visualLifecycleQueueRef = visualLifecycleQueuesRef.current.get(path);
        if (!visualLifecycleQueueRef) {
          visualLifecycleQueueRef = { current: Promise.resolve() };
          visualLifecycleQueuesRef.current.set(path, visualLifecycleQueueRef);
        }
        return (
          <div key={path} hidden={!active} className={active ? "fm-reader-body min-h-0 flex-1" : "hidden"}>
            <MemoryMdEditor
              path={path}
              sourceLabel={editorRow.sourceLabel}
              visualLifecycleQueueRef={visualLifecycleQueueRef}
              onCancel={() => {
                setEditingPath(null);
                setRefreshToken((current) => current + 1);
              }}
              onSaved={() => setRefreshToken((current) => current + 1)}
              onDirtyChange={(dirty) => {
                setDirtyRows((previous) => {
                  if (dirty) return previous[path] ? previous : { ...previous, [path]: editorRow };
                  if (!previous[path]) return previous;
                  const next = { ...previous };
                  delete next[path];
                  return next;
                });
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
