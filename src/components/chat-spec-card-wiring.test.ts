// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chatView = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-segment-splitters.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");

assert.match(
  chatView,
  /import \{ sliceSpecBlocks \} from "@\/lib\/spec-blocks"/,
);
assert.match(
  chatView,
  /import \{ ChatSpecCard \} from "@\/components\/chat-spec-card"/,
);
assert.match(
  chatView,
  /function splitSegmentsForSpecs\(\s*segments: MessageBubbleSegment\[\],\s*onOpenUrl\?: \(url: string\) => void,/,
);
assert.match(
  chatView,
  /<ChatSpecCard spec=\{piece\.spec\} onOpenUrl=\{onOpenUrl\} \/>/,
);
assert.match(
  chatView,
  /splitSegmentsForImages\(\s*splitSegmentsForPreviews\(\s*splitSegmentsForSpecs\(splitSegmentsForUiBlocks\(splitSegmentsForFlowOps\(\[\{ kind: "text", text: protectedQuestions\.text \}\]\)\), onOpenUrl\)/,
);
assert.match(
  chatView,
  /let renderSegments: MessageBubbleSegment\[\] \| undefined;[\s\S]*?if \(turn\.pending\) \{[\s\S]*?renderSegments = bubbleSegments;[\s\S]*?\} else \{[\s\S]*?renderSegments = split\.some/,
  "pending turns use chronological tool segments while settled turns add spec cards",
);

assert.match(
  chatView,
  /const handoffDelivery = useMemo<HandoffDeliveryContextValue>\([\s\S]*?familiars,[\s\S]*?canSend: !offlineReadOnly,/,
  "handoff cards get the roster and this chat, and an offline chat cannot send",
);
assert.match(
  chatView,
  /<HandoffDeliveryContext\.Provider value=\{handoffDelivery\}>[\s\S]*<\/HandoffDeliveryContext\.Provider>\s*<\/UiBlockHostContext\.Provider>/,
);

console.log("chat-spec-card wiring: all assertions passed");
