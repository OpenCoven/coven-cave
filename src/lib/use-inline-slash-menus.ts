"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  canonicalize,
  inlineSlashInvocation,
  matchSlash,
  replaceInlineSlashRange,
  type SlashCommand,
} from "@/lib/slash-commands";
import { modelSlashOptions } from "@/lib/slash-model";
import type { RuntimeModelOption } from "@/lib/runtime-models";
import { skillCommandMatches, skillSlashOptions, type SkillOption } from "@/lib/slash-skill";
import { promptSlashOptions, type PromptOption } from "@/lib/slash-prompt";
import { BUILTIN_PROMPTS } from "@/lib/prompt-defaults";
import { orderPrompts, readPromptFavorites, readPromptRecents } from "@/lib/prompt-prefs";
import { whenStartupSettled } from "@/lib/startup-gate";
import { sharedJsonFetch } from "@/lib/shared-json-fetch";

/**
 * The composer's inline slash menus: the `/command` listbox (with its Skills
 * group), and the `/model`, `/skill`, `/prompt` argument pickers.
 *
 * Why this exists: the chat composer (chat-view.tsx) and the home composer
 * (home-composer.tsx) each hand-rolled the identical menu machinery — the
 * caret-scoped matching rule, the skills/prompts fetches, the roving
 * index that runs from the command list into the Skills group, the shared
 * listbox id behind the textarea's combobox ARIA, Esc-dismiss with
 * typing-reopens, and the ↑↓/Tab/Enter keyboard branches. One implementation
 * keeps the two composers' command surface identical.
 *
 * What a pick *does* stays per-composer, by design, via callbacks:
 * - onPickModel: home toasts, chat appends a system line (both then clear);
 * - onPickSkill: home starts a new chat, chat sends in-thread;
 * - onInsertPrompt: both insert-for-editing (never send) — but with their own
 *   caret/announce plumbing;
 * - onRunCommand: each composer runs the highlighted slash intent;
 * - onNoMatchEnter: home falls through to submit; chat consumes and does
 *   nothing.
 *
 * `handleKeyDown` returns true when it consumed the event. It must NEVER own
 * Enter-send or Esc-cancel — chat's pinned ordering is: @-mention branch →
 * this hook → history recall → IME-guarded Enter-send → Esc busy-cancel.
 */
export function useInlineSlashMenus(opts: {
  text: string;
  setText: (t: string) => void;
  caret: number;
  onCompleteText?: (text: string, caret: number) => void;
  modelHarness: string;
  modelOptionsOverride?: RuntimeModelOption[];
  onPickModel: (id: string) => void;
  onPickSkill: (s: SkillOption) => void;
  onInsertPrompt: (p: PromptOption) => void;
  onRunCommand: (cmd: SlashCommand) => void;
  onNoMatchEnter?: () => void;
}): {
  skills: SkillOption[];
  prompts: PromptOption[];
  slashSuggestions: SlashCommand[];
  skillCommandRows: SkillOption[];
  modelOptions: RuntimeModelOption[] | null;
  skillOptions: SkillOption[] | null;
  promptOptions: PromptOption[] | null;
  modelMenuActive: boolean;
  skillMenuActive: boolean;
  promptMenuActive: boolean;
  menuOpen: boolean;
  slashIdx: number;
  setSlashIdx: (updater: number | ((i: number) => number)) => void;
  slashListboxId: string;
  dismiss: () => void;
  completeCommand: (command: string, appendSpace?: boolean) => void;
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
} {
  const { text, setText, caret, modelHarness, modelOptionsOverride } = opts;
  // Latest-ref for the pick callbacks (usePausablePoll pattern) so inline
  // arrows at the call site don't churn handleKeyDown's identity per render.
  const cbRef = useRef(opts);
  cbRef.current = opts;

  const [slashIdx, setSlashIdx] = useState(0);
  // Esc hides the menus for the current input; any edit brings them back.
  const [slashDismissed, setSlashDismissed] = useState(false);
  useEffect(() => {
    setSlashIdx(0);
    setSlashDismissed(false);
  }, [text]);

  const activeInvocation = useMemo(
    () => inlineSlashInvocation(text, caret),
    [text, caret],
  );
  const commandTokenActive = Boolean(
    activeInvocation && !/\s/.test(activeInvocation.input),
  );

  // Slash suggestions surface while the caret is inside a command token. The
  // token can appear after prose or on a later line.
  const slashMatches: SlashCommand[] = useMemo(() => {
    if (!activeInvocation || !commandTokenActive) return [];
    return matchSlash(activeInvocation.commandToken);
  }, [activeInvocation, commandTokenActive]);
  const slashSuggestions: SlashCommand[] = slashDismissed ? [] : slashMatches;

  // Skills for the inline `/skill` / `/skills` picker, from the local skill scan
  // (Coven skills + ~/.claude/skills). Read again when one is added.
  const [skills, setSkills] = useState<SkillOption[]>([]);
  useEffect(() => {
    let alive = true;
    // Shared across remounts (a familiar switch remounts the composer) (#5663).
    const load = (force = false) => {
      sharedJsonFetch<{ ok?: boolean; skills?: unknown }>("/api/skills/local", { force })
        .then(({ data: j }) => {
          if (alive && j?.ok && Array.isArray(j.skills)) setSkills(j.skills as SkillOption[]);
        })
        .catch(() => {
          /* offline → no inline skill picker (the command menu still works) */
        });
    };
    // Not needed until it is on screen: wait out app load (#5649).
    void whenStartupSettled().then(() => {
      if (alive) load();
    });
    const refresh = () => load(true);
    window.addEventListener("cave:skills-refresh", refresh);
    return () => {
      alive = false;
      window.removeEventListener("cave:skills-refresh", refresh);
    };
  }, []);
  // Prompt templates for the `/prompt` / `/prompts` picker. Seeded with the
  // built-ins so the picker works instantly (and offline); the fetch layers
  // in ~/.coven/prompts files and installed marketplace prompt packs.
  const [prompts, setPrompts] = useState<PromptOption[]>(BUILTIN_PROMPTS);
  useEffect(() => {
    let alive = true;
    // A saved or deleted template refreshes live; a remount reuses (#5663).
    const load = (force = false) => {
      sharedJsonFetch<{ ok?: boolean; prompts?: unknown }>("/api/prompts", { force })
        .then(({ data: j }) => {
          if (alive && j?.ok && Array.isArray(j.prompts)) setPrompts(j.prompts as PromptOption[]);
        })
        .catch(() => {
          /* offline → built-in templates only */
        });
    };
    // Not needed until it is on screen: wait out app load (#5649).
    void whenStartupSettled().then(() => {
      if (alive) load();
    });
    // Saving/deleting a user template broadcasts this event so every mounted
    // picker re-scans without a reload.
    const refresh = () => load(true);
    window.addEventListener("cave:prompts-refresh", refresh);
    return () => {
      alive = false;
      window.removeEventListener("cave:prompts-refresh", refresh);
    };
  }, []);

  // While typing "/model <partial>", the menu shows model options instead of
  // commands (an inline picker). null ⇒ not in /model arg position.
  const modelOptions = useMemo(
    () => (slashDismissed ? null : modelSlashOptions(activeInvocation?.input ?? "", modelHarness, modelOptionsOverride)),
    [activeInvocation, modelHarness, modelOptionsOverride, slashDismissed],
  );
  const modelMenuActive = (modelOptions?.length ?? 0) > 0;
  // Inline `/skill` / `/skills` picker — null ⇒ not in a skill-picker position.
  const skillOptions = useMemo(
    () => (slashDismissed ? null : skillSlashOptions(activeInvocation?.input ?? "", skills)),
    [activeInvocation, skills, slashDismissed],
  );
  const skillMenuActive = (skillOptions?.length ?? 0) > 0;
  // Inline `/prompt` / `/prompts` picker — null ⇒ not in a prompt-picker
  // position. Options rank favorites > recent inserts > scan order; the prefs
  // are re-read per keystroke (tiny localStorage arrays) so an insert reranks
  // the very next open.
  const promptOptions = useMemo(() => {
    if (slashDismissed) return null;
    const options = promptSlashOptions(activeInvocation?.input ?? "", prompts);
    return options ? orderPrompts(options, readPromptFavorites(), readPromptRecents()) : null;
  }, [activeInvocation, prompts, slashDismissed]);
  const promptMenuActive = (promptOptions?.length ?? 0) > 0;
  // Skills surfaced directly in the command menu — typing `/revi` at the caret
  // finds the code-review skill without the /skill prefix.
  const skillCommandRows: SkillOption[] = useMemo(() => {
    if (slashDismissed || !activeInvocation || !commandTokenActive) return [];
    return skillCommandMatches(activeInvocation.commandToken, skills);
  }, [activeInvocation, commandTokenActive, skills, slashDismissed]);

  // The slash-command, /model, /skill and /prompt pickers are mutually
  // exclusive inline listboxes sharing one listbox id, so the composer's
  // combobox ARIA tracks whichever is open. The id is per-mount — the home
  // and chat composers can be mounted simultaneously.
  const menuOpen = modelMenuActive || skillMenuActive || promptMenuActive || slashSuggestions.length > 0 || skillCommandRows.length > 0;
  const slashListboxId = useId();

  const dismiss = useCallback(() => setSlashDismissed(true), []);
  const completeRange = useCallback(
    (start: number, end: number, replacement: string) => {
      const completed = replaceInlineSlashRange(text, start, end, replacement);
      if (opts.onCompleteText) opts.onCompleteText(completed.text, completed.caret);
      else setText(completed.text);
    },
    [opts.onCompleteText, setText, text],
  );
  const completeCommand = useCallback(
    (command: string, appendSpace = false) => {
      if (!activeInvocation) return;
      const suffixStartsWithSpace = /\s/.test(text[activeInvocation.tokenEnd] ?? "");
      const replacement = `${command}${appendSpace && !suffixStartsWithSpace ? " " : ""}`;
      completeRange(
        activeInvocation.start,
        activeInvocation.tokenEnd,
        replacement,
      );
    },
    [activeInvocation, completeRange, text],
  );
  const completeInvocation = useCallback(
    (replacement: string) => {
      if (!activeInvocation) return;
      let replacementEnd = activeInvocation.caret;
      while (replacementEnd < text.length && !/\s/.test(text[replacementEnd] ?? "")) {
        replacementEnd += 1;
      }
      completeRange(activeInvocation.start, replacementEnd, replacement);
    },
    [activeInvocation, completeRange, text],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      // Escape closes whichever menu is open — the menu footers advertise
      // "esc cancel", and typing re-opens it (slashDismissed resets on text).
      // Callers order this after any higher-precedence branch (chat: the
      // @-mention picker) and before Esc-busy-cancel, so a dismissed menu
      // never costs a live stream.
      if (e.key === "Escape" && menuOpen) {
        e.preventDefault();
        setSlashDismissed(true);
        return true;
      }
      // Inline model picker takes priority when "/model <partial>" is open.
      if (modelMenuActive && modelOptions) {
        const opts = modelOptions;
        if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => Math.min(i + 1, opts.length - 1)); return true; }
        if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => Math.max(i - 1, 0)); return true; }
        if (e.key === "Tab") { e.preventDefault(); const m = opts[slashIdx]; if (m) completeInvocation(`/model ${m.id}`); return true; }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const m = opts[slashIdx];
          if (m) cbRef.current.onPickModel(m.id);
          return true;
        }
      }
      // Inline skill picker ("/skill <partial>" or "/skills").
      if (skillMenuActive && skillOptions) {
        const opts = skillOptions;
        if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => Math.min(i + 1, opts.length - 1)); return true; }
        if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => Math.max(i - 1, 0)); return true; }
        if (e.key === "Tab") { e.preventDefault(); const s = opts[slashIdx]; if (s) completeInvocation(`/skill ${s.id}`); return true; }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const s = opts[slashIdx];
          if (s) cbRef.current.onPickSkill(s);
          return true;
        }
      }
      // Inline prompt picker ("/prompt <partial>" or "/prompts") — Enter
      // INSERTS the template into the composer for editing, never a start.
      if (promptMenuActive && promptOptions) {
        const opts = promptOptions;
        if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => Math.min(i + 1, opts.length - 1)); return true; }
        if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => Math.max(i - 1, 0)); return true; }
        if (e.key === "Tab") { e.preventDefault(); const p = opts[slashIdx]; if (p) completeInvocation(`/prompt ${p.id}`); return true; }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const p = opts[slashIdx];
          if (p) cbRef.current.onInsertPrompt(p);
          return true;
        }
      }
      // Slash-command menu. One roving index across commands, then the Skills
      // group beneath them.
      if (slashSuggestions.length > 0 || skillCommandRows.length > 0) {
        const total = slashSuggestions.length + skillCommandRows.length;
        const skillAt = (i: number): SkillOption | undefined =>
          skillCommandRows[i - slashSuggestions.length];
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashIdx((i) => Math.min(i + 1, total - 1));
          return true;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashIdx((i) => Math.max(i - 1, 0));
          return true;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          const cmd = slashSuggestions[slashIdx];
          const s = skillAt(slashIdx);
          if (cmd) completeCommand(cmd.name, Boolean(cmd.argPlaceholder));
          else if (s) completeCommand(`/skill ${s.id}`, true);
          return true;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const cmd = slashSuggestions[slashIdx];
          const s = skillAt(slashIdx);
          // A slash that follows prose completes; only a slash that OWNS the
          // draft runs. inlineSlashInvocation deliberately opens this menu
          // mid-draft ("commands after prose or on later lines"), and running
          // an intent from there throws away everything the user typed —
          // /clear additionally wipes the whole transcript, and 19 of the 31
          // commands declare no argPlaceholder, so they skipped the
          // autocomplete guard below and executed on the first Enter
          // (cave-y7rg0). Completing instead keeps Enter non-destructive
          // wherever the draft is more than the command itself.
          const commandOwnsDraft = (activeInvocation?.start ?? 0) === 0;
          // Within a command-owned draft, autocomplete first when the command
          // takes an argument and the token isn't already that command (like
          // Tab), so the user can fill in args; otherwise run it.
          if (
            cmd &&
            (!commandOwnsDraft ||
              (cmd.argPlaceholder &&
                canonicalize(activeInvocation?.commandToken ?? "") !== cmd.name))
          ) {
            completeCommand(cmd.name, Boolean(cmd.argPlaceholder));
          } else if (cmd) {
            cbRef.current.onRunCommand(cmd);
          } else if (s) {
            cbRef.current.onPickSkill(s);
          } else {
            cbRef.current.onNoMatchEnter?.();
          }
          return true;
        }
      }
      return false;
    },
    [
      menuOpen,
      modelMenuActive,
      modelOptions,
      skillMenuActive,
      skillOptions,
      promptMenuActive,
      promptOptions,
      slashSuggestions,
      skillCommandRows,
      slashIdx,
      text,
      setText,
      completeCommand,
      completeInvocation,
      activeInvocation,
    ],
  );

  return {
    skills,
    prompts,
    slashSuggestions,
    skillCommandRows,
    modelOptions,
    skillOptions,
    promptOptions,
    modelMenuActive,
    skillMenuActive,
    promptMenuActive,
    menuOpen,
    slashIdx,
    setSlashIdx,
    slashListboxId,
    dismiss,
    completeCommand,
    handleKeyDown,
  };
}
