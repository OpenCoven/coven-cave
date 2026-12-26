/**
 * Which installed tool servers launch differently from the version they were
 * installed at (#7149).
 *
 * Cave never writes a tool server into a runtime's config: a person copies its
 * command from the Familiar MCP tab once. When a Cave update changes that
 * command (an exact version, a dependency cutoff), the copied one keeps running
 * as it was. Each payload Cave downloads stays in the cache under its SHA-256,
 * so the installed version's manifest is usually still on this machine to
 * compare with. When it isn't, the change is reported as unknown.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  deriveKind,
  type InstalledMap,
  type LaunchChange,
  type PluginManifest,
} from "../marketplace-catalog.ts";

type Servers = PluginManifest["mcpServers"];

/** What a runtime runs for each server: the fields people copy, in a stable order. */
export function launchKey(servers: Servers): string {
  const entries = Object.entries(servers ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries.map(([id, server]) => [id, server.command ?? null, server.args ?? [], server.url ?? null]));
}

/** Every payload manifest in the cache, by `id@version`. */
async function cachedManifests(cacheRoot: string): Promise<Map<string, PluginManifest>> {
  const found = new Map<string, PluginManifest>();
  let digests: string[];
  try {
    digests = await readdir(/* turbopackIgnore: true */ cacheRoot);
  } catch {
    return found;
  }
  await Promise.all(digests.map(async (digest) => {
    let ids: string[];
    try {
      ids = await readdir(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ cacheRoot, digest));
    } catch {
      return;
    }
    await Promise.all(ids.map(async (id) => {
      try {
        const manifest = JSON.parse(await readFile(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ cacheRoot, digest, id, "plugin.json"), "utf8")) as PluginManifest & { name?: unknown };
        const name = typeof manifest.name === "string" ? manifest.name : id;
        if (typeof manifest.version === "string") found.set(`${name}@${manifest.version}`, manifest);
      } catch {
        // payload.json, a partial download, or anything else that isn't a manifest.
      }
    }));
  }));
  return found;
}

/**
 * Installed tool servers the Marketplace still offers whose launch differs from
 * the one they were installed with. A server whose version moved but whose
 * command did not is left out.
 */
export async function launchChanges(
  installed: InstalledMap,
  current: Record<string, PluginManifest>,
  offered: ReadonlySet<string>,
  cacheRoot: string,
): Promise<Record<string, LaunchChange>> {
  const moved = Object.entries(installed).filter(([id, record]) => {
    const manifest = current[id];
    return offered.has(id)
      && manifest !== undefined
      && typeof manifest.version === "string"
      && deriveKind(manifest) === "mcp"
      && record.version !== manifest.version;
  });
  const changes: Record<string, LaunchChange> = {};
  if (moved.length === 0) return changes;
  const cached = await cachedManifests(cacheRoot);
  for (const [id, record] of moved) {
    const now = current[id]!;
    const before = cached.get(`${id}@${record.version}`);
    if (before && launchKey(before.mcpServers) === launchKey(now.mcpServers)) continue;
    changes[id] = { from: record.version, to: now.version!, known: before !== undefined };
  }
  return changes;
}
