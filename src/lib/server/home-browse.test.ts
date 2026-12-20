import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DRIVES_LOCATION,
  createSubdirInBrowsableDir,
  createSubdirWithinRoot,
  homeRoot,
  listDrivePlaces,
  listKnownFolders,
  listPlaceGroups,
  isHiddenDirName,
  listSubdirs,
  listSystemRoots,
  resolveBrowsableDir,
  resolveWithinRoot,
  sanitizeRelSegments,
  warmWindowsBrowseProbesAsync,
} from "./home-browse.ts";

const ROOT = path.resolve("/home/alice");
const TEST_ARTIFACTS_ROOT = path.join(process.cwd(), ".test-artifacts");

const source = fs.readFileSync(new URL("./home-browse.ts", import.meta.url), "utf8");
assert.match(
  source,
  /path\.join\(\/\* turbopackIgnore: true \*\/ parent, name\)/,
  "dynamic user-home creation paths must not trace the entire checkout into the standalone bundle",
);
// CodeQL js/path-injection: the walk's anchor must be the allowlist's own
// element (server-derived), with the request-derived root used only in an
// equality check. PR #3728 alerts 88/135 regressed exactly this.
assert.match(
  source,
  /for \(const root of listSystemRoots\(\)\) \{\s*if \(fold\(root\) === fold\(wanted\)\) return root;/,
  "absolute walks must anchor on the listSystemRoots() allowlist element, never request-derived text",
);
assert.match(
  source,
  /process\.platform === "win32" \? value\.toUpperCase\(\) : value/,
  "drive-letter matching folds case on win32 (a lowercase USERPROFILE drive must not 403 navigation)",
);
assert.doesNotMatch(
  source,
  /resolveWithinRoot\(path\.parse\(/,
  "never anchor the trusted walk on a root parsed straight out of the request",
);

function withScratchDir(run: (base: string) => void) {
  fs.mkdirSync(TEST_ARTIFACTS_ROOT, { recursive: true });
  const base = fs.mkdtempSync(path.join(TEST_ARTIFACTS_ROOT, "home-browse-"));
  try {
    run(base);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

// ── Pure segment sanitizer (no fs) ──────────────────────────────────────────
test("empty/absent request yields no segments (the root itself)", () => {
  assert.deepEqual(sanitizeRelSegments(ROOT, null), []);
  assert.deepEqual(sanitizeRelSegments(ROOT, ""), []);
  assert.deepEqual(sanitizeRelSegments(ROOT, "   "), []);
});

test("a relative subpath yields its clean segments", () => {
  assert.deepEqual(sanitizeRelSegments(ROOT, "code/my-app"), ["code", "my-app"]);
  assert.deepEqual(sanitizeRelSegments(ROOT, "code/./sub"), ["code", "sub"]);
});

test("an absolute path inside the root is accepted", () => {
  assert.deepEqual(sanitizeRelSegments(ROOT, path.join(ROOT, "code")), ["code"]);
});

test("escaping the root is rejected", () => {
  assert.equal(sanitizeRelSegments(ROOT, "../bob"), null);
  assert.equal(sanitizeRelSegments(ROOT, "code/../../etc"), null);
  assert.equal(sanitizeRelSegments(ROOT, "/etc/passwd"), null);
  assert.equal(sanitizeRelSegments(ROOT, "/home/bob"), null);
});

// ── resolveWithinRoot walks real directory entries ──────────────────────────
test("resolveWithinRoot only descends into directories that actually exist", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "code", "my-app"), { recursive: true });
    fs.writeFileSync(path.join(base, "code", "notes.txt"), "x");

    assert.equal(resolveWithinRoot(base, ""), path.resolve(base));
    assert.equal(resolveWithinRoot(base, "code/my-app"), path.join(base, "code", "my-app"));
    // A non-existent directory → null (nothing to descend into).
    assert.equal(resolveWithinRoot(base, "code/ghost"), null);
    // A file (not a directory) → null.
    assert.equal(resolveWithinRoot(base, "code/notes.txt"), null);
    // Escapes are rejected before any walk.
    assert.equal(resolveWithinRoot(base, "../.."), null);

    // The returned path is rooted at `base` (built from fs entry names).
    const out = resolveWithinRoot(base, "code");
    assert.ok(out && out.startsWith(path.resolve(base) + path.sep));
  });
});

test("redirected directory links can be browsed and dangling links stay hidden", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "source-folder", "project"), { recursive: true });
    fs.symlinkSync(path.join(base, "source-folder"), path.join(base, "Documents"), process.platform === "win32" ? "junction" : "dir");
    fs.symlinkSync(path.join(base, "gone"), path.join(base, "Old Documents"), process.platform === "win32" ? "junction" : "dir");

    assert.equal(resolveWithinRoot(base, "Documents/project"), path.join(base, "Documents", "project"));
    assert.equal(resolveWithinRoot(base, "Old Documents"), null);
    assert.deepEqual(
      listSubdirs(base).entries.map((entry) => entry.name),
      ["Documents", "source-folder"],
    );
  });
});

test("createSubdirWithinRoot creates one trimmed child directory beneath an existing parent", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "projects"));

    const result = createSubdirWithinRoot(base, "projects", "  new-app  ");

    assert.deepEqual(result, { ok: true, path: path.join(base, "projects", "new-app") });
    assert.equal(fs.statSync(path.join(base, "projects", "new-app")).isDirectory(), true);
  });
});

test("createSubdirWithinRoot rejects empty, whitespace, dot, and dot-dot names", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "projects"));

    for (const name of ["", "   ", ".", ".."]) {
      assert.deepEqual(createSubdirWithinRoot(base, "projects", name), {
        ok: false,
        reason: "invalid-name",
      });
    }
  });
});

test("createSubdirWithinRoot rejects names with either path separator", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "projects"));

    assert.deepEqual(createSubdirWithinRoot(base, "projects", "nested/child"), {
      ok: false,
      reason: "invalid-name",
    });
    assert.deepEqual(createSubdirWithinRoot(base, "projects", "nested\\child"), {
      ok: false,
      reason: "invalid-name",
    });
  });
});

test("createSubdirWithinRoot rejects an existing child", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "projects", "existing"), { recursive: true });

    assert.deepEqual(createSubdirWithinRoot(base, "projects", "existing"), {
      ok: false,
      reason: "exists",
    });
  });
});

test("createSubdirWithinRoot rejects parents outside or missing beneath the root", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "projects"));

    assert.deepEqual(createSubdirWithinRoot(base, "../elsewhere", "child"), {
      ok: false,
      reason: "invalid-parent",
    });
    assert.deepEqual(createSubdirWithinRoot(base, "missing", "child"), {
      ok: false,
      reason: "invalid-parent",
    });
  });
});

// ── Browsing above $HOME (volume roots / drives) ────────────────────────────
test("resolveBrowsableDir defaults to $HOME and keeps relative requests home-anchored", () => {
  assert.equal(resolveBrowsableDir(null), homeRoot());
  assert.equal(resolveBrowsableDir("   "), homeRoot());
  // Relative escapes above $HOME are still rejected — going higher requires
  // naming an absolute path, which then walks from its own volume root.
  assert.equal(resolveBrowsableDir("../../.."), null);
});

test("resolveBrowsableDir walks absolute paths from their own volume root", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "repos", "app"), { recursive: true });

    assert.equal(resolveBrowsableDir(path.join(base, "repos", "app")), path.join(base, "repos", "app"));
    // The volume root itself is browsable (the picker just disables selecting it).
    const root = path.parse(homeRoot()).root;
    assert.equal(resolveBrowsableDir(root), root);
    // Nonexistent absolute paths still resolve to null.
    assert.equal(resolveBrowsableDir(path.join(base, "repos", "ghost")), null);
  });
});

test("listSystemRoots lists this machine's volume roots", () => {
  const roots = listSystemRoots();
  assert.ok(roots.length >= 1, "at least one volume root exists");
  for (const root of roots) {
    assert.equal(path.parse(root).root, root, `${root} is a bare volume root`);
  }
  if (process.platform !== "win32") assert.deepEqual(roots, ["/"]);
});

test("the drives pseudo-location is never a browsable or creatable real path", () => {
  assert.equal(DRIVES_LOCATION, "::drives");
  assert.equal(resolveBrowsableDir(DRIVES_LOCATION), null);
  assert.deepEqual(createSubdirInBrowsableDir(DRIVES_LOCATION, "child"), {
    ok: false,
    reason: "invalid-parent",
  });
});

test("createSubdirInBrowsableDir creates beneath absolute parents via their volume root", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, "repos"));

    assert.deepEqual(createSubdirInBrowsableDir(path.join(base, "repos"), "new-app"), {
      ok: true,
      path: path.join(base, "repos", "new-app"),
    });
    assert.deepEqual(createSubdirInBrowsableDir(path.join(base, "ghost"), "child"), {
      ok: false,
      reason: "invalid-parent",
    });
  });
});

// ── Sidebar places (Quick access / This PC) ─────────────────────────────────
test("known folders resolve to real directories and never repeat a path", () => {
  const places = listKnownFolders();
  const seen = new Set<string>();
  for (const place of places) {
    assert.equal(place.kind, "known");
    assert.equal(path.isAbsolute(place.path), true, `${place.path} is absolute`);
    assert.equal(fs.statSync(place.path).isDirectory(), true, `${place.path} exists`);
    assert.equal(seen.has(place.path), false, `${place.path} appears once`);
    seen.add(place.path);
  }
});

test("drive places cover every volume root and stay navigable", () => {
  const roots = listSystemRoots();
  const places = listDrivePlaces();

  assert.deepEqual(
    places.map((place) => place.path),
    roots,
    "one place per volume root, in the same order",
  );
  for (const place of places) {
    assert.equal(place.kind, "drive");
    assert.ok(place.name.length > 0, "every drive row is labelled");
    // The rail only ever hands these back to the browse walk, so each must
    // survive it — a label that isn't a real path would dead-end the sidebar.
    assert.equal(resolveBrowsableDir(place.path), place.path);
  }
  if (process.platform !== "win32") {
    assert.deepEqual(places.map((place) => place.name), ["/"]);
  }
});

test("place groups lead with home and list volumes separately", () => {
  const groups = listPlaceGroups();

  assert.deepEqual(groups.map((group) => group.id), ["quick", "this-pc"]);
  const quick = groups[0];
  assert.equal(quick.label, "Quick access");
  assert.deepEqual(quick.places[0], {
    id: "home",
    name: "Home",
    path: homeRoot(),
    kind: "home",
  });
  // $HOME already leads the group; a known folder that resolves to it (a
  // container-flat profile) must not render a second identical row.
  assert.equal(
    quick.places.filter((place) => place.path === homeRoot()).length,
    1,
    "home appears exactly once",
  );
  assert.equal(groups[1].label, "This PC");
  assert.ok(groups[1].places.length >= 1, "at least one volume is offered");
});

test("listSubdirs hides dot folders by default while retaining non-dot noise filtering", () => {
  withScratchDir((base) => {
    for (const name of [".git", ".next", "visible", "node_modules", "dist"]) {
      fs.mkdirSync(path.join(base, name));
    }
    fs.writeFileSync(path.join(base, ".env"), "not a directory");

    const listing = listSubdirs(base);
    const names = listing.entries.map((entry) => entry.name);

    assert.ok(!names.includes(".git"), "dot folders are hidden by default");
    assert.ok(!names.includes(".next"), "dot-prefixed build folders are hidden too");
    assert.ok(names.includes("visible"), "ordinary folders remain visible");
    assert.ok(!names.includes("node_modules"), "non-dot dependency noise stays hidden");
    assert.ok(!names.includes("dist"), "non-dot build noise stays hidden");
    assert.ok(!names.includes(".env"), "files are never returned as folders");
    // The count is what lets the picker label its reveal control without a
    // second request, so it must survive the entries being filtered out.
    assert.equal(listing.hiddenCount, 2, "both dot folders are still counted");
  });
});

test("listSubdirs reveals dot folders on request, still minus the non-dot noise", () => {
  withScratchDir((base) => {
    for (const name of [".git", ".next", "visible", "node_modules", "dist"]) {
      fs.mkdirSync(path.join(base, name));
    }
    fs.writeFileSync(path.join(base, ".env"), "not a directory");

    const listing = listSubdirs(base, { includeHidden: true });
    const names = listing.entries.map((entry) => entry.name);

    assert.ok(names.includes(".git"), "dot folders are revealed");
    assert.ok(names.includes(".next"), "a dot-prefixed build folder is a dot folder, not SKIP noise");
    assert.ok(names.includes("visible"), "ordinary folders are unaffected");
    assert.ok(!names.includes("node_modules"), "revealing dot folders does not lift the SKIP list");
    assert.ok(!names.includes("dist"), "revealing dot folders does not lift the SKIP list");
    assert.ok(!names.includes(".env"), "files are never returned as folders");
    assert.equal(listing.hiddenCount, 2, "the count is the same either way");

    const hidden = listing.entries.filter((entry) => entry.hidden).map((entry) => entry.name);
    assert.deepEqual(hidden, [".git", ".next"], "each revealed entry is tagged for the client");
    assert.equal(
      listing.entries.find((entry) => entry.name === "visible")?.hidden,
      false,
      "ordinary entries are tagged not-hidden rather than left undefined",
    );
  });
});

test("hiding dot folders is presentational — the walk still resolves one", () => {
  withScratchDir((base) => {
    fs.mkdirSync(path.join(base, ".config"));

    assert.ok(
      !listSubdirs(base).entries.some((entry) => entry.name === ".config"),
      "the listing omits it",
    );
    // A crumb, a pinned place, or a directly requested path must keep working:
    // omitting a folder from a listing is not the same as refusing it, and
    // conflating the two would strand anyone whose project lives in a dot
    // folder the moment the default flipped.
    assert.equal(
      resolveBrowsableDir(path.join(base, ".config")),
      path.join(base, ".config"),
      "the trusted walk still admits it",
    );
  });
});

test("isHiddenDirName keys on the dot prefix alone", () => {
  assert.equal(isHiddenDirName(".git"), true);
  assert.equal(isHiddenDirName("."), true, "the current-directory name is dot-prefixed");
  assert.equal(isHiddenDirName("git"), false);
  assert.equal(isHiddenDirName("a.b"), false, "an interior dot does not hide a folder");
  assert.equal(isHiddenDirName(""), false);
});

test("warmWindowsBrowseProbesAsync resolves cleanly before listing places", async () => {
  await warmWindowsBrowseProbesAsync();
  const groups = listPlaceGroups();
  assert.deepEqual(groups.map((group) => group.id), ["quick", "this-pc"]);
});
