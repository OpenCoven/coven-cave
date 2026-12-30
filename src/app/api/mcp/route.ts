/**
 * /api/mcp
 *
 * Lists the MCP servers a person can connect or attach to a workflow, read from the
 * marketplace registry (`marketplace/exports/mcp/mcp.json`). Each entry is the
 * server's id plus its transport and target (command or url) for display in the
 * attach picker. `withdrawn` names the servers the Marketplace no longer offers
 * and why, so a search for one can explain its absence. `launchChange` marks a
 * server someone installed whose command changed since, so they copy it again
 * (#7149). Read-only; never returns env/secret values.
 */

import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "@/lib/cave-config";
import type { LaunchChange, MarketplaceJsonPlugin, PluginManifest } from "@/lib/marketplace-catalog";
import { launchChanges } from "@/lib/server/marketplace-launch-change";
import type { McpServerSpec } from "@/lib/mcp-connect";
import { catalogServers, type McpServerNeed } from "@/lib/server/mcp-catalog";
import { marketplacePayloadCacheRoot } from "@/lib/server/marketplace-payload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type McpServerInfo = {
  id: string;
  transport: "stdio" | "http" | string;
  /** The command (stdio) or url (http), for a one-line subtitle. */
  target?: string;
  /** The shown name. */
  title?: string;
  /** The entry as listed, with `${NAME}` where a value goes. */
  spec?: McpServerSpec;
  /** The values a person supplies before it can run. */
  needs?: McpServerNeed[];
  /** Set when the plugin that provides this server was installed at a version
   *  that launched differently. Copying the config again records `to`. */
  launchChange?: LaunchChange & { plugin: string };
};

export type WithdrawnMcpServer = { id: string; displayName: string; reason: string };

const CATALOG = path.join(process.cwd(), "marketplace", "marketplace.json");
const REGISTRY = path.join(process.cwd(), "marketplace", "exports", "mcp", "mcp.json");

async function withdrawnServers(): Promise<WithdrawnMcpServer[]> {
  try {
    const catalog = JSON.parse(await readFile(CATALOG, "utf8")) as { plugins?: MarketplaceJsonPlugin[] };
    return (catalog.plugins ?? []).flatMap((plugin) => plugin.withdrawn
      ? [{ id: plugin.name, displayName: plugin.displayName ?? plugin.name, reason: plugin.withdrawn.reason }]
      : []);
  } catch {
    return [];
  }
}

/** Servers whose installed plugin's launch changed, by server id. */
async function changedServers(): Promise<Record<string, LaunchChange & { plugin: string }>> {
  try {
    const catalog = JSON.parse(await readFile(CATALOG, "utf8")) as { plugins?: MarketplaceJsonPlugin[] };
    const installed = (await loadConfig()).marketplace.installed;
    const offered = (catalog.plugins ?? []).filter((plugin) => !plugin.withdrawn && installed[plugin.name]).map((plugin) => plugin.name);
    if (offered.length === 0) return {};
    const manifests: Record<string, PluginManifest> = {};
    await Promise.all(offered.map(async (id) => {
      try {
        manifests[id] = JSON.parse(await readFile(path.join(process.cwd(), "marketplace", "plugins", id, "plugin.json"), "utf8")) as PluginManifest;
      } catch {
        // No manifest, nothing to compare.
      }
    }));
    const changes = await launchChanges(installed, manifests, new Set(offered), marketplacePayloadCacheRoot());
    const byServer: Record<string, LaunchChange & { plugin: string }> = {};
    for (const [plugin, change] of Object.entries(changes)) {
      for (const server of Object.keys(manifests[plugin]?.mcpServers ?? {})) byServer[server] = { ...change, plugin };
    }
    return byServer;
  } catch {
    return {};
  }
}

export async function GET() {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(REGISTRY, "utf8"));
  } catch {
    return NextResponse.json({ ok: true, servers: [] as McpServerInfo[] });
  }
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const servers = (obj.mcpServers && typeof obj.mcpServers === "object" ? obj.mcpServers : {}) as Record<
    string,
    Record<string, unknown>
  >;
  const out: McpServerInfo[] = Object.entries(servers)
    .map(([id, entry]) => {
      const transport = typeof entry?.type === "string" ? entry.type : "stdio";
      const target =
        typeof entry?.url === "string"
          ? entry.url
          : typeof entry?.command === "string"
            ? [entry.command, ...(Array.isArray(entry.args) ? (entry.args as string[]) : [])].join(" ")
            : undefined;
      return { id, transport, target };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const [changed, catalog] = await Promise.all([changedServers(), catalogServers()]);
  for (const server of out) {
    const listed = catalog.get(server.id);
    if (listed) Object.assign(server, { title: listed.title, spec: listed.spec, needs: listed.needs });
  }
  for (const server of out) if (changed[server.id]) server.launchChange = changed[server.id];
  return NextResponse.json({ ok: true, servers: out, withdrawn: await withdrawnServers() });
}
