// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const comp = await readFile(new URL("./artifact-comments.tsx", import.meta.url), "utf8");
const chatView = [
  await readFile(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");
const css = await readFile(new URL("../styles/artifact-comments.css", import.meta.url), "utf8");

// ── ArtifactComments: select-to-comment + request revision ───────────────────
assert.match(comp, /export function ArtifactComments\(/, "exports the ArtifactComments component");
// Selection is scoped to THIS turn's rendered markdown, not the whole document.
assert.match(
  comp,
  /\[data-turn-id="\$\{CSS\.escape\(turnId\)\}"\] \.cave-artifact-content/,
  "scopes text selection to the turn's rendered markdown content",
);
assert.match(comp, /document\.addEventListener\("mouseup", onMouseUp\)/, "detects selection on mouseup");
assert.match(comp, /window\.getSelection\(\)/, "reads the live text selection");
assert.match(comp, /className="cave-artifact-comment-fab"/, "shows a floating Comment affordance on selection");
// The fab portals to <body>: it is position:fixed with viewport coords, and
// the backdrop glass (backdrop-filter on .cave-chat-thread) would otherwise
// become its containing block — landing the pill mid-prose and clipped.
assert.match(
  comp,
  /createPortal\(\s*<button[\s\S]*?cave-artifact-comment-fab[\s\S]*?document\.body,?\s*\)/,
  "the fab renders through a body portal so ancestor filters can't capture its fixed positioning",
);
// The fab's x is clamped so wide selections can't push it off the viewport edge.
assert.match(
  comp,
  /clampFabX\(rect\.left \+ rect\.width \/ 2, window\.innerWidth\)/,
  "clamps the fab position to the viewport so it never clips offscreen",
);
// The comments are folded into a prompt and sent via the chat send path.
assert.match(comp, /buildCommentsPrompt\(comments/, "builds the revision prompt from the collected comments");
assert.match(comp, /onRequest\(prompt\)/, "submits the synthesized prompt to the agent");
assert.match(comp, /Request \{familiarName\}/, "labels the action with the familiar's name");
// Per-turn persistence so a reload doesn't drop in-progress comments.
assert.match(comp, /readComments\(turnId\)/, "initialises comments from per-turn storage");
assert.match(comp, /writeComments\(turnId, comments\)/, "persists comments per turn");
// Note editing + removal.
assert.match(comp, /aria-label="Comment note"/, "each comment has an editable note field");
assert.match(comp, /aria-label="Remove comment"/, "each comment can be removed");

// ── chat-view wiring ─────────────────────────────────────────────────────────
assert.match(chatView, /(?:import \{ ArtifactComments \}|import\("@\/components\/artifact-comments"\)\.then\(\(m\) => m\.ArtifactComments\))/, "chat-view imports ArtifactComments");
assert.match(
  chatView,
  /<div className="cave-artifact-content">\s*<MessageBubble/,
  "the assistant bubble is wrapped so selection can be scoped to its markdown",
);
// The gate is `settled && !errored && substantial`. Accept either spelling of
// the settled term: the assistant-turn renderer hoists `turn.pending` into a
// local `const pending = turn.role === "assistant" && Boolean(turn.pending)`,
// so `!pending` and `!turn.pending` are the same value at this call site. The
// contract is the three-way predicate, not which alias spells the first term.
assert.match(
  chatView,
  /!(?:turn\.)?pending && !turn\.error && visible\.trim\(\)\.length > 80 \? \(\s*<ArtifactComments/,
  "ArtifactComments mounts only on settled, substantial assistant turns",
);
assert.match(
  chatView,
  /<ArtifactComments[\s\S]*?turnId=\{turn\.id\}[\s\S]*?onRequest=\{\(prompt\) => onRequest\?\.\(prompt\)\}/,
  "the revision request is sent through its explicit onRequest→send path",
);

// ── CSS present for the affordance + panel ───────────────────────────────────
assert.match(css, /\.cave-artifact-comment-fab \{[\s\S]*?position: fixed/, "the floating Comment button is styled");
assert.match(css, /\.cave-artifact-comments \{/, "the comments panel is styled");
assert.match(css, /\.cave-artifact-comments__send \{/, "the request-revision button is styled");

console.log("artifact-comments.test.ts: ok");

// ── fab tracks its selection through scroll (issue #2997) ───────────────────
// position:fixed coords captured at mouseup go stale the moment the chat
// scrolls — the pill then floats over unrelated prose. The reposition effect
// re-derives the coords from the live selection range on scroll/resize.
assert.match(
  comp,
  /window\.addEventListener\("scroll", reposition, true\)/,
  "fab repositions on scroll (capture — the chat scrolls in an inner container)",
);
assert.match(
  comp,
  /window\.addEventListener\("resize", reposition\)/,
  "fab repositions on resize",
);
assert.match(
  comp,
  /raf = requestAnimationFrame\(\(\) => \{\s*raf = 0;/,
  "reposition is rAF-coalesced and nulls its handle on fire (wedge trap)",
);
assert.match(
  comp,
  /if \(raf\) \{\s*cancelAnimationFrame\(raf\);\s*raf = 0;/,
  "cleanup cancels AND nulls the pending frame",
);
assert.match(
  comp,
  /clampFabX\(rect\.left \+ rect\.width \/ 2, window\.innerWidth\), y: rect\.top \} : prev/,
  "repositioning reuses the same clamp as the initial placement",
);
