/**
 * Pure read/merge/filter helpers for the Marketplace tab. No filesystem access —
 * the /api/marketplace route handler parses marketplace.json + plugin.json and
 * passes already-parsed inputs here so this stays unit-testable.
 */

import type { IconName } from "@/lib/icon";
import {
  resolveMarketplaceLogo,
  type MarketplaceLogoIdentity,
} from "./marketplace-logo.ts";
import { INTERNAL_COVEN_FAMILIAR_IDS } from "./familiar-roster-guard.ts";

export type RoleAffinity = { familiar: string; roles: string[] };

export type MarketplaceJsonPlugin = {
  name: string;
  displayName?: string;
  category?: string;
  kind?: PluginKind;
  trust?: string;
  policy?: { installation?: string; authentication?: string };
  /** Set when the Marketplace no longer offers this entry. */
  withdrawn?: MarketplaceWithdrawal;
  roleAffinity?: RoleAffinity[];
};

/** Why the Marketplace stopped offering an entry, in words a person can act on. */
export type MarketplaceWithdrawal = {
  reason: string;
  /** Catalog id of the entry to use instead, when there is one. */
  replacement?: string;
};

/** Why a new install of this entry must be refused, or null when it may proceed. */
export function marketplaceInstallRefusal(
  plugin: Pick<MarketplaceJsonPlugin, "name" | "displayName" | "policy" | "withdrawn">,
): { code: "withdrawn" | "not_available"; error: string } | null {
  if ((plugin.policy?.installation ?? "AVAILABLE") === "AVAILABLE" && !plugin.withdrawn) return null;
  const name = plugin.displayName ?? plugin.name;
  return plugin.withdrawn
    ? { code: "withdrawn", error: `${name} was withdrawn from the Marketplace. ${plugin.withdrawn.reason}` }
    : { code: "not_available", error: `${name} can’t be added from the Marketplace.` };
}

export type CraftProvenance = {
  source: string;
  commit: string;
  license: string;
  licensePath: string;
};

export type CraftSourcedResource = {
  id: string;
  sourcePath: string;
  upstreamPath: string;
  contentHash: string;
  modifications: string[];
};

export type CraftPromptResource = {
  id: string;
  name: string;
  description?: string;
  body: string;
};

export type CraftWorkflowResource = {
  id: string;
  name: string;
  description?: string;
  steps: string[];
};

export type CraftSpecification = {
  schemaVersion: "opencoven.craft.v1";
  components: { required: string[]; optional: string[] };
  bundled: {
    skills: CraftSourcedResource[];
    prompts: CraftPromptResource[];
    workflows: CraftWorkflowResource[];
  };
  requiredCapabilities: string[];
  recommendedRoles: string[];
  provenance: CraftProvenance;
  mcpServers?: Record<string, { url?: string; type?: string; command?: string; args?: string[] }>;
};

export type PluginUserConfigField = {
  required?: boolean;
  sensitive?: boolean;
  type?: string;
  title?: string;
  description?: string;
  env?: string;
  /** Suggested value the setup modal pre-fills. Never used for sensitive fields. */
  default?: string;
};

export type PluginManifest = {
  kind?: PluginKind;
  version?: string;
  description?: string;
  author?: { name?: string } | string;
  homepage?: string;
  repository?: string;
  keywords?: string[];
  capabilities?: string[];
  userConfig?: Record<string, PluginUserConfigField>;
  mcpServers?: Record<string, { url?: string; type?: string; command?: string; args?: string[] }>;
  craft?: CraftSpecification;
  /** Prompt-template ids shipped by this plugin (a prompt pack). The files
   *  live at marketplace/plugins/<id>/prompts/<pid>.md and are resolved by
   *  /api/prompts at scan time once the pack is installed. */
  prompts?: string[];
};

export type RequiredConfigField = {
  key: string;
  env: string;
  title: string;
  description?: string;
  sensitive: boolean;
  /** Suggested value the setup modal pre-fills. Omitted for sensitive fields. */
  default?: string;
};

/** Required userConfig fields that declare a target env var (collectable). */
export function requiredConfigFromManifest(manifest: PluginManifest): RequiredConfigField[] {
  const uc = manifest.userConfig ?? {};
  return Object.entries(uc)
    .filter(([, f]) => f?.required === true && typeof f?.env === "string" && f.env.length > 0)
    .map(([key, f]) => {
      const sensitive = f.sensitive === true;
      const field: RequiredConfigField = {
        key,
        env: f.env as string,
        title: f.title ?? key,
        description: f.description,
        sensitive,
      };
      // Never seed a secret field with a pre-filled value.
      if (!sensitive && typeof f.default === "string" && f.default.length > 0) {
        field.default = f.default;
      }
      return field;
    });
}

/** The first remote (url-based) MCP server URL declared by the manifest, if any. */
export function remoteUrlFromManifest(manifest: PluginManifest): string | undefined {
  const servers = manifest.mcpServers ?? {};
  for (const s of Object.values(servers)) {
    if (s && typeof s.url === "string" && s.url.length > 0) return s.url;
  }
  return undefined;
}

export type MarketplaceInstallationState = {
  version: string;
  source: string;
  installedAt: string;
  runtime?: string;
  verifiedAt?: string;
  craftVersion?: string;
};

export type InstalledMap = Record<string, MarketplaceInstallationState>;

/** How an installed tool server's launch compares with the one it was
 *  installed with. Cave never writes a runtime's config: a person copies the
 *  command, and a copied command keeps running as it was (#7149). */
export type LaunchChange = {
  /** The version recorded when it was installed. */
  from: string;
  /** The version Cave offers now. */
  to: string;
  /** False when the installed version's package isn't on this machine, so
   *  Cave can't compare the two commands. */
  known: boolean;
};

/** What to tell someone whose copied command may be out of date. */
export function launchChangeCopy(change: LaunchChange): { title: string; detail: string } {
  return change.known
    ? {
      title: `Command changed in ${change.to}`,
      detail: `A command you copied for ${change.from} still runs the old one. Copy it again from Familiar › MCP.`,
    }
    : {
      title: `Updated to ${change.to}`,
      detail: `Its command may have changed since ${change.from}. Copy it again from Familiar › MCP to be sure.`,
    };
}

export type PluginKind = "api" | "mcp" | "skill" | "prompt" | "craft" | "knowledge-pack";

export function pluginKindPresentation(kind: PluginKind, surface: "card" | "detail"): { icon: IconName; label: string } {
  switch (kind) {
    case "knowledge-pack": return { icon: "ph:books", label: "Knowledge pack" };
    case "craft": return { icon: "ph:package-bold", label: "Craft" };
    case "mcp": return { icon: "ph:plug-bold", label: surface === "card" ? "MCP" : "MCP server" };
    case "api": return { icon: "ph:cloud-bold", label: "API" };
    case "prompt": return { icon: "ph:chat-centered-text", label: surface === "card" ? "Prompts" : "Prompt pack" };
    default: return { icon: "ph:sparkle-bold", label: "Skill" };
  }
}

export type MarketplacePlugin = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  author: string;
  trust: string;
  policy: { installation: string; authentication: string };
  capabilities: string[];
  keywords: string[];
  homepage?: string;
  repository?: string;
  roleAffinity: RoleAffinity[];
  kind: PluginKind;
  version: string;
  installed: boolean;
  /** Persisted install/verification metadata. Legacy records omit Craft fields. */
  installation?: MarketplaceInstallationState;
  updateAvailable: boolean;
  /** Set when an installed tool server's launch differs from the one it was
   *  installed with, so a command copied then is out of date (#7149). */
  launchChange?: LaunchChange;
  requiresSetup: boolean;
  available: boolean;
  /** Set when the Marketplace no longer offers this entry. */
  withdrawn?: MarketplaceWithdrawal;
  requiredConfig: RequiredConfigField[];
  configured: boolean;
  remoteUrl?: string;
  /** Prompt-template ids for kind "prompt" packs (listed in the detail pane). */
  prompts?: string[];
  /** Versioned composition and provenance for kind "craft" entries. */
  craft?: CraftSpecification;
  /** Local, unpublished Craft authoring draft created inside Cave. */
  draft?: boolean;
  draftId?: string;
  /** Install state retained locally after its catalog card disappeared. */
  unlisted?: boolean;
  /** Exhaustive visual identity: a bundled brand mark or deterministic monogram. */
  logo?: MarketplaceLogoIdentity;
};

export function isCraftInstallationVerified(
  plugin: Pick<MarketplacePlugin, "kind" | "installed" | "installation" | "version">,
): boolean {
  const installation = plugin.installation;
  return plugin.kind === "craft"
    && plugin.installed
    && installation?.runtime === "codex"
    && typeof installation.verifiedAt === "string"
    && installation.verifiedAt.length > 0
    && installation.craftVersion === plugin.version;
}

/**
 * "mcp" when the manifest declares any MCP server (stdio command or remote
 * url); "prompt" when it ships prompt templates (a prompt pack); "api" when
 * it represents an HTTP/API-backed integration without an MCP server;
 * otherwise "skill" — a first-party procedure that runs inside Coven Cave
 * without an external server.
 */
export function deriveKind(manifest: PluginManifest): PluginKind {
  if (manifest.kind === "craft") return "craft";
  if (manifest.kind === "knowledge-pack") return "knowledge-pack";
  const servers = manifest.mcpServers ?? {};
  if (Object.keys(servers).length > 0) return "mcp";
  if ((manifest.prompts?.length ?? 0) > 0) return "prompt";
  const tags = [...(manifest.capabilities ?? []), ...(manifest.keywords ?? [])]
    .map((value) => value.toLowerCase());
  return tags.includes("api") ? "api" : "skill";
}

export function deriveRequiresSetup(userConfig: PluginManifest["userConfig"]): boolean {
  if (!userConfig) return false;
  return Object.values(userConfig).some((field) => field?.required === true);
}

function authorName(author: PluginManifest["author"]): string {
  if (typeof author === "string" && author.trim()) return author;
  if (author && typeof author === "object" && author.name) return author.name;
  return "OpenCoven";
}

// One source of truth for the internal coven familiar names that must never
// leak into the shared catalog: the roster guard's list (ids are plain
// lowercase alphanumerics, so joining them into a regex needs no escaping).
const FAMILIAR_NAME_ALTERNATION = [...INTERNAL_COVEN_FAMILIAR_IDS].join("|");
const FAMILIAR_PLUGIN_RE = new RegExp(`^coven-(${FAMILIAR_NAME_ALTERNATION})$`, "i");
const FAMILIAR_NAME_RE = new RegExp(`\\b(${FAMILIAR_NAME_ALTERNATION})\\b`, "i");

function hasHardcodedFamiliarName(value: string): boolean {
  return INTERNAL_COVEN_FAMILIAR_IDS.has(value.trim().toLowerCase());
}

export function sanitizeMarketplacePlugins(
  marketplacePlugins: MarketplaceJsonPlugin[],
): MarketplaceJsonPlugin[] {
  return marketplacePlugins
    .filter((plugin) => !FAMILIAR_PLUGIN_RE.test(plugin.name))
    .map((plugin) => ({
      ...plugin,
      roleAffinity: (plugin.roleAffinity ?? []).filter(
        (entry) => !hasHardcodedFamiliarName(entry.familiar),
      ),
    }));
}

export function sanitizeMarketplaceCatalogCards(
  plugins: MarketplacePlugin[],
): MarketplacePlugin[] {
  return plugins.filter((plugin) => !FAMILIAR_NAME_RE.test(JSON.stringify(plugin)));
}

export function mergeCatalog(
  marketplacePlugins: MarketplaceJsonPlugin[],
  manifests: Record<string, PluginManifest>,
  installed: InstalledMap,
): MarketplacePlugin[] {
  return marketplacePlugins
    .map((p) => {
      const manifest = manifests[p.name] ?? {};
      const installation = p.policy?.installation ?? "AVAILABLE";
      const installedState = installed[p.name];
      const requiredConfig = requiredConfigFromManifest(manifest);
      const kind = p.kind === "craft" || p.kind === "knowledge-pack" ? p.kind : deriveKind(manifest);
      const version = manifest.version ?? "0.0.0";
      const craftVerified = isCraftInstallationVerified({
        kind,
        installed: Boolean(installedState),
        ...(installedState ? { installation: installedState } : {}),
        version,
      });
      return {
        id: p.name,
        displayName: p.displayName ?? p.name,
        logo: resolveMarketplaceLogo(p.name, p.displayName ?? p.name),
        description: manifest.description ?? "",
        category: p.category ?? "Other",
        author: authorName(manifest.author),
        trust: p.trust ?? "reference-local",
        policy: {
          installation,
          authentication: p.policy?.authentication ?? "NONE",
        },
        capabilities: manifest.capabilities ?? [],
        keywords: manifest.keywords ?? [],
        homepage: manifest.homepage,
        repository: manifest.repository,
        roleAffinity: p.roleAffinity ?? [],
        kind,
        version,
        installed: Boolean(installedState),
        ...(installedState ? { installation: { ...installedState } } : {}),
        updateAvailable: Boolean(
          installedState
          // A withdrawn entry has no version to move to.
          && !p.withdrawn
          && (
            (kind === "craft" && !craftVerified)
            || (installedState.craftVersion ?? installedState.version) !== version
          ),
        ),
        requiresSetup: requiredConfig.length > 0,
        available: installation === "AVAILABLE" && !p.withdrawn,
        ...(p.withdrawn ? { withdrawn: p.withdrawn } : {}),
        requiredConfig,
        configured: false,
        remoteUrl: remoteUrlFromManifest(manifest),
        ...(manifest.prompts?.length ? { prompts: manifest.prompts } : {}),
        ...(manifest.craft ? { craft: manifest.craft } : {}),
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function humanizeMarketplaceId(id: string): string {
  return id
    .split(/[-_.]+/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function unlistedInstalledPlugin(
  id: string,
  installation: MarketplaceInstallationState,
): MarketplacePlugin {
  return {
    id,
    displayName: humanizeMarketplaceId(id) || id,
    logo: resolveMarketplaceLogo(id, humanizeMarketplaceId(id) || id),
    description: "Installed locally. Catalog details are no longer available.",
    category: "Local installs",
    author: "Local install",
    trust: "local-tool",
    policy: { installation: "UNAVAILABLE", authentication: "NONE" },
    capabilities: [],
    keywords: [],
    roleAffinity: [],
    kind: "skill",
    version: installation.version,
    installed: true,
    installation: { ...installation },
    updateAvailable: false,
    requiresSetup: false,
    available: false,
    requiredConfig: [],
    configured: true,
    unlisted: true,
  };
}

export function selectOwnedMarketplacePlugins(
  plugins: MarketplacePlugin[],
  installed: InstalledMap,
): MarketplacePlugin[] {
  const owned = plugins.filter((plugin) => plugin.installed);
  const represented = new Set(owned.map((plugin) => plugin.id));
  const unlisted = Object.entries(installed)
    .filter(([id]) => !represented.has(id))
    .map(([id, installation]) => unlistedInstalledPlugin(id, installation));
  return [...owned, ...unlisted].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export type PluginBadgeState = "add" | "added" | "needs-setup" | "unavailable";

export function pluginBadgeState(
  p: Pick<MarketplacePlugin, "available" | "installed" | "requiresSetup" | "configured">,
): PluginBadgeState {
  // An installed entry stays removable after the Marketplace stops offering it.
  if (!p.available) return p.installed ? "added" : "unavailable";
  if (p.requiresSetup && !p.configured) return "needs-setup";
  if (p.installed) return "added";
  return "add";
}

export type KindFilter = "all" | PluginKind;

export function filterPlugins(
  plugins: MarketplacePlugin[],
  opts: { query?: string; category?: string; kind?: KindFilter; ids?: readonly string[] },
): MarketplacePlugin[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const category = opts.category ?? "All";
  const kind = opts.kind ?? "all";
  const idSet = opts.ids ? new Set(opts.ids) : null;
  return plugins.filter((p) => {
    if (idSet && !idSet.has(p.id)) return false;
    if (category !== "All" && p.category !== category) return false;
    if (kind !== "all" && p.kind !== kind) return false;
    if (!q) return true;
    const haystack = [p.displayName, p.description, p.author, p.category, ...p.keywords]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

/** The Browse catalog excludes Crafts when their feature flag is disabled. */
export function visibleMarketplacePlugins(
  plugins: MarketplacePlugin[],
  craftsEnabled: boolean,
): MarketplacePlugin[] {
  return craftsEnabled ? plugins : plugins.filter((plugin) => plugin.kind !== "craft");
}

export type SortKey = "recommended" | "name" | "installed";

const TRUST_RANK: Record<string, number> = {
  "official-remote": 0,
  "official-local": 1,
  "reference-local": 2,
  "preview-local": 3,
  "local-tool": 4,
};

function trustRank(trust: string): number {
  return TRUST_RANK[trust] ?? 9;
}

/** Returns a new, sorted array — never mutates the input. */
export function sortPlugins(plugins: MarketplacePlugin[], sort: SortKey): MarketplacePlugin[] {
  const byName = (a: MarketplacePlugin, b: MarketplacePlugin) =>
    a.displayName.localeCompare(b.displayName);
  const copy = [...plugins];
  if (sort === "name") return copy.sort(byName);
  if (sort === "installed") {
    return copy.sort(
      (a, b) => Number(b.installed) - Number(a.installed) || byName(a, b),
    );
  }
  // recommended: official trust first, then needs-setup demoted, then name
  return copy.sort(
    (a, b) =>
      trustRank(a.trust) - trustRank(b.trust) ||
      Number(a.requiresSetup && !a.configured) - Number(b.requiresSetup && !b.configured) ||
      byName(a, b),
  );
}

export type PluginKindCounts = {
  api: number;
  mcp: number;
  skill: number;
  prompt: number;
  craft: number;
  "knowledge-pack": number;
};

export function countByKind(plugins: MarketplacePlugin[]): PluginKindCounts {
  let api = 0;
  let mcp = 0;
  let skill = 0;
  let prompt = 0;
  let craft = 0;
  let knowledgePack = 0;
  for (const p of plugins) {
    if (p.kind === "api") api += 1;
    else if (p.kind === "mcp") mcp += 1;
    else if (p.kind === "prompt") prompt += 1;
    else if (p.kind === "craft") craft += 1;
    else if (p.kind === "knowledge-pack") knowledgePack += 1;
    else skill += 1;
  }
  return { api, mcp, skill, prompt, craft, "knowledge-pack": knowledgePack };
}

export type MarketplaceCategoryGroup = {
  category: string;
  plugins: MarketplacePlugin[];
  counts: PluginKindCounts;
};

export function groupPluginsByCategory(plugins: MarketplacePlugin[]): MarketplaceCategoryGroup[] {
  const byCategory = new Map<string, MarketplacePlugin[]>();
  for (const plugin of plugins) {
    const list = byCategory.get(plugin.category) ?? [];
    list.push(plugin);
    byCategory.set(plugin.category, list);
  }

  return [...byCategory.entries()]
    .map(([category, groupPlugins]) => ({
      category,
      plugins: groupPlugins,
      counts: countByKind(groupPlugins),
    }))
    .sort((a, b) => b.plugins.length - a.plugins.length || a.category.localeCompare(b.category));
}

export type Collection = {
  id: string;
  title: string;
  description: string;
  icon: IconName;
  /** Explicit member ids; resolved against the live catalog (missing ids skipped). */
  ids?: readonly string[];
  /** When set, members are every plugin in this category (ids ignored). */
  category?: string;
};

/**
 * Curated bundles surfaced as a "Featured collections" strip. Order matters —
 * it is the on-screen order. Coven-native uses a category match so it always
 * reflects every first-party plugin; the rest are hand-picked id lists.
 */
export const COLLECTIONS: readonly Collection[] = [
  {
    id: "coven-native",
    title: "Coven native",
    description: "First-party capabilities that run inside Coven Cave.",
    icon: "ph:sparkle-bold",
    category: "Coven",
  },
  {
    id: "essentials",
    title: "Essentials",
    description: "The core toolkit every familiar should start with.",
    icon: "ph:cube-bold",
    ids: ["filesystem", "git", "github", "fetch", "memory", "time", "sequential-thinking"],
  },
  {
    id: "research",
    title: "Research stack",
    description: "Search, retrieve, and ground answers in real sources.",
    icon: "ph:magnifying-glass-bold",
    ids: ["exa", "tavily", "firecrawl", "context7", "huggingface", "fetch"],
  },
  {
    id: "web-automation",
    title: "Web & browser",
    description: "Drive browsers and crawl the live web.",
    icon: "ph:globe-bold",
    ids: ["playwright", "browserbase", "chrome-devtools", "firecrawl", "searxng"],
  },
  {
    id: "data",
    title: "Data & databases",
    description: "Query and inspect your data sources.",
    icon: "ph:database-bold",
    ids: ["postgres", "sqlite", "supabase", "mongodb", "dbhub"],
  },
  {
    id: "devops",
    title: "Ship & operate",
    description: "Deploy, observe, and manage infrastructure.",
    icon: "ph:rocket-launch-bold",
    ids: ["vercel", "azure", "terraform", "cloudflare-docs", "sentry"],
  },
];

/** Member plugins of a collection, in collection order, present in the catalog. */
export function resolveCollection(
  plugins: MarketplacePlugin[],
  collection: Collection,
): MarketplacePlugin[] {
  if (collection.category) {
    return plugins.filter((p) => p.category === collection.category);
  }
  const byId = new Map(plugins.map((p) => [p.id, p]));
  const out: MarketplacePlugin[] = [];
  for (const id of collection.ids ?? []) {
    const p = byId.get(id);
    if (p) out.push(p);
  }
  return out;
}

export function categoriesFrom(plugins: MarketplacePlugin[]): string[] {
  const counts = new Map<string, number>();
  for (const p of plugins) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  const cats = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([category]) => category);
  return ["All", ...cats];
}

/** Drop persisted Marketplace scopes that no longer exist in the live catalog. */
export function normalizeMarketplaceScope(
  categories: readonly string[],
  category: string,
  collectionId: string | null,
): { category: string; collectionId: string | null } {
  return {
    category: categories.includes(category) ? category : "All",
    collectionId: collectionId !== null && COLLECTIONS.some((collection) => collection.id === collectionId)
      ? collectionId
      : null,
  };
}
