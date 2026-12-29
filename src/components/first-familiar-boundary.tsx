"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import "@/styles/first-familiar-gate.css";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FirstFamiliarJustCreated } from "./first-familiar-context";
import type { Familiar } from "@/lib/types";

// The root layout mounts this gate for every route, so whatever it imports
// statically is in every route's first load. The circle only opens in a
// workspace with no familiar: it loads on demand, and the gate's two rules
// live in their own sheet, not the first-use guide's (#6797).
const SetupSummoningCircle = dynamic(() => import("./familiar-summoning-circle").then(module => module.FamiliarSummoningCircle));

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
  const [covenStopped, setCovenStopped] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startsSettled, setStartsSettled] = useState(0);
  const nextStep = useRef<HTMLButtonElement>(null);
  const [summoning, setSummoning] = useState(false);
  const [summonedId, setSummonedId] = useState("");
  const generation = useRef(0);
  const refresh = useCallback(async (): Promise<Familiar[] | null> => {
    const current = ++generation.current;
    const failed = (status?: number, reason?: unknown) => {
      if (current !== generation.current) return null;
      showedSetup.current = true;
      const stopped = status === 503 && reason === "local_daemon_offline";
      let guidance = "Check your connection and retry.";
      if ((status === 401 || status === 403) && reason === "unauthorized") {
        guidance = "Reconnect to the hub or run setup again, then retry.";
      }
      setCovenStopped(stopped);
      setError(stopped
        ? "Coven isn’t running on the computer that runs Cave. Start it to continue."
        : `Couldn’t load your familiars. ${guidance}`);
      setState("required");
      return null;
    };
    try {
      const response = await fetch("/api/familiars", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok || data?.ok !== true || !Array.isArray(data.familiars)) return failed(response.status, data?.reason);
      if (current !== generation.current) return null;
      setError("");
      setCovenStopped(false);
      if (data.familiars.some((f: Familiar) => typeof f?.id === "string" && f.id.trim())) {
        if (showedSetup.current) setState("ready");
        else recordAdmission("verified");
      } else {
        showedSetup.current = true;
        setState("required");
      }
      return data.familiars;
    } catch {
      return failed();
    }
  }, [recordAdmission]);
  useEffect(() => { void refresh(); return () => { generation.current++; }; }, [refresh]);
  useEffect(() => {
    if (state !== "required" || summoning || starting) return;
    const check = () => { void refresh(); };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [refresh, state, summoning, starting]);
  // Only a press starts Coven (#7100). Workspace, which starts it by itself,
  // is not on screen until there is a familiar.
  const startCoven = async () => {
    generation.current++;
    setStarting(true);
    let started = false;
    try {
      const response = await fetch("/api/daemon/start", { method: "POST" });
      started = response.ok && (await response.json())?.ok !== false;
    } catch {
      // The message below covers an unreachable Cave server too.
    }
    if (started) await refresh();
    else setError("Coven didn’t start. Try again. If it keeps happening, close Cave and open it again.");
    setStarting(false);
    setStartsSettled((count) => count + 1);
  };
  // The pressed button was disabled while Coven started, which drops focus.
  useLayoutEffect(() => { if (startsSettled) nextStep.current?.focus(); }, [startsSettled]);
  // Portals require a browser. Share the initial status markup with SSR and
  // mount the dialog only after the first roster check has settled.
  if (state === "checking") return <main className="grid flex-1 place-items-center"><p role="status">Checking for familiars…</p></main>;
  const ready = state === "ready";
  const close = () => { if (ready) recordAdmission("dismissed"); };
  if (summoning) return <SetupSummoningCircle open existingIds={[]} onCreated={setSummonedId} onClose={() => { setSummoning(false); void refresh(); }} />;
  return <Modal open cycleTabFocus ariaLabel="Workspace setup" dismissOnBackdrop={ready} dismissOnEscape={ready} onClose={close}>
    <section className="first-familiar-gate grid min-w-0 gap-4">
      <h1 className="font-display text-2xl text-foreground">{ready ? "Your familiar is ready" : "Connect a familiar"}</h1>
      {ready ? <Button variant="primary" ref={button => button?.focus()} onClick={close}>Open workspace</Button> : error || summonedId ? <>
        <p role={error && !starting ? "alert" : "status"} className="first-familiar-lede">
          {starting ? "Starting Coven…" : error || "Waiting for your summoned familiar to appear in the roster."}
        </p>
        {covenStopped
          ? <Button ref={nextStep} variant="primary" loading={starting} onClick={() => void startCoven()}>Start Coven</Button>
          : <Button onClick={() => void refresh()}>Retry</Button>}
      </> : <>
        <p className="first-familiar-lede">Summon your first familiar to continue workspace setup.</p>
        <Button ref={nextStep} variant="primary" leadingIcon="ph:magic-wand-fill" onClick={() => { generation.current++; setSummoning(true); }}>Summon a familiar</Button>
      </>}
    </section>
  </Modal>;
}
