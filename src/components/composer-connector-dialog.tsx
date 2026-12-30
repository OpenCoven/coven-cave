"use client";

/**
 * Find, connect and use a connector without leaving the chat (#7312, #7172).
 *
 * What the chat's runtime already has comes first, then the directory. The
 * connecting itself stays in `connector-dialog.tsx`, which this hands over to
 * and comes back from. Using one starts a message; nothing is sent.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectorDialog, type ConnectorChoice } from "@/components/connector-dialog";
import { MarketplaceLogo } from "@/components/marketplace/marketplace-logo";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { serverIsConnected, signInToMcpServer, useConnectedServers } from "@/lib/connected-servers";
import { resolveMarketplaceLogo } from "@/lib/marketplace-logo";
import type { McpServerInfo } from "@/app/api/mcp/route";
import "@/styles/composer-connector-dialog.css";

const PAGE = 6;
const titleOf = (id: string) => resolveMarketplaceLogo(id, id).title;

export function ComposerConnectorDialog({ harnessId, runtimeLabel, onClose, onUse }: {
  harnessId: string;
  runtimeLabel: string;
  onClose: () => void;
  /** Start a message with this connector's name. */
  onUse: (title: string) => void;
}) {
  const connected = useConnectedServers(harnessId);
  const [directory, setDirectory] = useState<McpServerInfo[] | "loading" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [choice, setChoice] = useState<ConnectorChoice | null>(null);
  /** Several can wait at once: each opens its own browser window. */
  const [signIns, setSignIns] = useState<Record<string, "working" | { error: string } | undefined>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const { announce } = useAnnouncer();

  useEffect(() => {
    let current = true;
    setDirectory("loading");
    fetch("/api/mcp", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { servers?: McpServerInfo[] }) => { if (current) setDirectory(Array.isArray(body.servers) ? body.servers : "failed"); })
      .catch(() => { if (current) setDirectory("failed"); });
    return () => { current = false; };
  }, [attempt]);

  const asked = query.trim().toLowerCase();
  const matches = useCallback((id: string) => !asked || id.toLowerCase().includes(asked) || titleOf(id).toLowerCase().includes(asked), [asked]);
  const mine = useMemo(() => (connected.data?.servers ?? []).filter((server) => matches(server.name)), [connected.data, matches]);
  const rest = useMemo(() => {
    const have = connected.data?.servers ?? [];
    return Array.isArray(directory) ? directory.filter((server) => server.spec && !serverIsConnected(have, server) && matches(server.id)) : [];
  }, [connected.data, directory, matches]);

  const startSignIn = async (name: string) => {
    setSignIns((all) => ({ ...all, [name]: "working" }));
    const answer = await signInToMcpServer(harnessId, name);
    setSignIns((all) => ({ ...all, [name]: answer.ok ? undefined : { error: answer.error ?? "Sign-in didn’t finish. Try again." } }));
    if (answer.ok) { announce(`Signed in to ${titleOf(name)}.`); void connected.refresh(); }
  };

  // Closing gives focus back to the menu button, so the message box takes it after.
  const use = (title: string) => {
    onClose();
    window.setTimeout(() => onUse(title), 0);
  };

  if (choice) {
    return (
      <ConnectorDialog
        choice={choice}
        harnessId={harnessId}
        runtimeLabel={runtimeLabel}
        access={connected.data}
        accessFailed={Boolean(connected.error)}
        onClose={() => setChoice(null)}
        onConnected={() => void connected.refresh()}
      />
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Connectors"
      initialFocusRef={searchRef}
      footerActions={<Button className="composer-connectors__own" variant="secondary" size="sm" onClick={() => setChoice({})}>Add your own</Button>}
    >
      <div className="composer-connectors">
        <SearchInput ref={searchRef} value={query} onValueChange={(next) => { setQuery(next); setLimit(PAGE); }} clearable placeholder="Search connectors…" aria-label="Search connectors" />
        <section aria-label="Connected">
          <h3 className="composer-connectors__heading">Connected to {connected.data?.runtimeName ?? runtimeLabel}</h3>
          {connected.error ? (
            <p role="alert" className="composer-connectors__note">{connected.error} <Button variant="secondary" size="sm" onClick={() => void connected.refresh()}>Try again</Button></p>
          ) : !connected.data ? <p role="status" className="composer-connectors__note">Loading connectors…</p>
            : !connected.data.runtimeName ? <p className="composer-connectors__note">Cave can’t list this runtime’s connectors.</p>
            : mine.length === 0 ? <p className="composer-connectors__note">{asked ? "None match." : "Nothing connected yet."}</p> : null}
          <ul className="composer-connectors__list">
            {mine.map((server) => {
              const title = titleOf(server.name);
              const needs = server.enabled && server.signIn === "needed";
              const canSignIn = Boolean(connected.data?.canChange) && connected.data?.runtimeName !== "Copilot";
              const signIn = signIns[server.name];
              const problem = typeof signIn === "object" ? signIn.error : undefined;
              return (
                <li key={server.name} className="composer-connectors__row">
                  <MarketplaceLogo id={server.name} displayName={title} />
                  <div className="composer-connectors__about">
                    <span className="composer-connectors__name">{title}</span>
                    {!server.enabled ? <span className="composer-connectors__quiet">Turned off in {connected.data?.runtimeName}’s settings</span> : null}
                    {needs ? <span className="composer-connectors__quiet">{canSignIn ? "Sign in before a familiar can use it" : `${connected.data?.runtimeName} asks you to sign in when it uses this`}</span> : null}
                    {problem ? <span role="alert" className="composer-connectors__problem">{problem}</span> : null}
                  </div>
                  {!server.enabled ? null : needs && canSignIn ? (
                    <Button variant="secondary" size="sm" aria-label={`Sign in to ${title}`} loading={signIn === "working"} onClick={() => void startSignIn(server.name)}>Sign in</Button>
                  ) : (
                    <Button variant="secondary" size="sm" aria-label={`Use ${title}`} onClick={() => use(title)}>Use</Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <section aria-label="Directory">
          <h3 className="composer-connectors__heading">Directory</h3>
          {directory === "loading" ? <p role="status" className="composer-connectors__note">Loading the directory…</p>
            : directory === "failed" ? <p role="alert" className="composer-connectors__note">The directory couldn’t be loaded. <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></p>
            : rest.length === 0 ? <p className="composer-connectors__note">{asked ? "None match. If it has a link or a command, choose Add your own." : "Everything here is connected."}</p> : null}
          <ul className="composer-connectors__list">
            {rest.slice(0, limit).map((server) => {
              const title = server.title ?? titleOf(server.id);
              return (
                <li key={server.id} className="composer-connectors__row">
                  <MarketplaceLogo id={server.id} displayName={title} />
                  <div className="composer-connectors__about">
                    <span className="composer-connectors__name">{title}</span>
                    {server.needs?.length ? <span className="composer-connectors__quiet">Needs {server.needs.map((need) => need.label).join(", ")}</span> : null}
                  </div>
                  <Button variant="secondary" size="sm" aria-label={`Connect ${title}`} onClick={() => setChoice({ server: { ...server, spec: server.spec! }, title })}>Connect</Button>
                </li>
              );
            })}
          </ul>
          {rest.length > limit ? <Button variant="ghost" size="sm" onClick={() => setLimit((shown) => shown + PAGE)}>Show more ({rest.length - limit})</Button> : null}
        </section>
      </div>
    </Modal>
  );
}
