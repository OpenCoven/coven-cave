import assert from 'node:assert/strict';
import { readFileSync, constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript'), { transformSync } = require('esbuild');
function extract(file, name) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8'), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const nodes = ast.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === name); assert.equal(nodes.length, 1); return nodes[0].getText(ast);
}
const code = transformSync(extract('./onboarding-prerequisite-probes.ts', 'commandPath') + '\n' + extract('../process-execution.ts', 'windowsSystemRootEnvironment') + '\n' + extract('../process-execution.ts', 'systemDiagnosticEnvironment') + '\n' + extract('../coven-bin.ts', 'pickWindowsLauncher') + '\nexport { commandPath };', { loader: 'ts', format: 'cjs' }).code;
const found = platform => platform === 'win32' ? 'C:\\owned tools\\工具.cmd' : '/owned tools/工具';
const input = platform => platform === 'win32' ? { SystemRoot: 'C:\\Windows', PATH: 'C:\\owned tools\\工具', PATHEXT: '.CMD;.EXE' } : { PATH: '/owned tools/工具:/usr/bin' };
async function run(platform, env = input(platform), { elapsed = 0, preparation = 0, fail = false, prepareFail = false, availableWhich = ['/usr/bin/which'] } = {}) {
  let clock = 100; const calls = [], accesses = [], module = { exports: {} };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform, env }, path, fsConstants, access: async (candidate, mode) => { accesses.push({ candidate, mode }); if (!availableWhich.includes(candidate)) throw new Error('synthetic unavailable system helper'); }, performance: { now: () => clock }, PROBE_TIMEOUT_MS: 1500,
    covenSpawnEnvAsync: async () => { clock += preparation; if (prepareFail) throw new Error('synthetic preparation failure'); return env; },
    execFileAsync: async (command, args, options) => { calls.push({ command, args, options }); clock += elapsed; if (fail) throw new Error('synthetic lookup failure'); return { stdout: found(platform) + '\n' }; },
  }));
  return { result: await module.exports.commandPath('git'), calls, accesses };
}
for (const platform of ['darwin', 'win32']) test(platform + ' lookup explicitly excludes private environment values', async () => {
  const source = { ...input(platform), PRIVATE_API_KEY: 'fixture-secret', NODE_OPTIONS: 'fixture-hook', LD_PRELOAD: 'fixture-loader', HTTPS_PROXY: 'fixture-proxy' };
  const { result, calls } = await run(platform, source); assert.equal(result, found(platform)); assert.equal(calls.length, 1);
  assert.equal(Object.getPrototypeOf(calls[0].options.env), null);
  const expected = platform === 'win32' ? ['PATH', 'PATHEXT', 'SystemRoot', 'WINDIR'] : ['LANG', 'LC_ALL', 'PATH'];
  assert.equal(JSON.stringify(Object.keys(calls[0].options.env).sort()), JSON.stringify(expected.sort()));
  assert.equal(calls[0].options.env.PATH, source.PATH); assert.equal(calls[0].options.timeout, 1500);
  assert.equal(calls[0].command, platform === 'win32' ? 'C:\\Windows\\System32\\where.exe' : '/usr/bin/which');
});
for (const key of ['PATH', 'PATHEXT']) test('Windows lookup refuses conflicting ' + key + ' aliases', async () => {
  const env = { ...input('win32'), [key.toLowerCase()]: 'conflicting fixture' }; const { result, calls } = await run('win32', env); assert.equal(result, null); assert.equal(calls.length, 0);
});
for (const [name, env] of [
  ['missing root', { PATH: 'C:\\tools' }], ['remote root', { PATH: 'C:\\tools', SystemRoot: '\\\\server\\Windows' }],
  ['conflicting root aliases', { ...input('win32'), SYSTEMROOT: 'D:\\Windows' }],
  ['inherited root', Object.assign(Object.create({ SystemRoot: 'C:\\Windows' }), { PATH: 'C:\\tools' })],
]) test('Windows lookup refuses ' + name + ' before subprocess admission', async () => {
  const { result, calls } = await run('win32', env); assert.equal(result, null); assert.equal(calls.length, 0);
});
for (const platform of ['darwin', 'linux', 'win32']) test(platform + ' lookup retains custom Unicode/space PATH and output', async () => {
  const { result, calls } = await run(platform); assert.equal(result, found(platform)); assert.equal(calls.length, 1); assert.equal(calls[0].options.env.PATH, input(platform).PATH);
});
test('Windows lookup accepts equal PATH/extension aliases', async () => {
  const env = input('win32'); env.Path = env.PATH; env.Pathext = env.PATHEXT; assert.equal((await run('win32', env)).result, found('win32'));
});
test('lookup ignores getters on excluded environment keys', async () => {
  let reads = 0; const env = input('darwin'); Object.defineProperty(env, 'PRIVATE', { enumerable: true, get() { reads++; throw new Error('excluded getter'); } });
  assert.equal((await run('darwin', env)).result, found('darwin')); assert.equal(reads, 0);
});
test('lookup does not reuse or mutate the supplied environment dictionary', async () => {
  const env = Object.freeze(input('darwin')); const { result, calls } = await run('darwin', env); assert.equal(result, found('darwin')); assert.notEqual(calls[0].options.env, env); assert.equal(env.PATH, input('darwin').PATH);
});
for (const option of ['fail', 'prepareFail']) test('lookup retains null fallback for ' + option, async () => {
  assert.equal((await run('darwin', input('darwin'), { [option]: true })).result, null);
});
for (const platform of ['darwin', 'win32']) for (const elapsed of [1500, 1501]) test(platform + ' lookup refuses process result at elapsed ' + elapsed, async () => {
  assert.equal((await run(platform, input(platform), { elapsed })).result, null);
});
for (const platform of ['darwin', 'win32']) test(platform + ' lookup preserves a timely process result', async () => {
  assert.equal((await run(platform, input(platform), { elapsed: 1499 })).result, found(platform));
});
for (const platform of ['darwin', 'win32']) test(platform + ' lookup preserves separate cold PATH preparation and process budgets', async () => {
  assert.equal((await run(platform, input(platform), { preparation: 10000, elapsed: 1499 })).result, found(platform));
});

test('POSIX lookup prefers the first available fixed system helper', async () => {
  const { calls, accesses } = await run('darwin', input('darwin'), { availableWhich: ['/usr/bin/which', '/bin/which'] });
  assert.equal(calls[0].command, '/usr/bin/which'); assert.equal(accesses.length, 1); assert.equal(accesses[0].mode, fsConstants.X_OK);
});
test('POSIX lookup falls back to another fixed system directory', async () => {
  const { result, calls, accesses } = await run('linux', input('linux'), { availableWhich: ['/bin/which'] });
  assert.equal(result, found('linux')); assert.equal(calls[0].command, '/bin/which'); assert.equal(accesses.length, 2);
});
test('POSIX lookup refuses when no fixed system helper is executable', async () => {
  const { result, calls } = await run('darwin', input('darwin'), { availableWhich: [] }); assert.equal(result, null); assert.equal(calls.length, 0);
});
test('Windows lookup does not probe POSIX system helper paths', async () => {
  const { result, accesses } = await run('win32'); assert.equal(result, found('win32')); assert.equal(accesses.length, 0);
});
test('unqualified non-desktop lookup preserves its prior helper behavior', async () => {
  const { result, calls, accesses } = await run('android'); assert.equal(result, found('android')); assert.equal(calls[0].command, 'which'); assert.equal(accesses.length, 0);
});
