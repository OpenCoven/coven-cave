// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const settings = readFileSync(new URL("./familiar-tab-settings.tsx", import.meta.url), "utf8");
const chatCapabilities = readFileSync(new URL("./chat-familiar-capabilities.tsx", import.meta.url), "utf8");
const identityTab = readFileSync(new URL("./familiar-studio-identity-tab.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/settings-familiars.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("./settings-shell.tsx", import.meta.url), "utf8");
const vault = readFileSync(new URL("./vault-panel.tsx", import.meta.url), "utf8");
const vaultRoute = readFileSync(new URL("../app/api/vault/route.ts", import.meta.url), "utf8");
const globals = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

assert.doesNotMatch(shell, /section === "familiars"|FamiliarsSection/, "Settings no longer hosts the retired Familiars control sheet");
// The sheet left the global facade in cave-dkdev (#3264): its 60 selectors are
// settings/familiar-studio only, and both roots that mount them are dynamic(),
// so it ships with those chunks instead of with every route. What matters now
// is that BOTH roots import it — dropping either silently unstyles a surface,
// which no other assertion here would catch.
assert.doesNotMatch(
  globals,
  /@import "\.\.\/styles\/settings-familiars\.css";/,
  "the sheet must not return to the global facade every route pays for",
);
for (const [file, label] of [
  ["./settings-shell.tsx", "the Settings root"],
  ["./chat-familiar-capabilities.tsx", "the chat Familiar tab root"],
] as const) {
  assert.match(
    readFileSync(new URL(file, import.meta.url), "utf8"),
    /import "@\/styles\/settings-familiars\.css";/,
    `${label} imports the sheet its subtree needs`,
  );
}
assert.match(
  chatCapabilities,
  /useResolvedFamiliars\(familiars,\s*\{\s*includeArchived:\s*true\s*\}\)/,
  "Chat keeps archived familiars in the lifecycle control sheet",
);
assert.doesNotMatch(shell, /useResolvedFamiliars\(/, "the retired Settings shell no longer owns familiar lifecycle state");
assert.match(
  identityTab,
  /<FamiliarStudioLookTab familiar=\{familiar\} allFamiliars=\{allFamiliars\} \/>/,
  "Identity hosts appearance controls",
);
assert.match(identityTab, /Grimoire files/, "Identity keeps the handoff's Grimoire file section");
assert.match(
  identityTab,
  /fetch\(\s*`\/api\/familiars\/\$\{encodeURIComponent\(familiarId\)\}\/contract`/,
  "Grimoire file state comes from the real familiar contract route",
);

assert.match(settings, /<VaultPanel familiarId=\{familiar\.id\} familiarName=\{familiar\.display_name\}/, "Vault receives the selected familiar, by id and name");
assert.match(vault, /export function VaultPanel\(\{ familiarId, familiarName \}/, "Vault accepts a familiar scope");
assert.match(vault, /method: "PATCH"/, "Familiar Vault grants update scope without rewriting or deleting the secret");
assert.match(vault, /Grant to familiar/, "Familiar Vault can grant an existing scoped key");
assert.match(vault, /Revoke from familiar/, "Familiar Vault can revoke only the selected familiar's grant");
// #7112: the change is a visible word beside the key, and who can use it is a sentence.
assert.match(vault, /\{granted \? "Revoke" : "Grant"\}\s*<\/Button>/);
assert.match(vault, /"Every familiar can use this"/);
assert.match(
  vault,
  /familiarId \?[\s\S]*?updateFamiliarGrant[\s\S]*?:[\s\S]*?handleDelete/,
  "The familiar-scoped action cannot invoke the global secret deletion path",
);
assert.match(
  vaultRoute,
  /input\.scope === undefined[\s\S]*?normalizeVaultScope\(input\.scope\)/,
  "Vault writes can persist a familiar grant while preserving existing scope by default",
);
assert.match(vaultRoute, /export async function PATCH/, "Vault exposes a scope-only mutation");

for (const label of ["Identity", "Brain", "Memory", "Vault"]) {
  assert.match(settings, new RegExp(`label: "${label}"`), `${label} remains in Familiar Settings`);
}

assert.match(
  styles,
  /\.familiar-studio-grimoire:focus\s*\{/,
  "The programmatic Contract redirect always leaves a visible Grimoire focus ring",
);

console.log("settings-familiars-control-sheet.test.ts: ok");
