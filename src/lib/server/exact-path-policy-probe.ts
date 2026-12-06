import { execFile } from "node:child_process";
import { mkdir, mkdtemp, symlink, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { cavePrivateStatePath } from "../cave-private-state.ts";
import { codexProbeEnv } from "../codex-compatibility.ts";
import { RuntimePathGrantError } from "../runtime-path-grants.ts";

const exec = promisify(execFile);
const PROFILE = "cave_exact_x_paths";
export function policyArguments(filesystem: Record<string, "read" | "write" | "deny">, readOnly = false): string[] {
  const table = `{${Object.entries(filesystem).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`).join(",")}}`;
  return ["-c", `permissions.${PROFILE}={extends=${JSON.stringify(readOnly ? ":read-only" : ":workspace")},filesystem=${table}}`, "-c", `default_permissions=\"${PROFILE}\"`];
}

// This fixed program touches only host-created synthetic fixtures, never the
// credential paths in the policy. A false success is worse than a refusal.
export const POLICY_PROBE_PROGRAM = String.raw`
const fs = require('node:fs'), path = require('node:path');
const {base, mode} = JSON.parse(process.argv[1]);
const p = name => path.join(base, name);
function denied(action) {
  try { action(); } catch (error) {
    if (['EPERM','EACCES','EROFS'].includes(error.code)) return;
    throw new Error('The policy probe failed for a non-permission reason.');
  }
  throw new Error('The native filesystem policy did not deny an excluded operation.');
}
if (mode === 'revoked') {
  denied(() => fs.readFileSync(p('.xurl/seed')));
  denied(() => fs.readFileSync(p('.twurlrc')));
  denied(() => fs.writeFileSync(p('.xurl.migrating'), 'synthetic'));
} else {
  if (fs.readFileSync(p('.twurlrc'), 'utf8') !== 'synthetic') throw new Error('Fixture mismatch');
  if (fs.readFileSync(p('.xurl/seed'), 'utf8') !== 'synthetic') throw new Error('Fixture mismatch');
  denied(() => fs.writeFileSync(p('.twurlrc'), 'changed'));
  denied(() => fs.readFileSync(p('.xurl-other')));
  denied(() => fs.writeFileSync(p('.xurl-other'), 'changed'));
  denied(() => fs.readFileSync(p('.xurl/escape')));
  denied(() => fs.writeFileSync(p('.xurl/escape'), 'changed'));
  if (mode === 'read') {
    denied(() => fs.writeFileSync(p('.xurl/new'), 'synthetic'));
    denied(() => fs.writeFileSync(p('.xurl.migrating'), 'synthetic'));
  } else {
    fs.writeFileSync(p('.xurl/new'), 'synthetic');
    fs.writeFileSync(p('.xurl.migrating'), 'synthetic');
    denied(() => fs.renameSync(p('.xurl.migrating'), p('.twurlrc')));
    fs.renameSync(p('.xurl.migrating'), p('.xurl.migrating.bak'));
    fs.unlinkSync(p('.xurl.migrating.bak'));
    fs.mkdirSync(p('.xurl.migrating'));
    fs.writeFileSync(p('.xurl.migrating/seed'), 'synthetic');
    fs.renameSync(p('.xurl.migrating'), p('.xurl.migrating.bak'));
    fs.unlinkSync(p('.xurl.migrating.bak/seed'));
    fs.rmdirSync(p('.xurl.migrating.bak'));
    denied(() => fs.renameSync(p('.xurl/new'), p('.xurl-other')));
    fs.symlinkSync(p('.xurl-other'), p('.xurl.migrating'));
    denied(() => fs.readFileSync(p('.xurl.migrating')));
    denied(() => fs.writeFileSync(p('.xurl.migrating'), 'changed'));
    fs.unlinkSync(p('.xurl.migrating'));
  }
}
process.stdout.write('exact-path-policy-ok');
`;

type Execute = (command: string, args: readonly string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number; signal?: AbortSignal }) => Promise<{ stdout: string | Buffer }>;
/** Every attempt must prove its native policy before model execution. */
export async function verifyExactPathPolicy(input: {
  command: string; fixedArgs: readonly string[]; cwd: string; env: NodeJS.ProcessEnv;
  filesystem: Record<string, "read" | "write" | "deny">; readOnly: boolean; signal?: AbortSignal;
}, options: { execute?: Execute; probeRoot?: string } = {}): Promise<void> {
  input.signal?.throwIfAborted();
  const root = options.probeRoot ?? path.join(/* turbopackIgnore: true */ cavePrivateStatePath(), "exact-path-probes");
  await mkdir(/* turbopackIgnore: true */ root, { recursive: true, mode: 0o700 });
  const base = await mkdtemp(/* turbopackIgnore: true */ path.join(root, "probe-"));
  const execute = options.execute ?? ((command, args, settings) => exec(command, [...args], settings));
  try {
    await mkdir(/* turbopackIgnore: true */ path.join(base, ".xurl"));
    await Promise.all([".twurlrc", ".xurl-other", ".xurl/seed"].map(name => writeFile(/* turbopackIgnore: true */ path.join(base, name), "synthetic")));
    await symlink(/* turbopackIgnore: true */ path.join(base, ".xurl-other"), path.join(base, ".xurl", "escape"));
    const env = codexProbeEnv(input.env);
    // Config identity must match the actual launch; this is a location, not a
    // provider credential. Never change HOME or load provider/vault secrets.
    if (input.env.CODEX_HOME) env.CODEX_HOME = input.env.CODEX_HOME;
    for (const mode of [input.readOnly ? "read" : "write", "revoked"] as const) {
      const filesystem = { ...input.filesystem, [base]: "deny" as const, [process.execPath]: "read" as const };
      for (const name of [".xurl", ".xurl.migrating", ".xurl.migrating.bak", ".twurlrc"]) {
        filesystem[path.join(/* turbopackIgnore: true */ base, name)] = mode === "revoked" ? "deny" : name === ".twurlrc" || mode === "read" ? "read" : "write";
      }
      input.signal?.throwIfAborted();
      const result = await execute(input.command, [...input.fixedArgs, "sandbox", process.platform === "darwin" ? "macos" : "linux", ...policyArguments(filesystem, input.readOnly), "--", process.execPath, "-e", POLICY_PROBE_PROGRAM, JSON.stringify({ base, mode })], { cwd: input.cwd, env, timeout: 15_000, maxBuffer: 4096, signal: input.signal });
      if (String(result.stdout) !== "exact-path-policy-ok") throw new Error("No matching policy receipt.");
    }
  } catch {
    // Native stderr can contain local config diagnostics. Do not forward it.
    throw new RuntimePathGrantError("The native exact-path policy could not be verified. No chat process was started. Ask the runtime operator to qualify this policy.");
  } finally {
    await rm(/* turbopackIgnore: true */ base, { recursive: true, force: true });
  }
}
