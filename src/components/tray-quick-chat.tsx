"use client";

import "@/styles/quick-chat.css";

import { useCallback, useEffect, useRef, useState } from "react";
import "@/styles/quick-chat-glass.css";
import "@/styles/first-use-guide.css";
import { chatSpeedLabel } from "@/components/chat-speed-switch";
import { Button } from "@/components/ui/button";
import { useFirstUse } from "@/components/first-use-provider";
import { StandardSelect } from "@/components/ui/select";
import { IconButton } from "@/components/ui/icon-button";
import { Icon } from "@/lib/icon";
import type { ModelControlCapability, ModelControlFamily, ModelControlValues } from "@/lib/model-control-capabilities";
import type { Familiar } from "@/lib/types";
import { useQuickChat } from "@/lib/use-quick-chat";
import {
  FamiliarMark,
  QuickChatComposer,
  QuickChatControlsRow,
  QuickChatThread,
  quickChatSendHintId,
  useSuggestionPicker,
} from "@/components/quick-chat-controls";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

/**
 * The standalone quick-chat tray window (frameless, always-on-top; created by
 * show_quick_chat_window in src-tauri/src/lib.rs).
 *
 * Holds MULTIPLE quick chats at once: a tab strip in the header, the add
 * button (or ⌘/Ctrl+N) opens a fresh chat using the saved default context, ⌘/Ctrl+W or the pill's × closes one, and closing the last chat
 * hides the whole window (as does the header's close button). Every pane
 * stays mounted while hidden so a familiar can keep streaming a reply in a
 * background tab.
 *
 * Glass: the Rust shell opens this window transparent with OS vibrancy behind
 * it on macOS and appends `?glass=1` — the handshake below flips
 * `html[data-glass]`, which quick-chat-glass.css uses to clear the opaque
 * page background and layer translucency. Other platforms stay opaque.
 */

type TabDescriptor = {
  id: number;
  /** Familiar the tab opens on — inherited from the active tab at creation. */
  initialFamiliarId: string | null;
  /** New chats opened from "+" start with agent selection visible. */
  showAgentPicker: boolean;
};

type TabReport = {
  familiar: Familiar | null;
  sessionId: string | null;
  sending: boolean;
};

// Short chip labels for the compact status row — "Reasoning"/"Reasoning
// guidance" reads fine as a dropdown label but is too long for a one-line
// hint; the tray only ever shows "Thinking" once the family is present.
const CONTROL_CHIP_LABELS: Partial<Record<ModelControlFamily, string>> = {
  reasoning: "Thinking",
};

function controlChipLabel(capability: ModelControlCapability): string {
  return CONTROL_CHIP_LABELS[capability.family] ?? capability.label;
}

function controlValueLabel(capability: ModelControlCapability, modelControls: ModelControlValues): string {
  const selected = modelControls[capability.family];
  if (!selected) return "Auto";
  return capability.values.find((option) => option.value === selected)?.label ?? selected;
}

async function hideTrayWindow(): Promise<void> {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().hide();
  } catch {
    // Plain browser (e2e/dev): window.close is a no-op for tabs the script
    // didn't open, which is fine — there is no tray window to hide.
    window.close();
  }
}

export function TrayQuickChat() {
  const keys = useKeySymbols();
  // Glass handshake — only the Rust shell that actually made the window
  // transparent (macOS vibrancy) sends ?glass=1; a plain browser never gets
  // a translucent background it can't back with a blur.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("glass") === "1") {
      document.documentElement.dataset.glass = "1";
    }
  }, []);

  const seqRef = useRef(2);
  const [tabs, setTabs] = useState<TabDescriptor[]>([{ id: 1, initialFamiliarId: null, showAgentPicker: false }]);
  const [activeId, setActiveId] = useState(1);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  // Per-tab live state, reported up by each pane (familiar for the pill,
  // sending for the pulse dot, sessionId for the open-in-app hand-off).
  const reportsRef = useRef<Record<number, TabReport>>({});
  const [reports, setReports] = useState<Record<number, TabReport>>({});

  const handleReport = useCallback((id: number, report: TabReport) => {
    reportsRef.current = { ...reportsRef.current, [id]: report };
    setReports(reportsRef.current);
  }, []);

  // A new tab restores the same configured default as other new work.
  const addTab = useCallback(() => {
    const id = seqRef.current++;
    setTabs((prev) => [...prev, { id, initialFamiliarId: null, showAgentPicker: true }]);
    setActiveId(id);
  }, []);

  const closeTab = useCallback((id: number) => {
    const prev = tabsRef.current;
    const idx = prev.findIndex((tab) => tab.id === id);
    if (idx === -1) return;
    const next = prev.filter((tab) => tab.id !== id);
    const { [id]: _dropped, ...rest } = reportsRef.current;
    reportsRef.current = rest;
    setReports(rest);
    if (next.length === 0) {
      // Closing the last chat closes the quick chat itself; a fresh tab
      // using the saved default waits behind it for the next summon.
      const fresh = { id: seqRef.current++, initialFamiliarId: null, showAgentPicker: false };
      setTabs([fresh]);
      setActiveId(fresh.id);
      void hideTrayWindow();
      return;
    }
    setTabs(next);
    if (activeIdRef.current === id) {
      setActiveId(next[Math.max(0, idx - 1)]?.id ?? next[0].id);
    }
  }, []);

  // ⌘/Ctrl+N opens a chat, ⌘/Ctrl+W closes the active one. This window owns
  // the whole page, so a global listener can't collide with app surfaces.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        addTab();
      } else if (key === "w") {
        event.preventDefault();
        closeTab(activeIdRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addTab, closeTab]);

  return (
    <main className="tray-quick-chat min-h-screen text-[var(--text-primary)]">
      <h1 className="sr-only">Quick chat</h1>
      <section className="tray-quick-chat__frame">
        {/* The tray window is created with decorations(false) (see lib.rs), so
            without a drag region it cannot be moved at all. Tauri's injected
            drag.js turns any empty-chrome press in this subtree into a native
            window drag (`deep` semantics; buttons still block it), gated by
            capabilities/loopback-window-drag.json. Inert in plain browsers. */}
        <header className="quick-chat-overlay__header tray-quick-chat__header" data-tauri-drag-region="deep">
          <div role="tablist" aria-label="Quick chats" className="quick-tabs">
            {tabs.map((tab) => {
              const report = reports[tab.id];
              const active = tab.id === activeId;
              const label = report?.familiar?.display_name ?? "New chat";
              return (
                <div key={tab.id} className={`quick-tab${active ? " quick-tab--active" : ""}`}>
                  <button
                    type="button"
                    role="tab"
                    id={`quick-tab-${tab.id}`}
                    aria-selected={active}
                    aria-controls={`quick-tab-panel-${tab.id}`}
                    title={label}
                    className="focus-ring quick-tab__button"
                    onClick={() => setActiveId(tab.id)}
                  >
                    {report?.familiar ? (
                      <FamiliarMark familiar={report.familiar} size="sm" />
                    ) : (
                      <Icon name="ph:chat-circle-dots" width={14} aria-hidden />
                    )}
                    <span className="quick-tab__label">{label}</span>
                    {report?.sending ? (
                      <span className="quick-tab__pulse" role="img" aria-label="Replying…" />
                    ) : null}
                  </button>
                  <IconButton
                    icon="ph:x"
                    size="xs"
                    aria-label={`Close chat with ${label}`}
                    title={platformizeHint("Close chat (⌘W)", keys)}
                    className="quick-tab__close"
                    onClick={() => closeTab(tab.id)}
                  />
                </div>
              );
            })}
            <IconButton
              icon="ph:plus"
              size="sm"
              aria-label="New chat"
              title={platformizeHint("New chat (⌘N)", keys)}
              onClick={addTab}
            />
          </div>
          <IconButton
            icon="ph:x"
            size="sm"
            aria-label="Close quick chat"
            title="Close quick chat"
            onClick={() => void hideTrayWindow()}
          />
        </header>

        {tabs.map((tab) => (
          <QuickChatTabPane
            key={tab.id}
            tabId={tab.id}
            active={tab.id === activeId}
            initialFamiliarId={tab.initialFamiliarId}
            showAgentPicker={tab.showAgentPicker}
            onReport={handleReport}
          />
        ))}
      </section>
    </main>
  );
}

// One quick chat. Stays mounted while its tab is in the background — `hidden`
// only hides the DOM, so an in-flight reply keeps streaming behind the
// active tab.
function QuickChatTabPane({
  tabId,
  active,
  initialFamiliarId,
  showAgentPicker,
  onReport,
}: {
  tabId: number;
  active: boolean;
  initialFamiliarId: string | null;
  showAgentPicker: boolean;
  onReport: (id: number, report: TabReport) => void;
}) {
  const firstUse = useFirstUse();
  const {
    familiars,
    selectedFamiliarId,
    setSelectedFamiliarId,
    selectedFamiliar,
    projects,
    projectsLoading,
    projectsError,
    projectLaunchReady,
    permissionMode,
    selectPermissionMode,
    applySavedDefaultContext,
    projectLaunchMessage,
    selectedProjectRoot,
    setSelectedProjectRoot,
    draft,
    setDraft,
    messages,
    error,
    sessionId,
    sendState,
    loading,
    send,
    sendText,
    queued,
    removeQueued,
    steerQueued,
    note,
    modelOverride,
    setModelOverride,
    modelCapabilities,
    modelControls,
    modelControlsLoading,
    speed,
    speedValue,
    setSpeed,
    speedNotice,
    dismissSpeedNotice,
    setModelControl,
    cancel: cancelQuickChat,
    newThread,
    regenerate,
  } = useQuickChat({ preferredFamiliarId: initialFamiliarId });

  const sending = sendState === "sending";
  const keys = useKeySymbols();
  const { composerRef, pickSuggestion } = useSuggestionPicker(setDraft);

  // The agent picker exists to choose a familiar — once the user picks one,
  // the choice is made, so the picker dismisses instead of lingering until
  // the first message.
  const [pickerDismissed, setPickerDismissed] = useState(false);
  const pickFamiliar = useCallback(
    (id: string | null) => {
      setSelectedFamiliarId(id);
      if (id) setPickerDismissed(true);
    },
    [setSelectedFamiliarId],
  );

  useEffect(() => {
    onReport(tabId, { familiar: selectedFamiliar, sessionId, sending });
  }, [tabId, onReport, selectedFamiliar, sessionId, sending]);

  // Switching to this tab lands the caret in its composer, mirroring the
  // autoFocus a freshly opened window gets.
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => composerRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [active, composerRef]);

  const openFullSession = useCallback(async () => {
    if (!sessionId) return;
    try {
      const { emit } = await import("@tauri-apps/api/event");
      await emit("quick-chat:open-session", { sessionId, familiarId: selectedFamiliarId });
    } catch {
      window.location.href = `/#chat-${encodeURIComponent(sessionId)}`;
    }
  }, [selectedFamiliarId, sessionId]);
  const reviewIntroduction = useCallback(async () => {
    try {
      const { emit } = await import("@tauri-apps/api/event");
      await emit("quick-chat:open-session", { firstUse: true });
    } catch {
      window.open("/?firstUse=1", "_blank", "noopener");
    }
  }, []);
  const needsIntroduction = firstUse.payload?.state.step !== "complete";
  const needsRepair = firstUse.error || firstUse.payload?.resolution.kind === "repair";
  const speedLabel = chatSpeedLabel(speed, speedValue);
  const modelLabel = modelOverride === "" ? "Harness default" : modelOverride ?? "Auto";
  const inputId = `quick-chat-draft-${tabId}`;
  // A message (text or staged files, not a local /command) is waiting on the
  // project gate: the picker is the next step, described by the composer's
  // visible reason. The composer owns that predicate — attachments, reading,
  // disabled — and reports it, so the picker never points at a hint that
  // isn't rendered or misses one that is.
  const [projectAttention, setProjectAttention] = useState(false);
  // Choosing a project replaces the picker with its locked badge, so the
  // trigger that would get focus back is gone. Hand focus to the message
  // instead: the draft that was waiting can go with a single Enter.
  const pickProjectRoot = useCallback(
    (root: string | null) => {
      setSelectedProjectRoot(root);
      requestAnimationFrame(() => composerRef.current?.focus());
    },
    [composerRef, setSelectedProjectRoot],
  );

  return (
    <section
      role="tabpanel"
      id={`quick-tab-panel-${tabId}`}
      aria-labelledby={`quick-tab-${tabId}`}
      hidden={!active}
      className="tray-quick-chat__pane"
    >
      {needsIntroduction || needsRepair ? <aside className="quick-chat-first-use" aria-label="Compact chat guidance"><p>{firstUse.error ?? (needsIntroduction ? "Complete the introduction in the main Cave window. This chat and draft stay here." : firstUse.payload?.resolution.kind === "repair" ? firstUse.payload.resolution.message : "Review the saved context.")}</p><Button size="xs" onClick={() => void reviewIntroduction()}>{needsIntroduction ? "Continue introduction in Cave" : "Review default context in Cave"}</Button><Button size="xs" variant="ghost" onClick={() => void firstUse.refresh()}>Check saved context again</Button></aside> : null}
      {!sessionId && firstUse.payload?.resolution.kind === "ready" && !projectLaunchReady && !needsIntroduction ? <Button size="xs" variant="ghost" onClick={applySavedDefaultContext}>Use saved default context</Button> : null}
      <QuickChatThread
        messages={messages}
        familiar={selectedFamiliar}
        onSuggestion={pickSuggestion}
        onRegenerate={sending ? undefined : regenerate}
        onStop={cancelQuickChat}
      />

      <QuickChatComposer
        error={error}
        draft={draft}
        onDraftChange={setDraft}
        onSend={(attachments, onAccepted) => void send(attachments, onAccepted)}
        sending={sending}
        disabled={loading}
        launchReady={projectLaunchReady}
        launchBlockedReason={projectLaunchMessage}
        onSendBlockedChange={setProjectAttention}
        queued={queued}
        onRemoveQueued={removeQueued}
        onSteerQueued={steerQueued}
        familiar={selectedFamiliar}
        inputId={inputId}
        composerRef={composerRef}
        autoFocus={active}
        messages={messages}
        active={active}
        // Slash commands (/help, /clear, /new, /model, /skill, /prompt) — the
        // composer dispatches; these hand it the thread-owning hook methods.
        onNewThread={newThread}
        onLocalNote={note}
        onSendText={(text, onAccepted) => void sendText(text, [], undefined, onAccepted)}
        modelOverride={modelOverride}
        onModelOverrideChange={setModelOverride}
        modelCapabilities={modelCapabilities}
        modelControls={modelControls}
        modelControlsLoading={modelControlsLoading}
        onModelControlChange={setModelControl}
        speed={speed}
        speedValue={speedValue}
        onSpeedChange={setSpeed}
        speedNotice={speedNotice}
        onDismissSpeedNotice={dismissSpeedNotice}
        leading={
          <div className="flex min-w-0 items-center gap-1.5">
            <QuickChatControlsRow
        loading={loading}
        familiars={familiars}
        selectedFamiliarId={selectedFamiliarId}
        onPickFamiliar={pickFamiliar}
        projects={projects}
        projectsLoading={projectsLoading}
        projectsError={projectsError}
        projectLocked={Boolean(sessionId) || sending}
        selectedProjectRoot={selectedProjectRoot}
        onPickProjectRoot={pickProjectRoot}
        showFamiliarPicker={showAgentPicker && !pickerDismissed && messages.length === 0}
        projectAttention={projectAttention}
        projectHintId={quickChatSendHintId(inputId)}
      />
            <StandardSelect label="Chat access" value={permissionMode} onChange={selectPermissionMode} disabled={sending} options={[
              { value: "read", label: "Explore", detail: "Read only" },
              { value: "full", label: "Build", detail: "Full access" },
            ]} />
            {/* Only once there is a chat to open: before the first reply it
                was a permanently disabled icon with nothing to explain it. */}
            {sessionId ? (
              <IconButton
                icon="ph:arrow-square-out"
                size="xs"
                aria-label="Open in CovenCave"
                title="Open in CovenCave"
                onClick={() => void openFullSession()}
              />
            ) : null}
            {selectedFamiliar ? (
              // Quiet meta chips: one per negotiated capability and a Speed
              // chip (whichever the selected runtime/model actually offers),
              // plus Model, which is always shown. The group carries one full
              // accessible reading; individual chips stay aria-hidden with
              // sighted tooltips.
              <span
                className="quick-chat-meta-chips"
                role="group"
                aria-label={`${modelCapabilities
                  .map((capability) => `${controlChipLabel(capability)} ${controlValueLabel(capability, modelControls)}`)
                  .concat(speedLabel ? `Speed ${speedLabel}` : [], `Model ${modelLabel}`)
                  .join(", ")}`}
              >
                {modelCapabilities.map((capability) => (
                  <span
                    key={capability.family}
                    aria-hidden
                    className="quick-chat-meta-chip"
                    title={controlChipLabel(capability)}
                  >
                    <span className="quick-chat-meta-chip__key">{controlChipLabel(capability)}</span>
                    <span className="quick-chat-meta-chip__value">{controlValueLabel(capability, modelControls)}</span>
                  </span>
                ))}
                {speedLabel ? (
                  <span aria-hidden className="quick-chat-meta-chip" title="Speed">
                    <span className="quick-chat-meta-chip__key">Speed</span>
                    <span className="quick-chat-meta-chip__value">{speedLabel}</span>
                  </span>
                ) : null}
                <span aria-hidden className="quick-chat-meta-chip" title="Model">
                  <span className="quick-chat-meta-chip__key">Model</span>
                  <span className="quick-chat-meta-chip__value">{modelLabel}</span>
                </span>
              </span>
            ) : (
              <p className="min-w-0 truncate text-xs text-[var(--fg-muted)]">
                @id switches familiars · {platformizeHint("⌘N new chat", keys)}
              </p>
            )}
          </div>
        }
      />
    </section>
  );
}
