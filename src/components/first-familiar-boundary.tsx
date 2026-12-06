"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import "@/styles/first-use-guide.css";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Modal } from "@/components/ui/modal";
import { FirstFamiliarJustCreated } from "./first-familiar-context";
import type { Familiar } from "@/lib/types";

const Picker = dynamic(() => import("./first-use-assistant-picker").then(module => module.FirstUseAssistantPicker));

type Admission = "unchecked" | "verified" | "dismissed";
const Introduced = createContext(false);
const RecordAdmission = createContext<(admission: Admission) => void>(() => {});

export function FirstFamiliarRoutes({ introduced, children }: { introduced: boolean; children: ReactNode }) {
  const path = usePathname();
  const [admission, recordAdmission] = useState<Admission>("unchecked");
  // The main page runs local installation before mounting WorkspaceApp.
  // Device pairing must also be reachable before the roster can be read.
  return (
    <RecordAdmission.Provider value={recordAdmission}>
      <Introduced.Provider value={introduced || admission !== "unchecked"}>
        <FirstFamiliarJustCreated.Provider value={admission === "dismissed"}>
          {path === "/" || path === "/connect" ? children : <FirstFamiliarBoundary>{children}</FirstFamiliarBoundary>}
        </FirstFamiliarJustCreated.Provider>
      </Introduced.Provider>
    </RecordAdmission.Provider>
  );
}

export function FirstFamiliarBoundary({ children }: { children: ReactNode }) {
  const introduced = useContext(Introduced);
  return introduced ? children : <CheckFirstFamiliar />;
}

function CheckFirstFamiliar() {
  const recordAdmission = useContext(RecordAdmission);
  const [state, setState] = useState<"checking" | "required" | "ready">("checking");
  const showedSetup = useRef(false);
  const [error, setError] = useState("");
  const [localSetup, setLocalSetup] = useState<"closed" | "automatic" | "explicit">("closed");
  const editing = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const draftControl = useRef<HTMLElement | null>(null);

  const [checkingCreation, setCheckingCreation] = useState(false);
  const [hasRoster, setHasRoster] = useState(false);
  const generation = useRef(0);
  const { announce } = useAnnouncer();
  const refresh = useCallback(async (): Promise<Familiar[] | null> => {
    const current = ++generation.current;
    try {
      const response = await fetch("/api/familiars", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok || !data.ok || !Array.isArray(data.familiars)) throw new Error("Cave couldn’t verify your familiars. Check the local connection and retry.");
      if (current !== generation.current) return null;
      if (retryButton.current && document.activeElement === retryButton.current && draftControl.current?.isConnected) draftControl.current.focus();
      setError("");
      if (data.familiars.some((f: Familiar) => typeof f?.id === "string" && f.id.trim())) {
        if (editing.current) setHasRoster(true);
        else if (showedSetup.current) setState("ready");
        else recordAdmission("verified");
      } else {
        setHasRoster(false);
        setLocalSetup(current => current === "explicit" ? current : "automatic");
        showedSetup.current = true;
        setState("required");
      }
      return data.familiars;
    } catch {
      if (current === generation.current) {
        showedSetup.current = true;
        setHasRoster(false);
        setError("Couldn’t load your familiars");
        setState("required");
      }
      return null;
    }
  }, [recordAdmission]);
  useEffect(() => { void refresh(); return () => { generation.current++; }; }, [refresh]);
  useEffect(() => {
    if (state !== "required") return;
    const check = () => { void refresh(); };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [refresh, state]);
  // Portals require a browser. Share the initial status markup with SSR and
  // mount the dialog only after the first roster check has settled.
  if (state === "checking") return <main className="grid flex-1 place-items-center"><p role="status">Checking for familiars…</p></main>;
  const ready = state === "ready";
  const creating = localSetup !== "closed";
  const close = () => { if (ready) recordAdmission("dismissed"); };
  return <Modal open cycleTabFocus ariaLabel="Workspace setup" dismissOnBackdrop={ready} dismissOnEscape={ready} onClose={close}>
    <section className="first-familiar-gate grid min-w-0 gap-4">
      <header className="grid gap-2">
        <h1 className="font-display text-2xl text-foreground">{ready ? "Your familiar is ready" : creating ? "Create a familiar" : "Connect a familiar"}</h1>
        {creating && !ready && <p className="first-familiar-lede">Choose a harness and give your familiar a name.</p>}
      </header>
      {ready ? <Button variant="primary" ref={button => button?.focus()} onClick={close}>Open workspace</Button> : <>
        {error && <div className="flex flex-wrap items-center gap-2"><span role="alert" className="mr-auto text-sm">{error}</span>{!checkingCreation && <Button ref={retryButton} size="sm" onClick={() => void refresh()}>Retry</Button>}</div>}
        {!creating && <Button variant="primary" onClick={() => { editing.current = true; setLocalSetup("explicit"); }}>Local setup</Button>}
        {creating && <Picker focusName={localSetup === "explicit"} showRefresh={false} onReconciliationChange={setCheckingCreation} onInteract={control => { editing.current = true; draftControl.current = control; }} familiars={[]} selectedId="" busy={false} onSelect={() => {}} onRefresh={refresh} onCreated={familiar => { generation.current++; setState("ready"); announce(`${familiar.display_name} created. You can now open your workspace.`); }} />}
        {hasRoster && <Button variant="secondary" onClick={() => recordAdmission("verified")}>Open existing workspace</Button>}
      </>}
    </section>
  </Modal>;
}
