import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { FILE_REF_RE, resolveFileRefTarget } = await import("../lib/file-ref.ts");

// ── FILE_REF_RE: matches real file refs, ignores ordinary prose/code ─────────
const matches = (s: string) => FILE_REF_RE.exec(s);
{
  // Relative + absolute paths, with/without :line[:col].
  assert.ok(matches("src/foo.ts"), "relative path");
  const withLine = matches("lib/bar.py:42");
  assert.ok(withLine, "path:line");
  assert.equal(withLine[1], "lib/bar.py", "path captured without the :line");
  assert.equal(withLine[2], "42", "line captured");
  assert.ok(matches("a/b/c.tsx:10:5"), "path:line:col");
  assert.ok(matches("package.json"), "bare config file");
  assert.ok(matches("README.md"), "bare doc file");
  assert.ok(matches("/Users/x/app/index.html"), "absolute path");

  // NOT file refs — must never linkify ordinary prose / shell / numbers.
  assert.equal(matches("npm install"), null, "command with space");
  assert.equal(matches("e.g."), null, "abbreviation");
  assert.equal(matches("foo()"), null, "function call");
  assert.equal(matches("3.14"), null, "number");
  assert.equal(matches("foo.bar"), null, "unknown extension");
  assert.equal(matches("https://example.com"), null, "url");
  assert.equal(matches("just some text"), null, "prose");
}

// ── resolveFileRefTarget: only real project files are openable ───────────────
{
  const root = "/repo/app";
  const files = new Set(["src/foo.ts", "docs/guide.md"]);
  assert.equal(resolveFileRefTarget({ path: "src/foo.ts" }, root, files), "src/foo.ts", "indexed relative path resolves");
  assert.equal(resolveFileRefTarget({ path: "./src/foo.ts" }, root, files), "src/foo.ts", "leading ./ is normalized");
  assert.equal(resolveFileRefTarget({ path: "/repo/app/docs/guide.md" }, root, files), "docs/guide.md", "absolute path under the root resolves to its repo-relative form");
  assert.equal(resolveFileRefTarget({ path: "src/missing.ts" }, root, files), null, "a path absent from the index never resolves");
  assert.equal(resolveFileRefTarget({ path: "/elsewhere/foo.ts" }, root, files), null, "an absolute path outside the root never resolves");
  assert.equal(resolveFileRefTarget({ path: "src/foo.ts" }, null, files), null, "no project root ⇒ nothing resolves");
  assert.equal(resolveFileRefTarget({ path: "src/foo.ts" }, root, null), null, "no index ⇒ nothing resolves (strict: unverified refs stay plain text)");
}

// ── wiring ───────────────────────────────────────────────────────────────────
const bubble = await readFile(new URL("./message-bubble.tsx", import.meta.url), "utf8");
const wiring = await readFile(new URL("./message-dom-wiring.ts", import.meta.url), "utf8");
const chatView = [
  readChatViewSource(),
  await readFile(new URL("./chat-view-tool-blocks.tsx", import.meta.url), "utf8"),
].join("\n");
const css = (
  await Promise.all(
    [
      // cave-md.css is now an ordered @import facade, so the affordance's rule
      // lives in the split sheet it imports (cave-md/interactions.css).
      "cave-md/interactions",
      "cave-composer",
      "chat-list",
      "calendar",
      "cave-chat",
    ].map((sheet) =>
      readFile(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"),
    ),
  )
).join("\n");

// Linkify only inline code, never fenced-block lines.
assert.match(
  wiring,
  /code\.closest\("pre"\) \|\| code\.closest\("\.cave-code-wrap"\)\) continue/,
  "only inline code is linkified (fenced blocks skipped)",
);
// Where the click lands is decided by src/lib/file-ref-open.ts (behavior
// covered directly in file-ref-open.test.ts): the chat's own reader when the
// surface claims the file, else the Code workspace. The wiring's job is
// only to raise that decision on the real window.
assert.match(
  wiring,
  /const open = \(\) => openFileRef\(\{ path, line \}, dispatchFileRefEvent\);/,
  "clicking a file ref routes through the shared open decision",
);
assert.match(
  await readFile(new URL("../lib/file-ref-open.ts", import.meta.url), "utf8"),
  /export const dispatchFileRefEvent: FileRefDispatch = \(name, init\) =>\s*window\.dispatchEvent\(new CustomEvent\(name, init\)\);/,
  "that decision is raised as real window events",
);
assert.match(wiring, /code\.title = fileRefLinkTitle\(ref!\);/, "the tooltip names the real destination");
// A ref is only linkified when the surface's resolver confirms the click can
// open it; wiring reconciles (adds AND removes the affordance) so a resolver
// change never leaves a stale clickable ref.
assert.match(wiring, /const want = Boolean\(ref && resolve\?\.\(ref\)\)/, "linkify is gated on the resolver approving the ref");
assert.match(wiring, /_caveFileLinkCleanup = \(\) => \{[\s\S]*?removeEventListener\("click", open\)[\s\S]*?classList\.remove\("cave-file-link"\)/, "wiring keeps a cleanup so a rejected ref is un-linkified in place");
// Chat prose supplies the resolver via context; the shared MarkdownBlock must
// not enable file-link resolution, but can resolve and open ordinary web links
// through its owning surface.
assert.match(bubble, /const fileLinkResolver = useContext\(FileLinkResolverContext\)/, "MarkdownContent reads the resolver from FileLinkResolverContext");
assert.match(
  bubble,
  /const containerRef = useWireCopyButtons\(html, onOpenUrl, null, null, resolveOpenUrl\);/,
  "MarkdownBlock keeps file-linkify off while forwarding commit-aware web links",
);
// ChatView provides the resolver over its transcript, backed by the project
// file index, so links only render for files that exist under the session root.
assert.match(chatView, /<FileLinkResolverContext\.Provider value=\{fileLinkResolver\}>/, "chat transcript provides the file-link resolver");
assert.match(chatView, /resolveFileRefTarget\(ref, transcriptFileRoot, fileRefIndex\.files\) != null/, "the chat resolver verifies refs against the fetched project file index");
// The tool file chip needs the code rail (a project root) to open anything —
// no root ⇒ plain text, not a dead button.
assert.match(chatView, /targetFile && railRoot && action\.paths\.length \+ action\.unnamedFiles === 1 \? \(/, "a tool row opens its file only with a project root and one file to open");

// Affordance styling exists.
assert.match(css, /code\.cave-file-link \{[\s\S]*?cursor: pointer/, "file-link affordance is styled");

// (ComuxView's project-switch-on-open pins left with the component, cave-c3yt.)
const tree = await readFile(new URL("./project-tree.tsx", import.meta.url), "utf8");
// The tree auto-expands ancestors of the selected file so the highlight shows.
assert.match(
  tree,
  /selectedPath\.startsWith\(`\$\{entry\.path\}\/`\)/,
  "tree reveals the selected file by expanding its ancestor folders",
);

console.log("message-bubble-file-links.test.ts: ok");
