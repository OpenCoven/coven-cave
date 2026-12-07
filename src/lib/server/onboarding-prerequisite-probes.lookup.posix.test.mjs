import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync, constants as fsConstants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript'), { transformSync } = require('esbuild');
function extract(file, name) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8'), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const nodes = ast.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === name); assert.equal(nodes.length, 1); return nodes[0].getText(ast);
}
const code = transformSync(extract('./onboarding-prerequisite-probes.ts', 'commandPath') + '\n' + extract('../process-execution.ts', 'systemDiagnosticEnvironment') + '\nexport { commandPath };', { loader: 'ts', format: 'cjs' }).code;
const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
test('owned desktop POSIX helper spoof cannot replace fixed-system lookup or execute the queried tool', { timeout: 5000, skip: !['darwin', 'linux'].includes(process.platform) }, async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'c6303-which-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, '工具 space'); mkdirSync(bin, { mode: 0o700 });
  const marker = path.join(root, 'spoof-selected'), targetMarker = path.join(root, 'target-executed');
  const targetName = 'cave_owned_location_' + process.pid, target = path.join(bin, targetName), spoof = path.join(bin, 'which');
  writeFileSync(spoof, "#!/bin/sh\nprintf '%s' 'owned spoof' > " + shellQuote(marker) + "\nprintf '%s\\n' " + shellQuote(path.join(root, 'forged-location')) + '\n'); chmodSync(spoof, 0o700);
  writeFileSync(target, "#!/bin/sh\nprintf '%s' 'must not execute' > " + shellQuote(targetMarker) + '\nexit 79\n'); chmodSync(target, 0o700);
  const fixed = ['/usr/bin/which', '/bin/which', '/usr/sbin/which', '/sbin/which']; let present = false;
  for (const candidate of fixed) { try { await access(candidate, fsConstants.X_OK); present = true; break; } catch { /* supported refusal if no OS utility */ } }
  const env = { PATH: [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'), PRIVATE_API_KEY: 'fixture-secret' };
  const module = { exports: {} }, nativeExec = promisify(execFile), calls = [];
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: process.platform, env }, path, fsConstants, access, performance, PROBE_TIMEOUT_MS: 1500,
    covenSpawnEnvAsync: async () => env,
    execFileAsync: async (command, args, options) => {
      assert.ok(command === 'which' || fixed.includes(command), 'only the owned spoof or fixed OS locator is authorized');
      assert.equal(JSON.stringify(args), JSON.stringify([targetName])); assert.deepEqual(Object.keys(options.env).sort(), ['LANG', 'LC_ALL', 'PATH']);
      calls.push(command); return nativeExec(command, args, options);
    },
  }));
  const result = await module.exports.commandPath(targetName);
  t.diagnostic(JSON.stringify({ platform: process.platform, fixedHelperPresent: present, commands: calls, spoofSelected: existsSync(marker), targetExecuted: existsSync(targetMarker), result, expectedTarget: target }));
  assert.equal(existsSync(marker), false, 'recovered PATH must not select its own which helper');
  assert.equal(existsSync(targetMarker), false, 'finding a tool must never run the queried tool');
  assert.equal(result, present ? target : null);
});
