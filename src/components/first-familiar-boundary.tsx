"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Modal } from "@/components/ui/modal";
import { FirstFamiliarJustCreated } from "./first-familiar-context";
import type { Familiar } from "@/lib/types";

const Picker = dynamic(() => import("./first-use-assistant-picker").then(module => module.FirstUseAssistantPicker));
const LocalSetup = dynamic(() => import("./onboarding-bootstrap-overlay").then(module => module.OnboardingOverlay));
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
  const [localSetup, setLocalSetup] = useState(false);
  const generation = useRef(0);
  const { announce } = useAnnouncer();
  const refresh = useCallback(async (): Promise<Familiar[] | null> => {
    const current = ++generation.current;
    setError("");
    try {
      const response = await fetch("/api/familiars", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok || !data.ok || !Array.isArray(data.familiars)) throw new Error("Cave couldn’t verify your familiars. Check the local connection and retry.");
      if (current !== generation.current) return null;
      if (data.familiars.some((f: Familiar) => typeof f?.id === "string" && f.id.trim())) {
        if (showedSetup.current) setState("ready");
        else recordAdmission("verified");
      } else {
        showedSetup.current = true;
        setState("required");
      }
      return data.familiars;
    } catch {
      if (current === generation.current) {
        showedSetup.current = true;
        setError("Cave couldn’t load the roster. Retry the connection or create a local familiar.");
        setState("required");
      }
      return null;
    }
  }, [recordAdmission]);
  useEffect(() => { void refresh(); return () => { generation.current++; }; }, [refresh]);
  useEffect(() => {
    if (state !== "required" || localSetup) return;
    const check = () => { void refresh(); };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [localSetup, refresh, state]);
  // Portals require a browser. Share the initial status markup with SSR and
  // mount the dialog only after the first roster check has settled.
  if (state === "checking") return <main className="grid flex-1 place-items-center"><p role="status">Checking for familiars…</p></main>;
  if (localSetup) return <LocalSetup open autoFinishWhenComplete onDismiss={() => { setLocalSetup(false); void refresh(); }} />;
  const ready = state === "ready";
  const close = () => { if (ready) recordAdmission("dismissed"); };
  return <Modal open cycleTabFocus ariaLabel="Workspace setup" dismissOnBackdrop={ready} dismissOnEscape={ready} onClose={close}>
    <section className="grid gap-4">
      <h1 className="font-display text-2xl text-foreground">{ready ? "Your familiar is ready" : error ? "Connect a familiar" : "Create your first familiar"}</h1>
      {ready ? <Button variant="primary" ref={button => button?.focus()} onClick={close}>Open workspace</Button> : <>
        {error ? <div role="alert" className="grid gap-3"><p>{error}</p><div className="flex flex-wrap gap-2"><Button onClick={() => void refresh()}>Retry</Button><Button variant="secondary" onClick={() => setLocalSetup(true)}>Local setup</Button></div></div> : null}
        <p>Choose an assistant and name your familiar to open this workspace.</p><Picker familiars={[]} selectedId="" busy={false} onSelect={() => {}} onRefresh={refresh} onCreated={familiar => { generation.current++; setState("ready"); announce(`${familiar.display_name} created. You can now open your workspace.`); }} />
      </>}
    </section>
  </Modal>;
}
