import assert from "node:assert/strict";
import {
  lstat,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";

import {
  CLIENT_V1_DISCOVERY_FILE,
  clientV1DiscoveryPath,
  publishClientV1DiscoveryRecord,
  removeClientV1DiscoveryRecord,
  validateClientV1DiscoveryRecord,
} from "./discovery.ts";

const scratchPrefix = resolve(process.cwd(), ".scratch-client-v1-discovery-");

async function withOwnedRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(scratchPrefix);
  try {
    await run(root);
  } finally {
    assert.equal(resolve(root).startsWith(scratchPrefix), true);
    await rm(root, { recursive: true, force: true });
  }
}

function record(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    endpoint: "http://127.0.0.1:3020",
    pid: process.pid,
    nonce: "discovery-nonce-1",
    startedAt: "2026-08-20T20:20:12.617Z",
    ...overrides,
  };
}

function v2Record(overrides: Record<string, unknown> = {}) {
  return {
    version: 2,
    endpoint: "http://127.0.0.1:3020",
    pid: process.pid,
    nonce: "gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp8",
    startedAt: "2026-08-25T15:42:58.109Z",
    authority: {
      mechanism: "hpke-bound-v1",
      mode: "enforce",
      keyId: "Tq04GMSX5BPPPijzO9pHfQ1lAnna_RQKzL1ncDGl-4g",
      publicKey: "sfG4QN56MkGwJ0jPmwW3TcjF6EUSmHOIF712qo6-jCs",
      suite: { kemId: 32, kdfId: 1, aeadId: 2 },
    },
    ...overrides,
  };
}

/**
 * Assert an owner-only POSIX mode where the platform actually enforces one.
 *
 * Windows does not implement POSIX permission bits: `stat` reports 0o666 for
 * every regular file and 0o777 for every directory whatever mode `mkdir`/`open`
 * was given, so asserting 0o600/0o700 there measures the platform rather than
 * the publisher. Same treatment as the symlink guards below — skip only the
 * assertion the platform cannot answer, keeping every other assertion in the
 * test live everywhere and the mode contract unweakened on POSIX.
 */
function assertOwnerOnlyMode(
  t: TestContext,
  mode: number,
  expected: number,
  what: string,
): void {
  if (process.platform === "win32") {
    t.diagnostic(`skipped ${what} mode assertion: POSIX permission bits are not enforced on win32`);
    return;
  }
  assert.equal(mode & 0o777, expected, what);
}

function unsupportedSymlink(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOSYS"
    || code === "ENOTSUP"
    || code === "EOPNOTSUPP"
    || (process.platform === "win32" && (code === "EPERM" || code === "EACCES"));
}

test("validates live version-1 discovery records at path-free loopback endpoints", () => {
  for (const endpoint of [
    "http://127.0.0.1:3020",
    "http://localhost:3000",
    "http://[::1]:4100",
  ]) {
    assert.deepEqual(
      validateClientV1DiscoveryRecord(record({ endpoint }), {
        isProcessAlive: (pid) => pid === process.pid,
      }),
      record({ endpoint }),
    );
  }

  for (const endpoint of [
    "https://127.0.0.1:3020",
    "http://0.0.0.0:3020",
    "http://192.168.1.4:3020",
    "http://user@127.0.0.1:3020",
    "http://127.0.0.1:3020/client",
    "http://127.0.0.1:3020?secret=value",
    "http://127.0.0.1:3020#fragment",
    "http://127.0.0.1:3020/%2fclient",
    "http://127.0.0.1:3020/%5Cclient",
    "http://127.0.0.1",
  ]) {
    assert.throws(
      () => validateClientV1DiscoveryRecord(record({ endpoint })),
      /discovery endpoint/i,
      endpoint,
    );
  }

  for (const invalid of [
    record({ version: 2 }),
    record({ pid: 0 }),
    record({ nonce: "" }),
    record({ startedAt: "0" }),
    record({ startedAt: "not-a-timestamp" }),
  ]) {
    assert.throws(
      () => validateClientV1DiscoveryRecord(invalid),
      /client v1 discovery/i,
    );
  }
  assert.throws(
    () => validateClientV1DiscoveryRecord(record({ pid: 999_999 }), {
      isProcessAlive: () => false,
    }),
    /live process/i,
  );
});

test("validates and freshly clones the exact version-2 public authority record", () => {
  const input = v2Record();
  const validated = validateClientV1DiscoveryRecord(input);

  assert.deepEqual(validated, input);
  assert.notStrictEqual(validated, input);
  assert.equal(validated.version, 2);
  assert.notStrictEqual(validated.authority, input.authority);
  assert.notStrictEqual(validated.authority.suite, input.authority.suite);
});

test("rejects a version-2 authority key ID that does not derive from its public key", () => {
  const authority = v2Record().authority;
  assert.throws(
    () => validateClientV1DiscoveryRecord(v2Record({
      authority: {
        ...authority,
        keyId: Buffer.alloc(32).toString("base64url"),
      },
    })),
    /authority keyId.*public key/i,
  );
});

test("rejects every non-exact version-2 authority shape", () => {
  const authority = v2Record().authority;
  const invalidRecords: unknown[] = [
    { ...v2Record(), authority: undefined },
    v2Record({ extra: true }),
    v2Record({ authority: { ...authority, mechanism: "hpke-bound-v2" } }),
    v2Record({ authority: { ...authority, mode: "off" } }),
    v2Record({ authority: { ...authority, mode: "audit" } }),
    v2Record({
      authority: {
        ...authority,
        suite: { ...authority.suite, kemId: 33 },
      },
    }),
    v2Record({
      authority: {
        ...authority,
        suite: { ...authority.suite, kdfId: 2 },
      },
    }),
    v2Record({
      authority: {
        ...authority,
        suite: { ...authority.suite, aeadId: 1 },
      },
    }),
  ];
  for (const field of ["privateKey", "secretKey", "senderKey", "d", "extra"]) {
    invalidRecords.push(v2Record({
      authority: { ...authority, [field]: "must-never-publish" },
    }));
    invalidRecords.push(v2Record({
      authority: {
        ...authority,
        suite: { ...authority.suite, [field]: "must-never-publish" },
      },
    }));
  }

  for (const invalid of invalidRecords) {
    assert.throws(
      () => validateClientV1DiscoveryRecord(invalid),
      /client v1 discovery/i,
    );
  }
});

test("rejects padded, noncanonical, and wrong-length v2 authority bytes", () => {
  const canonical = Buffer.alloc(32).toString("base64url");
  const encodings = [
    `${canonical}=`,
    `${canonical.slice(0, -1)}B`,
    Buffer.alloc(31).toString("base64url"),
    Buffer.alloc(33).toString("base64url"),
  ];

  for (const field of ["nonce", "keyId", "publicKey"] as const) {
    for (const value of encodings) {
      const input = field === "nonce"
        ? v2Record({ nonce: value })
        : v2Record({
          authority: { ...v2Record().authority, [field]: value },
        });
      assert.throws(
        () => validateClientV1DiscoveryRecord(input),
        /canonical.*base64url|base64url.*32 bytes/i,
        `${field}: ${value}`,
      );
    }
  }
});

test("rejects unknown discovery versions with the fixed union error", () => {
  for (const version of [0, 3, "2", null, undefined]) {
    assert.throws(
      () => validateClientV1DiscoveryRecord(record({ version })),
      {
        message: "Client v1 discovery version must be 1 or 2.",
      },
    );
  }
});

test("publishes atomically with owner-only modes and no leftover temporary files", async (t) => {
  await withOwnedRoot(async (root) => {
    const published = await publishClientV1DiscoveryRecord(record(), { root });
    const path = clientV1DiscoveryPath(root);

    assert.equal(path, join(root, CLIENT_V1_DISCOVERY_FILE));
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), published);
    assertOwnerOnlyMode(t, (await stat(root)).mode, 0o700, "discovery root");
    assertOwnerOnlyMode(t, (await stat(path)).mode, 0o600, "discovery record");
    assert.deepEqual(await readdir(root), [CLIENT_V1_DISCOVERY_FILE]);
  });
});

test("rejects symlink and non-regular discovery targets", async (t) => {
  await withOwnedRoot(async (root) => {
    const path = clientV1DiscoveryPath(root);
    const target = join(root, "target.json");
    await writeFile(target, JSON.stringify(record()), { mode: 0o600 });
    try {
      await symlink(target, path, "file");
    } catch (error) {
      if (unsupportedSymlink(error)) {
        t.skip(`file symlinks are unsupported (${(error as NodeJS.ErrnoException).code})`);
        return;
      }
      throw error;
    }

    await assert.rejects(
      publishClientV1DiscoveryRecord(record(), { root }),
      /regular file, not a symlink/i,
    );
    assert.equal((await lstat(path)).isSymbolicLink(), true);
  });

  await withOwnedRoot(async (root) => {
    const path = clientV1DiscoveryPath(root);
    await writeFile(join(root, "keep"), "keep");
    await rm(path, { force: true });
    await import("node:fs/promises").then(({ mkdir }) => mkdir(path));
    await assert.rejects(
      publishClientV1DiscoveryRecord(record(), { root }),
      /regular file/i,
    );
  });
});

test("rejects a configured discovery root that is itself a symlink", async (t) => {
  await withOwnedRoot(async (parent) => {
    const realRoot = join(parent, "real-root");
    const aliasRoot = join(parent, "alias-root");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(realRoot));
    try {
      await symlink(realRoot, aliasRoot, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (unsupportedSymlink(error)) {
        t.skip(`directory symlinks are unsupported (${(error as NodeJS.ErrnoException).code})`);
        return;
      }
      throw error;
    }
    await assert.rejects(
      publishClientV1DiscoveryRecord(record(), { root: aliasRoot }),
      /root must not be a symlink/i,
    );
  });
});

test("removes only a matching current nonce and preserves replaced records", async () => {
  await withOwnedRoot(async (root) => {
    await publishClientV1DiscoveryRecord(record(), { root });
    assert.equal(
      await removeClientV1DiscoveryRecord({ nonce: "wrong-nonce", root }),
      false,
    );

    const replacement = record({ nonce: "replacement-nonce" });
    await publishClientV1DiscoveryRecord(replacement, { root });
    assert.equal(
      await removeClientV1DiscoveryRecord({ nonce: "discovery-nonce-1", root }),
      false,
    );
    assert.deepEqual(
      JSON.parse(await readFile(clientV1DiscoveryPath(root), "utf8")),
      replacement,
    );

    assert.equal(
      await removeClientV1DiscoveryRecord({ nonce: "replacement-nonce", root }),
      true,
    );
    await assert.rejects(readFile(clientV1DiscoveryPath(root)), { code: "ENOENT" });
    assert.equal(
      await removeClientV1DiscoveryRecord({ nonce: "replacement-nonce", root }),
      false,
    );
  });
});

test("refuses to publish or remove a discovery record a foreign Windows principal can write", async () => {
  // `process.getuid` is undefined on win32 and `lstat` reports uid 0 there, so
  // the ownership guard used to pass unconditionally on the platform this
  // repository develops on. Injecting the platform keeps that branch under test
  // on the POSIX runners, where it is otherwise unreachable.
  const exclusive = {
    self: "S-1-5-21-11-22-33-1001",
    owner: "S-1-5-21-11-22-33-1001",
    protected: true,
    repaired: false,
    removed: [],
    aces: [{ sid: "S-1-5-21-11-22-33-1001", type: "Allow" }],
  };
  const windows = (aces: { sid: string; type: string }[]) => ({
    platform: "win32" as const,
    getuid: null,
    warn: () => {},
    probeWindowsAcl: async () => ({ ...exclusive, aces }),
  });
  const shared = [{ sid: "S-1-5-21-11-22-33-1001", type: "Allow" }, {
    sid: "S-1-5-32-545",
    type: "Allow",
  }];

  await withOwnedRoot(async (root) => {
    await assert.rejects(
      publishClientV1DiscoveryRecord(record(), { root, ownership: windows(shared) }),
      /Client v1 discovery root is not exclusive to the current user/,
    );
    await assert.rejects(readFile(clientV1DiscoveryPath(root)), { code: "ENOENT" });
  });

  await withOwnedRoot(async (root) => {
    await publishClientV1DiscoveryRecord(record(), {
      root,
      ownership: windows(exclusive.aces),
    });
    assert.deepEqual(
      JSON.parse(await readFile(clientV1DiscoveryPath(root), "utf8")),
      record(),
      "an exclusive Windows path must still publish",
    );

    // The root is already a verified path by now, so removal trips on the
    // target instead — the module caches only successes, and only per path.
    await assert.rejects(
      removeClientV1DiscoveryRecord({
        nonce: "discovery-nonce-1",
        root,
        ownership: windows(shared),
      }),
      /Client v1 discovery target is not exclusive to the current user/,
    );
    assert.deepEqual(
      JSON.parse(await readFile(clientV1DiscoveryPath(root), "utf8")),
      record(),
      "a refused removal must leave the record in place",
    );
  });
});

test("server lifecycle publishes only from listener readiness and performs nonce-safe shutdown cleanup", async () => {
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");
  const listen = source.indexOf("server.listen(port, hostname");
  const publish = source.indexOf("publishStandaloneClientV1DiscoveryRecord", listen);

  assert.notEqual(listen, -1);
  assert.ok(publish > listen, "discovery publication must occur inside/after listener readiness");
  assert.match(
    source.slice(listen, publish + 240),
    /server\.listen\(port,\s*hostname,\s*\(\)\s*=>\s*\{[\s\S]*publishStandaloneClientV1DiscoveryRecord/,
  );
  assert.match(
    source.slice(listen, publish + 240),
    /publishStandaloneClientV1DiscoveryRecord\(loopbackHttpEndpoint\(hostname,\s*port\)\)/,
    "listener readiness must publish a valid URL for IPv4, localhost, and IPv6 loopback binds",
  );
  assert.match(
    source,
    /removeStandaloneClientV1DiscoveryRecord\(\s*CLIENT_V1_DISCOVERY_NONCE\s*\)/,
  );
  // The startup-worker coordinator owns both signals through one idempotent
  // handler (#6209); a repeated signal joins the same bounded shutdown.
  assert.match(source, /process\.on\("SIGINT", shutdownHttpServer\)/);
  assert.match(source, /process\.on\("SIGTERM", shutdownHttpServer\)/);

  // The cleanup runs first inside the signal handler, so an ownership refusal
  // there would escape it and kill the process before PTY children are
  // terminated and the listener is closed — leaving behind the record this is
  // supposed to remove. The guard could not throw on win32 until it learned to
  // read a DACL; the cleanup must absorb it.
  const cleanup =
    /function cleanupStandaloneClientV1Discovery\(\): void \{[\s\S]*?\n\}/.exec(source);
  assert.ok(cleanup, "server.ts must define cleanupStandaloneClientV1Discovery");
  assert.match(
    cleanup![0],
    /try \{\s*removeStandaloneClientV1DiscoveryRecord\(CLIENT_V1_DISCOVERY_NONCE\);\s*\} catch/,
    "an ownership refusal must skip the unlink, never abort shutdown",
  );
  const shutdown = /function shutdownHttpServer\(\): void \{[\s\S]*?\n\}/.exec(source);
  assert.ok(shutdown, "server.ts must define shutdownHttpServer");
  assert.ok(
    shutdown![0].indexOf("cleanupStandaloneClientV1Discovery()")
      < shutdown![0].indexOf("terminatePtySessions()"),
    "cleanup runs before PTY teardown, which is why it must not be able to throw",
  );
});

test("server refuses to replace a live foreign discovery record and records its publication outcome (#5517)", async () => {
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");
  assert.match(source, /\| "target-owned-by-live-instance";/u, "the refusal has its own failure category");
  const publish = source.indexOf("function publishStandaloneClientV1DiscoveryRecord(");
  const occupantCheck = source.indexOf("readLiveForeignDiscoveryOccupant(path)", publish);
  const temporaryWrite = source.indexOf("openSync(temporaryPath", publish);
  assert.ok(occupantCheck > publish, "the publisher consults the live occupant");
  assert.ok(
    occupantCheck < temporaryWrite,
    "a live foreign record is refused before any byte is written",
  );
  const publisher = /function publishStandaloneClientV1DiscoveryRecord\([\s\S]*?\n\}/u.exec(source);
  assert.ok(publisher, "server.ts must define publishStandaloneClientV1DiscoveryRecord");
  assert.match(
    publisher![0],
    /clientV1DiscoveryPublished = true;\s*registerClientV1DiscoveryPublication\(endpoint, null\);/u,
    "a successful publication reaches the Settings status route",
  );
  const report = /function reportClientV1DiscoveryUnavailable\([\s\S]*?\n\}/u.exec(source);
  assert.ok(report, "server.ts must define reportClientV1DiscoveryUnavailable");
  assert.match(
    report![0],
    /clientV1DiscoveryPublished = false;\s*registerClientV1DiscoveryPublication\(clientV1DiscoveryEndpoint, error\);/u,
    "a refused publication reaches the Settings status route with its category",
  );
  const republish = /function republishStandaloneClientV1DiscoveryRecord\([\s\S]*?\n\}/u.exec(source);
  assert.ok(republish, "server.ts must define republishStandaloneClientV1DiscoveryRecord");
  assert.match(republish![0], /if \(!clientV1DiscoveryPublished\) return false;/u, "republish only after an own publication");
  assert.match(republish![0], /publishStandaloneClientV1DiscoveryRecord\(endpoint\)/u, "republish goes through the refusing publisher");
});

test("standalone authority boot is default-off, one-key, public-only, and fail-closed", async () => {
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");
  const prepare = source.indexOf("await app.prepare()");
  const parse = source.indexOf("parseStandaloneClientV1AuthorityMode(");
  const generate = source.indexOf("suite.kem.generateKeyPair()");
  const publish = source.indexOf("publishStandaloneClientV1DiscoveryRecord(");

  assert.match(
    source,
    /const CLIENT_V1_AUTHORITY_MODE_ENV =\s*"COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE"/,
  );
  assert.match(
    source,
    /const value = raw\?\.trim\(\) \|\| "off"/,
    "authority mode defaults to off",
  );
  assert.match(
    source,
    /`\$\{CLIENT_V1_AUTHORITY_MODE_ENV\} must be off, advertise, or enforce\.`/,
    "invalid modes use the fixed allowed-value message",
  );
  assert.ok(parse !== -1 && parse < prepare, "invalid mode parsing must happen before app.prepare");
  assert.match(source, /if \(CLIENT_V1_AUTHORITY_MODE !== "off"\) \{/);
  assert.match(source, /import\("@hpke\/core"\)/);
  assert.match(source, /import\("@hpke\/dhkem-x25519"\)/);
  assert.equal(
    source.match(/suite\.kem\.generateKeyPair\(\)/gu)?.length,
    1,
    "one per-boot recipient/sender keypair is generated",
  );
  assert.match(source, /suite\.kem\.serializePublicKey\(keyPair\.publicKey\)/);
  assert.match(source, /randomBytes\(32\)/, "the active runtime nonce is exactly 32 bytes");
  assert.ok(generate !== -1 && generate < publish, "the keypair exists before publication");
  assert.doesNotMatch(
    source,
    /process\.env(?:\.[A-Z0-9_]+|\[[^\]]+\])\s*=\s*[^;\n]*(?:privateKey|keyPair|senderKey)/,
    "private key material never enters the environment",
  );
  assert.match(
    source,
    /globalThis\.__covenCaveClientV1AuthorityBootstrap\s*=\s*CLIENT_V1_AUTHORITY_BOOTSTRAP/,
    "the in-memory bootstrap is globally available to the request runtime",
  );
  assert.match(
    source,
    /catch \{\s*clientV1AuthorityInitializationError = new Error\(\s*"Client v1 HPKE authority initialization failed\.",?\s*\);[\s\S]*?CLIENT_V1_AUTHORITY_BOOTSTRAP = \{\s*mode: CLIENT_V1_AUTHORITY_MODE,\s*unavailable: true,?\s*\}/,
    "active initialization failure retains the requested mode without downgrading to off",
  );
  assert.match(
    source,
    /if \("unavailable" in CLIENT_V1_AUTHORITY_BOOTSTRAP\) \{\s*throw discoveryPublicationFailure\(\s*"authority-init",\s*clientV1AuthorityInitializationError/,
    "unavailable active mode publishes no record through the existing loud failure path",
  );

  const publication = /function publishStandaloneClientV1DiscoveryRecord\([\s\S]*?\n\}/.exec(source);
  assert.ok(publication, "server.ts must define publishStandaloneClientV1DiscoveryRecord");
  assert.match(
    publication![0],
    /CLIENT_V1_AUTHORITY_MODE === "off"[\s\S]*?version: 1/,
    "off mode publishes discovery v1",
  );
  assert.match(
    publication![0],
    /version: 2[\s\S]*?authority: \{[\s\S]*?mechanism: "hpke-bound-v1"[\s\S]*?mode: bootstrap\.mode[\s\S]*?keyId:[\s\S]*?publicKey:[\s\S]*?suite: \{ kemId: 32, kdfId: 1, aeadId: 2 \}/,
    "active modes publish only public discovery v2 metadata",
  );
  assert.doesNotMatch(
    publication![0],
    /privateKey|secretKey|senderKey|\bd\s*:/,
    "discovery JSON never contains private key material",
  );
  assert.match(
    source,
    /const CLIENT_V1_DISCOVERY_NONCE =[\s\S]*?runtimeNonce[\s\S]*?toString\("base64url"\)[\s\S]*?: randomUUID\(\)/,
    "active discovery uses the runtime nonce while off mode keeps the UUID",
  );
});

test("the standalone server enforces ownership on Windows with this module's script", async () => {
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");

  // `--bundle=false` keeps server.mjs from importing path-ownership.ts, so the
  // guard is inlined; these assertions are what stops the copy rotting back
  // into the version that passed unconditionally on win32.
  assert.doesNotMatch(
    source,
    /typeof process\.getuid === "function" && metadata\.uid !== process\.getuid\(\)/,
    "the standalone owner guard must not short-circuit on a platform without getuid",
  );
  assert.match(
    source,
    /if \(process\.platform !== "win32"\) \{[\s\S]{0,240}?ownership cannot be verified on/,
    "a platform with neither a uid nor a Windows ACL must be refused, not admitted",
  );
  assert.match(
    source,
    /assertStandaloneWindowsExclusive\(path, label, windowsAclProbeDeadline\)/,
  );

  const moduleSource = await readFile(
    resolve(process.cwd(), "src/lib/server/client-v1/path-ownership.ts"),
    "utf8",
  );

  // Compare every part of the copy that can drift, not just the PowerShell.
  // The script text alone leaves three holes, each of which silently disarms
  // the standalone server while this test stays green: the trusted-SID
  // constants (the script names them by IDENTIFIER, so changing a value in one
  // file only is invisible to a text compare), the JS-side verification that
  // turns the report into a refusal, and the ACE filter inside it.
  const region = (text: string, what: string, pattern: RegExp): string => {
    const match = pattern.exec(text);
    assert.ok(match, `${what} must define ${pattern.source.slice(0, 40)}…`);
    return (match![1] ?? match![0])!;
  };
  const parts: [string, RegExp][] = [
    ["the inlined ACL script", /const WINDOWS_ACL_SCRIPT = `([\s\S]*?)`;/],
    ["the trusted SYSTEM SID", /const WINDOWS_SYSTEM_SID = "([^"]+)";/],
    ["the trusted Administrators SID", /const WINDOWS_ADMINISTRATORS_SID = "([^"]+)";/],
    ["the OWNER RIGHTS SID", /const WINDOWS_OWNER_RIGHTS_SID = "([^"]+)";/],
    ["the writable-rights mask", /const WINDOWS_WRITABLE_RIGHTS_MASK = ([^;]+);/],
    ["the ACL subprocess timeout", /const WINDOWS_ACL_PROBE_TIMEOUT_MS = ([^;]+);/],
    ["the ACL subprocess attempt bound", /const WINDOWS_ACL_PROBE_MAX_ATTEMPTS = ([^;]+);/],
    ["the ACL diagnostic stages", /const WINDOWS_ACL_PROBE_STAGES = new Set\(\[[\s\S]*?\]\);/],
    [
      "the ACL timeout-stage registry",
      /const windowsAclProbeTimeoutStages = new WeakMap<object, string>\(\);/,
    ],
    [
      "the ACL timeout sanitizer",
      /function sanitized(?:Standalone)?WindowsAclProbeTimeout\([\s\S]*?\n\}/,
    ],
    ["the trusted-principal set", /const trusted = new Set\(\[[^\]]*\]\);/],
    [
      "the exclusivity findings",
      /if \(report\.owner !== report\.self\) \{[\s\S]*?if \(foreign\.length > 0\) \{[\s\S]*?\n {2}\}/,
    ],
    // The waiver (cave-37fxr) is the one thing in here that can ADMIT a path,
    // so a copy that drifts is a copy that opts out on terms the module never
    // agreed to — a laxer token, a shorter reason, a note that forgets to say
    // a read-and-shared DACL is not covered.
    ["the waiver variable", /const UNVERIFIED_OWNERSHIP_ENV = "([^"]+)";/],
    ["the waiver reason variable", /const UNVERIFIED_OWNERSHIP_REASON_ENV = "([^"]+)";/],
    ["the waiver token", /const UNVERIFIED_OWNERSHIP_TOKEN = "([^"]+)";/],
    ["the minimum reason length", /const UNVERIFIED_OWNERSHIP_MIN_REASON = (\d+);/],
    ["the waiver resolver", /function resolveUnverifiedOwnershipWaiver\([\s\S]*?\n\}/],
    ["the unreadable-DACL refusal", /function unverifiableOwnershipRefusal\([\s\S]*?\n\}/],
    ["the waived-path disclosure", /function unverifiedOwnershipDisclosure\([\s\S]*?\n\}/],
    ["the shared-DACL refusal", /function sharedOwnershipRefusal\([\s\S]*?\n\}/],
  ];
  for (const [what, pattern] of parts) {
    assert.equal(
      region(source, "server.ts", pattern),
      region(moduleSource, "path-ownership.ts", pattern),
      `${what} must stay identical to the module server.mjs cannot import`,
    );
  }
  const windowsAclScript = region(
    moduleSource,
    "path-ownership.ts",
    /const WINDOWS_ACL_SCRIPT = `([\s\S]*?)`;/,
  );
  assert.match(
    windowsAclScript,
    /if \(\$state\.owner -ne \$me\.Value\) \{\s*\$acl\.SetOwner\(\$me\)\s*\}/,
    "a current owner must be able to restrict an inherited DACL without WRITE_OWNER permission",
  );
  assert.equal(
    windowsAclScript.match(/\$acl\.SetOwner\(\$me\)/g)?.length,
    1,
    "a foreign owner must still be taken exactly once before the DACL is repaired",
  );
  assert.match(
    windowsAclScript,
    /rights = \[BitConverter\]::ToUInt32\(\[BitConverter\]::GetBytes\(\[int\]\$\w+\.FileSystemRights\), 0\)/,
    "the probe must retain each ACE access mask instead of trusting a SID alone",
  );
  assert.match(
    windowsAclScript,
    /\$ace\.sid -eq \$ownerRights\.Value[\s\S]*?\$ace\.rights -band \$writableRights\) -eq 0/,
    "OWNER RIGHTS is safe only when its access mask contains no writable right",
  );
  assert.equal(
    Number(
      region(
        moduleSource,
        "path-ownership.ts",
        /const WINDOWS_ACL_PROBE_TIMEOUT_MS = ([^;]+);/,
      ).replaceAll("_", ""),
    ),
    12_000,
    "each Windows ACL probe attempt must fit twice inside the native launch deadline",
  );
  assert.match(
    source,
    /for \(let attempt = 0; attempt < WINDOWS_ACL_PROBE_MAX_ATTEMPTS; attempt \+= 1\)/,
    "standalone discovery must retry one timed-out cold PowerShell start",
  );
  assert.match(
    source,
    /if \(findings\.length > 0\) \{[\s\S]{0,800}?throw discoveryPublicationFailure\(\s*`\$\{label\}-owner-shared`,\s*new Error\(/,
    "the standalone server must refuse on any finding, not merely collect them",
  );
});

test("a client-v1 discovery failure degrades that surface instead of killing the server", async () => {
  // cave-37fxr. The guard learning to read a DACL made it able to throw on
  // win32 for the first time, and `server.listen`'s handler answered that with
  // `server.close(() => process.exit(1))` — so a host where the DACL cannot be
  // read at all could not start Cave, with no remedy reachable from inside the
  // app. Measured on Windows 11: PowerShell in Constrained Language Mode exits
  // 1 with `MethodInvocationNotSupportedInConstrainedLanguage`, and a
  // `powershell.exe` absent from %SystemRoot% exits with ENOENT.
  //
  // Refusing to PUBLISH is still right; refusing to BOOT never was. Client v1
  // is the only surface the record serves, and the request-side guard refuses
  // every client v1 call on such a host anyway, so withholding the record
  // costs exactly the surface that cannot be secured and nothing else.
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");

  const listenBlock = /server\.listen\(port, hostname, \(\) => \{[\s\S]*?\n\}\);/.exec(source);
  assert.ok(listenBlock, "server.ts must define the listener-readiness callback");
  const handler = listenBlock![0];
  assert.doesNotMatch(
    handler,
    /process\.exit/,
    "a discovery failure must not exit the process: the whole app is not client v1",
  );
  assert.match(
    handler,
    /catch \(error\) \{\s*reportClientV1DiscoveryUnavailable\(error\)/,
    "the failure must go to the loud reporter",
  );
  assert.match(
    handler,
    /Ready on/,
    "the server still announces readiness — everything but client v1 is running",
  );

  const reporter =
    /function reportClientV1DiscoveryUnavailable\([\s\S]*?\n\}/.exec(source);
  assert.ok(reporter, "server.ts must define reportClientV1DiscoveryUnavailable");
  assert.match(
    reporter![0],
    /clientV1DiscoveryPublished = false/,
    "an unpublished record must never be treated as published, or shutdown unlinks a file it does not own",
  );
  assert.match(
    reporter![0],
    /console\.error/,
    "the degraded state has to be loud: it is the only thing standing in for the crash",
  );
  assert.match(
    reporter![0],
    /CLIENT V1 DISCOVERY UNAVAILABLE/,
    "the banner must name what is off, not merely that something failed",
  );
  assert.match(
    reporter![0],
    /UNVERIFIED_OWNERSHIP_ENV/,
    "the banner must name the waiver, which is the only remedy on a host that cannot read a DACL",
  );
});

async function standalonePublisher(overrides: Record<string, unknown> = {}) {
  const source = await readFile(resolve(process.cwd(), "server.ts"), "utf8");
  const start = source.indexOf("const standaloneVerifiedWindowsPaths");
  const end = source.indexOf("function removeStandaloneClientV1DiscoveryRecord");
  const reporter = /function reportClientV1DiscoveryUnavailable\([\s\S]*?\n\}/.exec(source);
  assert.ok(start > 0 && end > start && reporter);
  const messages: string[] = [];
  const writes: string[] = [];
  const root = resolve("private-discovery-root");
  const target = join(root, CLIENT_V1_DISCOVERY_FILE);
  const metadata = (file: string) => ({
    uid: 1001,
    isSymbolicLink: () => false,
    isDirectory: () => file === root,
    isFile: () => file !== root,
  });
  const runtime = runInNewContext(stripTypeScriptTypes(`
    let clientV1DiscoveryPublished = false;
    ${source.slice(start, end)}
    ${reporter![0]}
    ({
      publish: publishStandaloneClientV1DiscoveryRecord,
      report: reportClientV1DiscoveryUnavailable,
      published: () => clientV1DiscoveryPublished,
    });
  `), {
    Error, URL, Buffer, join,
    performance: { now: () => Date.now() },
    process: { pid: 4310, getuid: () => 1001, platform: "linux", env: {} },
    console: {
      error: (...args: unknown[]) => messages.push(args.join(" ")),
      warn: (...args: unknown[]) => messages.push(args.join(" ")),
    },
    clientV1DiscoveryFile: () => target,
    standaloneCaveHome: () => root,
    mkdirSync: () => {},
    lstatSync: metadata,
    realpathSync: () => root,
    chmodSync: () => {},
    openSync: () => { writes.push("open"); return 1; },
    writeFileSync: () => { writes.push("write"); },
    fsyncSync: () => {},
    closeSync: () => {},
    renameSync: () => { writes.push("rename"); },
    rmSync: () => {},
    randomUUID: () => "fixed-test-nonce",
    CLIENT_V1_AUTHORITY_MODE: "off",
    CLIENT_V1_AUTHORITY_BOOTSTRAP: undefined,
    CLIENT_V1_DISCOVERY_NONCE: "fixed-test-nonce",
    CLIENT_V1_DISCOVERY_STARTED_AT: "2026-09-12T00:00:00.000Z",
    clientV1AuthorityInitializationError: null,
    resolveUnverifiedOwnershipWaiver: () => ({ granted: false }),
    unverifiableOwnershipRefusal: () => "private path, ACL and exception",
    sharedOwnershipRefusal: () => "private path, ACL and principal",
    WINDOWS_ACL_SCRIPT: "unused-test-probe",
    WINDOWS_ACL_PROBE_TIMEOUT_MS: 12_000,
    WINDOWS_ACL_PROBE_MAX_ATTEMPTS: 2,
    WINDOWS_ACL_PUBLICATION_BUDGET_MS: 24_000,
    WINDOWS_SYSTEM_SID: "system",
    WINDOWS_ADMINISTRATORS_SID: "admins",
    WINDOWS_OWNER_RIGHTS_SID: "owner-rights",
    WINDOWS_WRITABLE_RIGHTS_MASK: 0x500d_0156,
    UNVERIFIED_OWNERSHIP_ENV: "COVEN_CAVE_ALLOW_UNVERIFIED_CLIENT_V1_OWNERSHIP",
    UNVERIFIED_OWNERSHIP_TOKEN: "test-waiver-token",
    UNVERIFIED_OWNERSHIP_REASON_ENV: "COVEN_CAVE_UNVERIFIED_CLIENT_V1_OWNERSHIP_REASON",
    ...overrides,
  }) as {
    publish: (endpoint: string) => void;
    report: (error: unknown) => void;
    published: () => boolean;
  };
  return { ...runtime, messages, writes, root, target };
}

test("standalone Windows discovery enforces OWNER RIGHTS access masks", async () => {
  const report = (rights: number) => JSON.stringify({
    self: "self",
    owner: "self",
    protected: true,
    repaired: false,
    removed: [],
    aces: [
      { sid: "self", type: "Allow", rights: 0x001f_01ff },
      { sid: "system", type: "Allow", rights: 0x001f_01ff },
      { sid: "admins", type: "Allow", rights: 0x001f_01ff },
      { sid: "owner-rights", type: "Allow", rights },
    ],
  });
  const process = {
    pid: 4310,
    platform: "win32",
    env: { SystemRoot: "C:\\Windows" },
  };

  const readOnly = await standalonePublisher({
    process,
    execFileSync: () => report(0x0002_0000),
  });
  readOnly.publish("http://127.0.0.1:4310");
  assert.equal(readOnly.published(), true);

  const writable = await standalonePublisher({
    process,
    execFileSync: () => report(0x0004_0000),
  });
  assert.throws(
    () => writable.publish("http://127.0.0.1:4310"),
    /private path, ACL and principal/,
  );
  assert.equal(writable.published(), false);
  assert.deepEqual(writable.writes, []);
});

test("standalone publication reports fixed refusal categories without raw cause leakage", async () => {
  const root = resolve("private-discovery-root");
  const cases: [string, Record<string, unknown>, string?][] = [
    ["root-not-directory", {
      lstatSync: () => ({ isSymbolicLink: () => false, isDirectory: () => false }),
    }],
    ["root-symlink", {
      lstatSync: () => ({ isSymbolicLink: () => true, isDirectory: () => true }),
    }],
    ["root-symlink", { realpathSync: () => "private-symlink-target" }],
    ["root-owner-shared", {
      lstatSync: () => ({ uid: 9999, isSymbolicLink: () => false, isDirectory: () => true }),
    }],
    ["target-owner-shared", {
      lstatSync: (file: string) => ({
        uid: file === root ? 1001 : 9999,
        isSymbolicLink: () => false,
        isDirectory: () => true,
        isFile: () => true,
      }),
    }],
    ["target-not-file", {
      lstatSync: () => ({
        uid: 1001, isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false,
      }),
    }],
    ["endpoint-invalid", {}, "https://private-host:4310/private"],
    ["endpoint-invalid", {}, "private-invalid-url"],
    ["authority-init", { CLIENT_V1_AUTHORITY_MODE: "enforce" }],
    ["authority-init", {
      CLIENT_V1_AUTHORITY_MODE: "enforce",
      CLIENT_V1_AUTHORITY_BOOTSTRAP: { unavailable: true },
      clientV1AuthorityInitializationError: new Error("private init cause"),
    }],
    ["disabled-other", {
      mkdirSync: () => { throw new Error("private mkdir path", { cause: "private secret" }); },
    }],
  ];
  for (const [category, overrides, endpoint] of cases) {
    const runtime = await standalonePublisher(overrides);
    let failed = false;
    try {
      runtime.publish(endpoint ?? "http://127.0.0.1:4310");
    } catch (error) {
      failed = true;
      runtime.report(error);
    }
    assert.equal(failed, true, category);
    assert.equal(runtime.published(), false, category);
    assert.deepEqual(runtime.writes, [], category);
    assert.equal(
      runtime.messages.filter((line) => line.includes("publication refused:")).join("\n"),
      `[cave] client-v1 discovery publication refused: ${category}`,
    );
    assert.doesNotMatch(runtime.messages.join("\n"), /private/i);
    assert.match(runtime.messages.join("\n"), /CLIENT V1 DISCOVERY UNAVAILABLE/);
    assert.match(runtime.messages.join("\n"), /web UI remains available/);
    assert.doesNotMatch(runtime.messages.join("\n"), /DACL/);
  }
});

test("a live owner keeps its record and only a validated destination reaches the banner", async () => {
  for (const [endpoint, expected] of [
    ["http://[::1]:3020", "Paired clients find http://[::1]:3020"],
    ["http://localhost:3020/", "Paired clients find http://localhost:3020"],
    ["http://private@127.0.0.1:3020", "no valid loopback endpoint"],
    ["http://private.example:3020", "no valid loopback endpoint"],
    ["http://127.0.0.1:3020/?private=value", "no valid loopback endpoint"],
  ] as const) {
    const runtime = await standalonePublisher({
      process: { pid: 4310, platform: "darwin", getuid: () => 1001, kill: () => true, env: {} },
      readFileSync: () => JSON.stringify(record({ pid: 3020, endpoint })),
    });
    assert.throws(() => runtime.publish("http://127.0.0.1:4310"), (error) => {
      runtime.report(error);
      return true;
    });
    const banner = runtime.messages.join("\n");
    assert.ok(banner.includes(expected), banner);
    assert.match(banner, /pid 3020/);
    assert.match(banner, /COVEN_CAVE_HOME=.*cave-4310.* COVEN_CAVE_PORT=4310 node --experimental-strip-types server.ts/);
    assert.doesNotMatch(banner, /DACL|waiver|private|Repair the path/);
    assert.equal(runtime.published(), false);
    assert.deepEqual(runtime.writes, []);
  }
});

test("standalone Windows owner observations distinguish unreadable and shared without disarming gates", async () => {
  for (const label of ["root", "target"]) {
    for (const verdict of ["unverified", "shared"]) {
      const root = resolve("private-discovery-root");
      const runtime = await standalonePublisher({
        process: { pid: 4310, platform: "win32", env: {} },
        execFileSync: (_exe: string, _args: string[], options: { env: Record<string, string> }) => {
          const atRoot = options.env.COVEN_CAVE_CLIENT_V1_ACL_PATH === root;
          const selected = atRoot === (label === "root");
          if (selected && verdict === "unverified") {
            throw Object.assign(new Error("private ACL exception", { cause: "private cause" }), {
              stderr: "private ACL stderr", stdout: "private ACL stdout",
            });
          }
          return JSON.stringify({
            self: "self", owner: selected && verdict === "shared" ? "foreign" : "self",
            protected: true, repaired: false, removed: [], aces: [],
          });
        },
      });
      assert.throws(() => runtime.publish("http://127.0.0.1:4310"), (error) => {
        runtime.report(error);
        return true;
      });
      assert.equal(runtime.published(), false);
      assert.deepEqual(runtime.writes, []);
      assert.ok(runtime.messages.includes(
        `[cave] client-v1 discovery publication refused: ${label}-owner-${verdict}`,
      ));
      assert.equal(runtime.messages.join("\n").includes("test-waiver-token"), verdict === "unverified");
      assert.doesNotMatch(runtime.messages.join("\n"), /private|foreign/);
    }
  }
});

test("standalone Windows discovery logs bounded refused ACL state without publishing", async () => {
  for (const label of ["root", "target"]) {
    for (const repaired of [false, true]) {
      let now = 100;
      const root = resolve("private-discovery-root");
      const runtime = await standalonePublisher({
        performance: { now: () => now },
        process: { pid: 4310, platform: "win32", env: {} },
        execFileSync: (_exe: string, _args: string[], options: { env: Record<string, string> }) => {
          now += 5;
          const selected = (options.env.COVEN_CAVE_CLIENT_V1_ACL_PATH === root) === (label === "root");
          return JSON.stringify({
            self: "private-self", owner: "private-self", protected: !selected,
            repaired: selected && repaired, removed: ["private-principal"],
            aces: [{ sid: "private-self", type: "Allow", rights: 0 }],
          });
        },
      });
      assert.throws(() => runtime.publish("http://127.0.0.1:4310"), (error) => {
        runtime.report(error);
        return true;
      });
      assert.equal(runtime.published(), false);
      assert.deepEqual(runtime.writes, []);
      const diagnostics = runtime.messages.filter((message) => message.startsWith("[windows-acl-state] "));
      assert.equal(diagnostics.length, 1);
      const { at, ...state } = JSON.parse(diagnostics[0]!.slice("[windows-acl-state] ".length));
      assert.equal(Number.isFinite(Date.parse(at)), true);
      assert.deepEqual(state, {
        discoveryPath: label, durationMs: 5, repairAttempted: repaired,
        protected: false, ownerMatches: true, aceCount: 1, removedPrincipalCount: 1,
      });
      assert.doesNotMatch(runtime.messages.join("\n"), /private/);
      assert.ok(runtime.messages.includes(
        `[cave] client-v1 discovery publication refused: ${label}-owner-shared`,
      ));
    }
  }
});

test("standalone Windows discovery retries one timed-out ACL probe before publishing", async () => {
  let attempts = 0;
  const runtime = await standalonePublisher({
    process: { pid: 4310, platform: "win32", env: {} },
    execFileSync: () => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error("private timed-out probe"), {
          code: "ETIMEDOUT",
        });
      }
      return JSON.stringify({
        self: "self",
        owner: "self",
        protected: true,
        repaired: false,
        removed: [],
        aces: [],
      });
    },
  });

  runtime.publish("http://127.0.0.1:4310");
  assert.equal(attempts, 3);
  assert.equal(runtime.published(), true);
  assert.deepEqual(runtime.writes, ["open", "write", "rename"]);
});

test("standalone Windows discovery bounds all path probes to one publication budget", async () => {
  let attempts = 0;
  let now = 0;
  const runtime = await standalonePublisher({
    performance: { now: () => now },
    process: { pid: 4310, platform: "win32", env: {} },
    execFileSync: (
      _file: string,
      _args: string[],
      options: { timeout: number },
    ) => {
      attempts += 1;
      now += options.timeout;
      if (attempts === 1) {
        throw Object.assign(new Error("private timed-out probe"), { code: "ETIMEDOUT" });
      }
      return JSON.stringify({
        self: "self",
        owner: "self",
        protected: true,
        repaired: false,
        removed: [],
        aces: [],
      });
    },
  });

  assert.throws(() => runtime.publish("http://127.0.0.1:4310"), (error) => (
    error instanceof Error
    && error.cause instanceof Error
    && (error.cause as NodeJS.ErrnoException).code === "ETIMEDOUT"
  ));
  assert.equal(attempts, 2);
  assert.equal(now, 24_000);
  assert.equal(runtime.published(), false);
  assert.deepEqual(runtime.writes, []);
});

test("standalone Windows discovery attributes repeated timeouts without leaking probe details", async () => {
  let attempts = 0;
  const runtime = await standalonePublisher({
    process: { pid: 4310, platform: "win32", env: {} },
    execFileSync: () => {
      attempts += 1;
      throw Object.assign(new Error("private repeated timeout"), {
        code: "ETIMEDOUT",
        killed: true,
        signal: "SIGTERM",
        cmd: "private command",
        stderr: "acl-probe:start\nacl-probe:read-state\nprivate stderr",
      });
    },
  });

  let failure: Error | undefined;
  try {
    runtime.publish("http://127.0.0.1:4310");
  } catch (error) {
    assert.ok(error instanceof Error);
    failure = error;
  }
  assert.ok(failure);
  assert.ok(failure.cause instanceof Error);
  assert.equal(failure.cause.message, "Windows ACL probe timed out at read-state.");
  assert.equal((failure.cause as NodeJS.ErrnoException).code, "ETIMEDOUT");
  assert.equal("cmd" in failure.cause, false);
  assert.equal("stderr" in failure.cause, false);
  assert.doesNotMatch(failure.cause.stack ?? "", /private/u);
  runtime.report(failure);
  assert.equal(attempts, 2);
  assert.equal(runtime.published(), false);
  assert.deepEqual(runtime.writes, []);
  assert.ok(runtime.messages.includes("[cave] Windows ACL probe timed out at stage: read-state"));
  assert.doesNotMatch(runtime.messages.join("\n"), /private|command|stderr/u);
});

test("standalone Windows discovery never retries non-timeout or malformed probe failures", async () => {
  for (const failure of [
    () => {
      throw Object.assign(new Error("private access failure"), { code: "EACCES" });
    },
    () => "private malformed report",
  ]) {
    let attempts = 0;
    const runtime = await standalonePublisher({
      process: { pid: 4310, platform: "win32", env: {} },
      execFileSync: () => {
        attempts += 1;
        return failure();
      },
    });

    assert.throws(() => runtime.publish("http://127.0.0.1:4310"));
    assert.equal(attempts, 1);
    assert.equal(runtime.published(), false);
  }
});

test("standalone diagnostic reporter never coerces unknown errors and successful publication stays silent", async () => {
  const runtime = await standalonePublisher();
  runtime.publish("http://127.0.0.1:4310");
  assert.equal(runtime.published(), true);
  assert.deepEqual(runtime.writes, ["open", "write", "rename"]);
  assert.equal(runtime.messages.length, 0);
  const hostile = {
    toString() { throw new Error("must not stringify errors"); },
    get message() { throw new Error("must not read message"); },
    get cause() { throw new Error("must not read cause"); },
    category: "root-owner-shared",
  };
  runtime.report(hostile);
  assert.equal(runtime.published(), false);
  assert.ok(runtime.messages.includes("[cave] client-v1 discovery publication refused: disabled-other"));
});
