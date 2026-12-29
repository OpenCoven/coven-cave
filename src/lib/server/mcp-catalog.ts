/** The Marketplace's MCP servers, with what each needs before it can run (#7172). */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { MarketplaceJsonPlugin, PluginManifest } from "@/lib/marketplace-catalog";
import { missingValues, specFromEntry, type McpServerSpec } from "@/lib/mcp-connect";

export type McpServerNeed = {
  /** The `${NAME}` the value replaces. */
  key: string;
  label: string;
  description?: string;
  secret: boolean;
  suggested?: string;
};

export type CatalogServer = { spec: McpServerSpec; title: string; plugin: string | null; needs: McpServerNeed[] };

const ROOT = path.join(process.cwd(), "marketplace");
const readJson = async <T>(...parts: string[]): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path.join(ROOT, ...parts), "utf8")) as T;
  } catch {
    return null;
  }
};

const words = (key: string) => key.toLowerCase().split("_").filter(Boolean).join(" ").replace(/^./, (first) => first.toUpperCase())
  .replace(/\b(api|url|dsn|id|mcp)\b/gi, (word) => word.toUpperCase());

function needsFor(spec: McpServerSpec, manifest: PluginManifest | null): McpServerNeed[] {
  const fields = Object.entries(manifest?.userConfig ?? {});
  return missingValues(spec).map((key) => {
    // The same loose match as the Marketplace: `elevenlabs_api_key` is ELEVENLABS_API_KEY.
    const field = fields.find(([name]) => name.toUpperCase() === key || key.endsWith(`_${name.toUpperCase()}`))?.[1]
      ?? (fields.length === 1 && missingValues(spec).length === 1 ? fields[0]![1] : undefined);
    const suggested = typeof field?.default === "string" && field.default ? field.default : undefined;
    return {
      key,
      label: field?.title ?? words(key),
      ...(field?.description ? { description: field.description } : {}),
      secret: field?.sensitive ?? /KEY|TOKEN|SECRET|PASSWORD|DSN|CONNECTION/.test(key),
      ...(suggested && !field?.sensitive ? { suggested } : {}),
    };
  });
}

/** Every server on offer, by id. The registry is built from the same manifests. */
export async function catalogServers(): Promise<Map<string, CatalogServer>> {
  const [registry, catalog] = await Promise.all([
    readJson<{ mcpServers?: Record<string, unknown> }>("exports", "mcp", "mcp.json"),
    readJson<{ plugins?: MarketplaceJsonPlugin[] }>("marketplace.json"),
  ]);
  const offered = new Map((catalog?.plugins ?? []).filter((plugin) => !plugin.withdrawn).map((plugin) => [plugin.name, plugin]));
  const servers = await Promise.all(Object.entries(registry?.mcpServers ?? {}).map(async ([id, entry]) => {
    const spec = specFromEntry(id, entry);
    if (!spec) return null;
    const plugin = offered.get(id);
    const manifest = plugin ? await readJson<PluginManifest>("plugins", plugin.name, "plugin.json") : null;
    return [id, { spec, title: plugin?.displayName ?? id, plugin: plugin?.name ?? null, needs: needsFor(spec, manifest) }] as const;
  }));
  return new Map(servers.filter((server) => server !== null));
}
