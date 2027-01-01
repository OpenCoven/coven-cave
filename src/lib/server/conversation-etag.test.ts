import assert from "node:assert/strict";
import test from "node:test";
import { conversationEtag } from "./conversation-etag.ts";

test("the same chat, asked for the same way, keeps its tag", () => {
  const tag = conversationEtag("digest", false, { task: 1 });
  assert.equal(conversationEtag("digest", false, { task: 1 }), tag);
  assert.match(tag, /^"c-[\w-]{32}"$/);
  assert.equal(conversationEtag("digest", false, null), conversationEtag("digest", false, undefined));
});

test("anything that changes the reply changes the tag", () => {
  const tags = [
    conversationEtag("digest", false, null),
    conversationEtag("other", false, null),
    conversationEtag("digest", true, null),
    conversationEtag("digest", false, { task: 1 }),
    conversationEtag("digest", false, null, { runId: null }),
    conversationEtag("digest", false, null, { runId: "r1" }),
    conversationEtag("digest", false, null, { runId: "r2" }),
  ];
  assert.equal(new Set(tags).size, tags.length);
});
