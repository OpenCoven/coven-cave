"use client";

import "@xterm/xterm/css/xterm.css";
import "@/styles/bottom-terminal-find.css";

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type React from "react";
import { useTauriPlatform } from "@/lib/tauri-platform";
import { useIsCoarsePointer } from "@/lib/use-viewport";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import { TerminalKeyBar } from "@/components/terminal-key-bar";
import { createTerminalPtyLifetime } from "@/lib/terminal-pty-lifetime";
import { PtyWsBridge } from "@/lib/pty-ws-bridge";
import { stopTerminalThread, terminalThreadStopped } from "@/lib/terminal-thread-stop";
import { terminalFailureReason, terminalNoticeCopy, type TerminalNotice } from "@/lib/terminal-notice";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icon";
import { useAnnouncer } from "@/components/ui/live-region";

// Bottom terminal pane — xterm.js in the browser, hooked up to a
// portable-pty session on the Rust side (see src-tauri/src/pty.rs).
//
// Desktop Tauri uses native pty.* commands. Browser dev/prod uses the
// WebSocket PTY bridge (server.ts /api/pty-ws). Tauri-mobile (iOS, Android)
// cannot spawn a local shell, but its webview points at a remote Cave
// server — so it rides the same WebSocket bridge and gets a shell there.

// Screen-reader mirror: xterm renders to a <canvas>, which is opaque to AT.
// We keep an offscreen text mirror of recent PTY output (ANSI stripped) and
// expose it as a polite live region. Capped + debounced so fast streams
// (e.g. `cargo build`) don't flood SR or thrash React.
const MIRROR_LINES = 50;
const MIRROR_DEBOUNCE_MS = 250;
// While the pane is hidden (keepalive) the mirror isn't re-rendered; cap the
// buffered text so a busy background stream can't grow it without bound before
// the pane is next shown (the flush trims to MIRROR_LINES anyway).
const MIRROR_PENDING_CAP = 16384;
// ResizeObserver fires every frame during a divider drag / window resize, and
// each callback used to push pty_resize immediately — a SIGWINCH storm to the
// shell (and to every hidden keepalive pane, which keeps full size at inset:0).
// The local xterm refit stays per-callback for smooth visuals; only the PTY
// push is throttled to this window, and skipped when the size didn't change.
const RESIZE_PUSH_DEBOUNCE_MS = 150;
// The xterm lazy-import + PTY handshake is "a few seconds"; well past that with
// no connection means startup hung (a wedged native command, a transport await
// that never settled, or `platform` never resolving off "unknown"). Surface a
// Retry rather than spinning forever.
const START_WATCHDOG_MS = 15_000;
const DESKTOP_COMMAND_TIMEOUT_MS = 8_000;
const DESKTOP_HEALTH_INTERVAL_MS = 5_000;

export type TerminalHealth = "starting" | "healthy" | "recovering" | "failed";

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function stripAnsi(text: string): string {
  return text
    // CSI: ESC [ params letter
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    // OSC: ESC ] ... BEL or ESC \
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    // Other C0 control chars except newline (\n=0x0a) and tab (\x09).
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}

type TauriBridge = {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: <T>(
    event: string,
    handler: (e: { payload: T }) => void,
  ) => Promise<() => void>;
};

async function loadTauri(): Promise<TauriBridge | null> {
  if (typeof window === "undefined") return null;
  // @ts-expect-error Tauri injects this at runtime
  if (!window.__TAURI_INTERNALS__) return null;
  const [{ invoke }, { listen }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
  ]);
  return { invoke, listen };
}

function themeColorToken(name: string): string {
  if (typeof window === "undefined") return `var(${name})`;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || `var(${name})`;
}

function searchDecorations() {
  const warning = themeColorToken("--color-warning");
  const accent = themeColorToken("--accent-presence");
  return {
    matchBackground: warning,
    activeMatchBackground: accent,
    matchOverviewRuler: warning,
    activeMatchColorOverviewRuler: accent,
  } as const;
}

type XtermBundle = {
  term: import("@xterm/xterm").Terminal;
  fit: import("@xterm/addon-fit").FitAddon;
  search: import("@xterm/addon-search").SearchAddon;
};

// Shared resize handling for both transports: refit the local xterm on every
// observer callback (cheap; keeps the canvas crisp during divider drags), but
// throttle the PTY push (SIGWINCH to the shell) to RESIZE_PUSH_DEBOUNCE_MS and
// skip it for hidden panes and unchanged cols/rows. Hidden keepalive panes sit
// at inset:0 so they'd otherwise mirror every window resize straight to N
// background shells.
function makeResizer(
  term: import("@xterm/xterm").Terminal,
  fit: import("@xterm/addon-fit").FitAddon,
  isVisible: () => boolean,
  push: (cols: number, rows: number) => void,
) {
  let last = { cols: -1, rows: -1 };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    timer = null;
    // Hidden pane: local fit already happened (so reveal is crisp); the PTY
    // learns the size on the next visible resize instead.
    if (!isVisible()) return;
    const { cols, rows } = term;
    if (cols === last.cols && rows === last.rows) return;
    last = { cols, rows };
    push(cols, rows);
  };
  const doResize = () => {
    try {
      fit.fit();
    } catch { /* harmless mid-tear-down */ }
    if (timer == null) timer = setTimeout(fire, RESIZE_PUSH_DEBOUNCE_MS);
  };
  const dispose = () => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return { doResize, dispose };
}

// Build the xterm instance + addons shared by both transports (Tauri IPC and the
// WebSocket bridge). The two effects differ only in how bytes flow to/from the
// PTY; the terminal, fit/links/search addons, result reporting, and the ⌘F
// find-bar key handler are identical, so they live here once. JSX-free.
async function createXterm(
  wrap: HTMLDivElement,
  handlers: {
    /** SearchAddon result count changed — drives the n/N counter. */
    onResults: (index: number, count: number) => void;
    /** ⌘F / Ctrl+F pressed inside the terminal — open the find bar. */
    onRequestFind: () => void;
    /** prefers-reduced-motion at creation time — disables cursor blink. */
    reducedMotion?: boolean;
    /** A key the HOST owns even while the terminal has focus — xterm skips it
     *  and the event reaches the page. Without one, a focused terminal holds
     *  the keyboard: xterm consumes Tab and Shift+Tab (#5729). */
    releaseKey?: (event: KeyboardEvent) => boolean;
  },
): Promise<XtermBundle> {
  const [{ Terminal }, { FitAddon }, { WebLinksAddon }, { SearchAddon }] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/addon-web-links"),
    import("@xterm/addon-search"),
  ]);

  const term = new Terminal({
    fontFamily:
      'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 1.2,
    // A permanently blinking cursor is exactly the kind of continuous motion
    // prefers-reduced-motion opts out of; kept in sync after creation too.
    cursorBlink: !handlers.reducedMotion,
    // Required for the search addon's match decorations (highlights + count).
    allowProposedApi: true,
    theme: {
      background: "oklch(0.22 0.006 291)",
      foreground: "#e6e6f0",
      cursor: "#9386d0",
      selectionBackground: "rgba(147,134,208,0.35)",
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon());
  const search = new SearchAddon();
  term.loadAddon(search);
  search.onDidChangeResults((e) => {
    handlers.onResults(e.resultIndex >= 0 ? e.resultIndex + 1 : 0, e.resultCount);
  });
  // ⌘F / Ctrl+F opens the in-buffer find bar instead of the browser's.
  term.attachCustomKeyEventHandler((e) => {
    if (handlers.releaseKey?.(e)) return false;
    if (e.type === "keydown" && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      handlers.onRequestFind();
      return false;
    }
    return true;
  });
  term.open(wrap);
  try {
    fit.fit();
  } catch {
    /* DOM not ready yet — first resize event will recover */
  }
  return { term, fit, search };
}

/** Imperative handle for writing into a pane's PTY from outside it — the
 *  Coding Desk's broadcast input (cave-98o51). Deliberately write-only: it
 *  reuses the transport this pane already owns rather than adding a second PTY
 *  API, and a write made through it does NOT re-fire `onUserInput`, so a
 *  broadcast can never echo back into the pane that produced it. */
export type TerminalWriterHandle = {
  write: (data: string) => void;
};

/** How many mounted terminals show each PTY thread. */
const mountedThreads = new Map<string, number>();

/**
 * Whether a terminal on this page shows the thread now (#5795). The Coding
 * Desk's cap on live shells stops only shells nobody is looking at: Chat's
 * rail shows the same `cave.rail.<id>` shell, and its own owner stops it.
 */
export function terminalThreadMounted(threadId: string): boolean {
  return (mountedThreads.get(threadId) ?? 0) > 0;
}

/**
 * Whether a terminal that starts may take focus (#5781): when nothing else
 * has it, or it's already in the terminal's own host (the Coding Desk's
 * drawer and its bar, the chat rail's terminal). A shell attaching a moment
 * after the desk came back took focus from the session picker or the
 * composer, and keystrokes went to the shell. An opener the user just used
 * moves focus into the host (#5795), so the shell they asked for takes it.
 */
function mayTakeStartupFocus(wrap: HTMLElement | null): boolean {
  const current = typeof document === "undefined" ? null : document.activeElement;
  if (!current || current === document.body) return true;
  const host = wrap?.closest("[data-terminal-host]") ?? wrap;
  return Boolean(host?.contains(current));
}

export function BottomTerminal({
  threadId,
  active = true,
  visible = active,
  projectRoot,
  label,
  onUserInput,
  writerRef,
  onHealthChange,
  onReady,
  disposeOnUnmount = false,
  useServerPty = false,
  releaseKey,
}: {
  threadId: string;
  /** Run on the Cave server that owns the managed harness and its login. */
  useServerPty?: boolean;
  /** This pane has keyboard focus (drives refit + refocus on activation). */
  active?: boolean;
  /** This pane is rendered on-screen. True for EVERY pane of a visible split
   *  (not just the focused one) so the screen-reader mirror keeps flowing for
   *  visible-but-unfocused panes; false only for hidden keepalive mounts.
   *  Defaults to `active` for single-pane hosts. */
  visible?: boolean;
  projectRoot?: string;
  /** Human-readable pane name so AT can tell split
   *  panes apart — names the terminal region and its screen-reader mirror. */
  label?: string;
  /** Keystrokes the USER typed here, after sticky-Ctrl folding — the source
   *  side of broadcast input. Never fires for writes made via `writerRef`. */
  onUserInput?: (data: string) => void;
  /** Exposes {@link TerminalWriterHandle} so a split host can mirror input in. */
  writerRef?: React.Ref<TerminalWriterHandle>;
  onHealthChange?: (health: TerminalHealth) => void;
  /** Runs once per attachment attempt (including Retry), after its writer is
   * ready. Automatic socket reconnects do not repeat startup input. */
  onReady?: (writer: TerminalWriterHandle) => void;
  /** Temporary dialogs own their shell, including late startup/reconnect. */
  disposeOnUnmount?: boolean;
  /** Keys the host handles even while this terminal has focus (its own
   *  toggle, say). Read live, so a rebinding applies without a remount. */
  releaseKey?: (event: KeyboardEvent) => boolean;
}) {
  const releaseKeyRef = useRef(releaseKey);
  releaseKeyRef.current = releaseKey;
  useEffect(() => {
    mountedThreads.set(threadId, (mountedThreads.get(threadId) ?? 0) + 1);
    return () => {
      const left = (mountedThreads.get(threadId) ?? 1) - 1;
      if (left > 0) mountedThreads.set(threadId, left);
      else mountedThreads.delete(threadId);
    };
  }, [threadId]);
  // Connection transitions are written into the terminal (and its polite
  // mirror) as dim ANSI, where a disconnect can be buried under output — mirror
  // them to the shared assertive live region so AT interrupts with the status.
  const { announce: srAnnounce } = useAnnouncer();
  // The live transport's "send these bytes to the PTY" closure, republished by
  // whichever path (Tauri command or WebSocket bridge) actually connected.
  // Null while disconnected, so a broadcast write during a reconnect is a
  // no-op rather than a crash.
  const sendToPtyRef = useRef<((data: string) => void) | null>(null);
  const onUserInputRef = useRef(onUserInput);
  onUserInputRef.current = onUserInput;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useImperativeHandle(
    writerRef,
    () => ({ write: (data: string) => sendToPtyRef.current?.(data) }),
    [],
  );
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const termRef = useRef<import("@xterm/xterm").Terminal | null>(null);
  // In-buffer search (⌘F): the SearchAddon searches the rendered scrollback —
  // read-only over the buffer, so it never touches the PTY transport.
  const searchRef = useRef<import("@xterm/addon-search").SearchAddon | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findInfo, setFindInfo] = useState<{ index: number; count: number }>({ index: 0, count: 0 });
  // Ties the (non-live) match counter to the find input via aria-describedby.
  const findCountId = useId();
  // Touch accessory key bar: soft keyboards lack Esc/Tab/Ctrl/arrows. Only shown
  // on coarse pointers. Ctrl is sticky — the toggle flips ctrlStickyRef, and the
  // onData handler (set up once at mount) reads the ref to transform the next
  // typed character into its control code. clearCtrlRef lets that handler reset
  // the visual state from inside its stable closure.
  const isCoarse = useIsCoarsePointer();
  // Reactive: flipping the OS setting stops/starts the blink without a
  // remount (xterm applies option changes live). The ref feeds the async
  // createXterm calls so the initial value is right without re-running them.
  const reducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.cursorBlink = !reducedMotion;
  }, [reducedMotion]);
  const [ctrlActive, setCtrlActive] = useState(false);
  const ctrlStickyRef = useRef(false);
  const clearCtrlRef = useRef<() => void>(() => {});
  clearCtrlRef.current = () => {
    ctrlStickyRef.current = false;
    setCtrlActive(false);
  };
  // Sticky Ctrl (mobile key bar): fold the next single character into its C0
  // control code (Ctrl-C, Ctrl-A, …), then drop back to normal input.
  //
  // Shared by BOTH transports on purpose. This used to live inline in the
  // Tauri desktop handler only, which meant the key bar — a touch affordance —
  // did nothing on the WS bridge, the transport iOS, Android and the browser
  // actually use: Ctrl-C sent a literal "c". Folding once here also keeps the
  // `onUserInput` contract honest, since broadcast must mirror the folded
  // bytes so a sibling pane receives Ctrl-C as Ctrl-C.
  const foldStickyCtrlRef = useRef<(data: string) => string>((data) => data);
  foldStickyCtrlRef.current = (data: string) => {
    if (!ctrlStickyRef.current || data.length !== 1) return data;
    const code = data.toUpperCase().charCodeAt(0);
    clearCtrlRef.current();
    return code >= 0x40 && code <= 0x5f ? String.fromCharCode(code & 0x1f) : data;
  };
  const sendKey = useCallback((seq: string) => {
    const term = termRef.current;
    if (!term) return;
    term.focus();
    term.input(seq);
  }, []);
  const toggleCtrl = useCallback(() => {
    setCtrlActive((on) => {
      const next = !on;
      ctrlStickyRef.current = next;
      return next;
    });
    termRef.current?.focus();
  }, []);
  const runFind = useCallback((direction: 1 | -1, term?: string) => {
    const q = term ?? findInputRef.current?.value ?? "";
    if (!q) {
      searchRef.current?.clearDecorations();
      setFindInfo({ index: 0, count: 0 });
      return;
    }
    const opts = { decorations: searchDecorations() };
    if (direction === 1) searchRef.current?.findNext(q, opts);
    else searchRef.current?.findPrevious(q, opts);
  }, []);
  // Open the find bar and select its input. Shared by the ⌘F key handler and
  // the touch Find button (soft keyboards can't produce the ⌘F chord).
  const openFind = useCallback(() => {
    setFindOpen(true);
    requestAnimationFrame(() => findInputRef.current?.select());
  }, []);
  const closeFind = useCallback(() => {
    setFindOpen(false);
    searchRef.current?.clearDecorations();
    setFindInfo({ index: 0, count: 0 });
    termRef.current?.focus();
  }, []);
  const wsBridgeRef = useRef<PtyWsBridge | null>(null);
  // Keep a ref to projectRoot so the PTY-start effect always reads the latest
  // value, even when it arrives asynchronously after initial mount.
  const projectRootRef = useRef<string | undefined>(projectRoot);
  useEffect(() => { projectRootRef.current = projectRoot; }, [projectRoot]);
  const [unavailable, setUnavailable] = useState(false);
  // Goes true once the xterm is open and the PTY (native or WS) has connected.
  // Until then the pane shows a "Starting terminal…" overlay instead of looking
  // blank during the lazy xterm import + WebSocket handshake (~a few seconds).
  const [ready, setReady] = useState(false);
  // Startup never resolved — a thrown/hung transport await, or `platform` stuck
  // at "unknown" so neither transport effect ran. Surfaced (with Retry) instead
  // of an indefinite "Starting terminal…" spinner. `retryNonce` re-runs the
  // transport effects when the user retries.
  const [startError, setStartError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  // A pane that was running and no longer simply is: dropped, taken by another
  // window, or its shell ended. Shown under the output with a way back; these
  // used to reach screen readers only, over a pane that looked alive (#7104).
  const [notice, setNotice] = useState<TerminalNotice | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const [health, setHealth] = useState<TerminalHealth>("starting");
  const onHealthChangeRef = useRef(onHealthChange);
  onHealthChangeRef.current = onHealthChange;
  useEffect(() => {
    onHealthChangeRef.current?.(health);
  }, [health]);
  // useTauriPlatform() resolves async and starts at "unknown". Desktop uses
  // Tauri IPC; browser dev/prod AND Tauri-mobile use the WebSocket PTY
  // bridge — the mobile webview is served by a remote Cave server, and the
  // bridge opens the shell on that machine.
  const hostPlatform = useTauriPlatform();
  const platform = useServerPty && hostPlatform === "desktop" ? "browser" : hostPlatform;
  // Screen-reader mirror state: see comment block near top of file.
  const [mirrorLines, setMirrorLines] = useState<string[]>([]);
  const pendingMirrorRef = useRef<string>("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const decoderRef = useRef<TextDecoder | null>(null);
  if (!decoderRef.current) {
    decoderRef.current = new TextDecoder("utf-8", { fatal: false });
  }
  // Mirror `visible` into a ref so the byte handlers and resize observers
  // (registered once per mount) can read the current value without
  // re-subscribing. `active` (focus) deliberately does NOT gate the mirror:
  // a visible-but-unfocused split pane must keep announcing output.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const flushMirror = useCallback(() => {
    flushTimerRef.current = null;
    const pending = pendingMirrorRef.current;
    pendingMirrorRef.current = "";
    if (!pending) return;
    setMirrorLines((prev) => {
      const combined = (prev.join("\n") + pending).split("\n");
      return combined.slice(-MIRROR_LINES);
    });
  }, []);

  const pushToMirror = useCallback(
    (bytes: Uint8Array) => {
      if (!decoderRef.current) return;
      // Keep decoding even while hidden so the streaming decoder state stays
      // consistent — but don't re-render the (sr-only, aria-live=polite) mirror
      // off-screen: a busy background stream otherwise re-rendered the 50-line
      // mirror every 250ms while the terminal wasn't even visible. Buffer
      // (bounded) and drain when the pane is next shown.
      const text = stripAnsi(
        decoderRef.current.decode(bytes, { stream: true }),
      );
      if (!text) return;
      pendingMirrorRef.current += text;
      if (!visibleRef.current) {
        if (pendingMirrorRef.current.length > MIRROR_PENDING_CAP) {
          pendingMirrorRef.current = pendingMirrorRef.current.slice(-MIRROR_PENDING_CAP);
        }
        return;
      }
      if (flushTimerRef.current == null) {
        flushTimerRef.current = setTimeout(flushMirror, MIRROR_DEBOUNCE_MS);
      }
    },
    [flushMirror],
  );

  const log = (...a: unknown[]) => {
    console.info(`[BottomTerminal:${threadId}]`, ...a);
    try {
      const inv = (typeof window !== "undefined" ? window : ({} as any))
        .__TAURI_INTERNALS__?.invoke;
      if (typeof inv === "function") {
        inv("webview_probe_report", {
          report: JSON.stringify({
            kind: "bottom-terminal-log",
            threadId,
            msg: a
              .map((x) => (typeof x === "string" ? x : JSON.stringify(x)))
              .join(" "),
            ts: new Date().toISOString(),
          }),
        }).catch(() => {});
      }
    } catch { /* ignore */ }
  };
  // Also forward every BottomTerminal log line back to Rust so we can read
  // them in the tauri-dev stderr without needing WebView devtools.

  // Drain output buffered while the pane was hidden as soon as it's shown —
  // independent of focus, so every pane of a revealed split resumes announcing.
  useEffect(() => {
    if (visible) flushMirror();
  }, [visible, flushMirror]);

  // Re-fit + refocus whenever this terminal becomes the active (focused) pane.
  // Its first activation is its start, which takes focus only by the startup
  // rule (#5781); a pane the user switches to later always does.
  const activatedRef = useRef(false);
  useEffect(() => {
    if (active) {
      const first = !activatedRef.current;
      activatedRef.current = true;
      const id = requestAnimationFrame(() => {
        if (first && !mayTakeStartupFocus(wrapRef.current)) return;
        fitRef.current?.();
        termRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [active]);

  // Startup watchdog: covers every way the terminal can stall before `ready` —
  // a native pty_* command that never returns, a transport await that throws/
  // hangs, or `platform` stuck at "unknown" so neither transport effect runs.
  // Without this the user just stares at "Starting terminal…" forever.
  useEffect(() => {
    if (ready || unavailable || startError) return;
    const id = setTimeout(() => {
      setStartError("The terminal didn't finish starting — the shell backend isn't responding.");
      setHealth("failed");
      log("startup watchdog fired", { platform, retryNonce });
    }, START_WATCHDOG_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, unavailable, startError, platform, retryNonce]);

  // Re-run the transport effects (retryNonce is in their deps) and reset the
  // overlay state so the watchdog re-arms.
  const retryStart = useCallback(() => {
    setStartError(null);
    setNotice(null);
    setUnavailable(false);
    setReady(false);
    setHealth("recovering");
    setRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    // The pty.* Tauri commands are only registered on desktop. Browser and
    // Tauri-mobile use the WebSocket-bridge effect below instead.
    if (platform !== "desktop") return;
    setReady(false);
    setNotice(null);
    setHealth(retryNonce > 0 ? "recovering" : "starting");

    const lifetime = createTerminalPtyLifetime(threadId, disposeOnUnmount);
    const ptyThreadId = lifetime.threadId;
    let disposed = false;
    let cleanup: (() => void) | null = null;
    let healthTimer: ReturnType<typeof setInterval> | null = null;
    // What startup has made so far (#5756). An unmount mid-start used to find
    // `cleanup` still unset and dispose nothing: the xterm, kept by its
    // listeners, held the whole detached desk alive, one per session switch.
    const made: Array<() => void> = [];
    const own = (dispose: () => void) => {
      if (disposed) dispose();
      else made.push(dispose);
    };

    void (async () => {
     try {
      // Skip all logs in browser dev — only log when Tauri is actually present
      const inTauri = typeof window !== "undefined" && !!(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      if (inTauri) log("mount: loading tauri bridge");
      const bridge = await loadTauri();
      if (!bridge) {
        // Running outside Tauri (browser dev) — skip logging, just show placeholder
        if (!disposed) setUnavailable(true);
        return;
      }
      log("mount: tauri bridge ready");

      // Lazy-load + build xterm (only on the client + inside Tauri so SSR and
      // the in-browser dev path don't pull it in). Shared with the WS path.
      const { term, fit, search } = await createXterm(wrap, {
        onResults: (index, count) => setFindInfo({ index, count }),
        onRequestFind: openFind,
        reducedMotion: reducedMotionRef.current,
        releaseKey: (event) => releaseKeyRef.current?.(event) ?? false,
      });
      own(() => term.dispose());
      if (disposed) return;
      termRef.current = term;
      searchRef.current = search;
      log("xterm opened", { cols: term.cols, rows: term.rows });

      let stopped = false;
      // Attach-to-running comes first: tab switches remount this component
      // (the keepalive container is a different React parent), and the PTY
      // deliberately survives unmounts. Replaying the Rust-side scrollback
      // ring BEFORE registering the live listener restores the screen instead
      // of presenting a blank-but-alive shell. A byte that lands in the gap
      // between snapshot and listen is lost from the view (not the shell) —
      // acceptable for an idle tab switch.
      const running = await bridge.invoke<string[]>("pty_list").catch((err) => {
        log("pty_list FAILED", err);
        return [] as string[];
      });
      log("pty_list →", running);
      const attachToRunning = running.includes(ptyThreadId);
      if (attachToRunning) {
        const snapshot = await bridge
          .invoke<number[]>("pty_snapshot", { threadId: ptyThreadId })
          .catch(() => [] as number[]);
        if (snapshot.length > 0) {
          const bytes = new Uint8Array(snapshot);
          term.write(bytes);
          pushToMirror(bytes);
        }
      }
      const unlistenData = await bridge.listen<{
        thread_id: string;
        bytes: number[];
      }>("pty:data", (e) => {
        if (e.payload.thread_id !== ptyThreadId) return;
        const bytes = new Uint8Array(e.payload.bytes);
        term.write(bytes);
        pushToMirror(bytes);
      });
      const unlistenExit = await bridge.listen<{
        thread_id: string;
        code: number | null;
      }>("pty:exit", (e) => {
        if (e.payload.thread_id !== ptyThreadId) return;
        log("pty:exit", e.payload);
        stopped = true;
        const exitMsg = `\r\n\x1b[2m[exit ${e.payload.code ?? 0}]\x1b[0m\r\n`;
        term.write(exitMsg);
        pushToMirror(new TextEncoder().encode(exitMsg));
        setNotice({ kind: "exited", code: e.payload.code ?? 0 });
      });
      own(unlistenData);
      own(unlistenExit);
      if (disposed) return;
      log("pty:data + pty:exit listeners registered");

      // Pipe user input back to the PTY.
      // Tauri command parameters are camelCase on the JS side by default.
      // The nested pty_start options object below is a Rust struct, so its
      // fields intentionally stay snake_case for Serde.
      const writeToPty = (out: string) => {
        if (stopped) return;
        void bridge.invoke("pty_write", {
          threadId: ptyThreadId,
          bytes: Array.from(new TextEncoder().encode(out)),
        }).catch((err) => log("pty_write FAILED", err));
      };
      sendToPtyRef.current = writeToPty;
      const onDataDispose = term.onData((data) => {
        if (stopped) return;
        const out = foldStickyCtrlRef.current(data);
        writeToPty(out);
        // Broadcast mirrors the FOLDED bytes, so a Ctrl-C typed on the mobile
        // key bar reaches sibling panes as a Ctrl-C rather than a literal "c".
        onUserInputRef.current?.(out);
      });
      own(() => onDataDispose.dispose());

      // The pane closed while this was starting (#5756): start nothing.
      if (terminalThreadStopped(threadId)) return;
      if (!attachToRunning) {
        log("pty_start: invoking with projectRoot=", projectRootRef.current);
        try {
          await withTimeout(
            lifetime.run(() => bridge.invoke("pty_start", {
              options: {
                thread_id: ptyThreadId,
                project_root: projectRootRef.current ?? null,
                cols: term.cols,
                rows: term.rows,
              },
            }), () => bridge.invoke("pty_stop", { threadId: ptyThreadId })),
            DESKTOP_COMMAND_TIMEOUT_MS,
            "Shell startup",
          );
          log("pty_start: ok");
        } catch (err) {
          // Rare race: another mount beat us between pty_list and pty_start.
          if (!String(err).includes("already running")) {
            log("pty_start FAILED", err);
            throw err;
          } else {
            log("pty_start: already running for this id (ok)");
          }
        }
      } else {
        log("pty_start: skipped, already in pty_list");
      }
      // Closed during pty_start: the owner's stop found no shell yet, so it
      // runs again now that there is one, or the shell would run until the
      // window closes (#5756). Still the owner's stop, not this view's.
      if (terminalThreadStopped(threadId)) {
        stopTerminalThread(threadId);
        return;
      }
      if (disposed) return;
      if (!disposed) {
        setReady(true);
        setHealth("healthy");
      }
      onReadyRef.current?.({ write: writeToPty });
      if (mayTakeStartupFocus(wrap)) term.focus();

      healthTimer = setInterval(() => {
        // visibleRef covers the terminal pane; document.hidden covers the whole
        // window. A backgrounded window has nobody to tell that the shell died,
        // and the next tick after it returns re-probes anyway, so probing
        // through it only spends IPC. This is the polling discipline
        // src/lib/pausable-poll-discipline.test.ts exists to keep structural.
        if (disposed || stopped || !visibleRef.current || document.hidden) return;
        void bridge.invoke<string[]>("pty_list").then((sessions) => {
          if (disposed || stopped || sessions.includes(ptyThreadId)) return;
          sendToPtyRef.current = null;
          setReady(false);
          setHealth("failed");
          setStartError("The shell process stopped responding. Reconnect to start a new one.");
          srAnnounce("Terminal shell stopped responding", "assertive");
        }).catch((error) => log("pty health check FAILED", error));
      }, DESKTOP_HEALTH_INTERVAL_MS);

      const resizer = makeResizer(term, fit, () => visibleRef.current, (cols, rows) => {
        void bridge.invoke("pty_resize", {
          threadId: ptyThreadId,
          cols,
          rows,
        }).catch(() => { /* harmless mid-tear-down */ });
      });
      const doResize = resizer.doResize;

      // Refit on container size changes.
      const ro = new ResizeObserver(doResize);
      ro.observe(wrap);

      // Store fit+resize so the active-tab effect can trigger a refit + refocus.
      fitRef.current = () => {
        doResize();
        term.focus();
      };

      cleanup = () => {
        ro.disconnect();
        resizer.dispose();
        onDataDispose.dispose();
        sendToPtyRef.current = null;
        unlistenData();
        unlistenExit();
        if (flushTimerRef.current) {
          clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        pendingMirrorRef.current = "";
        termRef.current = null;
        term.dispose();
        if (healthTimer) {
          clearInterval(healthTimer);
          healthTimer = null;
        }
        // Deliberately NO pty_stop here. Unmount is usually a tab switch
        // (keepalive reparenting), and the fire-and-forget stop raced the
        // next mount's pty_list — losing the race attached the new terminal
        // to a shell that was about to be SIGHUPed, a dead pane that ate
        // keystrokes. The shell is killed exactly once, by the OWNER of the
        // thread id — the chat code rail stops `cave.rail.<id>` shells on
        // session switch (chat-surface.tsx, cave-c3yt), and the Coding Desk's
        // drawer stops the least recently used session's past its cap (#5795).
      };
      made.length = 0; // `cleanup` disposes everything from here on

      if (disposed) cleanup();
     } catch (err) {
       if (disposeOnUnmount) lifetime.dispose();
       // A thrown/rejected await (loadTauri, createXterm, listen, a native
       // command) must not leave the pane stuck on "Starting terminal…" — surface
       // it (with Retry) instead of hanging silently.
       if (!disposed) {
         log("desktop terminal startup FAILED", err);
         setStartError(`Terminal failed to start: ${String(err)}`);
         setHealth("failed");
       }
     }
    })();

    return () => {
      disposed = true;
      lifetime.dispose();
      if (cleanup) cleanup();
      else for (const dispose of made.splice(0).reverse()) dispose();
    };
  }, [threadId, platform, openFind, retryNonce, disposeOnUnmount]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    // Browser and Tauri-mobile both reach the shell through the WebSocket
    // bridge served by the Cave server the page was loaded from.
    if (platform !== "browser" && platform !== "ios" && platform !== "android") return;
    setReady(false);
    setNotice(null);
    setHealth(retryNonce > 0 ? "recovering" : "starting");

    const lifetime = createTerminalPtyLifetime(threadId, disposeOnUnmount);
    const ptyThreadId = lifetime.threadId;
    let disposed = false;
    let cleanup: (() => void) | null = null;
    // What startup has made so far (#5756): see the desktop effect above.
    const made: Array<() => void> = [];
    const own = (dispose: () => void) => {
      if (disposed) dispose();
      else made.push(dispose);
    };

    void (async () => {
     try {
      const { term, fit, search } = await createXterm(wrap, {
        onResults: (index, count) => setFindInfo({ index, count }),
        onRequestFind: openFind,
        reducedMotion: reducedMotionRef.current,
        releaseKey: (event) => releaseKeyRef.current?.(event) ?? false,
      });
      own(() => term.dispose());
      if (disposed) return;
      termRef.current = term;
      searchRef.current = search;

      const bridge = new PtyWsBridge();
      wsBridgeRef.current = bridge;
      let connected = false;
      own(() => {
        // A pane closed mid-connect keeps its bridge until the socket settles,
        // so the kill below can still reach its shell (#5775 review). Any
        // other teardown closes it now (a still-connecting socket too); the
        // server keeps that shell for the next attach.
        if (!connected && (disposeOnUnmount || terminalThreadStopped(threadId))) return;
        bridge.dispose();
      });

      const announce = (msg: string) => {
        term.write(msg);
        pushToMirror(new TextEncoder().encode(msg));
      };

      bridge.onData((bytes) => {
        term.write(bytes);
        pushToMirror(bytes);
      });
      let exited = false;
      bridge.onReplayReset((newShell) => {
        // The server kept the PTY alive but its bounded retained-output window
        // no longer reaches this client cursor. Reset immediately before its
        // legacy-style full replay; otherwise the tail would be appended to a
        // stale terminal state.
        term.reset();
        decoderRef.current = new TextDecoder("utf-8", { fatal: false });
        pendingMirrorRef.current = "";
        // Whatever ran in the old shell is gone: say so, rather than let a
        // fresh prompt pass for the same one (#7104).
        if (newShell && !exited) {
          announce("\x1b[2m[The earlier shell ended while disconnected. This is a new one.]\x1b[0m\r\n");
        }
        exited = false;
      });
      bridge.onExit((code) => {
        exited = true;
        setNotice({ kind: "exited", code });
        announce(
          `\r\n\x1b[2m[exit ${code} — press any key to start a new shell]\x1b[0m\r\n`,
        );
      });

      // Reconnection: a dropped socket (laptop sleep, server restart, network
      // change) used to leave a frozen pane that silently swallowed
      // keystrokes — write() no-ops on a dead socket. Now the pane says so,
      // retries with a short backoff, and any keypress retries again. The
      // server keeps the PTY alive for a detach grace window and replays
      // recent output on reattach, so a quick drop loses nothing.
      const RECONNECT_DELAYS_MS = [0, 1000, 3000];
      let reconnecting = false;
      const attemptReconnect = async () => {
        if (reconnecting || disposed) return;
        reconnecting = true;
        let lastError: unknown = null;
        // A foreground re-dial of a socket that looks fine is not news.
        if (!bridge.isOpen) setNotice({ kind: "reconnecting" });
        try {
          for (const delay of RECONNECT_DELAYS_MS) {
            if (delay > 0) {
              await new Promise((r) => setTimeout(r, delay));
            }
            if (disposed) return;
            try {
              // Cursor-aware servers replay only the bytes missed while this
              // socket was down. Keeping xterm intact makes that replay
              // byte-for-byte continuous; a retained-window gap is signalled
              // through onReplayReset above and falls back to full replay.
              // An older server does not understand the opt-in query and
              // retains full replay, so preserve its historical reset path.
              if (!bridge.hasReplayCursor) {
                term.reset();
                decoderRef.current = new TextDecoder("utf-8", { fatal: false });
                pendingMirrorRef.current = "";
              }
              await lifetime.run(() => bridge.reconnect(), () => bridge.kill());
              if (disposed) return;
              bridge.resize(term.cols, term.rows);
              setHealth("healthy");
              setNotice(null);
              return;
            } catch (error) {
              lastError = error; // next delay
            }
          }
          srAnnounce("Terminal reconnect failed; press any key to retry", "assertive");
          setNotice({ kind: "lost", detail: lastError instanceof Error ? lastError.message : String(lastError) });
          setHealth("failed");
        } finally {
          reconnecting = false;
        }
      };
      reconnectRef.current = () => void attemptReconnect();
      own(() => { reconnectRef.current = null; });

      bridge.onClose((_code, reason) => {
        if (disposed) return;
        if (reason === "replaced") {
          srAnnounce("This terminal was opened in another window; this view is detached", "assertive");
          setNotice({ kind: "replaced" });
          return;
        }
        if (reason === "pty exit") {
          // onExit already announced; a keypress starts a fresh shell.
          return;
        }
        srAnnounce("Terminal disconnected, reconnecting", "assertive");
        setHealth("recovering");
        void attemptReconnect();
      });

      try {
        await lifetime.run(() => bridge.connect(ptyThreadId, term.cols, term.rows, projectRootRef.current), () => bridge.kill());
        connected = true;
      } catch (err) {
        if (disposeOnUnmount) lifetime.dispose();
        if (disposed) {
          bridge.dispose(); // torn down mid-connect: nothing left to tell
          return;
        }
        const detail = err instanceof Error ? err.message : String(err);
        log("ws terminal connect FAILED", detail);
        // The overlay carries the reason and the way back. Printed into the
        // terminal it had neither: nothing listened for a key there yet.
        setStartError(`Cave couldn't open the terminal. ${terminalFailureReason(detail)}`);
        setHealth("failed");
        return;
      }
      // The pane closed while connecting (#5756): the socket is open now, so
      // the owner's stop can reach the shell this time.
      if (terminalThreadStopped(threadId)) {
        stopTerminalThread(threadId);
        bridge.dispose();
        return;
      }
      if (disposed) {
        if (!disposeOnUnmount) bridge.dispose();
        term.dispose();
        return;
      }
      setReady(true);
      setHealth("healthy");

      const writeToPty = (out: string) => {
        if (!bridge.isOpen) {
          // Dead socket (or exited shell): typing revives the terminal
          // instead of vanishing into a no-op write.
          void attemptReconnect();
          return;
        }
        bridge.write(new TextEncoder().encode(out));
      };
      sendToPtyRef.current = writeToPty;
      onReadyRef.current?.({ write: writeToPty });
      const onDataDispose = term.onData((data) => {
        // The key bar's sticky Ctrl folds here too — this is the transport
        // iOS, Android and the browser use, which is where that bar lives.
        const out = foldStickyCtrlRef.current(data);
        writeToPty(out);
        onUserInputRef.current?.(out);
      });

      const resizer = makeResizer(term, fit, () => visibleRef.current, (cols, rows) => {
        try {
          bridge.resize(cols, rows);
        } catch { /* harmless mid-tear-down */ }
      });
      const doResize = resizer.doResize;

      const ro = new ResizeObserver(doResize);
      ro.observe(wrap);

      // iOS/WKWebView suspends the WebSocket when the app is backgrounded and
      // routinely resumes with a dead-but-OPEN ("zombie") socket that never
      // fires close — so the onClose-driven reconnect never triggers and the
      // pane hangs. Re-dial on every foreground for iOS to guarantee a live
      // socket (the server adopts the running PTY and replays scrollback, so a
      // healthy reconnect is a cheap no-op to the user). Browser/Android keep a
      // tab-switch-surviving socket, so only redial there when it's truly down.
      const onForeground = () => {
        if (disposed) return;
        if (
          typeof document !== "undefined" &&
          document.visibilityState === "hidden"
        ) {
          return;
        }
        // An ended shell's output stays until a new one is asked for.
        if (exited) return;
        if (platform === "ios" || !bridge.isOpen) {
          void attemptReconnect();
        }
      };
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onForeground);
      }
      window.addEventListener("pageshow", onForeground);
      window.addEventListener("focus", onForeground);

      fitRef.current = () => {
        doResize();
        term.focus();
      };
      if (mayTakeStartupFocus(wrap)) term.focus();

      cleanup = () => {
        ro.disconnect();
        resizer.dispose();
        onDataDispose.dispose();
        sendToPtyRef.current = null;
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onForeground);
        }
        window.removeEventListener("pageshow", onForeground);
        window.removeEventListener("focus", onForeground);
        if (flushTimerRef.current) {
          clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        pendingMirrorRef.current = "";
        termRef.current = null;
        wsBridgeRef.current = null;
        reconnectRef.current = null;
        if (!disposeOnUnmount) bridge.dispose();
        term.dispose();
      };
      made.length = 0; // `cleanup` disposes everything from here on

      if (disposed) cleanup();
     } catch (err) {
       if (disposeOnUnmount) lifetime.dispose();
       if (!disposed) {
         log("ws terminal startup FAILED", err);
         setStartError(`Terminal failed to start: ${String(err)}`);
         setHealth("failed");
       }
     }
    })();

    return () => {
      disposed = true;
      lifetime.dispose();
      if (cleanup) cleanup();
      else for (const dispose of made.splice(0).reverse()) dispose();
    };
  }, [threadId, platform, pushToMirror, openFind, retryNonce, disposeOnUnmount]);

  if (unavailable) {
    return (
      <div className="flex h-full items-center justify-center text-[length:var(--text-xs)] text-[var(--text-muted)]">
        Terminal is not available on this device.
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      <div
        ref={wrapRef}
        className="min-h-0 w-full flex-1 overflow-hidden [background:oklch(0.11_0.022_293)]! [padding:6px_var(--space-2)]!"
        // xterm renders into an opaque <canvas>; label the region so AT can name
        // it (live output is exposed via the screen-reader mirror below). The
        // pane label keeps split panes distinguishable.
        role="group"
        aria-label={label ? `Terminal: ${label}` : "Terminal"}
        // Clicking anywhere in the terminal area refocuses xterm so keyboard
        // input is routed correctly without the user having to click exactly
        // on the cursor.
        onClick={() => termRef.current?.focus()}
      />
      {/* In-buffer find bar (⌘F) — searches the rendered scrollback. */}
      {findOpen ? (
        <div
          className="bottom-terminal-find absolute right-2 top-2 z-10 flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 shadow-lg"
          role="search"
          aria-label="Find in terminal"
        >
          <input
            ref={findInputRef}
            value={findQuery}
            onChange={(e) => {
              setFindQuery(e.target.value);
              runFind(1, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); closeFind(); }
              else if (e.key === "Enter") { e.preventDefault(); runFind(e.shiftKey ? -1 : 1); }
            }}
            placeholder="Find in terminal…"
            aria-label="Find in terminal"
            aria-describedby={findCountId}
            className="bottom-terminal-find__input focus-ring-inset bg-transparent text-[length:var(--text-sm)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {/* Match counter is deliberately NOT a live region: the SR mirror
              region below is already aria-live=polite, and a second polite
              region updating on every keystroke produced double/overlapping
              announcements. aria-describedby on the input keeps the count
              discoverable to AT without competing announcements. */}
          <span
            id={findCountId}
            className="min-w-[34px] text-right text-[length:var(--text-2xs)] tabular-nums text-[var(--text-muted)]"
          >
            {findInfo.count > 0 ? `${findInfo.index}/${findInfo.count}` : findQuery ? "0/0" : ""}
          </span>
          <button type="button" onClick={() => runFind(-1)} title="Previous match (⇧⏎)" aria-label="Previous match"
            className="focus-ring grid h-5 w-5 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]">
            <Icon name="ph:caret-up" width={11} aria-hidden />
          </button>
          <button type="button" onClick={() => runFind(1)} title="Next match (⏎)" aria-label="Next match"
            className="focus-ring grid h-5 w-5 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]">
            <Icon name="ph:caret-down" width={11} aria-hidden />
          </button>
          <button type="button" onClick={closeFind} title="Close (Esc)" aria-label="Close find"
            className="focus-ring grid h-5 w-5 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]">
            <Icon name="ph:x-bold" width={11} aria-hidden />
          </button>
        </div>
      ) : null}
      {/* Overlay while the xterm lazy-loads and the PTY (native or WebSocket)
          connects — without it the pane reads as blank for a few seconds. If
          startup stalls or throws, it flips to a visible error + Reconnect instead
          of spinning forever. */}
      {!ready && startError ? (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-[length:var(--text-xs)] text-[var(--text-muted)] [background:oklch(0.11_0.022_293)]!"
          role="alert"
        >
          <span className="max-w-[42ch] text-[var(--text-secondary)]">{startError}</span>
          <button
            type="button"
            onClick={retryStart}
            className="focus-ring rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1 text-[length:var(--text-xs)] text-[var(--text-primary)] transition-colors pointer-coarse:min-h-11 hover:bg-[var(--bg-raised)]"
          >
            Reconnect
          </button>
        </div>
      ) : !ready ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-[length:var(--text-xs)] text-[var(--text-muted)] [background:oklch(0.11_0.022_293)]!"
          role="status"
          aria-live="polite"
        >
          <span
            className="h-3 w-3 animate-spin rounded-full border border-current border-t-transparent"
            aria-hidden
          />
          Starting terminal…
        </div>
      ) : null}
      {ready && notice ? (
        <div className="bottom-terminal-notice" data-kind={notice.kind}>
          <span>{terminalNoticeCopy(notice).text}</span>
          {terminalNoticeCopy(notice).action ? (
            <Button
              size="sm"
              onClick={() => {
                // An ended shell starts over; a live one keeps its screen.
                if (notice.kind === "exited") retryStart();
                else reconnectRef.current?.();
                termRef.current?.focus();
              }}
            >
              {terminalNoticeCopy(notice).action}
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* Touch accessory bar — only on coarse pointers (phones/tablets), where
          the soft keyboard can't produce Esc/Tab/Ctrl/arrows. */}
      {isCoarse ? (
        <TerminalKeyBar onKey={sendKey} ctrlActive={ctrlActive} onToggleCtrl={toggleCtrl} onFind={openFind} />
      ) : null}
      {/* Offscreen text mirror of PTY output for screen readers. */}
      <div
        className="sr-only"
        role="region"
        aria-live="polite"
        aria-atomic="false"
        aria-label={label ? `Terminal output: ${label}` : "Terminal output"}
      >
        {mirrorLines.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
    </div>
  );
}
