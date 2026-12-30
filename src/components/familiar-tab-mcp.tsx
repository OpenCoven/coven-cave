"use client";

/**
 * Familiar tab · Connectors (#7172).
 *
 * What this familiar's runtime can reach, read from the runtime's own settings,
 * and a directory to connect more from. Connecting, signing in, checking and
 * removing all happen here; `connector-dialog.tsx` owns the connecting. A
 * runtime Cave can't change shows what the last scan found, and its dialog hands
 * over setup text instead.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ConnectorDialog, type ConnectorChoice } from "@/components/connector-dialog";
import { MarketplaceLogo } from "@/components/marketplace/marketplace-logo";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { DisclosureButton } from "@/components/ui/disclosure";
import { useAnnouncer } from "@/components/ui/live-region";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem, PopoverSeparator } from "@/components/ui/popover";
import { SearchInput } from "@/components/ui/search-input";
import {
  checkMcpServerNow,
  removeMcpServer,
  signInToMcpServer,
  useConnectedServers,
  type ConnectedServer,
  type McpCheck,
} from "@/lib/connected-servers";
import { consumeConnectorsRequest, FAMILIAR_OPEN_CONNECTORS_EVENT, type ConnectorsRequest } from "@/lib/familiar-connectors-events";
import type { FamiliarSectionData } from "@/lib/familiar-tab-section-model";
import { Icon } from "@/lib/icon";
import { resolveMarketplaceLogo } from "@/lib/marketplace-logo";
import type { CapabilitiesResponse, HarnessCapabilityManifest, HarnessPlugin } from "@/app/api/capabilities/route";
import type { McpServerInfo, WithdrawnMcpServer } from "@/app/api/mcp/route";
import "@/styles/familiar-tab-mcp.css";

const PAGE = 8;

/** The Marketplace knows how a server writes its own name; the id is the key. */
const titleFor = (id: string, listed?: McpServerInfo) => listed?.title ?? resolveMarketplaceLogo(id, id).title;

function whereFor(transport: string, target?: string): string {
  if (transport === "stdio") return "Runs on this computer";
  try {
    return `Hosted at ${new URL(target ?? "").hostname}`;
  } catch {
    return "Hosted";
  }
}

/** The address without its query, which is how a connected server is listed. */
const address = (link: string | undefined): string | null => {
  try {
    const url = new URL(link ?? "");
    return `${url.origin}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return null;
  }
};

type RowState = { busy: "check" | "sign-in" | "remove" | null; check?: McpCheck; error?: string };

function ConnectedRow({
  server,
  title,
  state,
  canChange,
  canSignIn,
  onCheck,
  onSignIn,
  onRemove,
}: {
  server: ConnectedServer;
  title: string;
  state: RowState | undefined;
  canChange: boolean;
  canSignIn: boolean;
  onCheck: () => void;
  onSignIn: () => void;
  onRemove: () => void;
}) {
  const busy = state?.busy ?? null;
  const needsSignIn = state?.check ? state.check.status === "sign-in" : server.signIn === "needed";
  const problem = state?.error ?? (state?.check?.status === "failed" ? state.check.detail : null);
  const status = busy === "check" ? "Checking…"
    : busy === "sign-in" ? "Finish signing in in your browser"
      : busy === "remove" ? "Removing…"
        : !server.enabled ? "Turned off in the runtime’s settings"
          : needsSignIn ? "Needs you to sign in"
            : state?.check?.status === "connected" ? state.check.detail.replace(/\.$/, "") : null;
  return (
    <li className="familiar-mcp__row" data-off={server.enabled ? undefined : "true"}>
      <span className="familiar-mcp__logo"><MarketplaceLogo id={server.name} displayName={title} /></span>
      <div className="familiar-mcp__row-text">
        <p className="familiar-mcp__row-name">{title}</p>
        <p className="familiar-mcp__row-where" title={server.target}>
          {whereFor(server.transport, server.target)}
          {status ? <span data-tone={needsSignIn && !busy ? "warning" : undefined}> · {status}</span> : null}
        </p>
        {problem && !busy ? <p className="familiar-mcp__row-problem" role="alert">{problem}</p> : null}
      </div>
      {canChange ? (
        <div className="familiar-mcp__row-actions">
          {needsSignIn && canSignIn && server.enabled ? (
            <Button variant="secondary" size="xs" loading={busy === "sign-in"} disabled={busy !== null} onClick={onSignIn} aria-label={`Sign in to ${title}`}>
              Sign in
            </Button>
          ) : null}
          <OverflowMenu ariaLabel={`More for ${title}`} disabled={busy !== null}>
            <PopoverItem icon="ph:arrows-clockwise" onSelect={onCheck}>Check again</PopoverItem>
            {server.transport !== "stdio" && canSignIn && !needsSignIn ? (
              <PopoverItem icon="ph:key" onSelect={onSignIn}>Sign in again</PopoverItem>
            ) : null}
            <PopoverSeparator />
            <PopoverItem icon="ph:trash" danger onSelect={onRemove}>Remove</PopoverItem>
          </OverflowMenu>
        </div>
      ) : null}
    </li>
  );
}

/** What a scan found, for a runtime Cave can't change, and any plugins. */
function ScannedRow({ plugin }: { plugin: HarnessPlugin }) {
  const isServer = plugin.kind?.toLowerCase() === "mcp";
  return (
    <li className="familiar-mcp__row" data-off={plugin.enabled ? undefined : "true"}>
      <span className="familiar-mcp__logo"><MarketplaceLogo id={plugin.id} displayName={plugin.name} /></span>
      <div className="familiar-mcp__row-text">
        <p className="familiar-mcp__row-name">{plugin.name === plugin.id ? titleFor(plugin.id) : plugin.name}</p>
        <p className="familiar-mcp__row-where">{isServer ? "Connector" : "Plugin"}{plugin.enabled ? null : " · Turned off"}</p>
      </div>
    </li>
  );
}

function DirectoryRow({ server, connected, onConnect }: { server: McpServerInfo; connected: boolean; onConnect: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const title = titleFor(server.id, server);
  const needs = server.needs ?? [];
  return (
    <li className="familiar-mcp__server" data-expanded={expanded || undefined}>
      <DisclosureButton
        className="familiar-mcp__server-trigger"
        expanded={expanded}
        aria-controls={detailsId}
        onClick={() => setExpanded((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            event.stopPropagation();
            setExpanded(false);
          }
        }}
      >
        <span className="familiar-mcp__server-heading">
          <span className="familiar-mcp__logo"><MarketplaceLogo id={server.id} displayName={title} /></span>
          <span className="familiar-mcp__server-identity">
            <span className="familiar-mcp__server-name">{title}</span>
            <span className="familiar-mcp__server-transport">
              {server.transport === "stdio" ? "Runs on this computer" : "Hosted"}
              {needs.length === 1 ? ` · Needs ${needs[0]!.secret ? "a key" : "a value"}` : needs.length ? ` · Needs ${needs.length} values` : null}
            </span>
          </span>
        </span>
      </DisclosureButton>
      {connected ? (
        <span className="familiar-mcp__server-connected"><Icon name="ph:check" width={12} aria-hidden /> Connected</span>
      ) : (
        <Button className="familiar-mcp__server-connect" variant="secondary" size="xs" onClick={onConnect} aria-label={`Connect ${title}`}>
          Connect
        </Button>
      )}
      <div className="familiar-mcp__server-details" id={detailsId} hidden={!expanded}>
        <dl className="familiar-mcp__facts" aria-label={`${title} details`}>
          <div>
            <dt>{server.transport === "stdio" ? "Command" : "Link"}</dt>
            <dd>{server.target ? <code className="familiar-mcp__server-target">{server.target}</code> : "Unavailable"}</dd>
          </div>
          {needs.length ? <div><dt>Needs</dt><dd>{needs.map((need) => need.label).join(", ")}</dd></div> : null}
        </dl>
      </div>
    </li>
  );
}

export function FamiliarMcpSection({ data }: { data: FamiliarSectionData }) {
  const { harnessId } = data;
  const connected = useConnectedServers(harnessId);
  const access = connected.data;
  const runtimeLabel = access?.runtimeName ?? data.harnessReport?.label ?? harnessId;
  const confirm = useConfirm();
  const { announce } = useAnnouncer();

  const [catalog, setCatalog] = useState<McpServerInfo[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [withdrawn, setWithdrawn] = useState<WithdrawnMcpServer[]>([]);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [choice, setChoice] = useState<ConnectorChoice | null>(null);
  const [request, setRequest] = useState<ConnectorsRequest | null>(null);
  const [rescanned, setRescanned] = useState<{ harnessId: string; manifest: HarnessCapabilityManifest } | null>(null);
  const harness = useRef(harnessId);

  // One familiar's answers must never show under another's runtime.
  useEffect(() => {
    harness.current = harnessId;
    setRows({});
    setChoice(null);
  }, [harnessId]);

  const loadCatalog = useCallback(async () => {
    try {
      const body = (await (await fetch("/api/mcp")).json()) as { servers?: McpServerInfo[]; withdrawn?: WithdrawnMcpServer[] };
      if (!Array.isArray(body.servers)) throw new Error("no directory");
      setCatalog(body.servers);
      setWithdrawn(Array.isArray(body.withdrawn) ? body.withdrawn : []);
      setCatalogFailed(false);
    } catch {
      setCatalogFailed(true);
    }
  }, []);
  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  const listed = useMemo(() => new Map((catalog ?? []).map((server) => [server.id, server])), [catalog]);
  const servers = useMemo(() => access?.servers ?? [], [access]);
  const isConnected = useCallback((server: McpServerInfo) => servers.some((item) =>
    item.name === server.id || (item.transport !== "stdio" && item.target === address(server.target))), [servers]);

  const open = useCallback((server?: McpServerInfo, replace = false) => {
    setChoice(server?.spec
      ? { server: { ...server, spec: server.spec }, title: titleFor(server.id, server), replace }
      : {});
  }, []);

  // A request from the Marketplace or the chat menu waits for the directory.
  useEffect(() => {
    const take = () => { const next = consumeConnectorsRequest(); if (next) setRequest(next); };
    take();
    window.addEventListener(FAMILIAR_OPEN_CONNECTORS_EVENT, take);
    return () => window.removeEventListener(FAMILIAR_OPEN_CONNECTORS_EVENT, take);
  }, []);
  useEffect(() => {
    if (!request || (request.connect && !catalog) || !(access || connected.error)) return;
    setRequest(null);
    const server = request.connect ? listed.get(request.connect) : undefined;
    if (request.add) open();
    else if (server && (server.launchChange || !isConnected(server))) open(server, Boolean(server.launchChange));
    else if (request.connect) setQuery(server ? titleFor(server.id, server) : request.connect);
  }, [request, catalog, access, connected.error, listed, isConnected, open]);

  const setRow = useCallback((name: string, state: RowState | undefined) => {
    setRows((current) => {
      const next = { ...current };
      if (state) next[name] = state;
      else delete next[name];
      return next;
    });
  }, []);

  const check = useCallback(async (name: string, title: string) => {
    setRow(name, { busy: "check" });
    const answer = await checkMcpServerNow(harnessId, name);
    if (harness.current !== harnessId) return;
    setRow(name, answer.ok ? { busy: null, check: answer.check } : { busy: null, error: answer.error });
    if (answer.ok) announce(`${title}: ${answer.check.detail}`);
  }, [announce, harnessId, setRow]);

  const signIn = useCallback(async (name: string, title: string) => {
    setRow(name, { busy: "sign-in" });
    const answer = await signInToMcpServer(harnessId, name);
    if (harness.current !== harnessId) return;
    setRow(name, answer.ok
      ? { busy: null, check: { status: "connected", detail: "Connected and signed in." } }
      : { busy: null, error: answer.error });
    if (answer.ok) announce(`Signed in to ${title}.`);
    void connected.refresh();
  }, [announce, connected, harnessId, setRow]);

  const remove = useCallback(async (name: string, title: string) => {
    if (!(await confirm({
      title: `Remove ${title}?`,
      body: `Every familiar that uses ${runtimeLabel} on this computer stops using it. Any key saved with it is removed too.`,
      confirmLabel: "Remove",
      danger: true,
    }))) return;
    setRow(name, { busy: "remove" });
    const answer = await removeMcpServer(harnessId, name);
    if (harness.current !== harnessId) return;
    if (!answer.ok) return setRow(name, { busy: null, error: answer.error });
    await connected.refresh();
    setRow(name, undefined);
    announce(`${title} removed.`);
  }, [announce, confirm, connected, harnessId, runtimeLabel, setRow]);

  const onConnected = useCallback((name: string, result: McpCheck) => {
    setRow(name, { busy: null, check: result });
    void connected.refresh();
    // The update is in place, so the Marketplace's record of it moves too.
    const plugin = choice?.replace ? choice.server?.launchChange?.plugin : undefined;
    if (!plugin) return;
    void fetch("/api/marketplace/install", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: plugin }),
    }).then(loadCatalog).catch(() => { /* the notice stays, and Update can be pressed again */ });
  }, [choice, connected, loadCatalog, setRow]);

  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRows({});
    // The scan covers plugins, and runtimes Cave can't read itself.
    const scan = fetch(`/api/capabilities?harness=${encodeURIComponent(harnessId)}&refresh=1`, { cache: "no-store" })
      .then(async (response) => {
        const manifest = ((await response.json()) as CapabilitiesResponse).harness_capabilities?.[0];
        if (manifest && harness.current === harnessId) setRescanned({ harnessId, manifest });
      })
      .catch(() => { /* what was known stays on screen */ });
    await Promise.all([connected.refresh(), scan, catalogFailed ? loadCatalog() : null]);
    setRefreshing(false);
  }, [catalogFailed, connected, harnessId, loadCatalog]);

  const scanned = rescanned?.harnessId === harnessId
    ? rescanned.manifest.plugins ?? []
    : [...data.mcpPlugins, ...data.nonMcpPlugins];
  // Cave reads these runtimes' connectors itself, so a scan adds only plugins.
  const own = access?.runtimeName ? scanned.filter((plugin) => plugin.kind?.toLowerCase() !== "mcp") : scanned;
  const count = servers.length + own.length;

  // Connected servers whose command changed in the directory since (#7149).
  const changed = (catalog ?? []).filter((server) => server.launchChange);
  const term = query.trim().toLowerCase();
  const matches = (catalog ?? []).filter((server) =>
    [server.id, titleFor(server.id, server)].some((value) => value.toLowerCase().includes(term)));
  const gone = term ? withdrawn.filter((server) => [server.id, server.displayName].some((value) => value.toLowerCase().includes(term))) : [];
  const canSignIn = access?.runtimeName !== "Copilot";

  return (
    <section className="familiar-tab__card familiar-mcp" aria-label="Connectors">
      <header className="familiar-mcp__head">
        <span className="familiar-tab__tile" aria-hidden><Icon name="ph:plugs" width={16} /></span>
        <div className="familiar-mcp__head-text">
          <h2 className="familiar-tab__card-title">Connectors</h2>
          <p className="familiar-mcp__status-copy">
            Apps and tools {data.familiar.display_name} can use. Shared by every familiar on {runtimeLabel}.
          </p>
        </div>
        <div className="familiar-mcp__status-actions">
          <Button variant="ghost" size="sm" leadingIcon="ph:arrows-clockwise" loading={refreshing} onClick={() => void refresh()}>
            Refresh
          </Button>
          <Button variant="primary" size="sm" leadingIcon="ph:plus" onClick={() => open()}>
            Add your own
          </Button>
        </div>
      </header>

      <section className="familiar-mcp__connected" aria-label="Connected">
        <h3 className="familiar-mcp__catalog-title">
          Connected {count ? <span className="familiar-tab__count">{count}</span> : null}
        </h3>
        {connected.error ? (
          <p className="familiar-mcp__catalog-note familiar-mcp__status-error" role="alert">{connected.error}</p>
        ) : null}
        {count ? (
          <ul className="familiar-mcp__rows">
            {servers.map((server) => {
              const title = titleFor(server.name, listed.get(server.name));
              return (
                <ConnectedRow
                  key={server.name}
                  server={server}
                  title={title}
                  state={rows[server.name]}
                  canChange={Boolean(access?.canChange)}
                  canSignIn={canSignIn}
                  onCheck={() => void check(server.name, title)}
                  onSignIn={() => void signIn(server.name, title)}
                  onRemove={() => void remove(server.name, title)}
                />
              );
            })}
            {own.map((plugin) => <ScannedRow key={`${plugin.kind}:${plugin.id}`} plugin={plugin} />)}
          </ul>
        ) : connected.error ? null : (
          <p className="familiar-mcp__catalog-note" role="status">
            {!access ? "Loading connectors…" : "Nothing connected yet. Choose one below, or add your own."}
          </p>
        )}
      </section>

      <div className="familiar-mcp__catalog">
        <h3 className="familiar-mcp__catalog-title">
          Directory {catalog?.length ? <span className="familiar-tab__count">{catalog.length}</span> : null}
        </h3>
        {catalogFailed && !catalog ? (
          <p className="familiar-mcp__catalog-note familiar-mcp__status-error" role="alert">
            The directory couldn’t be loaded. You can still add your own.{" "}
            <Button variant="ghost" size="xs" onClick={() => void loadCatalog()}>Try again</Button>
          </p>
        ) : catalog === null ? (
          <p className="familiar-mcp__catalog-note">Loading the directory…</p>
        ) : (
          <>
            {changed.length > 0 ? (
              <div className="familiar-mcp__launch-changes" role="status">
                <p className="familiar-mcp__launch-changes-copy">
                  <strong>{changed.length === 1 ? "An update is ready." : `${changed.length} updates are ready.`}</strong>{" "}
                  Connectors you added keep running their old version until you update them.
                </p>
                <div className="familiar-mcp__launch-changes-actions">
                  {changed.map((server) => (
                    <Button key={server.id} variant="secondary" size="xs" onClick={() => open(server, true)}>
                      Update {titleFor(server.id, server)}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            <SearchInput
              aria-label="Search the directory"
              placeholder="Search connectors…"
              value={query}
              onValueChange={(value) => { setQuery(value); setLimit(PAGE); }}
              clearable
            />
            {gone.map((server) => (
              <p key={server.id} className="familiar-mcp__catalog-note" role="status">
                <strong>{server.displayName} was withdrawn.</strong> {server.reason}
              </p>
            ))}
            {matches.length ? (
              <ul className="familiar-mcp__catalog-rows">
                {matches.slice(0, limit).map((server) => (
                  <DirectoryRow key={server.id} server={server} connected={isConnected(server)} onConnect={() => open(server)} />
                ))}
              </ul>
            ) : gone.length ? null : (
              <p className="familiar-mcp__catalog-note" role="status">
                {term ? `Nothing here matches “${query.trim()}”. ` : "The directory is empty. "}
                <Button variant="ghost" size="xs" onClick={() => open()}>Add your own</Button>
              </p>
            )}
            {matches.length > limit ? (
              <Button size="sm" variant="ghost" onClick={() => setLimit((shown) => shown + PAGE)}>
                Show more ({matches.length - limit})
              </Button>
            ) : null}
          </>
        )}
      </div>

      <ConnectorDialog
        choice={choice}
        harnessId={harnessId}
        runtimeLabel={runtimeLabel}
        access={access}
        accessFailed={Boolean(connected.error)}
        onClose={() => setChoice(null)}
        onConnected={onConnected}
      />
    </section>
  );
}
