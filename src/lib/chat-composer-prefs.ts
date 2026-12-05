import {
  COMMAND_CONTROL_DEFAULTS,
  COMMAND_RESPONSE_SPEED_OPTIONS,
  COMMAND_THINKING_OPTIONS,
  DEFAULT_PERMISSION_MODE,
  PERMISSION_MODES,
  type CommandPermissionMode,
  type CommandResponseSpeed,
  type CommandThinkingEffort,
} from "./command-controls.ts";

export const CHAT_COMPOSER_PREFS_KEY = "cave:chat-composer-controls:v1";
/** Explicit user changes in the guide can update an unsent draft's controls. */
export const CHAT_COMPOSER_PREFS_CHANGED_EVENT = "cave:chat-composer-prefs-changed";

export type ChatComposerPrefs = {
  thinkingEffort: CommandThinkingEffort;
  responseSpeed: CommandResponseSpeed;
  permissionMode: CommandPermissionMode;
};

function defaults(): ChatComposerPrefs {
  return { ...COMMAND_CONTROL_DEFAULTS, permissionMode: DEFAULT_PERMISSION_MODE };
}

/** Read only recognized persisted values so stale localStorage cannot corrupt controls. */
export function readChatComposerPrefs(storage: Pick<Storage, "getItem"> | null): ChatComposerPrefs {
  if (!storage) return defaults();
  try {
    const raw = storage.getItem(CHAT_COMPOSER_PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<Record<keyof ChatComposerPrefs, string>> : {};
    return {
      thinkingEffort: COMMAND_THINKING_OPTIONS.some((option) => option.value === parsed.thinkingEffort)
        ? parsed.thinkingEffort as CommandThinkingEffort : COMMAND_CONTROL_DEFAULTS.thinkingEffort,
      responseSpeed: COMMAND_RESPONSE_SPEED_OPTIONS.some((option) => option.value === parsed.responseSpeed)
        ? parsed.responseSpeed as CommandResponseSpeed : COMMAND_CONTROL_DEFAULTS.responseSpeed,
      permissionMode: PERMISSION_MODES.some((mode) => mode.value === parsed.permissionMode)
        ? parsed.permissionMode as CommandPermissionMode : DEFAULT_PERMISSION_MODE,
    };
  } catch {
    return defaults();
  }
}

/** Automatic control sync cannot turn a fallback or bound chat mode into a saved access choice. */
export function writeChatComposerPrefs(storage: Pick<Storage, "getItem" | "setItem"> | null, prefs: ChatComposerPrefs, source: "explicit" | "automatic" = "explicit"): void {
  if (!storage) return;
  try {
    let permissionMode: CommandPermissionMode | undefined = prefs.permissionMode;
    if (source === "automatic") {
      let saved: Partial<ChatComposerPrefs> | null = null;
      try { saved = JSON.parse(storage.getItem(CHAT_COMPOSER_PREFS_KEY) ?? "null") as Partial<ChatComposerPrefs> | null; } catch { /* A missing or malformed preference is not an access choice. */ }
      permissionMode = saved?.permissionMode === "read" || saved?.permissionMode === "full" ? saved.permissionMode : undefined;
    }
    storage.setItem(CHAT_COMPOSER_PREFS_KEY, JSON.stringify({ ...prefs, permissionMode }));
  } catch {
    /* best effort */
  }
}

/** Restore the reviewed host default only when this origin has no saved mode. */
export function restoreReviewedPermissionMode(storage: Pick<Storage, "getItem" | "setItem"> | null, permissionMode: CommandPermissionMode): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(CHAT_COMPOSER_PREFS_KEY);
    let saved: Partial<ChatComposerPrefs> | null = null;
    try { saved = raw ? JSON.parse(raw) as Partial<ChatComposerPrefs> : null; } catch { /* A malformed local preference cannot override the reviewed host mode. */ }
    if (saved?.permissionMode === "read" || saved?.permissionMode === "full") return false;
    writeChatComposerPrefs(storage, { ...readChatComposerPrefs(storage), permissionMode });
    return true;
  } catch { return false; }
}

/** A live thread keeps its own explicit choice when another thread changes
 * the default. The dock and its pop-out share the same thread key. */
function sessionAccessKey(sessionId: string) {
  return `cave:chat-access:${sessionId}`;
}

export function readChatAccess(storage: Pick<Storage, "getItem"> | null, sessionId: string | null): CommandPermissionMode {
  try {
    const bound = sessionId && storage?.getItem(sessionAccessKey(sessionId));
    if (bound === "read" || bound === "full") return bound;
  } catch { /* Fall back to the ordinary composer preference. */ }
  return readChatComposerPrefs(storage).permissionMode;
}

/** Capture the opening mode once. Later workspace defaults apply to new chats. */
export function bindChatAccess(storage: Pick<Storage, "getItem" | "setItem">, sessionId: string | null): CommandPermissionMode {
  const mode = readChatAccess(storage, sessionId);
  if (sessionId) {
    try {
      const key = sessionAccessKey(sessionId);
      if (storage.getItem(key) !== mode) storage.setItem(key, mode);
    } catch { /* Storage may be unavailable in a private window. */ }
  }
  return mode;
}

export function chooseChatAccess(sessionId: string | null, mode: CommandPermissionMode) {
  try {
    const storage = window.localStorage;
    if (sessionId) storage.setItem(sessionAccessKey(sessionId), mode);
    writeChatComposerPrefs(storage, { ...readChatComposerPrefs(storage), permissionMode: mode });
  } catch { /* The caller keeps the current window's choice when storage is unavailable. */ }
  window.dispatchEvent(new Event(CHAT_COMPOSER_PREFS_CHANGED_EVENT));
}

export function subscribeChatAccess(sessionId: string | null, update: () => void) {
  const onLocalChange = () => update();
  const onStorage = (event: StorageEvent) => {
    if (event.key === CHAT_COMPOSER_PREFS_KEY || (sessionId && event.key === sessionAccessKey(sessionId))) update();
  };
  window.addEventListener(CHAT_COMPOSER_PREFS_CHANGED_EVENT, onLocalChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHAT_COMPOSER_PREFS_CHANGED_EVENT, onLocalChange);
    window.removeEventListener("storage", onStorage);
  };
}
