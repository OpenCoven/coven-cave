"use client";

/**
 * Familiar tab · MCP & plugins section (design-handoff rebuild).
 *
 * One card: header (count + scan freshness), a status band with Rescan +
 * "Connect custom server", the live plugin/MCP rows from the capability
 * manifest, and a "Well-known servers" catalog fed by /api/mcp (the marketplace
 * registry — id/transport/target only; the registry carries no descriptions
 * and we do not invent any). "Check servers" runs the MCP doctor
 * (/api/mcp/health) on demand and pins an honest verdict on each registry row:
 * ready / needs config / unavailable, with unmet requirement names in the
 * tooltip — never values.
 *
 * The connect modal is honest about what the cave can do: there is no backend
 * that persists an MCP server connection, so the primary action copies a
 * ready-to-paste `mcpServers` config snippet for the user's runtime config —
 * picked up by the next Rescan.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field } from "@/components/ui/field";
import { DisclosureButton } from "@/components/ui/disclosure";
import { SearchInput } from "@/components/ui/search-input";
import { TextInput } from "@/components/ui/text-input";
import { TextArea } from "@/components/ui/text-area";
import { MarketplaceLogo } from "@/components/marketplace/marketplace-logo";
import { Icon } from "@/lib/icon";
import { resolveMarketplaceLogo } from "@/lib/marketplace-logo";
import { relativeTime } from "@/lib/relative-time";
import type { FamiliarSectionData } from "@/lib/familiar-tab-section-model";
import type { CapabilitiesResponse, HarnessCapabilityManifest, HarnessPlugin } from "@/app/api/capabilities/route";
import type { McpServerInfo, WithdrawnMcpServer } from "@/app/api/mcp/route";
import type { McpHealthResponse, McpServerHealth } from "@/app/api/mcp/health/route";
import "@/styles/familiar-tab-mcp.css";

// ── Config-snippet helpers (exported for reuse; pure) ────────────────────────

/** Parse "KEY=value, one per line" into an env record. Lines without a key are skipped. */
export function parseEnvLines(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

/**
 * Build the ready-to-paste `mcpServers` JSON for a runtime MCP config.
 * URLs become an http-transport entry; anything else is split on whitespace
 * into command + args.
 */
export function buildMcpConfigSnippet(name: string, commandOrUrl: string, envText: string): string {
  const key = name.trim() || "my-server";
  const target = commandOrUrl.trim();
  const env = parseEnvLines(envText);
  const server: Record<string, unknown> = /^https?:\/\//i.test(target)
    ? { type: "http", url: target }
    : (() => {
        const parts = target.split(/\s+/).filter(Boolean);
        return { command: parts[0] ?? "", args: parts.slice(1) };
      })();
  if (Object.keys(env).length > 0) server.env = env;
  return JSON.stringify({ mcpServers: { [key]: server } }, null, 2);
}

function splitPlugins(manifest: HarnessCapabilityManifest): { mcp: HarnessPlugin[]; plugins: HarnessPlugin[] } {
  const all = manifest.plugins ?? [];
  return {
    mcp: all.filter((p) => p.kind?.toLowerCase() === "mcp"),
    plugins: all.filter((p) => p.kind?.toLowerCase() !== "mcp"),
  };
}

function pluginCommandLine(p: HarnessPlugin): string {
  return [p.command ?? "", ...(p.args ?? [])].join(" ").trim();
}

/** The Marketplace knows how a server writes its own name; the id is the key. */
function serverTitle(id: string): string {
  return resolveMarketplaceLogo(id, id).title;
}

/** Where the server runs, in words. The raw transport is in the details. */
function transportLabel(transport: string): string {
  return transport === "stdio" ? "Runs locally" : "Hosted";
}

// ── Rows ─────────────────────────────────────────────────────────────────────

function HealthPill({ h }: { h: McpServerHealth }) {
  const label = h.status === "needs-config" ? "Needs setup" : h.status === "ready" ? "Ready" : "Unavailable";
  const title = h.requires.length > 0 ? `${h.detail} — requires ${h.requires.join(", ")}` : h.detail;
  return (
    <span className={`familiar-mcp__pill familiar-mcp__health familiar-mcp__health--${h.status}`} title={title}>
      {label}
    </span>
  );
}

function PluginRow({ p }: { p: HarnessPlugin }) {
  const cmd = pluginCommandLine(p);
  return (
    <li className={`familiar-mcp__row${p.enabled ? "" : " familiar-mcp__row--disabled"}`}>
      <span className="familiar-mcp__logo"><MarketplaceLogo id={p.id} displayName={p.name} /></span>
      <span className="familiar-mcp__row-name">{p.name === p.id ? serverTitle(p.id) : p.name}</span>
      <span className="familiar-mcp__pill">{p.kind?.toLowerCase() === "mcp" ? "Server" : "Plugin"}</span>
      {p.enabled ? null : <span className="familiar-mcp__disabled-marker">disabled</span>}
      {cmd ? (
        <span className="familiar-mcp__row-cmd" title={cmd}>
          {cmd}
        </span>
      ) : null}
    </li>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

type CopiedState = { field: "config"; value: string } | null;
type Draft = { name: string; command: string; env: string };

const EMPTY_DRAFT: Draft = { name: "", command: "", env: "" };

function CatalogServerRow({
  server,
  verdict,
  onConnect,
}: {
  server: McpServerInfo;
  verdict?: McpServerHealth;
  onConnect: (server: McpServerInfo) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const title = serverTitle(server.id);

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
            <span className="familiar-mcp__server-transport">{transportLabel(server.transport)}</span>
            {server.launchChange ? (
              <span className="familiar-mcp__server-change">
                {server.launchChange.known ? "New command" : "May have changed"}
              </span>
            ) : null}
          </span>
          {verdict ? <HealthPill h={verdict} /> : null}
        </span>
      </DisclosureButton>
      <Button
        className="familiar-mcp__server-connect"
        variant="secondary"
        size="xs"
        leadingIcon="ph:plus"
        onClick={() => onConnect(server)}
        aria-label={`Connect ${title}`}
      >
        Connect
      </Button>
      <div className="familiar-mcp__server-details" id={detailsId} hidden={!expanded}>
        <dl className="familiar-mcp__facts" aria-label={`${title} details`}>
          <div>
            <dt>{server.transport === "stdio" ? "Command" : "Address"}</dt>
            <dd>{server.target ? <code className="familiar-mcp__server-target">{server.target}</code> : "Unavailable"}</dd>
          </div>
          <div>
            <dt>Name in config</dt>
            <dd><code>{server.id}</code> over {server.transport}</dd>
          </div>
          {server.launchChange ? <div><dt>Installed</dt><dd>{server.launchChange.from}, now {server.launchChange.to}</dd></div> : null}
          {verdict ? <div><dt>Health</dt><dd>{verdict.detail}</dd></div> : null}
          {verdict?.requires.length ? <div><dt>Needs</dt><dd><code>{verdict.requires.join(", ")}</code></dd></div> : null}
        </dl>
      </div>
    </li>
  );
}

export function FamiliarMcpSection({ data }: { data: FamiliarSectionData }) {
  // After a Rescan, the freshly fetched manifest overrides the prop snapshot
  // until the hub refetches on its own. Dropped when the familiar's harness
  // changes so a stale override never bleeds across familiars.
  const [freshManifest, setFreshManifest] = useState<HarnessCapabilityManifest | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const [serverLimit, setServerLimit] = useState(8);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalog, setCatalog] = useState<McpServerInfo[] | null>(null);
  const [withdrawn, setWithdrawn] = useState<WithdrawnMcpServer[]>([]);
  const [health, setHealth] = useState<Record<string, McpServerHealth> | null>(null);
  const [checking, setChecking] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [draftChange, setDraftChange] = useState<McpServerInfo["launchChange"]>(undefined);
  const [copied, setCopied] = useState<CopiedState>(null);
  const copyTimer = useRef<number | null>(null);
  // Bumped on harness change and on each rescan start so a slow response for
  // a previous harness (or a superseded click) can't apply a stale manifest.
  const rescanGeneration = useRef(0);

  useEffect(() => {
    rescanGeneration.current += 1;
    setFreshManifest(null);
    setRescanError(null);
  }, [data.harnessId]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/mcp")
      .then((res) => res.json())
      .then((body: { ok?: boolean; servers?: McpServerInfo[]; withdrawn?: WithdrawnMcpServer[] }) => {
        if (cancelled) return;
        setCatalog(Array.isArray(body?.servers) ? body.servers : []);
        setWithdrawn(Array.isArray(body?.withdrawn) ? body.withdrawn : []);
      })
      .catch(() => {
        if (!cancelled) setCatalog([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const manifest = freshManifest ?? data.manifest;
  const { mcp: mcpPlugins, plugins: nonMcpPlugins } = freshManifest
    ? splitPlugins(freshManifest)
    : { mcp: data.mcpPlugins, plugins: data.nonMcpPlugins };
  const hasPlugins = mcpPlugins.length + nonMcpPlugins.length > 0;

  // /api/capabilities?harness=… forwards refresh=1 to the daemon's per-harness
  // scanner, so this is a genuine rescan — not just a cache-busting refetch.
  const rescan = useCallback(async () => {
    const generation = ++rescanGeneration.current;
    setRescanning(true);
    setRescanError(null);
    try {
      const res = await fetch(`/api/capabilities?harness=${encodeURIComponent(data.harnessId)}&refresh=1`, {
        cache: "no-store",
      });
      const body = (await res.json()) as CapabilitiesResponse;
      if (rescanGeneration.current !== generation) return; // superseded — drop stale result
      const next = body?.harness_capabilities?.[0];
      if (next) {
        setFreshManifest(next);
      } else {
        setRescanError("Rescan returned no capability data — is the daemon running?");
      }
    } catch {
      if (rescanGeneration.current === generation) {
        setRescanError("Rescan failed — daemon unreachable. Showing the last snapshot.");
      }
    } finally {
      if (rescanGeneration.current === generation) setRescanning(false);
    }
  }, [data.harnessId]);

  // The MCP doctor probes remote endpoints and checks stdio launchers on the
  // machine running the cave server — on demand only, never on mount.
  const checkServers = useCallback(async () => {
    setChecking(true);
    setHealthError(null);
    try {
      const res = await fetch("/api/mcp/health", { cache: "no-store" });
      const body = (await res.json()) as McpHealthResponse;
      const next: Record<string, McpServerHealth> = {};
      for (const server of Array.isArray(body?.servers) ? body.servers : []) next[server.id] = server;
      if (Object.keys(next).length === 0) {
        setHealthError("Health check returned no servers — is the marketplace registry present?");
      } else {
        setHealth(next);
      }
    } catch {
      setHealthError("Health check failed — the cave server did not respond.");
    } finally {
      setChecking(false);
    }
  }, []);

  const copyText = useCallback((value: string, field: "config") => {
    if (!value) return;
    let write: Promise<void>;
    try {
      write = navigator.clipboard.writeText(value);
    } catch {
      return; // Clipboard unavailable (permissions, insecure context) — don't claim success.
    }
    write.then(
      () => {
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        setCopied({ field, value });
        copyTimer.current = window.setTimeout(() => setCopied(null), 2000);
      },
      () => {
        // Write rejected — leave the UI untouched rather than show a false "Copied".
      },
    );
  }, []);

  const openConnect = useCallback((server?: McpServerInfo) => {
    setDraft(server ? { name: server.id, command: server.target ?? "", env: "" } : EMPTY_DRAFT);
    setDraftChange(server?.launchChange);
    setCopied(null);
    setModalOpen(true);
  }, []);

  const closeConnect = useCallback(() => {
    setModalOpen(false);
    setCopied(null);
  }, []);

  // Installed servers whose command changed since it was copied (#7149). Shown
  // first, because the command in a runtime's config keeps running as it was.
  const changedServers = catalog?.filter((server) => server.launchChange) ?? [];

  const query = catalogQuery.trim().toLowerCase();
  const visibleServers = (catalog?.filter((server) =>
    [server.id, server.transport, serverTitle(server.id)].some((value) => value.toLowerCase().includes(query)),
  ) ?? [])
    // Changed servers lead the directory, so their rows sit under the notice.
    .sort((a, b) => Number(Boolean(b.launchChange)) - Number(Boolean(a.launchChange)));

  // Only a search names withdrawn servers: they explain an absence, and the
  // directory itself stays a list of what can be connected.
  const withdrawnMatches = query
    ? withdrawn.filter((server) => [server.id, server.displayName].some((value) => value.toLowerCase().includes(query)))
    : [];

  const scannedNote = manifest?.scanned_at ? `Checked ${relativeTime(manifest.scanned_at) || "just now"}` : "Not checked yet";

  const snippet = draft.command.trim() ? buildMcpConfigSnippet(draft.name, draft.command, draft.env) : null;
  const copiedConfig = copied?.field === "config";

  return (
    <section className="familiar-tab__card familiar-mcp" aria-label="MCP & plugins">
      <header className="familiar-mcp__head">
        <span className="familiar-tab__tile" aria-hidden><Icon name="ph:plug" width={16} /></span>
        <div className="familiar-mcp__head-text">
          <h2 className="familiar-tab__card-title">MCP &amp; plugins</h2>
          <p className="familiar-mcp__status-copy">
            {rescanError ? (
              <span className="familiar-mcp__status-error" role="alert">
                {rescanError}
              </span>
            ) : hasPlugins ? (
              "Rescan after changing your runtime configuration."
            ) : (
              "Choose a server below or connect a custom server."
            )}
          </p>
        </div>
        <span className="familiar-mcp__scanned">{scannedNote}</span>
        <div className="familiar-mcp__status-actions">
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="ph:arrows-clockwise"
            onClick={rescan}
            disabled={rescanning}
            aria-label="Rescan capabilities"
          >
            {rescanning ? "Rescanning…" : "Rescan"}
          </Button>
          <Button variant="secondary" size="sm" leadingIcon="ph:plus" onClick={() => openConnect()}>
            Connect custom server
          </Button>
        </div>
      </header>

      {hasPlugins ? (
        <section aria-label="Installed capabilities">
          <h3 className="familiar-mcp__catalog-title familiar-mcp__installed-title">
            Installed <span className="familiar-tab__count">{nonMcpPlugins.length + mcpPlugins.length}</span>
          </h3>
          <ul className="familiar-mcp__rows">
            {nonMcpPlugins.map((p) => (
              <PluginRow key={p.id} p={p} />
            ))}
            {mcpPlugins.map((p) => (
              <PluginRow key={p.id} p={p} />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="familiar-mcp__catalog">
        <div className="familiar-mcp__catalog-title-row">
          <h3 className="familiar-mcp__catalog-title">
            Server directory {catalog?.length ? <span className="familiar-tab__count">{catalog.length}</span> : null}
          </h3>
          <Button
            variant="ghost"
            size="xs"
            leadingIcon="ph:heartbeat"
            onClick={checkServers}
            disabled={checking || !catalog || catalog.length === 0}
            aria-label="Check server health"
          >
            {checking ? "Checking…" : "Check servers"}
          </Button>
        </div>
        {healthError ? (
          <p className="familiar-mcp__catalog-note familiar-mcp__status-error" role="alert">
            {healthError}
          </p>
        ) : null}
        {catalog === null ? (
          <p className="familiar-mcp__catalog-note">Loading registry…</p>
        ) : catalog.length === 0 ? (
          <p className="familiar-mcp__catalog-note">No servers in the marketplace registry yet.</p>
        ) : (
          <>
            {changedServers.length > 0 ? (
              <div className="familiar-mcp__launch-changes" role="status">
                <p className="familiar-mcp__launch-changes-copy">
                  <strong>Copy these commands again.</strong> Cave updated {changedServers.length === 1 ? "a server" : "servers"} you
                  added, and a command you copied before keeps running as it was.
                </p>
                <div className="familiar-mcp__launch-changes-actions">
                  {changedServers.map((server) => (
                    <Button
                      key={server.id}
                      variant="secondary"
                      size="xs"
                      leadingIcon="ph:copy"
                      onClick={() => openConnect(server)}
                      aria-label={`Copy ${serverTitle(server.id)} again`}
                    >
                      {serverTitle(server.id)}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            <SearchInput
              aria-label="Search well-known servers"
              placeholder="Search servers…"
              value={catalogQuery}
              onValueChange={value => { setCatalogQuery(value); setServerLimit(8); }}
              clearable
            />
            {withdrawnMatches.map((server) => (
              <p key={server.id} className="familiar-mcp__catalog-note" role="status">
                <strong>{server.displayName} was withdrawn.</strong> {server.reason}
              </p>
            ))}
            {visibleServers.length === 0 ? (
              withdrawnMatches.length === 0 ? (
                <p className="familiar-mcp__catalog-note" role="status">No servers match “{catalogQuery.trim()}”.</p>
              ) : null
            ) : (
              <>
              <ul className="familiar-mcp__catalog-rows">
                {visibleServers.slice(0, serverLimit).map((server) => (
                  <CatalogServerRow
                    key={server.id}
                    server={server}
                    verdict={health?.[server.id]}
                    onConnect={openConnect}
                  />
                ))}
              </ul>
              {visibleServers.length > serverLimit ? (
                <Button size="sm" variant="ghost" onClick={() => setServerLimit(limit => limit + 8)}>
                  Show more servers ({visibleServers.length - serverLimit})
                </Button>
              ) : null}
              </>
            )}
          </>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={closeConnect}
        breadcrumb={[data.familiar.display_name, "Connect an MCP server"]}
        footerActions={
          <>
            <Button variant="secondary" size="sm" onClick={closeConnect}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              leadingIcon={copiedConfig ? "ph:check" : "ph:copy"}
              onClick={() => copyText(buildMcpConfigSnippet(draft.name, draft.command, draft.env), "config")}
              disabled={!snippet}
            >
              Copy config
            </Button>
          </>
        }
      >
        <div className="familiar-mcp__form">
          <Field label="Server name" description="How this server shows up in capability scans.">
            <TextInput
              placeholder="e.g., grimoire-search"
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            />
          </Field>

          <Field
            label="Command or URL"
            description="What your runtime runs to start this server, or the address of a hosted one."
          >
            <TextInput
              placeholder="e.g., npx @coven/mcp-grimoire"
              value={draft.command}
              onChange={(e) => setDraft((d) => ({ ...d, command: e.target.value }))}
            />
          </Field>

          <Field label="Environment" description="KEY=value, one per line." optional>
            <TextArea
              placeholder="e.g., GRIMOIRE_TOKEN=…"
              rows={3}
              value={draft.env}
              onChange={(e) => setDraft((d) => ({ ...d, env: e.target.value }))}
            />
          </Field>

          {draftChange ? (
            <p className="familiar-mcp__hint familiar-mcp__hint--change">
              This replaces the command you copied for {draftChange.from}: paste it over that entry. Then update{" "}
              {draftChange.plugin} to {draftChange.to} in the Marketplace to clear its notice.
            </p>
          ) : null}

          <div className="familiar-mcp__preview">
            <div className="familiar-mcp__preview-head">
              <span>Your config</span>
              <span role="status" className="familiar-mcp__copied">
                {copiedConfig ? (
                  <span className="familiar-mcp__copy-ok familiar-mcp__copy-pop">
                    <Icon name="ph:check" width={12} aria-hidden /> Copied
                  </span>
                ) : null}
              </span>
            </div>
            {snippet
              ? <pre tabIndex={0} aria-label="Config preview">{snippet}</pre>
              : <p>Add a command or URL to see the config.</p>}
          </div>

          <p className="familiar-mcp__hint">
            Cave doesn&apos;t save this. Copy the config into your runtime&apos;s MCP settings, then Rescan to pick it up.
          </p>
        </div>
      </Modal>
    </section>
  );
}
