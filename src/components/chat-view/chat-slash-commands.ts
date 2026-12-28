"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { invalidateConversation } from "@/lib/conversation-cache";
import {
  readLiveChatGeneration,
  type LiveChatGenerationMetadata,
  type Turn,
} from "@/lib/chat-turn-state";
import { canonicalize, formatHelp, splitSlashCommandPrompt } from "@/lib/slash-commands";
import {
  isRuntimeDefaultModelArg,
  resolveModelArg,
  formatModelList,
  runtimeDefaultModelUnavailableNote,
} from "@/lib/slash-model";
import {
  resolveSkillInvocation,
  formatSkillList,
  buildSkillPrompt,
  type SkillOption,
} from "@/lib/slash-skill";
import {
  resolvePromptArg,
  formatPromptList,
  type PromptOption,
} from "@/lib/slash-prompt";
import { extractLinks } from "@/lib/link-extractor";
import { LINK_CATEGORY_META, type LinkCategory } from "@/lib/link-organizer";
import { createResearchMission } from "@/lib/research-mission-client";
import {
  buildResearchChatRunInput,
  formatResearchRunStarted,
} from "@/lib/research-chat-command";
import { buildSketchPrompt } from "@/lib/canvas-artifacts";
import { buildDiagramGuidePrompt, DIAGRAM_COMMAND_START } from "@/lib/diagram-command";
import {
  AUTO_BRIEFED_KEY,
  cancelAutoMission,
  clearAutoMission,
  writeAutoMission,
  type AutoMissionRecord,
} from "@/lib/auto-mission-state";
import { buildAutoModeDirective } from "@/lib/auto-mode-directive";
import { cleanImageDataUrl, type ChatAttachment } from "@/lib/chat-attachments";
import { runtimeSignIn, type HarnessAuthFailure } from "@/lib/harness-failure";
import { runtimeDisplayLabel } from "@/lib/harness-adapters";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import type { ChatModelState } from "@/lib/chat-model-state";
import type { RuntimeModelInventory, RuntimeModelOption } from "@/lib/runtime-models";
import {
  runWithCatch,
  type ChatSendControls,
  type ChatSendOptions,
} from "./chat-view-helpers";

export type ChatSlashControllerDeps = {
  familiarId: string;
  sessionId: string | null;
  activeLeafId: string;
  modelHarness: string;
  modelState: ChatModelState | null;
  composerHostValue: string;
  composerModelOptions: RuntimeModelOption[];
  composerModelInventory: Pick<RuntimeModelInventory, "allowCustom">;
  skills: SkillOption[];
  prompts: PromptOption[];
  autoMission: AutoMissionRecord | null;
  currentSessionRef: MutableRefObject<string | null>;
  liveSessionIdRef: MutableRefObject<string | null>;
  transcriptResetRevisionRef: MutableRefObject<number>;
  appendSystem: (text: string) => void;
  updateLiveTurns: (
    updater: (prev: Turn[]) => Turn[],
    nextActiveLeafId: string,
    controllerArg?: AbortController | null,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => void;
  setActiveLeafId: Dispatch<SetStateAction<string>>;
  setTurns: Dispatch<SetStateAction<Turn[]>>;
  setInput: Dispatch<SetStateAction<string>>;
  setAutoMission: Dispatch<SetStateAction<AutoMissionRecord | null>>;
  setAutoFeedbackOpen: Dispatch<SetStateAction<boolean>>;
  setSignInFailure: Dispatch<SetStateAction<HarnessAuthFailure | null>>;
  announce: (message: string, politeness?: "polite" | "assertive") => void;
  cancelSend: () => void;
  handleSelectModel: (modelId: string | null) => void;
  completeComposerText: (nextText: string, nextCaret: number) => void;
  insertPrompt: (prompt: PromptOption) => void;
  onSlashCommand?: (command: string, args: string) => boolean;
  sendRaw: (
    text: string,
    outgoingAttachments?: ChatAttachment[],
    outgoingMentions?: string[],
    opts?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
    allowBusy?: boolean,
    submission?: { canSend: () => boolean; onPersisted: () => void },
  ) => Promise<void>;
};

export function runChatSlashCommand(raw: string, deps: ChatSlashControllerDeps): boolean {
  const { intentFromSlash } = createChatSlashController(deps);
  return intentFromSlash(raw);
}

export function createChatSlashController(deps: ChatSlashControllerDeps) {
  const {
    familiarId,
    sessionId,
    activeLeafId,
    modelHarness,
    modelState,
    composerHostValue,
    composerModelOptions,
    composerModelInventory,
    skills,
    prompts,
    autoMission,
    currentSessionRef,
    liveSessionIdRef,
    transcriptResetRevisionRef,
    appendSystem,
    updateLiveTurns,
    setActiveLeafId,
    setTurns,
    setInput,
    setAutoMission,
    setAutoFeedbackOpen,
    setSignInFailure,
    announce,
    cancelSend,
    handleSelectModel,
    completeComposerText,
    insertPrompt,
    onSlashCommand,
    sendRaw,
  } = deps;

  const runCovenExec = async (subcommand: "doctor" | "daemon") => {
    appendSystem(`$ coven ${subcommand}${subcommand === "daemon" ? " status" : ""}\nrunning…`);
    await runWithCatch(async () => {
      const res = await fetch("/api/coven/exec", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: subcommand }),
      });
      const json = await res.json();
      const out = [json.stdout, json.stderr].filter(Boolean).join("\n").trim();
      appendSystem(
        json.ok
          ? `coven ${subcommand} — exit 0\n\n${out || "(no output)"}`
          : `coven ${subcommand} — failed${json.exitCode != null ? ` (exit ${json.exitCode})` : ""}\n\n${out || json.error || "(no output)"}`,
      );
    }, (err) => {
      appendSystem(
        `coven ${subcommand} — error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    });
  };

  // /image (cave-i6dx): generate an image via POST /api/images/generate and
  // land it as a real user→assistant turn pair with the picture attached —
  // rendered inline and persisted to the conversation (unlike appendSystem's
  // ephemeral output). The generation is deliberately outside the busy/stream
  // machinery: it's a bounded fetch, not a harness stream.
  const runImageGeneration = async (prompt: string) => {
    const targetSessionId = currentSessionRef.current;
    const now = new Date().toISOString();
    // Mid-stream, the registry's leaf is fresher than this view's state
    // (same reasoning as appendSystem).
    const live = targetSessionId ? readLiveChatGeneration(targetSessionId) : null;
    const parentId = (live?.activeLeafId ?? activeLeafId) || null;
    const userTurn: Turn = {
      id: crypto.randomUUID(),
      parentId,
      role: "user",
      text: `/image ${prompt}`,
      createdAt: now,
    };
    const assistantTurn: Turn = {
      id: crypto.randomUUID(),
      parentId: userTurn.id,
      role: "assistant",
      text: "",
      pending: true,
      createdAt: now,
      progress: [
        { id: "image-gen", label: "Generating image", status: "running", createdAt: now },
      ],
    };
    updateLiveTurns((prev) => [...prev, userTurn, assistantTurn], assistantTurn.id);
    setActiveLeafId(assistantTurn.id);
    announce("Generating image");

    // Settle the pending assistant turn in place (success or failure).
    const settle = (settled: Turn) => {
      updateLiveTurns(
        (prev) => prev.map((t) => (t.id === assistantTurn.id ? settled : t)),
        settled.id,
      );
    };

    let settledTurn: Turn = {
      ...assistantTurn,
      pending: false,
      text: "Couldn't generate the image: network error",
      progress: [
        { id: "image-gen", label: "Image generation failed", status: "error", createdAt: now },
      ],
    };
    await runWithCatch(async () => {
      const res = await fetch("/api/images/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, familiarId }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        dataUrl?: string;
        mime?: string;
        provider?: string;
        model?: string;
        size?: string;
        error?: string;
        hint?: string;
        providerMessage?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.dataUrl) {
        const detail = json?.hint ?? json?.providerMessage ?? json?.error ?? `HTTP ${res.status}`;
        settledTurn = {
          ...assistantTurn,
          pending: false,
          text: `Couldn't generate the image: ${detail}`,
          progress: [
            { id: "image-gen", label: "Image generation failed", status: "error", createdAt: now },
          ],
        };
      } else {
        // Validate + bound the payload exactly like user-attached images; an
        // oversized image degrades to a note instead of a broken turn.
        const image = cleanImageDataUrl(json.dataUrl);
        const ext = (json.mime ?? "image/png").split("/")[1] ?? "png";
        const detailBits = [json.model, json.size].filter(Boolean).join(", ");
        if (image) {
          settledTurn = {
            ...assistantTurn,
            pending: false,
            text: `Generated image — “${prompt}”${detailBits ? ` (${detailBits})` : ""}`,
            attachments: [
              {
                name: `image-${Date.now()}.${ext}`,
                mimeType: image.mimeType,
                dataUrl: image.dataUrl,
              },
            ],
            progress: [],
          };
        } else {
          settledTurn = {
            ...assistantTurn,
            pending: false,
            text: `The generated image was too large to attach${detailBits ? ` (${detailBits})` : ""}. Try a smaller size in Familiar Studio → Brain → Image generation.`,
            progress: [],
          };
        }
      }
    }, (err) => {
      settledTurn = {
        ...assistantTurn,
        pending: false,
        text: `Couldn't generate the image: ${err instanceof Error ? err.message : "network error"}`,
        progress: [
          { id: "image-gen", label: "Image generation failed", status: "error", createdAt: now },
        ],
      };
    });
    settle(settledTurn);
    announce(settledTurn.attachments?.length ? "Image ready" : "Image generation failed");

    // Persist both turns so the image survives reloads. Brand-new chats have
    // no session id yet — the turns stay view-local there (same as /doctor).
    if (targetSessionId) {
      invalidateConversation(targetSessionId);
      try {
        await fetch(`/api/chat/conversation/${encodeURIComponent(targetSessionId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            turns: [userTurn, settledTurn],
            activeLeafId: settledTurn.id,
            familiarId,
            harness: modelHarness,
          }),
        });
      } catch {
        // Optimistic — the transcript already shows the image.
      }
    }
  };

  const intentFromSlash = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/")) return false;
    const { token, args } = splitSlashCommandPrompt(trimmed);
    const command = canonicalize(token) ?? token;

    if (command === "/clear") {
      // Tear down any in-flight stream first (no-op when idle). Otherwise the
      // live registry stays the source of truth and the next assistant_chunk
      // mirrors the just-cleared turns back, while busy stays set.
      cancelSend();
      liveSessionIdRef.current = null;
      transcriptResetRevisionRef.current += 1;
      setTurns([]);
      setActiveLeafId("");
      setInput("");
      setAutoMission(null);
      setAutoFeedbackOpen(false);
      clearAutoMission(sessionId, typeof window === "undefined" ? null : window.localStorage);
      return true;
    }
    if (command === "/help") {
      appendSystem(formatHelp());
      setInput("");
      return true;
    }
    if (command === "/model") {
      const current =
        modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : null;
      if (!args.trim()) {
        appendSystem(
          formatModelList(
            modelHarness,
            current,
            composerModelOptions,
            composerModelInventory.allowCustom,
          ),
        );
        setInput("");
        return true;
      }
      if (isRuntimeDefaultModelArg(args)) {
        const noDefault = runtimeDefaultModelUnavailableNote(modelHarness);
        if (noDefault) {
          appendSystem(noDefault);
          setInput("");
          return true;
        }
        handleSelectModel(null);
        appendSystem("Model reset to the Harness default.");
        setInput("");
        return true;
      }
      const id = resolveModelArg(
        args,
        modelHarness,
        composerModelOptions,
        composerModelInventory.allowCustom,
      );
      if (!id) {
        appendSystem(`Unknown model "${args.trim()}". Type /model to list the options.`);
        setInput("");
        return true;
      }
      handleSelectModel(id);
      appendSystem(`Model set to ${id}.`);
      setInput("");
      return true;
    }
    if (command === "/auto" || command === "/autopilot") {
      const storage = typeof window === "undefined" ? null : window.localStorage;
      const sub = args.trim().toLowerCase();
      // `/auto stop` is the escape hatch: a mission only ends on its own when
      // the familiar emits a `done` marker, and nothing guarantees it ever
      // does. Without a manual end a mission that quietly derails stays armed
      // forever, and the human has no way to rate what did happen.
      if (sub === "stop" || sub === "end" || sub === "cancel") {
        setInput("");
        const ended = sessionId
          ? cancelAutoMission(sessionId, storage)
          : autoMission && !autoMission.completedAt
            ? {
                ...autoMission,
                completedAt: new Date().toISOString(),
                outcome: "cancelled" as const,
                feedbackPending: true,
              }
            : null;
        if (!ended) {
          appendSystem("No auto mission is running in this chat.");
          return true;
        }
        setAutoMission(ended);
        setAutoFeedbackOpen(true);
        appendSystem("Auto mission ended. Rate it so the next one goes better.");
        return true;
      }
      if (sub === "status") {
        setInput("");
        appendSystem(
          autoMission && !autoMission.completedAt
            ? `Auto mission running since ${new Date(autoMission.startedAt).toLocaleString()} — ${autoMission.mission}`
            : "No auto mission is running in this chat.",
        );
        return true;
      }
      if (!args.trim()) {
        appendSystem(
          "Give it a mission — e.g. /auto clean up the failing tests in src/lib. It may ask a few clarifying questions up front, then works silently and only pings you again on completion or when blocked. Use /auto stop to end one early, /auto status to check.",
        );
        setInput("");
        return true;
      }
      const mission = args.trim();
      // First-run framing. /auto is the one command that changes the shape of
      // the conversation itself — the familiar stops answering until it is
      // finished — and silence is indistinguishable from a broken session if
      // nobody told you to expect it. So the first mission spends one beat
      // explaining the contract, with the command still loaded in the composer
      // so confirming costs a single keystroke.
      if (storage && !storage.getItem(AUTO_BRIEFED_KEY)) {
        try {
          storage.setItem(AUTO_BRIEFED_KEY, "1");
        } catch {
          /* storage unavailable — brief once per session rather than never */
        }
        appendSystem(
          [
            "Autonomous mission mode — how this goes:",
            "• It may ask everything it needs up front, then goes quiet and works. Silence means working, not stuck.",
            "• It comes back to you exactly twice-worth: when it finishes, or when it genuinely needs you (permissions, credentials, a call that is yours to make). Either way you get a notification, so you can close this and walk away.",
            "• It won't take an irreversible action on your behalf without asking first.",
            "• `/auto stop` ends it whenever you like; `/auto status` checks in without interrupting it.",
            "",
            "Press enter to start the mission.",
          ].join("\n"),
        );
        setInput(trimmed);
        return true;
      }
      setInput("");
      const record: AutoMissionRecord = {
        mission,
        familiarId,
        startedAt: new Date().toISOString(),
        notified: [],
        completedAt: null,
        outcome: null,
        lastActivityAt: Date.now(),
        feedbackPending: false,
      };
      writeAutoMission(sessionId, record, storage);
      setAutoMission(record);
      setAutoFeedbackOpen(false);
      void fetch(`/api/auto-mode/feedback?familiarId=${encodeURIComponent(familiarId)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { digest?: string } | null) => {
          setTimeout(() => sendRaw(buildAutoModeDirective(mission, json?.digest)), 0);
        })
        .catch(() => {
          setTimeout(() => sendRaw(buildAutoModeDirective(mission)), 0);
        });
      return true;
    }
    if (command === "/skill" || command === "/skills") {
      if (!args.trim()) {
        // Bare /skill or /skills: list everything (the inline picker shows the
        // same list while typing; this is the submitted fallback).
        appendSystem(formatSkillList(skills));
        setInput("");
        return true;
      }
      const invocation = resolveSkillInvocation(args, skills);
      if (!invocation) {
        // Keep the draft: an unknown skill is usually a typo, and clearing the
        // composer would destroy whatever else the operator had written.
        appendSystem(`Unknown skill "${args.trim()}". Type /skills to list the options.`);
        return true;
      }
      const { skill, args: skillArgs } = invocation;
      // A hinted skill submitted without arguments (and not already the exact
      // `/skill <id>` form — that means "run it anyway") autofills for editing.
      if (skill.argumentHint && !skillArgs && trimmed.toLowerCase() !== `/skill ${skill.id}`.toLowerCase()) {
        const next = `/skill ${skill.id} `;
        completeComposerText(next, next.length);
        return true;
      }
      setInput("");
      // Invoke by sending a directive to the active familiar's harness, which
      // owns Skill execution (mirrors the /run prompt-send pattern).
      setTimeout(() => sendRaw(buildSkillPrompt(skill, skillArgs), [], [], { draftText: trimmed }), 0);
      return true;
    }
    if (command === "/prompt" || command === "/prompts") {
      if (!args.trim()) {
        // Bare /prompt or /prompts: list everything (the inline picker shows
        // the same list while typing; this is the submitted fallback).
        appendSystem(formatPromptList(prompts));
        setInput("");
        return true;
      }
      const prompt = resolvePromptArg(args, prompts);
      if (!prompt) {
        appendSystem(`Unknown prompt "${args.trim()}". Type /prompts to list the options.`);
        setInput("");
        return true;
      }
      insertPrompt(prompt);
      return true;
    }
    if (command === "/save") {
      // Save links to the Research desk (cave-avrt): extract every http(s)
      // URL from the arguments, persist auto-organized, report the buckets.
      const urls = extractLinks(args);
      if (urls.length === 0) {
        appendSystem(
          "Paste one or more links — e.g. /save https://example.com/post. They're saved to the Research desk's Links shelf, auto-organized by kind.",
        );
        setInput("");
        return true;
      }
      setInput("");
      void fetch("/api/links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ urls, source: "chat" }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            added?: { category: string }[];
            duplicates?: string[];
            error?: string;
          } | null;
          if (!res.ok || !data?.ok) {
            appendSystem(`Couldn't save: ${data?.error ?? `HTTP ${res.status}`}`);
            return;
          }
          const added = data.added ?? [];
          const buckets = [...new Set(added.map((l) => LINK_CATEGORY_META[l.category as LinkCategory]?.label ?? l.category))];
          const dupes = data.duplicates?.length ?? 0;
          if (added.length === 0) {
            appendSystem(dupes > 0 ? "Already saved — the Research desk has those links." : "Nothing new to save.");
            return;
          }
          appendSystem(
            `Saved ${added.length} link${added.length === 1 ? "" : "s"} to the Research desk (${buckets.join(", ")})${dupes > 0 ? ` — ${dupes} already saved` : ""}.`,
          );
        })
        .catch(() => appendSystem("Couldn't save — is the desktop reachable?"));
      return true;
    }
    if (command === "/research") {
      // Chat-invoked research (#4808): this does NOT create a chat-local
      // research widget. It creates the same ResearchMission the Research Desk
      // creates, stamped with a chat origin naming this conversation, so the
      // run is one object the desk can work on and project back to here.
      const built = buildResearchChatRunInput({
        familiarId,
        sessionId: sessionId ?? "",
        intent: args,
      });
      if (!built.ok) {
        appendSystem(built.message);
        setInput("");
        return true;
      }
      setInput("");
      void createResearchMission(built.input)
        .then(async (result) => {
          if (!result.ok || !result.mission) {
            appendSystem(`Research couldn't start: ${result.error ?? "the run was refused"}`);
            return;
          }
          // Persist the run id on the turns, not a frozen copy of the card's UI
          // state (#4808): after a reload the inline projection rehydrates from
          // the canonical ResearchMission via researchRunId.
          const now = new Date().toISOString();
          const targetSessionId = currentSessionRef.current;
          const live = targetSessionId ? readLiveChatGeneration(targetSessionId) : null;
          const parentId = (live?.activeLeafId ?? activeLeafId) || null;
          const userTurn: Turn = {
            id: crypto.randomUUID(),
            parentId,
            role: "user",
            text: `/research ${args}`,
            createdAt: now,
            researchRunId: result.mission.id,
          };
          const assistantTurn: Turn = {
            id: crypto.randomUUID(),
            parentId: userTurn.id,
            role: "assistant",
            text: formatResearchRunStarted(result.mission),
            createdAt: now,
            researchRunId: result.mission.id,
          };
          updateLiveTurns((prev) => [...prev, userTurn, assistantTurn], assistantTurn.id);
          // The appended pair becomes the active path (same as the /image flow) so
          // the confirmation and its run card render immediately.
          setActiveLeafId(assistantTurn.id);
          if (targetSessionId) {
            invalidateConversation(targetSessionId);
            try {
              await fetch(`/api/chat/conversation/${encodeURIComponent(targetSessionId)}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  turns: [userTurn, assistantTurn],
                  activeLeafId: assistantTurn.id,
                  familiarId,
                  harness: modelHarness,
                }),
              });
            } catch {
              // Optimistic — the transcript already shows the run card.
            }
          }
        })
        .catch(() => appendSystem("Research couldn't start — is the desktop reachable?"));
      return true;
    }
    if (command === "/login") {
      setInput("");
      const label = runtimeDisplayLabel(modelHarness) ?? "This runtime";
      const signIn = runtimeSignIn(modelHarness);
      if (composerHostValue !== LOCAL_HOST_ID) {
        appendSystem(`This chat runs on ${composerHostValue}. Sign in to ${label} in a terminal on that computer.`);
      } else if (signIn) {
        setSignInFailure(signIn);
      } else {
        appendSystem(`Cave can’t open a sign-in for ${label}. Check its setup in Settings.`);
      }
      return true;
    }
    if (command === "/doctor" || command === "/daemon") {
      setInput("");
      void runCovenExec(command === "/doctor" ? "doctor" : "daemon");
      return true;
    }
    if (command === "/image") {
      if (!args.trim()) {
        appendSystem(
          "Describe the image to generate — e.g. /image a watercolor fox reading by candlelight. Provider and model come from Familiar Studio → Brain → Image generation.",
        );
        setInput("");
        return true;
      }
      setInput("");
      void runImageGeneration(args.trim());
      return true;
    }
    if (command === "/canvas") {
      if (!args.trim()) {
        // The Canvas page retired — /canvas generates inline; saved sketches live in the Canvas tab.
        appendSystem("Describe what to sketch — e.g. /canvas a pricing page with three tiers. Saved sketches live in the Canvas tab.");
        setInput("");
        return true;
      }
      setInput("");
      const wrapped = buildSketchPrompt(args);
      setTimeout(() => void sendRaw(args, [], [], { promptOverride: wrapped, draftText: trimmed }), 0);
      return true;
    }
    if (command === "/diagram") {
      const brief = args.trim();
      setInput("");
      const wrapped = buildDiagramGuidePrompt(brief);
      setTimeout(
        () => void sendRaw(brief || DIAGRAM_COMMAND_START, [], [], { promptOverride: wrapped, draftText: trimmed }),
        0,
      );
      return true;
    }
    // Workspace-level commands routed through the parent
    if (onSlashCommand?.(command, args)) {
      setInput("");
      return true;
    }
    // /run, /codex, /claude — fall through into a normal send
    if (command === "/run" || command === "/codex" || command === "/claude") {
      if (!args.trim()) return true;
      setInput("");
      setTimeout(() => sendRaw(args), 0);
      return true;
    }
    // Unknown slash command: surface inline rather than send to the harness
    appendSystem(`Unknown command: ${token}. Try /help.`);
    setInput("");
    return true;
  };

  return { runCovenExec, runImageGeneration, intentFromSlash };
}
