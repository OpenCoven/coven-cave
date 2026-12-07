// Controlled source extraction only: no shell, Vault, user cache or provider runs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url)), require = createRequire(root + '/package.json'), ts = require('typescript'), { transformSync } = require('esbuild'), file = root + '/src/lib/coven-bin.ts', before = readFileSync(file), sha = b => createHash('sha256').update(b).digest('hex');
const names = ['remainingDiscoveryTimeout', 'timedOut', 'loginShellPath', 'loginShellPathAsync', 'probeLoginShellAsync', 'windowsPathFromRegQuery', 'windowsRegistryPath'], ast = ts.createSourceFile('coven-bin.ts', before.toString('utf8'), ts.ScriptTarget.Latest, true), selected = ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
assert.equal(selected.length, names.length);
const helperSource = readFileSync(new URL('./process-execution.ts', import.meta.url), 'utf8');
const helperAst = ts.createSourceFile('process-execution.ts', helperSource, ts.ScriptTarget.Latest, true);
const rootHelper = helperAst.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === 'windowsSystemRootEnvironment');
assert.equal(rootHelper.length, 1);
const code = transformSync(selected.map(n => n.getText(ast)).join('\n') + '\n' + rootHelper[0].getText(helperAst) + '\nexport {loginShellPath,loginShellPathAsync,probeLoginShellAsync,windowsRegistryPath};', {
    loader: 'ts', format: 'cjs'
}).code;
function harness({ late = false, error = false, expired = false, completion = 2000, afterCallback = false } = {}) {
    let now = expired ? 2000 : 500, calls = 0;
    const saved = [], state = {
        discoveryGeneration: 0, loginShell: undefined, pendingLoginShell: null
    }, module = {
        exports: {}
    };
    const discovery = {
        env: {
            PATH: '/owned/bin', SHELL: '/owned/shell'
        }, deadline: 1000, now: () => now
    };
    const context = createContext({
        module, exports: module.exports, process: {
            platform: 'darwin'
        }, pathState: state, loginShellKey: () => 'owned-cache-key', cachedLoginShell: () => state.loginShell?.value, adoptPersistedLoginShell: () => undefined, writePersistedLoginShell: (key, value) => saved.push({
            key, value
        }), execFileSync() {
            calls++;
            if (late)
                now = completion;
            if (error)
                throw Object.assign(new Error('owned timeout'), {
                    code: 'ETIMEDOUT'
                });
            return '/owned/recovered/bin\n';
        }, execFile(_command, _args, _options, callback) {
            calls++;
            queueMicrotask(() => {
                if (late)
                    now = completion;
                callback(error ? {
                    code: 'ETIMEDOUT'
                } : null, '/owned/recovered/bin\n');
                if (afterCallback)
                    now = 2000;
            });
        }
    });
    runInContext(code, context);
    return {
        module: module.exports, discovery, state, saved, calls: () => calls
    };
}
test('sync login-shell success after supplied deadline must not return or persist a recovered PATH', (t) => {
    const h = harness({
        late: true
    }), value = h.module.loginShellPath(h.discovery);
    t.diagnostic(JSON.stringify({
        value, cache: h.state.loginShell, persistentWrites: h.saved.length
    }));
    assert.equal(value, null, 'overdue successful output must not become a trusted discovery result');
    assert.equal(h.state.loginShell, undefined);
    assert.equal(h.saved.length, 0);
});
test('async login-shell probe must classify a success delivered after supplied deadline as expired', async () => {
    const h = harness({
        late: true
    }), value = await h.module.probeLoginShellAsync(h.discovery);
    assert.equal(value.value, null, 'late callback output must be refused');
    assert.equal(value.timedOut, true);
});
test('async login-shell wrapper must not populate memory or persistent cache from late success', async (t) => {
    const h = harness({
        late: true
    });
    await h.module.loginShellPathAsync(h.discovery);
    t.diagnostic(JSON.stringify({
        cache: h.state.loginShell, persistentWrites: h.saved.length, pending: h.state.pendingLoginShell
    }));
    assert.equal(h.state.loginShell, undefined, 'late success must not survive in the nested cache');
    assert.equal(h.saved.length, 0);
    assert.equal(h.state.pendingLoginShell, null);
});
for (const async of [false, true])
    test((async ? 'async' : 'sync') + ' login-shell preserves timely successful PATH and one cache write', async () => {
        const h = harness(), value = await h.module[async ? 'loginShellPathAsync' : 'loginShellPath'](h.discovery);
        assert.equal(value, '/owned/recovered/bin');
        assert.equal(h.state.loginShell.value, value);
        assert.equal(h.saved.length, 1);
        assert.equal(h.calls(), 1);
    });
for (const async of [false, true])
    test((async ? 'async' : 'sync') + ' login-shell actual timeout status is not cached', async () => {
        const h = harness({
            error: true
        }), value = await h.module[async ? 'loginShellPathAsync' : 'loginShellPath'](h.discovery);
        assert.equal(value, null);
        assert.equal(h.state.loginShell, undefined);
        assert.equal(h.saved.length, 0);
    });
for (const async of [false, true])
    test((async ? 'async' : 'sync') + ' login-shell refuses subprocess admission when supplied deadline already passed', async () => {
        const h = harness({
            expired: true
        }), value = await h.module[async ? 'loginShellPathAsync' : 'loginShellPath'](h.discovery);
        assert.equal(value, null);
        assert.equal(h.calls(), 0);
        assert.equal(h.saved.length, 0);
    });
test('controlled login-shell audit leaves source bytes unchanged', () => assert.equal(sha(readFileSync(file)), sha(before)));
for (const async of [false, true])
    test((async ? 'async' : 'sync') + ' login-shell refuses success exactly at supplied deadline', async () => {
        const h = harness({
            late: true, completion: 1000
        }), value = await h.module[async ? 'loginShellPathAsync' : 'loginShellPath'](h.discovery);
        assert.equal(value, null);
        assert.equal(h.state.loginShell, undefined);
        assert.equal(h.saved.length, 0);
    });
for (const async of [false, true])
    test((async ? 'async' : 'sync') + ' login-shell preserves existing behavior without supplied deadline', async () => {
        const h = harness({
            late: true
        });
        h.discovery.deadline = undefined;
        const value = await h.module[async ? 'loginShellPathAsync' : 'loginShellPath'](h.discovery);
        assert.equal(value, '/owned/recovered/bin');
        assert.equal(h.saved.length, 1);
    });
test('async login-shell rechecks deadline between probe completion and cache publication', async () => {
    const h = harness({
        afterCallback: true
    }), value = await h.module.loginShellPathAsync(h.discovery);
    assert.equal(value, null);
    assert.equal(h.state.loginShell, undefined);
    assert.equal(h.saved.length, 0);
});

function registryHarness({ completions = [0, 0], expiresDuringExpansion = false, missingMachine = false, missingExecutable = false, initiallyExpired = false, noDeadline = false, environment } = {}) {
    let clock = initiallyExpired ? 1000 : 0;
    const calls = [];
    let stats = 0;
    const env = environment ?? { SystemRoot: 'C:\\Windows', PATH: 'C:\\launch' };
    Object.defineProperty(env, 'ENTRY', { enumerable: true, get() {
        if (expiresDuringExpansion) clock = 1000;
        return '目录 工具';
    } });
    const discovery = { env, deadline: noDeadline ? undefined : 1000, now: () => clock };
    const module = { exports: {} };
    const context = createContext({ module, exports: module.exports, path: path.win32, process: { platform: 'win32', env: {} }, existsSync: () => { stats++; return !missingExecutable; },
        execFileSync(command, args, options) {
            const index = calls.length;
            calls.push({ command, args, options });
            clock = completions[index] ?? 0;
            if (missingMachine && index === 0) throw new Error('owned missing machine value');
            return index === 0 && expiresDuringExpansion
                ? 'Path    REG_EXPAND_SZ    C:\\%ENTRY%'
                : `Path    REG_SZ    ${index === 0 ? 'C:\\machine tools' : 'D:\\用户 工具'}`;
        },
    });
    runInContext(code, context);
    return { read: () => module.exports.windowsRegistryPath(discovery), calls, stats: () => stats };
}
for (const [name, completions] of [
    ['machine success after deadline', [1001]],
    ['user success after deadline', [0, 1001]],
    ['machine success exactly at deadline', [1000]],
    ['user success exactly at deadline', [0, 1000]],
]) {
    test(`registry discovery refuses ${name} without partial PATH salvage`, () => {
        const h = registryHarness({ completions });
        assert.equal(h.read(), null);
        assert.equal(h.calls.length, completions.length);
    });
}
test('registry discovery refuses expiry during environment expansion before partial PATH publication', () => {
    const h = registryHarness({ expiresDuringExpansion: true });
    assert.equal(h.read(), null);
    assert.equal(h.calls.length, 1);
});
test('registry discovery preserves timely machine/user ordering and fixed direct argv', () => {
    const h = registryHarness();
    assert.equal(h.read(), 'C:\\machine tools;D:\\用户 工具');
    assert.equal(h.calls.length, 2);
    for (const call of h.calls) {
        assert.equal(call.command, 'C:\\Windows\\System32\\reg.exe');
        assert.equal(call.args[0], 'query');
        assert.equal(call.args[2], '/v');
        assert.equal(call.args[3], 'Path');
        assert.equal(call.options.timeout, 1000);
        assert.equal(call.options.windowsHide, true);
    }
});
test('registry discovery preserves timely single-hive fallback', () => {
    const h = registryHarness({ missingMachine: true });
    assert.equal(h.read(), 'D:\\用户 工具');
    assert.equal(h.calls.length, 2);
});
test('registry discovery preserves existing behavior without a supplied deadline', () => {
    const h = registryHarness({ completions: [2000, 3000], noDeadline: true });
    assert.equal(h.read(), 'C:\\machine tools;D:\\用户 工具');
    assert.equal(h.calls.length, 2);
});
for (const options of [{ initiallyExpired: true }, { missingExecutable: true }]) {
    test(`registry discovery refuses admission: ${JSON.stringify(options)}`, () => {
        const h = registryHarness(options);
        assert.equal(h.read(), null);
        assert.equal(h.calls.length, 0);
    });
}

for (const [label, environment] of [
    ['UNC share', { SystemRoot: '\\\\owned-server\\share' }],
    ['UNC device', { SystemRoot: '\\\\?\\UNC\\owned-server\\share' }],
    ['drive device prefix', { SystemRoot: '\\\\?\\C:\\Windows' }],
    ['root-relative', { SystemRoot: '\\Windows' }],
    ['drive-relative', { SystemRoot: 'C:Windows' }],
    ['parent traversal', { SystemRoot: 'C:\\owned\\..\\Windows' }],
    ['trailing-dot component', { SystemRoot: 'C:\\Windows.\\child' }],
    ['trailing-space component', { SystemRoot: 'C:\\Windows \\child' }],
    ['control character', { SystemRoot: 'C:\\Win\u0000dows' }],
    ['conflicting aliases', { SystemRoot: 'C:\\Windows', SYSTEMROOT: 'D:\\Windows' }],
    ['prototype-only root', Object.create({ SystemRoot: 'C:\\Windows' })],
]) {
    test(`registry target refuses ${label} before executable filesystem access`, () => {
        const h = registryHarness({ environment });
        assert.equal(h.read(), null);
        assert.equal(h.stats(), 0);
        assert.equal(h.calls.length, 0);
    });
}
for (const environment of [
    { SYSTEMROOT: 'Z:\\工具 Windows' },
    { SystemRoot: 'C:/Windows', systemroot: 'c:\\Windows' },
]) {
    test(`registry target preserves unambiguous local root: ${JSON.stringify(environment)}`, () => {
        const h = registryHarness({ environment });
        assert.equal(h.read(), 'C:\\machine tools;D:\\用户 工具');
        assert.equal(h.calls.length, 2);
        assert.match(h.calls[0].command, /^(?:Z:\\工具 Windows|C:\\Windows)\\System32\\reg\.exe$/i);
    });
}
test('registry utility receives only a fresh normalized system-root environment', () => {
    const h = registryHarness({ environment: { SystemRoot: 'C:/Windows', WINDIR: 'D:\\unrelated', PATH: 'C:\\owned search', HOME: 'C:\\private fixture', NODE_OPTIONS: '--owned-fixture', PRIVATE_REGISTRY_TOKEN: 'owned-private-value' } });
    assert.ok(h.read());
    for (const call of h.calls) {
        assert.deepEqual(Object.keys(call.options.env).sort(), ['SystemRoot', 'WINDIR']);
        assert.equal(Object.getPrototypeOf(call.options.env), null);
        assert.equal(call.options.env.SystemRoot, 'C:\\Windows');
        assert.equal(call.options.env.WINDIR, 'C:\\Windows');
    }
});
