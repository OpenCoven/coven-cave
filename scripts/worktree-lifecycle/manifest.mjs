import { createHash } from "node:crypto";
import path from "node:path";
import { refuse } from "./git.mjs";

const KEYS = ["schemaVersion", "action", "profile", "authorizesDeletion", "repository", "commonDir", "issue", "owner", "session", "candidates", "proofs", "createdAt", "expiresAt"];

function canonical(value, ancestors = new Set()) {
  if (value === null || typeof value === "boolean" || typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) return JSON.stringify(value);
  if (!value || typeof value !== "object" || ancestors.has(value)) refuse("manifest-not-json", "Manifest evidence must be finite, acyclic JSON data.");
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) result = `[${value.map(item => canonical(item, ancestors)).join(",")}]`;
  else {
    if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) refuse("manifest-not-json", "Manifest evidence contains an unsupported object.");
    result = `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key], ancestors)}`).join(",")}}`;
  }
  ancestors.delete(value);
  return result;
}

function freeze(value) {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}

function validate(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.action !== "plan" || manifest.profile !== "manual-local-only" || manifest.authorizesDeletion !== false ||
      !/^[\w.-]+\/[\w.-]+$/.test(manifest.repository ?? "") || !path.isAbsolute(manifest.commonDir ?? "") || path.normalize(manifest.commonDir) !== manifest.commonDir ||
      !Number.isSafeInteger(manifest.issue) || manifest.issue <= 0 || !/^[\w.-]{1,100}$/.test(manifest.owner ?? "") || !/^[\w.-]{1,160}$/.test(manifest.session ?? "") ||
      !Array.isArray(manifest.candidates) || manifest.candidates.length === 0 || manifest.candidates.length > 64 || !Array.isArray(manifest.proofs) || manifest.proofs.length !== manifest.candidates.length) refuse("manifest-scope-invalid", "Manifest identity, scope or evidence is incomplete.");
  for (const candidate of manifest.candidates) {
    if (!candidate || Object.keys(candidate).sort().join(",") !== "branch,head,path" || !path.isAbsolute(candidate.path ?? "") || path.normalize(candidate.path) !== candidate.path || candidate.path.includes("\0") ||
        typeof candidate.branch !== "string" || !candidate.branch || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate.head ?? "")) refuse("manifest-candidate-invalid", "Manifest candidate path/ref/head is incomplete or noncanonical.");
  }
  if (new Set(manifest.candidates.map(c => c.path)).size !== manifest.candidates.length || new Set(manifest.candidates.map(c => c.branch)).size !== manifest.candidates.length) refuse("manifest-duplicate-unit", "Manifest includes a duplicated path or branch.");
  const created = Date.parse(manifest.createdAt), expires = Date.parse(manifest.expiresAt);
  if (!Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || expires <= created || expires - created > 60 * 60_000) refuse("manifest-lifetime-invalid", "Manifest lifetime must be positive and at most one hour.");
}

function unsigned(manifest) { return Object.fromEntries(KEYS.map(key => [key, manifest[key]])); }
function digest(manifest) {
  const raw = canonical(unsigned(manifest));
  if (Buffer.byteLength(raw) > 16 * 1024 * 1024) refuse("manifest-too-large", "Manifest exceeds the bounded evidence limit.");
  return createHash("sha256").update(raw).digest("hex");
}

export function makeManifest(scope, proofs, { now = Date.now(), ttlMs = 15 * 60_000 } = {}) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > 60 * 60_000) refuse("manifest-lifetime-invalid", "Invalid manifest clock or lifetime.");
  const manifest = {
    schemaVersion: 1, action: "plan", profile: "manual-local-only", authorizesDeletion: false,
    repository: scope.repository, commonDir: scope.commonDir, issue: scope.issue, owner: scope.owner, session: scope.session,
    candidates: scope.candidates, proofs, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMs).toISOString(),
  };
  validate(manifest);
  const copy = JSON.parse(canonical(manifest));
  copy.digest = digest(copy);
  return freeze(copy);
}

export function verifyManifest(manifest, { now = Date.now(), repository, commonDir } = {}) {
  validate(manifest);
  if (Object.keys(manifest).sort().join(",") !== [...KEYS, "digest"].sort().join(",") || !/^[a-f0-9]{64}$/.test(manifest.digest ?? "") || digest(manifest) !== manifest.digest) refuse("manifest-digest-mismatch", "Manifest data no longer matches its exact proposal digest.");
  if (!Number.isSafeInteger(now) || now < Date.parse(manifest.createdAt) || now >= Date.parse(manifest.expiresAt)) refuse("manifest-expired", "Manifest is expired or future-dated; regenerate a fresh proposal.");
  if ((repository !== undefined && repository !== manifest.repository) || (commonDir !== undefined && commonDir !== manifest.commonDir)) refuse("manifest-repository-mismatch", "Manifest belongs to a different repository.");
  return manifest;
}
