import { resetUpstreamHealth } from "@/lib/server/upstream-fetch";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { commitLocalEncryptedSecretBatch } from "@/lib/local-encrypted-vault";
import { loadVaultMapForMutation, saveVaultMap } from "@/lib/vault";
import { envLocalPath, readEnvLocalValue, upsertEnvContent } from "@/lib/env-file";

const PAT_KEY = "GITHUB_PAT";
const LOGIN_KEY = "GITHUB_USERNAME";

/** Apply key updates to .env.local in place. `null` deletes a key. Comments,
 *  blank lines, key ordering, and unrelated values are preserved (the old
 *  parse-to-map + full rewrite mangled all of those). In packaged builds
 *  envLocalPath() points outside the read-only bundle, so ensure its dir
 *  exists before writing. */
export function applyGitHubEnvUpdates(updates: Record<string, string | null>): void {
  const envPath = envLocalPath();
  mkdirSync(dirname(envPath), { recursive: true });
  const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  writeFileSync(envPath, upsertEnvContent(existing, updates), "utf8");
}

export function saveGitHubConnection(pat: string, login: string | null, oauth = false) {
  const updates: Record<string, string | null> = {};

  if (pat) {
    const map = loadVaultMapForMutation();
    const previousMap = structuredClone(map);
    map[PAT_KEY] = {
      storage: "encrypted",
      description: oauth ? "GitHub OAuth access token" : "GitHub Personal Access Token",
      required: false,
      // Re-saving the PAT must not reset per-familiar grants back to shared.
      scope: map[PAT_KEY]?.scope ?? (oauth ? [] : undefined),
    };
    updates[PAT_KEY] = null;
    if (login) updates[LOGIN_KEY] = login;
    const original = Object.fromEntries(Object.keys(updates).map(key => [key, readEnvLocalValue(key) ?? null]));
    commitLocalEncryptedSecretBatch(
      [{ key: PAT_KEY, value: pat }],
      () => {
        saveVaultMap(map);
        try {
          applyGitHubEnvUpdates(updates);
        } catch (error) {
          saveVaultMap(previousMap);
          throw error;
        }
      },
      () => {
        saveVaultMap(previousMap);
        applyGitHubEnvUpdates(original);
      },
    );
  } else if (login) {
    applyGitHubEnvUpdates({ [LOGIN_KEY]: login });
  }

  // Inject into current process so next request picks it up without restart
  if (pat && !oauth) process.env[PAT_KEY] = pat;
  if (login) process.env[LOGIN_KEY] = login;
  if (pat) resetUpstreamHealth("github");
}
