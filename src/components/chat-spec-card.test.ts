// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const component = readFileSync(new URL("./chat-spec-card.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles/chat-spec-card.css", import.meta.url), "utf8");

// The card itself: the affordance, its labels, and the handoff variant.
assert.match(component, /spec\.kind === "handoff"/);
assert.match(component, /eyebrow: "Familiar handoff"/);
assert.match(component, /fallbackFilename: "familiar-handoff"/);
assert.match(component, /Open \{labels\.noun\}/);
assert.match(component, /focus-ring/);
assert.match(component, /onOpenUrl\?: \(url: string\) => void/);

// The reader itself lives in the shared ChatMarkdownReader (see
// chat-markdown-reader.test.ts), so a spec and a project .md file read
// identically instead of drifting apart.
assert.match(
  component,
  /<ChatMarkdownReader[\s\S]*?markdown=\{spec\.markdown\}[\s\S]*?onOpenUrl=\{onOpenUrl\}/,
  "the card opens the shared chat reader, passing the surface's URL opener",
);
assert.match(
  component,
  /noun=\{labels\.noun\}[\s\S]*?subject=\{labels\.subject\}/,
  "spec/handoff wording travels into the shared reader",
);

// Handoffs: key facts, the advisory outline check, and Send to familiar.
assert.match(component, /extractHandoffFacts\(spec\.markdown\)/);
assert.match(component, /handoffReadiness\(spec\.markdown\)/);
assert.match(component, /displayMarkdown=\{handoff \? handoff\.body : undefined\}/);
assert.match(component, /<HandoffLead facts=\{handoff\.facts\} readiness=\{handoff\.readiness\} \/>/);
assert.match(component, /const canOfferSend = Boolean\(isHandoff && delivery && delivery\.canSend\)/,
  "only handoffs inside a live chat offer Send");
assert.match(component, /Send to familiar/);
assert.match(component, /aria-label=\{`Send \$\{spec\.title\} to a familiar`\}/);
assert.match(component, /Sent to \{lastDelivery\.familiarName\}/, "the source card shows where it went");
assert.match(component, /useHandoffDeliveries\(handoff\?\.digest \?\? "", [^)]*view === "send"\)/,
  "every device asks the server where it went, and asks again before sending");
// The card is a container: its open control and Send are sibling buttons.
assert.match(component, /<div className="chat-spec-card" data-kind=\{spec\.kind\}>\s*<button/);
assert.doesNotMatch(component, /<button[^>]*className="chat-spec-card focus-ring"/);

// Reader fixes: contents entries never shrink, paragraphs keep their gap.
assert.match(css, /\.chat-spec-reader__contents-link \{[^}]*flex: none;/);
assert.match(css, /\.chat-spec-reader__measure \.cave-md--reader > \* \+ \* \{\s*margin-top: 0\.95em;/);
assert.match(css, /\.chat-handoff-readiness\[data-ready="false"\]/);

assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
assert.doesNotMatch(css, /rgba?\(/i);

console.log("chat-spec-card: all assertions passed");
