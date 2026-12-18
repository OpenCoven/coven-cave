"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { readNewSessionDefaults, writeNewSessionDefaults } from "@/lib/chat-new-session-defaults";

const changed = "cave:familiar-project-preferences";
function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(changed, notify);
  };
}

export function familiarDefaultProject(familiarId: string | null) {
  try {
    return familiarId ? readNewSessionDefaults(window.localStorage, undefined, familiarId).projectId : null;
  } catch {
    return null;
  }
}

function pinsKey(id: string) {
  return `cave:project-pins:v1:${id}`;
}

function parsePins(raw: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function useFamiliarProjectPreferences(id?: string | null) {
  const defaultId = useSyncExternalStore(subscribe, () => familiarDefaultProject(id ?? null), () => null);
  const pins = useSyncExternalStore(subscribe, () => {
    try { return id ? window.localStorage.getItem(pinsKey(id)) : null; } catch { return null; }
  }, () => null);
  const pinnedIds = useMemo(() => parsePins(pins), [pins]);
  const setDefault = useCallback((projectId: string | null) => {
    if (!id) return false;
    try {
      writeNewSessionDefaults(window.localStorage, { projectId }, id);
      window.dispatchEvent(new Event(changed));
      return familiarDefaultProject(id) === projectId;
    } catch { return false; }
  }, [id]);
  const togglePin = useCallback((projectId: string) => {
    if (!id) return false;
    try {
      const current = parsePins(window.localStorage.getItem(pinsKey(id)));
      const next = current.includes(projectId) ? current.filter(key => key !== projectId) : [...current, projectId];
      window.localStorage.setItem(pinsKey(id), JSON.stringify(next));
      window.dispatchEvent(new Event(changed));
      return true;
    } catch { return false; }
  }, [id]);
  return { defaultId, pinnedIds, setDefault, togglePin };
}
