// Exact source functions with controlled probes and existence checks; no runtime/Vault/home lookup.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createContext, runInContext} from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {transformSync} from 'esbuild';
import {scrubInheritedProcessModeEnv, scrubSidecarInternalEnv} from './child-spawn-env.ts';
const source = readFileSync(new URL('./coven-bin.ts', import.meta.url), 'utf8');
const managed = readFileSync(new URL('./server/managed-node-toolchain.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('coven-bin.ts', source, ts.ScriptTarget.Latest, true);
const names = ['runnableNodeToolchainDirs', 'runnableNodeToolchainDirsAsync', 'toolchainProbeContext', 'remainingDiscoveryTimeout', 'environmentValue', 'withSearchPath'];
const selected = ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
assert.equal(selected.length, names.length);
const managedAst = ts.createSourceFile('managed.ts', managed, ts.ScriptTarget.Latest, true);
const shared = managedAst.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === 'nodeVersionProbeEnv');
assert.ok(shared.length <= 1);
const code = transformSync(selected.map(n => n.getText(ast)).join('\n') + '\n' + shared.map(n => n.getText(managedAst)).join('\n'), {loader: 'ts', format: 'cjs'}).code;
function harness(platform, poison = false) {
    const module = {exports: {}};
    const context = createContext({module, exports: module.exports, path: platform === 'win32' ? path.win32 : path.posix, process: {platform, env: {}}, scrubInheritedProcessModeEnv, scrubSidecarInternalEnv});
    runInContext(code, context);
    if (poison) runInContext('Object.prototype.OWNED_PROTOTYPE_PRIVATE = "owned-private-value";', context);
    return module.exports;
}
async function observe(platform, async, env, poison = false) {
    const functions = harness(platform, poison), calls = [];
    const directory = platform === 'win32' ? 'C:\\owned home\\工具' : '/owned home/工具';
    const probe = (_file, args, options) => {calls.push({args, options});};
    const result = await functions[async ? 'runnableNodeToolchainDirsAsync' : 'runnableNodeToolchainDirs']([directory], {platform, env, now: () => 0, deadline: 1000, exists: () => true, probe: async ? async (...args) => probe(...args) : probe});
    return {result: Array.from(result), calls, directory};
}
for (const platform of ['darwin', 'win32']) for (const async of [false, true]) {
    test(`${platform} ${async ? 'async' : 'sync'} toolchain metadata excludes arbitrary private keys`, async () => {
        const env = Object.freeze({PATH: platform === 'win32' ? 'C:\\owned-path' : '/owned-path', HOME: '/owned-home', LANG: 'C', OPENAI_API_KEY: 'owned-token', AWS_SESSION_TOKEN: 'owned-token', UNLISTED_PRIVATE_VALUE: 'owned-token', HTTP_PROXY: 'http://owned.invalid'});
        const before = {...env}, result = await observe(platform, async, env);
        assert.deepEqual(result.result, [result.directory]);
        assert.equal(result.calls.length, 2);
        for (const call of result.calls) {
            for (const key of ['OPENAI_API_KEY', 'AWS_SESSION_TOKEN', 'UNLISTED_PRIVATE_VALUE', 'HTTP_PROXY']) assert.equal(Object.hasOwn(call.options.env, key), false, key);
            assert.equal(Object.getPrototypeOf(call.options.env), null);
            assert.equal(call.options.env.HOME, '/owned-home');
            assert.equal(call.options.env.LANG, 'C');
            assert.deepEqual(Array.from(call.args), ['--version']);
        }
        assert.deepEqual({...env}, before);
    });
}
for (const async of [false, true]) for (const env of [
    {PATH: 'C:\\first', Path: 'C:\\second'},
    {PATH: 'C:\\owned', HOME: 'C:\\first', home: 'C:\\second'},
]) test(`Windows ${async ? 'async' : 'sync'} toolchain refuses conflicting allowed aliases: ${Object.keys(env).join(',')}`, async () => {
    const result = await observe('win32', async, Object.freeze(env));
    assert.deepEqual(result.result, []);
    assert.equal(result.calls.length, 0);
});
for (const async of [false, true]) test(`Windows ${async ? 'async' : 'sync'} toolchain preserves equal aliases and canonical keys`, async () => {
    const env = Object.freeze({PATH: 'C:\\owned', Path: 'C:\\owned', hOmE: 'C:\\owned home', lAnG: 'C'});
    const result = await observe('win32', async, env);
    assert.deepEqual(result.result, [result.directory]);
    assert.equal(result.calls.length, 2);
    for (const {options} of result.calls) {
        assert.equal(options.env.HOME, 'C:\\owned home');
        assert.equal(options.env.LANG, 'C');
        assert.equal(Object.hasOwn(options.env, 'Path'), false);
        assert.equal(Object.hasOwn(options.env, 'hOmE'), false);
        assert.ok(options.env.PATH.startsWith(result.directory + ';'));
    }
});
for (const async of [false, true]) test(`toolchain ${async ? 'async' : 'sync'} output environment cannot inherit prototype keys`, async () => {
    const result = await observe('darwin', async, Object.freeze({PATH: '/owned', HOME: '/owned-home'}), true);
    assert.deepEqual(result.result, [result.directory]);
    for (const {options} of result.calls) assert.equal(options.env.OWNED_PROTOTYPE_PRIVATE, undefined);
});

test('async toolchain returns only the original probed directory after caller array mutation', async () => {
    const functions = harness('darwin'), original = ['/owned/original'], directories = [...original], calls = [];
    const result = await functions.runnableNodeToolchainDirsAsync(directories, {
        platform: 'darwin', env: {PATH: '/owned'}, exists: () => true, now: () => 0, deadline: 1000,
        probe: async (file) => {calls.push(file); directories[0] = '/owned/unprobed-replacement';},
    });
    assert.deepEqual(Array.from(result), original);
    assert.equal(calls.some(file => file.includes('replacement')), false);
});
test('sync toolchain preserves its original candidate set across reentrant probe callbacks', () => {
    const functions = harness('darwin'), original = ['/owned/first', '/owned/second'], directories = [...original], calls = [];
    const result = functions.runnableNodeToolchainDirs(directories, {
        platform: 'darwin', env: {PATH: '/owned'}, exists: () => true, now: () => 0, deadline: 1000,
        probe: (file) => {calls.push(file); directories[1] = '/owned/reentrant-replacement';},
    });
    assert.deepEqual(Array.from(result), original);
    assert.equal(calls.some(file => file.includes('replacement')), false);
});
for (const async of [false, true]) for (const change of ['remove', 'extend']) {
    test(`toolchain ${async ? 'async' : 'sync'} cannot ${change} its admitted deadline during a probe`, async () => {
        const functions = harness('darwin');
        let clock = 0, calls = 0;
        const action = () => {calls++; clock = 1000; options.deadline = change === 'remove' ? undefined : 100000;};
        const options = {platform: 'darwin', env: {PATH: '/owned'}, exists: () => true, now: () => clock, deadline: 1000, probe: async ? async () => action() : action};
        const result = await functions[async ? 'runnableNodeToolchainDirsAsync' : 'runnableNodeToolchainDirs'](['/owned/toolchain'], options);
        assert.deepEqual(Array.from(result), []);
        assert.equal(calls, 1, 'npm must not start after the originally admitted budget expires');
    });
}
for (const async of [false, true]) test(`toolchain ${async ? 'async' : 'sync'} preserves frozen candidates and options without a deadline`, async () => {
    const functions = harness('darwin'), directories = Object.freeze(['/owned/frozen']), calls = [];
    const action = (file) => {calls.push(file);};
    const options = Object.freeze({platform: 'darwin', env: Object.freeze({PATH: '/owned'}), exists: () => true, now: () => 0, probe: async ? async (...args) => action(...args) : action});
    const result = await functions[async ? 'runnableNodeToolchainDirsAsync' : 'runnableNodeToolchainDirs'](directories, options);
    assert.deepEqual(Array.from(result), Array.from(directories));
    assert.equal(calls.length, 2);
});

for (const async of [false, true]) test(`toolchain ${async ? 'async' : 'sync'} preserves refusal when a deadline getter throws`, async () => {
    const functions = harness('darwin');
    let calls = 0;
    const options = {platform: 'darwin', env: {PATH: '/owned'}, exists: () => true, now: () => 0, probe: () => {calls++;}, get deadline() {throw new Error('owned deadline getter failure');}};
    const result = await functions[async ? 'runnableNodeToolchainDirsAsync' : 'runnableNodeToolchainDirs'](['/owned/toolchain'], options);
    assert.deepEqual(Array.from(result), []);
    assert.equal(calls, 0);
});
