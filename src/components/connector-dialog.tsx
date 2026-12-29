"use client";

/**
 * Connect a server to a familiar's runtime (#7172).
 *
 * One step: paste what its docs give you, or pick it from the directory, add any
 * key it needs, and press Connect. Cave tries it, saves it in the runtime's own
 * settings and says what happened. Where Cave can't change those settings, the
 * same dialog hands over the setup text and names the file it belongs in.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { TextArea } from "@/components/ui/text-area";
import { TextInput } from "@/components/ui/text-input";
import { MarketplaceLogo } from "@/components/marketplace/marketplace-logo";
import { Icon } from "@/lib/icon";
import { connectMcpServer, signInToMcpServer, type McpCheck } from "@/lib/connected-servers";
import {
  hasPrivateValues,
  missingValues,
  parseServerInput,
  serverSetupText,
  serverSpecProblem,
  withValues,
  type McpServerSpec,
} from "@/lib/mcp-connect";
import type { McpServersResponse } from "@/app/api/mcp/servers/route";
import type { McpServerInfo } from "@/app/api/mcp/route";
import type { McpServerNeed } from "@/lib/server/mcp-catalog";
import "@/styles/connector-dialog.css";

export type ConnectorChoice = {
  /** From the directory; absent when a person is adding their own. */
  server?: McpServerInfo & { spec: McpServerSpec };
  /** The shown name. */
  title?: string;
  /** Already connected, so this replaces it and keeps its saved keys. */
  replace?: boolean;
};

const SECRET = /KEY|TOKEN|SECRET|PASSWORD|DSN|CONNECTION|AUTH/i;

/** Where it runs, in words a person can act on. */
export function whereItRuns(spec: Pick<McpServerSpec, "url">): string {
  if (!spec.url) return "Runs on this computer";
  try {
    return `Hosted at ${new URL(spec.url).hostname}`;
  } catch {
    return "Hosted";
  }
}

type Failure = { code: string; error: string };
type Phase = { at: "form"; failure?: Failure } | { at: "working" } | { at: "done"; name: string; check: McpCheck };

export function ConnectorDialog({
  choice,
  harnessId,
  runtimeLabel,
  access,
  accessFailed,
  onClose,
  onConnected,
}: {
  choice: ConnectorChoice | null;
  harnessId: string;
  runtimeLabel: string;
  /** What Cave can do for this runtime. Null while that is being read. */
  access: Pick<McpServersResponse, "runtimeName" | "canChange" | "takesKeys"> | null;
  /** It couldn't be read, so the setup text is the way that still works. */
  accessFailed: boolean;
  onClose: () => void;
  /** Called once it is saved, with the name it was saved under. */
  onConnected: (name: string, check: McpCheck) => void;
}) {
  const [text, setText] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>({ at: "form" });
  const [tried, setTried] = useState(false);
  /** The name whose connector the person agreed to replace. */
  const [agreed, setAgreed] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const firstKeyRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  // An answer for a dialog that has since closed must not reopen or change it.
  const session = useRef(0);
  const summaryId = useId();

  useEffect(() => {
    session.current += 1;
    setText("");
    setName(null);
    setValues({});
    setPhase({ at: "form" });
    setTried(false);
    setAgreed(null);
    setSigningIn(false);
    setSignInError(null);
    setCopied(null);
  }, [choice]);

  const listed = choice?.server;
  const parsed = useMemo(() => {
    if (listed) return { spec: listed.spec };
    return text.trim() ? parseServerInput(text) : null;
  }, [listed, text]);
  const base = parsed?.spec ?? null;
  const spec = useMemo(() => base && { ...base, name: (name ?? base.name).trim() }, [base, name]);
  const needs: McpServerNeed[] = useMemo(() => {
    if (listed) return listed.needs ?? [];
    return spec ? missingValues(spec).map((key) => ({ key, label: key, secret: SECRET.test(key) })) : [];
  }, [listed, spec]);
  const filled = useMemo(() => {
    if (!spec) return null;
    const suggested = Object.fromEntries(needs.flatMap((need) => (need.suggested ? [[need.key, need.suggested]] : [])));
    const given = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()));
    return withValues(spec, { ...suggested, ...given });
  }, [spec, needs, values]);

  const title = listed ? choice?.title ?? listed.id : null;
  const empty = (key: string) => (filled ? missingValues(filled).includes(key) : true);
  // A key saved before is reused, so an empty field is fine when replacing.
  const nameProblem = spec && !listed ? serverSpecProblem({ name: spec.name, command: "x" }) : null;
  const problem = filled ? serverSpecProblem(filled) : null;
  const blocked = !filled || Boolean(nameProblem) || (Boolean(problem) && !(choice?.replace && needs.some((need) => empty(need.key))));
  const byHand = access
    ? !access.runtimeName || !access.canChange || (!access.takesKeys && Boolean(spec && hasPrivateValues(spec)))
    : accessFailed;
  const working = phase.at === "working";

  const close = useCallback(() => {
    session.current += 1;
    onClose();
  }, [onClose]);

  // Pressing the button while it says "Replace it" is the agreement, and it
  // holds for that name through a failed check.
  const exists = phase.at === "form" && phase.failure?.code === "exists";
  const connect = useCallback(async (options: { anyway?: boolean } = {}) => {
    setTried(true);
    if (blocked || !access || !spec || !filled) return;
    const mine = session.current;
    const replace = Boolean(choice?.replace) || exists || agreed === spec.name;
    if (replace) setAgreed(spec.name);
    setPhase({ at: "working" });
    const given = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()));
    const suggested = Object.fromEntries(needs.flatMap((need) => (need.suggested ? [[need.key, need.suggested]] : [])));
    const answer = await connectMcpServer({
      harness: harnessId,
      ...(listed ? { server: listed.id } : { spec }),
      values: { ...suggested, ...given },
      replace,
      anyway: options.anyway,
    });
    // Saved is saved: the list behind this must know even if this has closed.
    if (answer.ok) onConnected(answer.name, answer.check);
    if (session.current !== mine) return;
    setPhase(answer.ok ? { at: "done", name: answer.name, check: answer.check } : { at: "form", failure: answer });
  }, [access, agreed, blocked, choice, exists, filled, harnessId, listed, needs, onConnected, spec, values]);

  const signIn = useCallback(async (saved: string) => {
    const mine = session.current;
    setSigningIn(true);
    setSignInError(null);
    const answer = await signInToMcpServer(harnessId, saved);
    const check: McpCheck = { status: "connected", detail: "Connected and signed in." };
    if (answer.ok) onConnected(saved, check);
    if (session.current !== mine) return;
    setSigningIn(false);
    if (answer.ok) setPhase({ at: "done", name: saved, check });
    else setSignInError(answer.error);
  }, [harnessId, onConnected]);

  const setup = filled && !blocked ? serverSetupText(harnessId, filled) : null;
  const copy = useCallback(async () => {
    setTried(true);
    if (!setup) return;
    const mine = session.current;
    let ok = true;
    try {
      await navigator.clipboard.writeText(setup.text);
    } catch {
      ok = false;
    }
    if (session.current === mine) setCopied(ok ? "yes" : "failed");
  }, [setup]);

  useEffect(() => {
    if (phase.at === "done") doneRef.current?.focus();
  }, [phase]);

  if (!choice) return null;
  const failure = phase.at === "form" ? phase.failure : undefined;
  const pasteProblem = parsed && "error" in parsed ? parsed.error : tried && !text.trim() && !listed ? "Paste a link, a command or setup code." : null;
  const heading = title ? `${choice.replace ? "Update" : "Connect"} ${title}` : "Add a connector";

  return (
    <Modal
      open
      onClose={close}
      title={heading}
      ariaDescribedBy={summaryId}
      initialFocusRef={!listed ? inputRef : needs.length ? firstKeyRef : undefined}
      footerActions={phase.at === "done" ? (
        <>
          {phase.check.status === "sign-in" && access?.runtimeName !== "Copilot" ? (
            <Button variant="secondary" size="sm" onClick={close}>Later</Button>
          ) : null}
          {phase.check.status === "sign-in" && access?.runtimeName !== "Copilot" ? (
            <Button variant="primary" size="sm" loading={signingIn} onClick={() => void signIn(phase.name)}>Sign in</Button>
          ) : (
            <Button variant="primary" size="sm" onClick={close}>Done</Button>
          )}
        </>
      ) : (
        <>
          <Button variant="secondary" size="sm" onClick={close}>{working ? "Close" : "Cancel"}</Button>
          {byHand ? (
            <Button variant="primary" size="sm" leadingIcon={copied === "yes" ? "ph:check" : "ph:copy"} disabled={blocked} onClick={() => void copy()}>
              {copied === "yes" ? "Copied" : "Copy setup"}
            </Button>
          ) : failure?.code === "check-failed" ? (
            <>
              <Button variant="secondary" size="sm" disabled={blocked} onClick={() => void connect({ anyway: true })}>Connect anyway</Button>
              <Button variant="primary" size="sm" disabled={blocked} onClick={() => void connect()}>Try again</Button>
            </>
          ) : (
            <Button variant="primary" size="sm" loading={working} disabled={!access || (blocked && tried)} onClick={() => void connect()}>
              {exists ? "Replace it" : choice.replace ? "Update" : "Connect"}
            </Button>
          )}
        </>
      )}
    >
      {phase.at === "done" ? (
        <div className="connector-dialog__done" ref={doneRef} tabIndex={-1} role="status" data-status={phase.check.status} id={summaryId}>
          <Icon name={phase.check.status === "failed" ? "ph:warning" : phase.check.status === "sign-in" ? "ph:key" : "ph:check-circle"} width={22} aria-hidden />
          <p className="connector-dialog__done-title">
            {phase.check.status === "failed" ? "Saved, but it didn’t answer" : phase.check.detail}
          </p>
          {phase.check.status === "failed" ? <p>{phase.check.detail}</p> : null}
          {phase.check.status === "sign-in" ? (
            <p>
              {access?.runtimeName === "Copilot"
                ? "Copilot asks you to sign in the first time it uses this."
                : signingIn ? "Finish signing in in your browser. This updates by itself." : "A sign-in page opens in your browser."}
            </p>
          ) : null}
          {signInError ? <p className="connector-dialog__problem" role="alert">{signInError}</p> : null}
          <p className="connector-dialog__quiet">
            Every familiar that uses {access?.runtimeName ?? runtimeLabel} on this computer can use it, from its next message.
          </p>
        </div>
      ) : (
        <form
          className="connector-dialog"
          onSubmit={(event) => {
            event.preventDefault();
            if (!byHand && !working) void connect();
          }}
        >
          <fieldset className="connector-dialog__fields" disabled={working}>
            {listed ? null : (
              <Field label="Link, command or setup code" description="Paste what its docs give you." error={pasteProblem ?? undefined}>
                <TextArea
                  ref={inputRef}
                  rows={3}
                  className="connector-dialog__paste"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder="https://mcp.linear.app/mcp"
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setName(null);
                    setPhase({ at: "form" });
                    setCopied(null);
                  }}
                />
              </Field>
            )}

            {spec ? (
              <div className="connector-dialog__summary" id={summaryId}>
                <MarketplaceLogo id={spec.name || "connector"} displayName={title ?? (spec.name || "New connector")} />
                <div>
                  <p className="connector-dialog__name">{title ?? (spec.name || "New connector")}</p>
                  <p className="connector-dialog__quiet">{whereItRuns(spec)}</p>
                </div>
              </div>
            ) : null}

            {needs.map((need, index) => (
              <Field
                key={need.key}
                label={need.label}
                description={choice.replace ? "Leave empty to keep the one you saved." : need.description}
                error={tried && !choice.replace && empty(need.key) ? "This is needed to connect." : undefined}
              >
                <TextInput
                  ref={index === 0 ? firstKeyRef : undefined}
                  type={need.secret ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={need.suggested}
                  value={values[need.key] ?? ""}
                  onChange={(event) => {
                    const { value } = event.target;
                    setValues((current) => ({ ...current, [need.key]: value }));
                    setCopied(null);
                  }}
                />
              </Field>
            ))}

            {spec ? (
              <DisclosurePanel summary="Details" className="connector-dialog__details" open={nameProblem ? true : undefined}>
                {listed ? null : (
                  <Field label="Name" error={nameProblem ?? undefined}>
                    <TextInput
                      autoComplete="off"
                      spellCheck={false}
                      value={name ?? spec.name}
                      onChange={(event) => {
                        setName(event.target.value);
                        setPhase({ at: "form" });
                        setCopied(null);
                      }}
                    />
                  </Field>
                )}
                <dl className="connector-dialog__facts">
                  <div>
                    <dt>{spec.url ? "Link" : "Command"}</dt>
                    <dd><code>{spec.url ?? [spec.command, ...(spec.args ?? [])].join(" ")}</code></dd>
                  </div>
                  {Object.keys({ ...spec.env, ...spec.headers }).length ? (
                    <div>
                      <dt>Private values</dt>
                      <dd><code>{Object.keys({ ...spec.env, ...spec.headers }).join(", ")}</code></dd>
                    </div>
                  ) : null}
                </dl>
              </DisclosurePanel>
            ) : null}
          </fieldset>

          {spec && !spec.url && !listed ? (
            <p className="connector-dialog__quiet">This runs a program on your computer. Only connect one you trust.</p>
          ) : null}
          {byHand && spec ? (
            <p className="connector-dialog__quiet">
              {!access
                ? "Cave can’t add this from here. "
                : !access.runtimeName
                ? `Cave can’t change ${runtimeLabel}’s connectors itself. `
                : !access.canChange
                  ? "Connectors can only be changed in Cave on the computer that runs them. "
                  : `${access.runtimeName} can’t take a key privately from Cave. `}
              {setup?.file ? <>Copy the setup and add it to <code>{setup.file}</code>.</> : `Copy the setup and add it to ${runtimeLabel}’s settings.`}
            </p>
          ) : null}
          {copied === "failed" ? <p className="connector-dialog__problem" role="alert">The setup couldn’t be copied. Select it below instead.</p> : null}
          {copied === "failed" && setup ? <pre className="connector-dialog__setup" tabIndex={0} aria-label="Setup">{setup.text}</pre> : null}
          {tried && blocked && problem && needs.length === 0 && !nameProblem ? (
            <p className="connector-dialog__problem" role="alert">{problem}</p>
          ) : null}
          {failure ? <p className="connector-dialog__problem" role="alert">{failure.error}</p> : null}
          {working ? (
            <p className="connector-dialog__quiet" role="status">
              {spec?.url ? "Connecting…" : "Starting it. The first time can take a minute."}
            </p>
          ) : null}
          <button type="submit" hidden tabIndex={-1} aria-hidden />
        </form>
      )}
    </Modal>
  );
}
