import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import * as execution from '../process-execution.ts';
const require = createRequire(import.meta.url), ts = require('typescript'), { transformSync } = require('esbuild');
function extract(file, name) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const nodes = ast.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.equal(nodes.length, 1);
  return nodes[0].getText(ast);
}
const probe = extract('./onboarding-prerequisite-probes.ts', 'desktopNativeProbe');
const rootPolicy = extract('../process-execution.ts', 'windowsSystemRootEnvironment');
async function run(env, { stdout = 'WebView2 Runtime', fail = false, id = 'windows-webview2', platform = 'win32' } = {}) {
  const calls = [], module = { exports: {} };
  runInContext(transformSync(rootPolicy + '\n' + probe + '\nexport { desktopNativeProbe };', { loader: 'ts', format: 'cjs' }).code,
    createContext({ module, exports: module.exports, path, process: { platform, env }, PROBE_TIMEOUT_MS: 1500,
      systemDiagnosticEnvironment: () => execution.systemDiagnosticEnvironment(), commandPath: async () => null, linuxRecoveryHint: async () => 'fixture recovery',
      writableStateRoot: async () => 'pass', homedir: () => '/owned-fixture-home', statfs: async () => ({ bavail: 1024, bsize: 1024 * 1024 }),
      execFileAsync: async (command, args, options) => { calls.push({ command, args, options }); if (fail) throw new Error('synthetic registry failure'); return { stdout }; },
    }));
  return { result: await module.exports.desktopNativeProbe({ id }), calls };
}
test('WebView registry probe uses a fixed system executable and a private-key-free environment', async () => {
  const { result, calls } = await run({ SystemRoot: 'C:\\Windows', PATH: 'C:\\untrusted', OPENAI_API_KEY: 'fixture-secret', NODE_OPTIONS: 'fixture-injection', HTTPS_PROXY: 'fixture-proxy' });
  assert.equal(result.state, 'pass'); assert.equal(calls.length, 1);
  assert.ok(calls[0].options.env, 'omitting env inherits arbitrary server credentials');
  assert.equal(Object.getPrototypeOf(calls[0].options.env), null);
  assert.deepEqual(Object.keys(calls[0].options.env).sort(), ['SystemRoot', 'WINDIR']);
  assert.equal(calls[0].options.env.SystemRoot, 'C:\\Windows');
  assert.equal(calls[0].command, 'C:\\Windows\\System32\\reg.exe');
  assert.equal(JSON.stringify(calls[0].args), JSON.stringify(['query', 'HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients', '/s']));
  assert.equal(calls[0].options.timeout, 1500); assert.equal(calls[0].options.windowsHide, true);
});
for (const [name, env] of [
  ['missing', {}], ['relative', { SystemRoot: 'Windows' }], ['UNC', { SystemRoot: '\\\\server\\Windows' }],
  ['device', { SystemRoot: '\\\\?\\C:\\Windows' }], ['traversal', { SystemRoot: 'C:\\safe\\..\\Windows' }],
  ['control', { SystemRoot: 'C:\\Windows\n' }], ['conflicting aliases', { SystemRoot: 'C:\\Windows', SYSTEMROOT: 'D:\\Windows' }],
  ['prototype', Object.create({ SystemRoot: 'C:\\Windows' })],
]) test('WebView registry refuses ' + name + ' system roots before subprocess admission', async () => {
  const { result, calls } = await run(env); assert.equal(result.state, 'unknown'); assert.equal(calls.length, 0);
});
for (const env of [{ SystemRoot: 'C:\\Windows' }, { SystemRoot: 'D:\\工具 OS\\Windows' }, { SystemRoot: 'C:\\Windows', SYSTEMROOT: 'c:\\windows' }]) test('WebView registry preserves a compatible positive observation ' + JSON.stringify(env), async () => {
  const { result, calls } = await run(env); assert.equal(result.state, 'pass'); assert.equal(calls.length, 1);
});
test('WebView registry failure retains safe unknown diagnostics', async () => {
  const { result, calls } = await run({ SystemRoot: 'C:\\Windows' }, { fail: true }); assert.equal(result.state, 'unknown'); assert.equal(calls.length, 1); assert.ok(!result.detail.includes('synthetic'));
});
test('other native-runtime observations do not invoke the Windows registry', async () => {
  const { result, calls } = await run({}, { id: 'macos-native-runtime' }); assert.equal(result.state, 'pass'); assert.equal(calls.length, 0);
});

test('Linux library diagnostic excludes private variables and untrusted executable search', async () => {
  const env = { DISPLAY: ':fixture', PATH: '/untrusted fixture', OPENAI_API_KEY: 'fixture-secret', NODE_OPTIONS: 'fixture-injection', LD_PRELOAD: 'fixture-loader', HTTPS_PROXY: 'fixture-proxy' };
  const { result, calls } = await run(env, { id: 'linux-desktop-runtime', platform: 'linux', stdout: 'libwebkit2gtk-4.1.so' });
  assert.equal(result.state, 'pass'); assert.equal(calls.length, 1);
  assert.ok(calls[0].options.env, 'omitted env inherits arbitrary server credentials');
  assert.equal(Object.getPrototypeOf(calls[0].options.env), null);
  assert.deepEqual(Object.keys(calls[0].options.env).sort(), ['LANG', 'LC_ALL', 'PATH']);
  assert.equal(calls[0].options.env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin');
  assert.equal(calls[0].options.env.LANG, 'C'); assert.equal(calls[0].options.env.LC_ALL, 'C');
  assert.equal(calls[0].command, 'ldconfig'); assert.equal(JSON.stringify(calls[0].args), '["-p"]'); assert.equal(calls[0].options.timeout, 1500);
  assert.equal(env.PATH, '/untrusted fixture'); assert.equal(env.OPENAI_API_KEY, 'fixture-secret');
});
test('Linux diagnostic environments are independent and cannot poison a later operation', async () => {
  const options = { id: 'linux-desktop-runtime', platform: 'linux', stdout: 'libwebkit2gtk-4.1.so' };
  const first = await run({ DISPLAY: ':fixture' }, options); assert.ok(first.calls[0].options.env);
  first.calls[0].options.env.PATH = '/poisoned fixture'; first.calls[0].options.env.PRIVATE = 'fixture-secret';
  const second = await run({ DISPLAY: ':fixture' }, options);
  assert.equal(second.calls[0].options.env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin'); assert.equal(second.calls[0].options.env.PRIVATE, undefined);
});
for (const [name, env, options, state] of [
  ['X11', { DISPLAY: ':fixture' }, { stdout: 'libwebkit2gtk-4.1.so' }, 'pass'],
  ['Wayland', { WAYLAND_DISPLAY: 'fixture-wayland' }, { stdout: 'libwebkit2gtk-4.1.so' }, 'pass'],
  ['missing session', {}, { stdout: 'libwebkit2gtk-4.1.so' }, 'fail'],
  ['missing library', { DISPLAY: ':fixture' }, { stdout: 'other.so' }, 'fail'],
  ['unavailable tool', { DISPLAY: ':fixture' }, { fail: true }, 'unknown'],
]) test('Linux diagnostic retains ' + name + ' classification', async () => {
  const { result, calls } = await run(env, { id: 'linux-desktop-runtime', platform: 'linux', ...options }); assert.equal(result.state, state); assert.equal(calls.length, 1);
});
