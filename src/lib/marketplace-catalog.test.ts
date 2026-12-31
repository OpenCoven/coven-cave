// @ts-nocheck
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  launchChangeCopy,
  mergeCatalog,
  deriveRequiresSetup,
  deriveKind,
  pluginBadgeState,
  filterPlugins,
  visibleMarketplacePlugins,
  sortPlugins,
  countByKind,
  groupPluginsByCategory,
  categoriesFrom,
  normalizeMarketplaceScope,
  requiredConfigFromManifest,
  remoteUrlFromManifest,
  resolveCollection,
  COLLECTIONS,
  sanitizeMarketplaceCatalogCards,
  sanitizeMarketplacePlugins,
  isCraftInstallationVerified,
  selectOwnedMarketplacePlugins,
  marketplaceInstallRefusal,
} from "./marketplace-catalog.ts";

const marketplacePlugins = [
  { name: "github", displayName: "GitHub", category: "Developer Tools", trust: "reference-local", policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, roleAffinity: [{ familiar: "cody", roles: ["implementer"] }] },
  { name: "fetch", displayName: "Fetch", category: "Developer Tools", trust: "reference-local", policy: { installation: "AVAILABLE", authentication: "NONE" } },
  { name: "tinyfish-search", displayName: "TinyFish Search", category: "Web", trust: "reference-local", policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" } },
  { name: "legacy", displayName: "Legacy", category: "Other", trust: "preview-local", policy: { installation: "UNAVAILABLE", authentication: "NONE" } },
];
const manifests = {
  github: { version: "0.1.0", description: "Repos, issues, PRs.", author: { name: "OpenCoven" }, keywords: ["git", "pull-requests"], capabilities: ["network", "mcp"], homepage: "https://opencoven.ai", mcpServers: { github: { command: "npx", type: "stdio" } }, userConfig: { github_token: { required: true, sensitive: true, env: "GITHUB_PAT" } } },
  fetch: { version: "0.2.0", description: "HTTP fetch.", author: "Anthropic", keywords: ["http"], capabilities: ["network"], mcpServers: { fetch: { command: "npx", type: "stdio" } } },
  "tinyfish-search": { version: "1.0.0", description: "Search the web with an API.", author: "TinyFish", keywords: ["search", "api"], capabilities: ["network", "api"], userConfig: { token: { required: true, sensitive: true, env: "TINYFISH_API_KEY" } } },
  // legacy: intentionally no manifest -> degraded card, no mcpServers -> kind "skill"
};
const installed = {
  fetch: { version: "0.2.0", source: "catalog", installedAt: "2026-06-24T00:00:00.000Z" },
  "tinyfish-search": { version: "1.0.0", source: "catalog", installedAt: "2026-06-25T00:00:00.000Z" },
};

const merged = mergeCatalog(marketplacePlugins, manifests, installed);
const safeMerged = mergeCatalog(sanitizeMarketplacePlugins(marketplacePlugins), manifests, installed);

// Sorted by displayName: Fetch, GitHub, Legacy, TinyFish Search
assert.deepEqual(merged.map((p) => p.id), ["fetch", "github", "legacy", "tinyfish-search"]);

const github = merged.find((p) => p.id === "github");
assert.equal(github.displayName, "GitHub");
assert.equal(github.description, "Repos, issues, PRs.");
assert.equal(github.author, "OpenCoven");
assert.equal(github.category, "Developer Tools");
assert.equal(github.trust, "reference-local");
assert.deepEqual(github.capabilities, ["network", "mcp"]);
assert.deepEqual(github.keywords, ["git", "pull-requests"]);
assert.equal(github.kind, "mcp");
assert.equal(github.logo.kind, "brand");
assert.equal(github.logo.slug, "github");
assert.equal(github.version, "0.1.0");
assert.equal(github.installed, false);
assert.equal(github.requiresSetup, true);
assert.equal(github.available, true);
assert.deepEqual(github.roleAffinity, [{ familiar: "cody", roles: ["implementer"] }]);

const fetchP = merged.find((p) => p.id === "fetch");
assert.equal(fetchP.author, "Anthropic"); // string author form
assert.equal(fetchP.installed, true);
assert.equal(fetchP.requiresSetup, false);
assert.deepEqual(fetchP.installation, installed.fetch, "legacy install state remains visible without new fields");
assert.equal(fetchP.updateAvailable, false);

const tinyfish = merged.find((p) => p.id === "tinyfish-search");
assert.equal(tinyfish.kind, "api", "non-MCP configured API plugins should be first-class API entries");
assert.equal(tinyfish.installed, true, "installed API entries should reflect Cave setup state");
assert.equal(tinyfish.requiresSetup, true);

const ownedInstallMap = {
  fetch: installed.fetch,
  "tinyfish-search": installed["tinyfish-search"],
  "legacy-local-record": {
    version: "0.4.2",
    source: "legacy",
    installedAt: "2026-07-01T00:00:00.000Z",
  },
};
const ownedOnly = selectOwnedMarketplacePlugins(
  mergeCatalog(sanitizeMarketplacePlugins(marketplacePlugins), manifests, ownedInstallMap),
  ownedInstallMap,
);

assert.deepEqual(
  ownedOnly.map((plugin) => plugin.id),
  ["fetch", "legacy-local-record", "tinyfish-search"],
  "owned inventory contains every installed record and no uninstalled seed",
);
const unlistedOwned = ownedOnly.find((plugin) => plugin.id === "legacy-local-record");
assert.equal(unlistedOwned?.unlisted, true, "missing catalog metadata is explicit");
assert.equal(unlistedOwned?.installed, true, "unlisted local records stay owned");
assert.equal(unlistedOwned?.available, false, "unlisted records never claim remote installability");
assert.equal(unlistedOwned?.description, "Installed locally. Catalog details are no longer available.");
assert.equal(unlistedOwned?.logo.kind, "monogram", "unlisted installs still receive a deterministic identity");
assert.deepEqual(
  ownedInstallMap["legacy-local-record"],
  {
    version: "0.4.2",
    source: "legacy",
    installedAt: "2026-07-01T00:00:00.000Z",
  },
  "owned selection never mutates Cave install state",
);

assert.deepEqual(
  sanitizeMarketplaceCatalogCards([
    ...safeMerged,
    { ...tinyfish, id: "xurl", displayName: "X URL", description: "Charm social voice lane" },
  ]).map((p) => p.id),
  ["fetch", "github", "legacy", "tinyfish-search"],
  "rendered marketplace cards should drop manifest copy with hardcoded familiar names",
);

const legacy = merged.find((p) => p.id === "legacy");
assert.equal(legacy.description, "");        // no manifest -> empty
assert.equal(legacy.author, "OpenCoven");    // default author
assert.equal(legacy.available, false);       // installation !== AVAILABLE

// deriveRequiresSetup
assert.equal(deriveRequiresSetup(undefined), false);
assert.equal(deriveRequiresSetup({ a: { required: false }, b: { sensitive: true } }), false);
assert.equal(deriveRequiresSetup({ a: { required: true } }), true);

// pluginBadgeState
assert.equal(pluginBadgeState({ available: false, installed: false, requiresSetup: false }), "unavailable");
assert.equal(pluginBadgeState({ available: true, installed: true, requiresSetup: true, configured: true }), "added");
assert.equal(pluginBadgeState({ available: true, installed: false, requiresSetup: true }), "needs-setup");
assert.equal(pluginBadgeState({ available: true, installed: false, requiresSetup: false }), "add");

// A withdrawn entry says why, can't be added, and never strands someone who has it.
{
  const reason = "Its publisher archived it.";
  const entry = { name: "old", displayName: "Old", policy: { installation: "NOT_AVAILABLE", authentication: "NONE" }, withdrawn: { reason, replacement: "fetch" } };
  const manifest = { old: { version: "0.1.1", userConfig: { token: { required: true, sensitive: true, env: "OLD_TOKEN" } } } };
  const [fresh] = mergeCatalog([entry], manifest, {});
  assert.deepEqual(fresh.withdrawn, { reason, replacement: "fetch" });
  assert.equal(fresh.available, false);
  assert.equal(pluginBadgeState(fresh), "unavailable");
  const [owned] = mergeCatalog([entry], manifest, { old: { version: "0.1.0", source: "catalog", installedAt: "2026-07-01T00:00:00.000Z" } });
  assert.equal(pluginBadgeState(owned), "added", "an installed withdrawn entry stays removable and isn't sent to setup");
  assert.equal(owned.updateAvailable, false, "a withdrawn entry has no version to update to");
  assert.deepEqual(marketplaceInstallRefusal(entry), { code: "withdrawn", error: "Old was withdrawn from the Marketplace. " + reason });
  assert.equal(marketplaceInstallRefusal({ ...entry, withdrawn: undefined })?.code, "not_available", "the policy alone refuses an install");
  assert.equal(marketplaceInstallRefusal({ ...entry, policy: undefined })?.code, "withdrawn", "the marker alone refuses an install");
  assert.equal(marketplaceInstallRefusal(marketplacePlugins[0]), null, "available entries install");
}

// filterPlugins
assert.deepEqual(filterPlugins(merged, { query: "repos" }).map((p) => p.id), ["github"]);
assert.deepEqual(filterPlugins(merged, { query: "http" }).map((p) => p.id), ["fetch"]); // keyword match
assert.deepEqual(filterPlugins(merged, { category: "Other" }).map((p) => p.id), ["legacy"]);
assert.deepEqual(filterPlugins(merged, { query: "", category: "All" }).map((p) => p.id), ["fetch", "github", "legacy", "tinyfish-search"]);

// categoriesFrom — "All" first, then by count desc then name
assert.deepEqual(categoriesFrom(merged), ["All", "Developer Tools", "Other", "Web"]);
assert.deepEqual(
  normalizeMarketplaceScope(["All", "Web"], "Removed category", "removed-collection"),
  { category: "All", collectionId: null },
  "stale persisted Marketplace filters must safely fall back after catalog refresh",
);

const craftOnly = { ...merged[0], id: "research-craft", kind: "craft", category: "Research Crafts" };
assert.deepEqual(
  categoriesFrom(visibleMarketplacePlugins([...merged, craftOnly], false)),
  categoriesFrom(merged),
  "Craft-only categories stay out of Browse scopes when Crafts are disabled",
);
assert.ok(
  categoriesFrom(visibleMarketplacePlugins([...merged, craftOnly], true)).includes("Research Crafts"),
  "Craft categories remain available when the Crafts flag is enabled",
);

const pack = { ...merged[0], id: "knowledge-pack", kind: "knowledge-pack", category: "Knowledge" };
const mixedCatalog = [...merged, craftOnly, pack];
assert.deepEqual(filterPlugins(mixedCatalog, { kind: "craft" }), [craftOnly]);
for (const craftsEnabled of [false, true]) {
  const visible = visibleMarketplacePlugins(mixedCatalog, craftsEnabled);
  assert.deepEqual(filterPlugins(visible, { category: "Research Crafts" }), craftsEnabled ? [craftOnly] : []);
  assert.deepEqual(filterPlugins(visible, { category: "Knowledge" }), [pack]);
}

// --- requiredConfig + configured + badge state (credential collection) ---
const rcManifests = {
  github: { userConfig: { github_token: { required: true, sensitive: true, title: "GitHub Token", description: "PAT", env: "GITHUB_PAT" } } },
  fs: { userConfig: { filesystem_root: { required: true, sensitive: false, type: "directory", title: "Root", env: "COVEN_MCP_FILESYSTEM_ROOT" } } },
  none: { userConfig: { opt: { required: false, env: "X" }, noenv: { required: true } } }, // neither qualifies
};

assert.deepEqual(requiredConfigFromManifest(rcManifests.github), [
  { key: "github_token", env: "GITHUB_PAT", title: "GitHub Token", description: "PAT", sensitive: true },
]);
assert.deepEqual(requiredConfigFromManifest(rcManifests.fs), [
  { key: "filesystem_root", env: "COVEN_MCP_FILESYSTEM_ROOT", title: "Root", description: undefined, sensitive: false },
]);
assert.deepEqual(requiredConfigFromManifest(rcManifests.none), []); // opt not required; noenv has no env
assert.deepEqual(requiredConfigFromManifest({}), []);

// default pre-fill: carried through for non-sensitive fields, stripped for sensitive ones
assert.deepEqual(
  requiredConfigFromManifest({
    userConfig: { db: { required: true, sensitive: false, title: "Database Path", env: "SQLITE_DB_PATH", default: "~/.coven/data.db" } },
  }),
  [{ key: "db", env: "SQLITE_DB_PATH", title: "Database Path", description: undefined, sensitive: false, default: "~/.coven/data.db" }],
);
// a secret field never gets a pre-filled default, even if the manifest declares one
assert.deepEqual(
  requiredConfigFromManifest({
    userConfig: { tok: { required: true, sensitive: true, title: "Token", env: "TOKEN", default: "should-be-ignored" } },
  }),
  [{ key: "tok", env: "TOKEN", title: "Token", description: undefined, sensitive: true }],
);

const rcMerged = mergeCatalog(
  [{ name: "github", displayName: "GitHub", category: "Developer Tools", trust: "reference-local", policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" } }],
  { github: rcManifests.github },
  {},
);
const gh = rcMerged[0];
assert.equal(gh.requiresSetup, true);
assert.equal(gh.configured, false);
assert.deepEqual(gh.requiredConfig.map((f) => f.env), ["GITHUB_PAT"]);

assert.equal(pluginBadgeState({ available: true, installed: false, requiresSetup: true, configured: false }), "needs-setup");
assert.equal(pluginBadgeState({ available: true, installed: true, requiresSetup: true, configured: false }), "needs-setup");
assert.equal(pluginBadgeState({ available: true, installed: true, requiresSetup: true, configured: true }), "added");
assert.equal(pluginBadgeState({ available: true, installed: false, requiresSetup: true, configured: true }), "add");
assert.equal(pluginBadgeState({ available: true, installed: false, requiresSetup: false, configured: false }), "add");
assert.equal(pluginBadgeState({ available: false, installed: false, requiresSetup: true, configured: false }), "unavailable");

// --- remoteUrl (remote MCP endpoint) ---
assert.equal(
  remoteUrlFromManifest({ mcpServers: { linear: { url: "https://mcp.linear.app/mcp", type: "http" } } }),
  "https://mcp.linear.app/mcp",
);
assert.equal(
  remoteUrlFromManifest({ mcpServers: { github: { command: "npx" } } }),
  undefined,
); // command-only (no url) -> undefined
assert.equal(remoteUrlFromManifest({}), undefined);

const remoteMerged = mergeCatalog(
  [{ name: "linear", displayName: "Linear", category: "Project Management", trust: "official-remote", policy: { installation: "AVAILABLE", authentication: "NONE" } }],
  { linear: { mcpServers: { linear: { url: "https://mcp.linear.app/mcp", type: "http" } } } },
  {},
);
assert.equal(remoteMerged[0].remoteUrl, "https://mcp.linear.app/mcp");

const ghRow = merged.find((p) => p.id === "github");
assert.equal(ghRow.remoteUrl, undefined); // command-only mcpServer (no url) -> undefined

// --- prompt packs: manifest prompts thread through to the card model ---
const packMerged = mergeCatalog(
  [{ name: "prompt-pack-essentials", displayName: "Prompt Pack: Essentials", category: "Productivity", trust: "official-local", policy: { installation: "AVAILABLE", authentication: "NONE" } }],
  { "prompt-pack-essentials": { prompts: ["debug-this", "write-tests"] } },
  {},
);
assert.equal(packMerged[0].kind, "prompt");
assert.deepEqual(packMerged[0].prompts, ["debug-this", "write-tests"]);
assert.equal(ghRow.prompts, undefined); // non-pack cards carry no prompts field

// --- deriveKind ---
assert.equal(deriveKind({ mcpServers: { x: { command: "npx" } } }), "mcp");
assert.equal(deriveKind({ mcpServers: { x: { url: "https://e.x/mcp" } } }), "mcp");
assert.equal(deriveKind({ capabilities: ["network", "api"] }), "api");
assert.equal(deriveKind({ keywords: ["api", "search"] }), "api");
assert.equal(deriveKind({ mcpServers: {} }), "skill");
assert.equal(deriveKind({}), "skill");
assert.equal(deriveKind({ prompts: ["debug-this"] }), "prompt");
assert.equal(deriveKind({ prompts: [] }), "skill"); // empty pack -> not a prompt kind
// An MCP server wins over shipped prompts — the server defines the runtime shape.
assert.equal(deriveKind({ prompts: ["a"], mcpServers: { x: { command: "npx" } } }), "mcp");
assert.equal(
  deriveKind({ kind: "craft", mcpServers: { x: { command: "npx" } } }),
  "craft",
  "an explicit Craft kind wins over its bundled runtime components",
);
assert.equal(merged.find((p) => p.id === "legacy").kind, "skill"); // no manifest -> skill

const craftSpec = {
  schemaVersion: "opencoven.craft.v1",
  components: { required: ["fetch"], optional: ["exa"] },
  bundled: {
    skills: [{
      id: "brainstorming-research-ideas",
      sourcePath: "craft-sources/seekers-lens/brainstorming-research-ideas/SKILL.md",
      upstreamPath: "21-research-ideation/brainstorming-research-ideas/SKILL.md",
      contentHash: "sha256:8422a1a6dc0a88d05f02b9fbe0f8c2ae06a77024856d18125efa13d19d855d46",
      modifications: ["Normalized frontmatter for Codex."],
    }],
    prompts: [],
    workflows: [],
  },
  requiredCapabilities: ["network.http"],
  recommendedRoles: ["researcher"],
  provenance: {
    source: "https://github.com/orchestra-research/AI-Research-SKILLs",
    commit: "773a52944ba4747a18bd4ae9ade53fff041adcbc",
    license: "MIT",
    licensePath: "craft-sources/orchestra-research/LICENSE",
  },
};
const craftMerged = mergeCatalog(
  [{ name: "seekers-lens", displayName: "Seeker's Lens", kind: "craft", category: "Research Crafts", policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" } }],
  { "seekers-lens": { kind: "craft", version: "0.1.0", craft: craftSpec, mcpServers: { local: { command: "research-search", args: ["--stdio"] } } } },
  {
    "seekers-lens": {
      version: "0.1.0",
      source: "catalog",
      installedAt: "2026-07-09T23:30:00.000Z",
      runtime: "codex",
      verifiedAt: "2026-07-09T23:30:00.000Z",
      craftVersion: "0.1.0",
    },
  },
);
assert.equal(craftMerged[0].kind, "craft");
assert.deepEqual(craftMerged[0].craft, craftSpec, "Craft metadata is exposed through the marketplace model");
assert.equal(craftMerged[0].installation.runtime, "codex");
assert.equal(craftMerged[0].installation.verifiedAt, "2026-07-09T23:30:00.000Z");
assert.equal(craftMerged[0].installation.craftVersion, "0.1.0");
assert.equal(craftMerged[0].updateAvailable, false);
assert.equal(isCraftInstallationVerified(craftMerged[0]), true);

const legacyCraftMerged = mergeCatalog(
  [{ name: "seekers-lens", displayName: "Seeker's Lens", kind: "craft", category: "Research Crafts", policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" } }],
  { "seekers-lens": { kind: "craft", version: "0.1.0", craft: craftSpec } },
  {
    "seekers-lens": {
      version: "0.1.0",
      source: "catalog",
      installedAt: "2026-07-09T23:30:00.000Z",
    },
  },
);
assert.equal(isCraftInstallationVerified(legacyCraftMerged[0]), false);
assert.equal(
  legacyCraftMerged[0].updateAvailable,
  true,
  "legacy Craft installs must offer the Codex verification/update transaction",
);

// --- filterPlugins: kind + ids ---
assert.deepEqual(filterPlugins(merged, { kind: "mcp" }).map((p) => p.id), ["fetch", "github"]);
assert.deepEqual(filterPlugins(merged, { kind: "skill" }).map((p) => p.id), ["legacy"]);
assert.deepEqual(filterPlugins(merged, { kind: "api" }).map((p) => p.id), ["tinyfish-search"]);
assert.deepEqual(filterPlugins(merged, { ids: ["github", "legacy"] }).map((p) => p.id), ["github", "legacy"]);
assert.deepEqual(filterPlugins(merged, { ids: ["github"], kind: "skill" }).map((p) => p.id), []);

// --- countByKind ---
assert.deepEqual(countByKind(merged), { api: 1, mcp: 2, skill: 1, prompt: 0, craft: 0, "knowledge-pack": 0 });
assert.deepEqual(countByKind(craftMerged), { api: 0, mcp: 0, skill: 0, prompt: 0, craft: 1, "knowledge-pack": 0 });

// --- groupPluginsByCategory ---
const groups = groupPluginsByCategory(merged);
assert.deepEqual(groups.map((g) => g.category), ["Developer Tools", "Other", "Web"]);
assert.deepEqual(groups[0].plugins.map((p) => p.id), ["fetch", "github"]);
assert.deepEqual(groups[0].counts, { api: 0, mcp: 2, skill: 0, prompt: 0, craft: 0, "knowledge-pack": 0 });
assert.deepEqual(groups.find((g) => g.category === "Web")?.counts, { api: 1, mcp: 0, skill: 0, prompt: 0, craft: 0, "knowledge-pack": 0 });

// --- sortPlugins (returns a new array, never mutates) ---
const before = merged.map((p) => p.id);
const byName = sortPlugins(merged, "name");
assert.deepEqual(byName.map((p) => p.id), ["fetch", "github", "legacy", "tinyfish-search"]);
assert.deepEqual(merged.map((p) => p.id), before); // input untouched
// installed: fetch is installed -> first
assert.equal(sortPlugins(merged, "installed")[0].id, "fetch");
// recommended: trust rank reference-local(2) < preview-local(3) -> legacy last
assert.equal(sortPlugins(merged, "recommended").at(-1).id, "legacy");

// --- collections ---
const essentials = COLLECTIONS.find((c) => c.id === "essentials");
assert.ok(essentials);
// resolve keeps collection id order and skips ids absent from the catalog
assert.deepEqual(
  resolveCollection(merged, { id: "t", title: "t", description: "", icon: "", ids: ["legacy", "missing", "github"] }).map((p) => p.id),
  ["legacy", "github"],
);
// category-based collection returns every plugin in the category
assert.deepEqual(
  resolveCollection(merged, { id: "t", title: "t", description: "", icon: "", category: "Other" }).map((p) => p.id),
  ["legacy"],
);
// coven-native collection is category-driven so it always tracks first-party plugins
assert.equal(COLLECTIONS.find((c) => c.id === "coven-native").category, "Coven");

// --- production marketplace: OpenClaw skills are individual cards (not one bundle) ---
const productionMarketplace = JSON.parse(
  readFileSync(new URL("../../marketplace/marketplace.json", import.meta.url), "utf8"),
);
const marketplaceRoute = readFileSync(new URL("../app/api/marketplace/route.ts", import.meta.url), "utf8");
const marketplaceInstallRoute = readFileSync(new URL("../app/api/marketplace/install/route.ts", import.meta.url), "utf8");
const marketplaceUninstallRoute = readFileSync(new URL("../app/api/marketplace/uninstall/route.ts", import.meta.url), "utf8");
const marketplaceCatalogConfig = readFileSync(new URL("../app/api/marketplace/config/catalog-config.ts", import.meta.url), "utf8");
const sanitizedProductionPlugins = sanitizeMarketplacePlugins(productionMarketplace.plugins);
const productionManifests = Object.fromEntries(
  productionMarketplace.plugins.map((p) => {
    try {
      return [p.name, JSON.parse(readFileSync(new URL(`../../marketplace/plugins/${p.name}/plugin.json`, import.meta.url), "utf8"))];
    } catch {
      return [p.name, {}];
    }
  }),
);
const sanitizedProductionCards = sanitizeMarketplaceCatalogCards(
  mergeCatalog(sanitizedProductionPlugins, productionManifests, {}),
);
const prodNames = new Set(sanitizedProductionPlugins.map((p) => p.name));
const prodCardNames = new Set(sanitizedProductionCards.map((p) => p.id));
// the old bundled umbrella entry is gone — each OpenClaw skill is its own card now
assert.ok(!prodNames.has("openclaw-skills"), "bundled OpenClaw Skills umbrella should be removed");
// representative individual skills are present as their own cards
for (const name of ["ocr", "higgsfield-generate", "prompt-vault"]) {
  assert.ok(prodNames.has(name), `individual OpenClaw skill "${name}" should be a Cave marketplace card`);
}
for (const familiarSkill of ["coven-nova", "coven-kitty", "coven-cody", "coven-charm", "coven-sage", "coven-astra", "coven-echo", "coven-salem"]) {
  assert.ok(!prodNames.has(familiarSkill), `${familiarSkill} should not be exposed as a hardcoded familiar skill`);
}
	assert.ok(!prodNames.has("rollcall"), "rollcall should not be exposed as a hardcoded familiar skill");
	assert.ok(prodCardNames.has("xurl"), "xurl should render after hardcoded familiar copy is removed");
for (const plugin of sanitizedProductionPlugins) {
  assert.deepEqual(plugin.roleAffinity ?? [], [], `${plugin.name} should not expose hardcoded familiar role affinity`);
}
for (const plugin of sanitizedProductionCards) {
  assert.doesNotMatch(JSON.stringify(plugin).toLowerCase(), /\b(nova|kitty|cody|charm|sage|astra|echo|salem)\b/, `${plugin.id} should not mention named familiars`);
}
for (const [label, source] of [
  ["/api/marketplace", marketplaceRoute],
  ["/api/marketplace/uninstall", marketplaceUninstallRoute],
  ["marketplace catalog-config", marketplaceCatalogConfig],
]) {
  assert.match(source, /sanitizeMarketplacePlugins/, `${label} should resolve ids through the familiar-safe marketplace catalog`);
}
// The install route delegates id-resolution and Craft classification to the
// shared, path-injection-safe catalog helper (which sanitizes the catalog), so it no
// longer names sanitizeMarketplacePlugins directly (cave-1f9h).
assert.match(
  marketplaceInstallRoute,
  /resolveCatalogPlugin/,
  "/api/marketplace/install should resolve ids through the shared catalog resolver",
);

// --- production prompt pack: card derives kind "prompt", template files exist ---
const packCard = sanitizedProductionCards.find((p) => p.id === "prompt-pack-essentials");
assert.ok(packCard, "prompt-pack-essentials should be a marketplace card");
assert.equal(packCard.kind, "prompt");
assert.ok((packCard.prompts?.length ?? 0) >= 5, "pack card lists its template ids");
for (const pid of packCard.prompts ?? []) {
  // Each declared template must exist where /api/prompts scans installed packs.
  const pins = JSON.parse(readFileSync(new URL("../../marketplace/payloads.json", import.meta.url), "utf8"));
  assert.match(pins.plugins["prompt-pack-essentials"].fileSha256["prompts/" + pid + ".md"], /^[a-f0-9]{64}$/, "each advertised prompt has a pinned payload");

}

console.log("marketplace-catalog.test.ts: ok");

// The split repositories must ship one coherent snapshot: UI/install metadata
// cannot describe a different version or manifest than the downloaded package.
{
  const root = new URL("../../marketplace/", import.meta.url);
  const catalog = JSON.parse(readFileSync(new URL("catalog.json", root), "utf8"));
  const index = JSON.parse(readFileSync(new URL("payloads.json", root), "utf8"));
  assert.deepEqual(Object.keys(index.plugins).sort(), catalog.plugins.map(plugin => plugin.name).sort());
  for (const plugin of catalog.plugins) {
    const pin = index.plugins[plugin.name];
    assert.equal(pin.version, plugin.version, plugin.name + " version must match its payload");
    assert.match(pin.fileSha256["plugin.json"], /^[a-f0-9]{64}$/);
    for (const filename of ["plugin.json", "pack.json"]) {
      if (!pin.fileSha256[filename]) continue;
      const metadata = readFileSync(new URL("plugins/" + plugin.name + "/" + filename, root));
      assert.equal(createHash("sha256").update(metadata).digest("hex"), pin.fileSha256[filename], plugin.name + "/" + filename + " must match the pinned package");
    }
  }
}

// People copy launch commands from the MCP export, which payloads.json doesn't
// hash. Tie it to the manifests, which it does: every offered server launches
// exactly as released, and a withdrawn one is absent.
{
  const root = new URL("../../marketplace/", import.meta.url);
  const exported = JSON.parse(readFileSync(new URL("exports/mcp/mcp.json", root), "utf8")).mcpServers;
  const expected = {};
  for (const plugin of productionMarketplace.plugins) {
    assert.equal(Boolean(plugin.withdrawn), plugin.policy.installation !== "AVAILABLE", plugin.name + " must explain why it can't be added");
    if (!plugin.withdrawn) Object.assign(expected, productionManifests[plugin.name].mcpServers);
  }
  assert.deepEqual(Object.keys(exported).sort(), Object.keys(expected).sort());
  for (const [id, server] of Object.entries(expected)) {
    for (const key of ["command", "args", "url"]) assert.deepEqual(exported[id][key], server[key], id + " " + key + " must match its released manifest");
  }
  // Since payloads-v3, an npx or uvx launch also locks its dependencies to the
  // date it was reviewed, not whatever is newest when it starts (#7147).
  for (const [id, server] of Object.entries(exported)) {
    const args = (server.args ?? []).join(" ");
    if (server.command === "npx") assert.match(args, /^-y --before=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ \S/, id + " must lock its npm dependencies");
    if (server.command === "uvx") assert.match(args, /^--exclude-newer \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ --from \S/, id + " must lock its Python dependencies");
  }
}

// The packaged build's smoke test installs a real server, and runs only at
// nightly and release. Catch a withdrawal that breaks it here.
{
  const smoke = readFileSync(new URL("../../scripts/sidecar-runtime-smoke.mjs", import.meta.url), "utf8");
  const refusal = (constant) => {
    const name = smoke.split(`const ${constant} = "`)[1]?.split('"')[0];
    const plugin = productionMarketplace.plugins.find((entry) => entry.name === name);
    assert.ok(plugin, constant + " must name a Marketplace entry");
    return marketplaceInstallRefusal(plugin)?.code ?? null;
  };
  assert.equal(refusal("OFFERED_PLUGIN"), null, "the smoke test must install a server the Marketplace still offers");
  assert.equal(refusal("WITHDRAWN_PLUGIN"), "withdrawn", "the smoke test must try a server the Marketplace withdrew");
}
assert.match(marketplaceInstallRoute, /marketplaceInstallRefusal\(catalogPlugin\);\s*if \(refusal\) return/, "the install route refuses withdrawn entries before recording anything");

// A copied command that is out of date says so plainly, and hedges only when
// Cave could not compare the two commands (#7149).
assert.deepEqual(launchChangeCopy({ from: "0.1.1", to: "0.1.2", known: true }), {
  title: "Command changed in 0.1.2",
  detail: "A command you copied for 0.1.1 still runs the old one. Copy it again from Familiar › MCP.",
});
assert.match(launchChangeCopy({ from: "0.1.0", to: "0.1.2", known: false }).detail, /may have changed since 0\.1\.0/);
