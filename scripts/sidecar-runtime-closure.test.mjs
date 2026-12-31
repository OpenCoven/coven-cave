import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  assembleSidecarRuntime,
  collectTracedDependencies,
  isInsideAllowedRoots,
  sidecarRuntimeMetrics,
  SIDECAR_DYNAMIC_PACKAGES,
  SIDECAR_FORBIDDEN_ROOTS,
  SIDECAR_NEXT_RUNTIME_FILES,
  SIDECAR_RUNTIME_BUDGET_FILE,
  SIDECAR_RUNTIME_BUDGETS,
  verifySidecarRuntime,
} from "./sidecar-runtime-closure.mjs";
import { publishSidecarArchive, writeSidecarArchiveManifest } from "./sidecar-archive-manifest.mjs";
import { BUNDLED_DEPENDENCY_FLOORS } from "./bundled-dependency-floor.mjs";

// verifySidecarRuntime enforces the #5339 floor, so floored fixture packages
// sit exactly at their patched minimum and everything else stays at 1.0.0.
const FIXTURE_VERSIONS = new Map(BUNDLED_DEPENDENCY_FLOORS.map((floor) => [floor.name, floor.minimum]));

async function write(root, relativePath, contents = "fixture\n") {
  const output = path.join(root, relativePath);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, contents, "utf8");
}

async function packageFixture(root, packageName, extra = {}) {
  const packageRoot = path.join(root, "node_modules", ...packageName.split("/"));
  const version = FIXTURE_VERSIONS.get(packageName) ?? "1.0.0";
  await write(packageRoot, "package.json", `${JSON.stringify({ name: packageName, version })}\n`);
  await write(packageRoot, "index.js", `module.exports = ${JSON.stringify(packageName)};\n`);
  for (const [relativePath, contents] of Object.entries(extra)) await write(packageRoot, relativePath, contents);
}

async function missing(target) {
  try {
    await access(target);
    return false;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
}

async function relativeFiles(root) {
  const files = [];
  const pending = [["", root]];
  while (pending.length > 0) {
    const [relativeDirectory, directory] = pending.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relativePath = path.join(relativeDirectory, entry.name);
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push([relativePath, entryPath]);
      } else if (entry.isFile()) {
        files.push(relativePath);
      }
    }
  }
  return files.sort();
}

const fixture = await mkdtemp(path.join(os.tmpdir(), "coven-sidecar-closure-"));
const projectRoot = path.join(fixture, "project");
const standaloneRoot = path.join(projectRoot, ".next", "standalone");
const dependencyRoot = path.join(fixture, "locked-production", "node_modules");
const destination = path.join(fixture, "output");

try {
  await write(projectRoot, "package.json", '{"name":"fixture","version":"9.8.7"}\n');
  await write(projectRoot, "server.mjs", "export {};\n");
  await write(projectRoot, "vault.yaml", "{}\n");
  await write(projectRoot, ".agents/skills/runtime/SKILL.md", "# Runtime skill\n");
  await write(projectRoot, "marketplace/catalog.json", "{}\n");
  await write(projectRoot, "marketplace/payloads.json", "{}\n");
  await write(projectRoot, "marketplace/exports/mcp/mcp.json", "{}\n");
  await write(projectRoot, "marketplace/marketplace.json", "{}\n");
  await write(projectRoot, "marketplace/plugins/example/plugin.json", "{}\n");
  await write(projectRoot, "public/pdf.worker.min.mjs", "pdf worker\n");
  await write(projectRoot, "public/pdfjs/cmaps.bin", "maps\n");
  await write(projectRoot, "public/pdfjs/jbig2.wasm", "decoder\n");
  await write(projectRoot, "public/pdfjs/openjpeg.wasm", "decoder\n");
  await write(projectRoot, "public/sandbox/react-runtime.js", "runtime\n");
  await write(projectRoot, "public/sandbox/tailwind.js", "tailwind\n");
  await write(projectRoot, "workflows/example.yaml", "id: example\n");
  for (const forbiddenRoot of SIDECAR_FORBIDDEN_ROOTS) {
    await write(projectRoot, `${forbiddenRoot}/must-not-ship.txt`, "development only\n");
  }

  await write(projectRoot, ".next/static/chunk.js", "chunk\n");
  await write(standaloneRoot, ".next/BUILD_ID", "fixture-build\n");
  await write(standaloneRoot, ".next/required-server-files.json", "{}\n");
  await write(standaloneRoot, ".next/server/route.js", "route\n");
  await write(standaloneRoot, ".next/server/route.js.map", "build-only map\n");
  await write(standaloneRoot, "server.js", "require('next');\n");

  for (const packageName of [
    "@next/env",
    "@swc/helpers",
    "@img/sharp-win32-x64",
    "foo",
    "next",
    "node-pty",
    "react",
    "react-dom",
    "sharp",
    "ws",
  ]) {
    await packageFixture(projectRoot, packageName);
    await packageFixture(path.dirname(dependencyRoot), packageName);
  }
  const installedHpkeCore = await realpath(new URL("../node_modules/@hpke/core", import.meta.url));
  const installedHpkeDhkem = await realpath(new URL("../node_modules/@hpke/dhkem-x25519", import.meta.url));
  const installedHpkeCommon = await realpath(path.join(installedHpkeCore, "..", "common"));
  for (const [packageName, source] of [
    ["@hpke/core", installedHpkeCore],
    ["@hpke/dhkem-x25519", installedHpkeDhkem],
    ["@hpke/common", installedHpkeCommon],
  ]) {
    await cp(source, path.join(dependencyRoot, ...packageName.split("/")), {
      dereference: true,
      recursive: true,
    });
  }
  for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
    await write(dependencyRoot, path.join("next", relativePath), "next runtime fixture\n");
  }
  await write(projectRoot, "node_modules/@img/sharp-win32-x64/lib/libvips-42.dll", "native dependency\n");
  await write(dependencyRoot, "@img/sharp-win32-x64/lib/libvips-42.dll", "native dependency\n");
  await write(projectRoot, "node_modules/foo/node_modules/evil/index.js", "must not be copied\n");
  // #6403: files Node never loads from a dynamic package, beside the files it
  // does. The licence and notice files must always survive.
  const swcHelpers = path.join(dependencyRoot, "@swc", "helpers");
  for (const [relativePath, contents] of Object.entries({
    "cjs/_interop_require_default.cjs": "exports._ = (value) => value;\n",
    "esm/_interop_require_default.js": "export function _(value) { return value; }\n",
    "_/_interop_require_default/package.json": '{"main":"../../cjs/_interop_require_default.cjs"}\n',
    "src/_interop_require_default.mjs": "export function _(value) { return value; }\n",
    "scripts/build.js": "build tooling\n",
    "LICENSE": "Apache-2.0\n",
    "NOTICE": "notice\n",
    "README.md": "# helpers\n",
    "CHANGELOG.md": "# changes\n",
  })) {
    await write(swcHelpers, relativePath, contents);
  }
  await write(dependencyRoot, "ws/README.md", "# ws\n");
  await write(dependencyRoot, "ws/LICENSE", "MIT\n");
  await write(dependencyRoot, "ws/lib/readme.js", "module.exports = 'runtime code named like a readme';\n");
  await write(dependencyRoot, "sharp/dist/index.d.mts", "export {};\n");
  await write(dependencyRoot, "sharp/dist/index.d.cts", "export {};\n");
  await write(dependencyRoot, "sharp/dist/index.cjs", "module.exports = {};\n");

  const tracePath = path.join(projectRoot, ".next", "server", "route.js.nft.json");
  const traceEntries = ["foo", "next", "react", "react-dom"].map(
    (packageName) => `../../node_modules/${packageName}/index.js`,
  );
  traceEntries.push("../../src/development-only.ts");
  await write(projectRoot, ".next/server/route.js.nft.json", `${JSON.stringify({ version: 1, files: traceEntries })}\n`);

  const trace = await collectTracedDependencies(projectRoot);
  assert.equal(trace.traceFileCount, 1);
  assert.deepEqual(trace.packageNames, ["foo", "next", "react", "react-dom"]);

  await assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination);
  const metrics = await verifySidecarRuntime(destination);
  // The fixture closure is tiny; this only asserts the verifier measures it
  // against the real budget rather than a stub.
  assert.ok(metrics.fileCount <= SIDECAR_RUNTIME_BUDGETS.fileCount);
  assert.ok(metrics.unpackedBytes < 200 * 1024 * 1024);
  // cave-0ia8h: the file count is no longer pinned to a literal here. It is
  // read from scripts/sidecar-runtime-budget.json, so pinning the value in this
  // file would just recreate one of the six hand-synced copies that motivated
  // the change. What is worth asserting is that the wiring HOLDS: the budget
  // actually comes from that file, and it is a usable positive integer rather
  // than an undefined that would make every `<=` comparison false and leave the
  // gate silently passing.
  const declaredBudget = JSON.parse(await readFile(SIDECAR_RUNTIME_BUDGET_FILE, "utf8"));
  assert.equal(
    SIDECAR_RUNTIME_BUDGETS.fileCount,
    declaredBudget.fileCount,
    "the runtime budget must be the number declared in sidecar-runtime-budget.json",
  );
  assert.ok(
    Number.isSafeInteger(SIDECAR_RUNTIME_BUDGETS.fileCount) && SIDECAR_RUNTIME_BUDGETS.fileCount > 0,
    "a non-integer budget would disable the gate rather than fail it",
  );
  assert.equal(SIDECAR_RUNTIME_BUDGETS.unpackedBytes, 200 * 1024 * 1024 - 1);
  const reviewedHpke = declaredBudget.previousMeasurement.featureDelta;
  assert.ok(reviewedHpke, "budget metadata must declare the reviewed HPKE feature delta");
  const hpkeRoot = path.join(destination, "node_modules", "@hpke");
  const hpkeMetrics = await sidecarRuntimeMetrics(hpkeRoot);
  assert.deepEqual(
    SIDECAR_DYNAMIC_PACKAGES.filter((packageName) => packageName.startsWith("@hpke/")),
    reviewedHpke.packages,
    "the reviewed HPKE package set must remain in the explicit dynamic closure",
  );
  // The reviewed delta predates the documentation prune (#6403), which drops
  // exactly one README from each HPKE package and nothing else.
  const hpkeReadmes = reviewedHpke.packages.map((packageName) =>
    path.join(destination, "node_modules", ...packageName.split("/"), "README.md"),
  );
  for (const readme of hpkeReadmes) {
    assert.ok(await missing(readme), `${path.relative(destination, readme)} must be pruned`);
  }
  assert.equal(
    hpkeMetrics.fileCount,
    reviewedHpke.fileCount - hpkeReadmes.length,
    "the assembled HPKE subtree must match the reviewed feature-only file delta, less its pruned READMEs",
  );
  assert.equal(
    hpkeMetrics.directoryCount + 1,
    reviewedHpke.directoryCount,
    "the assembled HPKE subtree must retain exactly the reviewed directories, including its root",
  );
  assert.ok(
    hpkeMetrics.unpackedBytes <= reviewedHpke.approximateDiskKiB * 1024,
    "the HPKE subtree's logical bytes must remain within its reviewed approximate disk footprint",
  );
  const hpkeFiles = await relativeFiles(hpkeRoot);
  assert.deepEqual(
    hpkeFiles.filter((relativePath) =>
      /(?:^|[\\/])(?:prebuilds|vendor|darwin|linux|win32|windows|macos|freebsd|android|arm64|x64)(?:[\\/]|$)|\.(?:node|dll|dylib|so)(?:\.|$)/i.test(relativePath)
    ),
    [],
    "the pinned pure-JS HPKE closure must not acquire a native or platform subtree",
  );

  assert.equal(JSON.parse(await readFile(path.join(destination, "package.json"), "utf8")).version, "9.8.7");
  assert.equal(await readFile(path.join(destination, "marketplace/catalog.json"), "utf8"), "{}\n");
  assert.equal(await readFile(path.join(destination, "marketplace/plugins/example/plugin.json"), "utf8"), "{}\n");
  assert.equal(await readFile(path.join(destination, "workflows/example.yaml"), "utf8"), "id: example\n");
  assert.equal(await readFile(path.join(destination, "public/sandbox/tailwind.js"), "utf8"), "tailwind\n");
  for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
    assert.equal(
      await readFile(path.join(destination, "node_modules", "next", relativePath), "utf8"),
      "next runtime fixture\n",
    );
  }
  assert.equal(await readFile(path.join(destination, "node_modules/foo/index.js"), "utf8"), 'module.exports = "foo";\n');
  assert.equal(
    await readFile(path.join(destination, "node_modules/@img/sharp-win32-x64/lib/libvips-42.dll"), "utf8"),
    "native dependency\n",
  );
  await write(
    destination,
    "hpke-runtime-probe.mjs",
    [
      'const [core, x25519, common] = await Promise.all([',
      '  import("@hpke/core"),',
      '  import("@hpke/dhkem-x25519"),',
      '  import("@hpke/common"),',
      "]);",
      "const suite = new core.CipherSuite({",
      "  kem: new x25519.DhkemX25519HkdfSha256(),",
      "  kdf: new core.HkdfSha256(),",
      "  aead: new core.Aes256Gcm(),",
      "});",
      "const keyPair = await suite.kem.generateKeyPair();",
      "const publicKey = await suite.kem.serializePublicKey(keyPair.publicKey);",
      'if (publicKey.byteLength !== 32) throw new Error("unexpected X25519 public key length");',
      'if (Object.keys(common).length === 0) throw new Error("@hpke/common exported no runtime API");',
      "console.log(JSON.stringify({ publicKeyBytes: publicKey.byteLength, commonExports: Object.keys(common).length }));",
      "",
    ].join("\n"),
  );
  const hpkeProbe = spawnSync(process.execPath, ["hpke-runtime-probe.mjs"], {
    cwd: destination,
    encoding: "utf8",
  });
  assert.equal(
    hpkeProbe.status,
    0,
    `assembled HPKE runtime must import and initialize: ${hpkeProbe.stderr || hpkeProbe.error}`,
  );
  const hpkeResult = JSON.parse(hpkeProbe.stdout);
  assert.equal(hpkeResult.publicKeyBytes, 32);
  assert.ok(hpkeResult.commonExports > 0);
  const repositoryManifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  for (const [packageName, expectedVersion] of [
    ["@hpke/core", repositoryManifest.dependencies["@hpke/core"]],
    ["@hpke/dhkem-x25519", repositoryManifest.dependencies["@hpke/dhkem-x25519"]],
    ["@hpke/common", repositoryManifest.pnpm.overrides["@hpke/common"]],
  ]) {
    const packagedManifest = JSON.parse(
      await readFile(path.join(destination, "node_modules", ...packageName.split("/"), "package.json"), "utf8"),
    );
    assert.equal(packagedManifest.version, expectedVersion, `${packageName} must retain its pinned runtime version`);
    for (const platformField of ["os", "cpu", "libc", "gypfile", "bin", "optionalDependencies"]) {
      assert.equal(
        packagedManifest[platformField],
        undefined,
        `${packageName} must remain free of ${platformField} platform or native metadata`,
      );
    }
  }
  assert.ok(await missing(path.join(destination, "node_modules/foo/node_modules/evil/index.js")));
  assert.ok(await missing(path.join(destination, ".next/server/route.js.map")));
  const packagedSwcHelpers = path.join(destination, "node_modules", "@swc", "helpers");
  for (const kept of [
    "package.json",
    "cjs/_interop_require_default.cjs",
    "esm/_interop_require_default.js",
    "LICENSE",
    "NOTICE",
  ]) {
    assert.ok(!(await missing(path.join(packagedSwcHelpers, kept))), `@swc/helpers/${kept} must ship`);
  }
  for (const pruned of ["_", "src", "scripts", "README.md", "CHANGELOG.md"]) {
    assert.ok(await missing(path.join(packagedSwcHelpers, pruned)), `@swc/helpers/${pruned} must not ship`);
  }
  assert.ok(await missing(path.join(destination, "node_modules/ws/README.md")), "package READMEs must not ship");
  assert.ok(!(await missing(path.join(destination, "node_modules/ws/LICENSE"))), "package licences must ship");
  assert.ok(
    !(await missing(path.join(destination, "node_modules/ws/lib/readme.js"))),
    "runtime code is not mistaken for documentation",
  );
  for (const declaration of ["index.d.mts", "index.d.cts"]) {
    assert.ok(await missing(path.join(destination, "node_modules/sharp/dist", declaration)), `${declaration} must not ship`);
  }
  assert.ok(!(await missing(path.join(destination, "node_modules/sharp/dist/index.cjs"))));
  for (const forbiddenRoot of SIDECAR_FORBIDDEN_ROOTS) {
    assert.ok(await missing(path.join(destination, forbiddenRoot)), `${forbiddenRoot} must be excluded`);
  }

  const missingRuntimePath = SIDECAR_NEXT_RUNTIME_FILES[0];
  await rm(path.join(dependencyRoot, "next", missingRuntimePath));
  await assert.rejects(
    assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
    new RegExp(`required Next sidecar runtime file is missing: ${missingRuntimePath.replace(/[.*+?^${}()|[\\]\\]/g, "\\\\$&")}`),
    "assembly must fail clearly when a required Next runtime file is absent",
  );
  await write(dependencyRoot, path.join("next", missingRuntimePath), "next runtime fixture\n");

  const directoryRuntimePath = SIDECAR_NEXT_RUNTIME_FILES[1];
  await rm(path.join(dependencyRoot, "next", directoryRuntimePath));
  await mkdir(path.join(dependencyRoot, "next", directoryRuntimePath), { recursive: true });
  await assert.rejects(
    assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
    /required Next sidecar runtime file is not a regular file/,
    "assembly must reject a directory where a required Next runtime file belongs",
  );
  await rm(path.join(dependencyRoot, "next", directoryRuntimePath), { recursive: true });
  await write(dependencyRoot, path.join("next", directoryRuntimePath), "next runtime fixture\n");
  await assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination);

  const verifiedDirectoryPath = SIDECAR_NEXT_RUNTIME_FILES[2];
  const verifiedDirectory = path.join(destination, "node_modules", "next", verifiedDirectoryPath);
  await rm(verifiedDirectory);
  await mkdir(verifiedDirectory, { recursive: true });
  await assert.rejects(
    verifySidecarRuntime(destination),
    /required sidecar runtime file is not a regular file: node_modules[\\/]next[\\/]dist[\\/]compiled[\\/]webpack[\\/]bundle5\.js/,
    "final runtime verification must reject a non-file required entry",
  );
  await rm(verifiedDirectory, { recursive: true });
  await write(destination, path.join("node_modules", "next", verifiedDirectoryPath), "next runtime fixture\n");

  // cave-9hc: the pdf.js worker is `.gitignore`d and generated, so a bundle
  // built from a checkout that never staged it looks complete. It is not: the
  // research paper viewer's `getDocument()` then rejects during worker setup,
  // and the only thing the reader sees is "Couldn't render this paper".
  const pdfWorkerPath = path.join(destination, "public", "pdf.worker.min.mjs");
  await rm(pdfWorkerPath);
  await assert.rejects(
    verifySidecarRuntime(destination),
    /required sidecar runtime file is missing: public[\\/]pdf\.worker\.min\.mjs/,
    "a bundle without the pdf.js worker must not verify",
  );
  await write(destination, "public/pdf.worker.min.mjs", "pdf worker\n");

  // #5339: a bundle carrying the pre-patch Next 16.3.1 must not verify. This
  // is the same call sidecar-bundle.sh makes before Tauri packages a release.
  assert.deepEqual(
    (await verifySidecarRuntime(destination)).bundledVersions,
    Object.fromEntries(FIXTURE_VERSIONS),
    "the verifier must report the bundled versions it checked against the floor",
  );
  const bundledNextManifest = path.join(destination, "node_modules", "next", "package.json");
  const patchedNextManifest = await readFile(bundledNextManifest, "utf8");
  await writeFile(bundledNextManifest, `${JSON.stringify({ name: "next", version: "16.3.1" })}\n`, "utf8");
  await assert.rejects(
    verifySidecarRuntime(destination),
    /bundled next 16\.3\.1 is below the patched minimum 16\.4\.1/,
    "a release bundle with pre-patch Next must fail verification",
  );
  await writeFile(bundledNextManifest, patchedNextManifest, "utf8");
  await verifySidecarRuntime(destination);

  const optionalPackage = "@next/swc-linux-x64-gnu";
  await packageFixture(projectRoot, optionalPackage);
  await writeFile(
    tracePath,
    `${JSON.stringify({
      version: 1,
      files: [...traceEntries, `../../node_modules/${optionalPackage}/index.js`],
    })}\n`,
    "utf8",
  );
  await assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination);
  assert.ok(
    await missing(path.join(destination, "node_modules", ...optionalPackage.split("/"))),
    "a traced platform-optional package absent from this target's locked install may be skipped",
  );

  await writeFile(tracePath, `${JSON.stringify({ version: 1, files: traceEntries })}\n`, "utf8");
  for (const requiredPackage of ["sharp", "node-pty", "ws"]) {
    const requiredRoot = path.join(dependencyRoot, requiredPackage);
    await rm(requiredRoot, { recursive: true, force: true });
    await assert.rejects(
      assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
      new RegExp(`required dynamic sidecar package is missing: ${requiredPackage}`),
      `missing required dynamic package ${requiredPackage} must fail closed`,
    );
    await packageFixture(path.dirname(dependencyRoot), requiredPackage);
  }

  const externalPackageRoot = path.join(fixture, "outside-allowed-roots", "sharp");
  await write(externalPackageRoot, "package.json", '{"name":"sharp","version":"1.0.0"}\n');
  await write(externalPackageRoot, "index.js", "module.exports = 'outside';\n");
  await rm(path.join(dependencyRoot, "sharp"), { recursive: true, force: true });
  try {
    await symlink(
      externalPackageRoot,
      path.join(dependencyRoot, "sharp"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
      /sidecar dependency link escapes its allowed roots/,
      "dependency links must not escape the locked production root",
    );
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
    console.warn(`sidecar-runtime-closure.test: symlink confinement skipped (${error.code})`);
  } finally {
    await rm(path.join(dependencyRoot, "sharp"), { recursive: true, force: true });
    await packageFixture(path.dirname(dependencyRoot), "sharp");
  }

  // The explicit Next runtime files are nested below a package root, so the
  // package directory itself must also be confined rather than only its final
  // file entry.
  const externalNextRoot = path.join(projectRoot, "outside-allowed-roots", "next");
  for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
    await write(externalNextRoot, relativePath, "outside runtime\n");
  }
  await packageFixture(standaloneRoot, "next");
  await rm(path.join(dependencyRoot, "next"), { recursive: true, force: true });
  try {
    await symlink(
      externalNextRoot,
      path.join(dependencyRoot, "next"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
      /sidecar dependency link escapes its allowed roots/,
      "Next runtime files must not follow a package-root link outside the locked production root",
    );
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
    console.warn(`sidecar-runtime-closure.test: Next package-link confinement skipped (${error.code})`);
  } finally {
    await rm(path.join(dependencyRoot, "next"), { recursive: true, force: true });
    await packageFixture(path.dirname(dependencyRoot), "next");
    for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
      await write(dependencyRoot, path.join("next", relativePath), "next runtime fixture\n");
    }
  }

  // A package-root link that stays inside node_modules must still point to the
  // actual Next package; otherwise the explicit paths could import an
  // unrelated dependency tree that happens to contain matching filenames.
  const unrelatedNextRoot = path.join(projectRoot, "node_modules", "unrelated-next");
  await packageFixture(projectRoot, "unrelated-next");
  for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
    await write(unrelatedNextRoot, relativePath, "unrelated runtime\n");
  }
  await rm(path.join(dependencyRoot, "next"), { recursive: true, force: true });
  try {
    await symlink(
      unrelatedNextRoot,
      path.join(dependencyRoot, "next"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
      /sidecar Next package root is not the Next package/,
      "an allowed-root link must still resolve to the actual Next package",
    );
  } catch (error) {
    if (!(["EPERM", "EACCES", "ENOSYS"].includes(error.code))) throw error;
    console.warn(`sidecar-runtime-closure.test: internal Next package-link confinement skipped (${error.code})`);
  } finally {
    await rm(path.join(dependencyRoot, "next"), { recursive: true, force: true });
    await packageFixture(path.dirname(dependencyRoot), "next");
    for (const relativePath of SIDECAR_NEXT_RUNTIME_FILES) {
      await write(dependencyRoot, path.join("next", relativePath), "next runtime fixture\n");
    }
  }

  const externalNextFile = path.join(projectRoot, "node_modules", "unrelated-runtime.js");
  await writeFile(externalNextFile, "outside runtime\n", "utf8");
  const linkedRuntimePath = path.join(dependencyRoot, "next", SIDECAR_NEXT_RUNTIME_FILES[0]);
  await rm(linkedRuntimePath);
  try {
    await symlink(
      externalNextFile,
      linkedRuntimePath,
      process.platform === "win32" ? "file" : undefined,
    );
    await assert.rejects(
      assembleSidecarRuntime(projectRoot, standaloneRoot, dependencyRoot, destination),
      /sidecar dependency link escapes its allowed roots/,
      "Next runtime files must not follow a link into an unrelated dependency tree",
    );
  } catch (error) {
    if (!(["EPERM", "EACCES", "ENOSYS"].includes(error.code))) throw error;
    console.warn(`sidecar-runtime-closure.test: Next file-link confinement skipped (${error.code})`);
  } finally {
    await rm(linkedRuntimePath, { force: true });
    await write(dependencyRoot, linkedRuntimePath.slice(dependencyRoot.length + 1), "next runtime fixture\n");
  }

  const publishedArchive = path.join(fixture, "published", "server.tar.zst");
  const publishedManifest = path.join(fixture, "published", "manifest.json");
  const interruptedArchive = path.join(fixture, "published", ".server.tar.zst.interrupted.tmp");
  await mkdir(path.dirname(publishedArchive), { recursive: true });
  await writeFile(interruptedArchive, "candidate archive\n");
  await assert.rejects(
    publishSidecarArchive(
      path.join(fixture, "missing-runtime"),
      interruptedArchive,
      publishedArchive,
      publishedManifest,
    ),
    /ENOENT/,
    "failed verification must interrupt publication",
  );
  assert.ok(await missing(publishedArchive), "failed first publication must not leave a public archive");
  assert.ok(await missing(publishedManifest), "failed first publication must not leave a public manifest");
  assert.ok(await missing(interruptedArchive), "failed publication must remove its staged archive");

  const verifiedArchive = path.join(fixture, "published", ".server.tar.zst.verified.tmp");
  await writeFile(verifiedArchive, "verified candidate archive\n");
  const published = await publishSidecarArchive(
    path.join(projectRoot, "public"),
    verifiedArchive,
    publishedArchive,
    publishedManifest,
  );
  const publishedArchiveBytes = await readFile(publishedArchive);
  const publishedManifestBytes = await readFile(publishedManifest);
  assert.equal(createHash("sha256").update(publishedArchiveBytes).digest("hex"), published.archiveSha256);
  assert.deepEqual(JSON.parse(await readFile(publishedManifest, "utf8")), published);
  assert.ok(await missing(verifiedArchive), "successful publication must consume its staged archive");
  assert.ok(await missing(`${publishedArchive}.previous`), "successful publication must remove its archive backup");
  assert.ok(await missing(`${publishedManifest}.previous`), "successful publication must remove its manifest backup");

  await write(projectRoot, "public/sandbox/tailwind.js", "changed runtime\n");
  const candidateArchive = path.join(fixture, "published", ".server.tar.zst.candidate.tmp");
  const candidateManifest = path.join(fixture, "published", ".manifest.json.candidate.tmp");
  await writeSidecarArchiveManifest(path.join(projectRoot, "public"), candidateArchive, candidateManifest);
  const candidateArchiveBytes = await readFile(candidateArchive);
  const candidateManifestBytes = await readFile(candidateManifest);
  assert.notDeepEqual(candidateArchiveBytes, publishedArchiveBytes, "rollback candidate must differ from the prior archive");

  const failedManifestArchive = path.join(fixture, "published", ".server.tar.zst.failed-manifest.tmp");
  const failedManifestTemp = path.join(fixture, "published", ".manifest.json.failed-manifest.tmp");
  const failedManifestSentinel = path.join(publishedManifest, "unrelated.txt");
  await assert.rejects(
    publishSidecarArchive(
      path.join(projectRoot, "public"),
      failedManifestArchive,
      publishedArchive,
      publishedManifest,
      failedManifestTemp,
      {
        beforeManifestPublish: async () => {
          await rm(publishedManifest, { force: true });
          await mkdir(publishedManifest);
          await writeFile(failedManifestSentinel, "must survive rollback\n");
        },
      },
    ),
    /EISDIR|EPERM|ENOTDIR|EACCES/,
    "final manifest publication failure must reject",
  );
  assert.deepEqual(
    await readFile(publishedArchive),
    publishedArchiveBytes,
    "final failure must restore the prior archive before manifest recovery is pending",
  );
  assert.equal(await readFile(failedManifestSentinel, "utf8"), "must survive rollback\n");
  assert.ok(await missing(failedManifestArchive), "final failure must remove its staged archive");
  assert.ok(await missing(failedManifestTemp), "final failure must remove its staged manifest");
  assert.ok(await missing(`${publishedArchive}.previous`), "final failure must consume its restored archive backup");
  assert.equal(await missing(`${publishedManifest}.previous`), false, "final failure must retain its manifest backup");

  await rm(publishedManifest, { recursive: true });
  const rollbackArchive = path.join(fixture, "published", ".server.tar.zst.rollback.tmp");
  await assert.rejects(
    publishSidecarArchive(
      path.join(fixture, "missing-runtime"),
      rollbackArchive,
      publishedArchive,
      publishedManifest,
    ),
    /ENOENT/,
    "the next publication must recover the preserved prior pair",
  );
  assert.deepEqual(await readFile(publishedArchive), publishedArchiveBytes, "recovery must restore the prior public archive");
  assert.deepEqual(await readFile(publishedManifest), publishedManifestBytes, "recovery must restore the prior manifest");
  assert.ok(await missing(rollbackArchive), "recovery failure must remove its staged archive");
  assert.ok(await missing(`${publishedArchive}.previous`), "recovery must consume the prior archive backup");
  assert.ok(await missing(`${publishedManifest}.previous`), "recovery must consume the prior manifest backup");

  const previousArchive = `${publishedArchive}.previous`;
  const previousManifest = `${publishedManifest}.previous`;
  await rename(publishedArchive, previousArchive);
  await writeFile(publishedArchive, candidateArchiveBytes);
  await writeFile(previousManifest, publishedManifestBytes);
  await rm(candidateArchive);
  await rm(candidateManifest);

  const interruptedRollbackArchive = path.join(fixture, "published", ".server.tar.zst.interrupted-rollback.tmp");
  await assert.rejects(
    publishSidecarArchive(
      path.join(fixture, "missing-runtime"),
      interruptedRollbackArchive,
      publishedArchive,
      publishedManifest,
    ),
    /ENOENT/,
    "recovery must preserve the original publication when the next build fails",
  );
  assert.deepEqual(
    await readFile(publishedArchive),
    publishedArchiveBytes,
    "recovery must restore the prior public archive",
  );
  assert.deepEqual(await readFile(publishedManifest), publishedManifestBytes, "recovery must restore the prior manifest");
  assert.ok(await missing(interruptedRollbackArchive), "failed publication must remove its staged archive");
  assert.ok(await missing(previousArchive), "recovery must consume the prior archive backup");
  assert.ok(await missing(previousManifest), "recovery must consume the prior manifest backup");

  await writeFile(previousManifest, publishedManifestBytes);
  await writeFile(publishedManifest, candidateManifestBytes);
  const partialRestoreArchive = path.join(fixture, "published", ".server.tar.zst.partial-restore.tmp");
  await assert.rejects(
    publishSidecarArchive(
      path.join(fixture, "missing-runtime"),
      partialRestoreArchive,
      publishedArchive,
      publishedManifest,
    ),
    /ENOENT/,
    "recovery must resume after restoring an archive before its manifest",
  );
  assert.deepEqual(await readFile(publishedArchive), publishedArchiveBytes, "partial recovery must retain the restored archive");
  assert.deepEqual(await readFile(publishedManifest), publishedManifestBytes, "partial recovery must restore its manifest");
  assert.ok(await missing(previousManifest), "partial recovery must consume the prior manifest backup");

  const noPriorArchive = path.join(fixture, "no-prior", "server.tar.zst");
  const noPriorManifest = path.join(fixture, "no-prior", "manifest.json");
  const noPriorTemporaryArchive = path.join(fixture, "no-prior", ".server.tar.zst.tmp");
  const noPriorTemporaryManifest = path.join(fixture, "no-prior", ".manifest.json.tmp");
  await mkdir(path.dirname(noPriorArchive), { recursive: true });
  await writeFile(`${noPriorArchive}.publish.lock`, "999999999\n");
  await assert.rejects(
    publishSidecarArchive(
      path.join(projectRoot, "public"),
      noPriorTemporaryArchive,
      noPriorArchive,
      noPriorManifest,
      noPriorTemporaryManifest,
      {
        beforeManifestPublish: async () => {
          await mkdir(noPriorManifest, { recursive: true });
          await writeFile(path.join(noPriorManifest, "unrelated.txt"), "must survive first publish failure\n");
        },
      },
    ),
    /EISDIR|EPERM|ENOTDIR|EACCES/,
    "a no-prior publication failure must reject",
  );
  assert.ok(await missing(noPriorArchive), "a no-prior failure must not leave a public archive");
  assert.ok(await missing(noPriorTemporaryArchive), "a no-prior failure must remove its staged archive");
  assert.ok(await missing(noPriorTemporaryManifest), "a no-prior failure must remove its staged manifest");
  assert.equal(
    await readFile(path.join(noPriorManifest, "unrelated.txt"), "utf8"),
    "must survive first publish failure\n",
  );
  assert.ok(await missing(`${noPriorArchive}.publish.lock`), "a stale publication lock must be reclaimed");

  const malformedLockArchive = path.join(fixture, "malformed-lock", "server.tar.zst");
  const malformedLockManifest = path.join(fixture, "malformed-lock", "manifest.json");
  const malformedLockTemporaryArchive = path.join(fixture, "malformed-lock", ".server.tar.zst.tmp");
  const malformedLockPath = `${malformedLockArchive}.publish.lock`;
  await mkdir(path.dirname(malformedLockArchive), { recursive: true });
  await writeFile(malformedLockPath, "");
  await utimes(malformedLockPath, 1, 1);
  await assert.rejects(
    publishSidecarArchive(
      path.join(fixture, "missing-runtime"),
      malformedLockTemporaryArchive,
      malformedLockArchive,
      malformedLockManifest,
    ),
    /ENOENT/,
    "a malformed stale publication lock must not block recovery",
  );
  assert.ok(await missing(malformedLockPath), "a malformed stale publication lock must be reclaimed");

  const orphanArchive = path.join(fixture, "orphan", "server.tar.zst");
  const orphanManifest = path.join(fixture, "orphan", "manifest.json");
  const orphanTemporaryArchive = path.join(fixture, "orphan", ".server.tar.zst.tmp");
  const orphanTemporaryManifest = path.join(fixture, "orphan", ".manifest.json.tmp");
  await mkdir(path.dirname(orphanArchive), { recursive: true });
  await writeFile(orphanManifest, "stale manifest\n");
  await assert.rejects(
    publishSidecarArchive(
      path.join(projectRoot, "public"),
      orphanTemporaryArchive,
      orphanArchive,
      orphanManifest,
      orphanTemporaryManifest,
      {
        beforeManifestPublish: async () => {
          const error = new Error("EPERM: injected final manifest rename failure");
          error.code = "EPERM";
          throw error;
        },
      },
    ),
    /EPERM/,
    "an orphaned manifest publication failure must reject",
  );
  assert.ok(await missing(orphanArchive), "an orphaned manifest must not retain the candidate archive");
  assert.equal(await readFile(orphanManifest, "utf8"), "stale manifest\n");
  assert.ok(await missing(`${orphanManifest}.previous`), "orphan recovery must remove its private manifest copy");
  assert.ok(await missing(orphanTemporaryArchive), "orphan recovery must remove its staged archive");
  assert.ok(await missing(orphanTemporaryManifest), "orphan recovery must remove its staged manifest");

  await writeFile(tracePath, `${JSON.stringify({ version: 1, files: ["../../../outside.txt"] })}\n`, "utf8");
  await assert.rejects(
    collectTracedDependencies(projectRoot),
    /Next trace escapes the project root/,
    "trace input must not copy arbitrary files from outside the project",
  );
} finally {
  await rm(fixture, { recursive: true, force: true });
}

console.log("sidecar-runtime-closure.test.mjs: ok");

// ── Allowed-root containment survives path aliases (cave-24dps) ─────────────
// The roots are built with path.resolve, which normalizes but does not resolve
// symlinks; a candidate that has been through realpath is fully canonical.
// Comparing one spelling against the other rejected links that were plainly
// inside an allowed root. On macOS this is the default state of every temp dir
// (/var -> /private/var), which made the api suite unrunnable there. Built here
// with an explicit symlink so it pins the behaviour on any platform.
{
  const aliasFixture = await mkdtemp(path.join(os.tmpdir(), "coven-sidecar-alias-"));
  try {
    const realRoot = path.join(aliasFixture, "real-root");
    const inside = path.join(realRoot, "pkg");
    const outside = path.join(aliasFixture, "outside");
    await mkdir(inside, { recursive: true });
    await mkdir(outside, { recursive: true });
    const aliasRoot = path.join(aliasFixture, "alias-root");
    let linked = true;
    try {
      await symlink(realRoot, aliasRoot, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
      linked = false;
      console.warn(`sidecar-runtime-closure.test: alias containment skipped (${error.code})`);
    }
    if (linked) {
      // The root is spelled through the symlink; the candidate is canonical.
      assert.equal(
        await isInsideAllowedRoots([aliasRoot], inside),
        true,
        "a canonical candidate is inside a root spelled through a symlink",
      );
      // The guard still refuses what is genuinely outside, under either spelling.
      assert.equal(
        await isInsideAllowedRoots([aliasRoot], outside),
        false,
        "canonicalizing roots must not admit paths outside them",
      );
    }
    // A root that cannot be resolved contains nothing, and does not throw.
    assert.equal(
      await isInsideAllowedRoots([path.join(aliasFixture, "missing")], inside),
      false,
      "an unresolvable root contains nothing",
    );
  } finally {
    await rm(aliasFixture, { recursive: true, force: true });
  }
}

// The Windows extractor refuses an archive missing any REQUIRED_RUNTIME_PATHS
// entry. Each one must be a file the JS verifier also requires, or the bundler
// can prune a path the packaged app then demands at launch. #6575 pruned
// `@swc/helpers/_` while the extractor still required it, and only the
// Windows built-archive cargo test caught it.
{
  const extractorSource = await readFile(new URL("../src-tauri/src/sidecar_archive.rs", import.meta.url), "utf8");
  const extractorList = extractorSource.match(/const REQUIRED_RUNTIME_PATHS: \[&str; (\d+)\] = \[([\s\S]*?)\];/);
  assert.ok(extractorList, "src-tauri/src/sidecar_archive.rs must declare REQUIRED_RUNTIME_PATHS");
  const extractorRequired = [...extractorList[2].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.equal(extractorRequired.length, Number(extractorList[1]));

  const closureSource = await readFile(new URL("./sidecar-runtime-closure.mjs", import.meta.url), "utf8");
  const verifierList = closureSource.match(/export async function verifySidecarRuntime\(root\) \{[\s\S]*?const required = \[([\s\S]*?)\];/);
  assert.ok(verifierList, "verifySidecarRuntime must keep its literal required list");
  const verifierRequired = new Set([...verifierList[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]));

  for (const relativePath of extractorRequired) {
    assert.ok(
      verifierRequired.has(relativePath),
      `the Windows extractor requires ${relativePath}, so verifySidecarRuntime must require it as a regular file too`,
    );
  }
}
