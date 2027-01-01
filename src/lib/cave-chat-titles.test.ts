import assert from "node:assert/strict";
import { buildPromptWithCovenIdentityCanon } from "./coven-identity-canon.ts";
import {
  chatOpeningTitle,
  chatSummaryTitle,
  expandedChatTitle,
  legacyChatSummaryTitle,
  MAX_OPENING_TITLE_LENGTH,
  defaultChatTitleForSession,
  disambiguateSessionTitles,
  MAX_SUMMARY_TITLE_LENGTH,
  MAX_SUMMARY_TITLE_WORDS,
  mergeSessionTitleOverrides,
  normalizeChatTitle,
  promptSubjectLine,
  chatTitleFromPrompt,
  stripLeadingTrailingEmoji,
  titleFromAssistantReply,
} from "./cave-chat-titles.ts";

// The line formatter behind the longer opening line, and behind the names saved
// before #7104. Short names never cut a line, so its caps are tested here.
const lineTitle = ({ userText }: { userText: string }) => legacyChatSummaryTitle(userText);

const sessions = [
  { id: "s1", title: "daemon title", updated_at: "2026-06-01T00:00:00.000Z" },
  { id: "s2", title: "keep me", updated_at: "2026-06-01T00:00:01.000Z" },
];

assert.equal(normalizeChatTitle("  Renamed chat  "), "Renamed chat");
assert.equal(normalizeChatTitle("one\n  two\tthree"), "one two three");
assert.equal(normalizeChatTitle("   "), null);
assert.equal(normalizeChatTitle("x".repeat(130)), "x".repeat(120));
assert.equal(defaultChatTitleForSession("session-1234567890"), "New chat");
assert.equal(defaultChatTitleForSession(""), "New chat");
assert.equal(defaultChatTitleForSession(null), "New chat");

assert.deepEqual(
  mergeSessionTitleOverrides(sessions, {
    s1: "manual title",
    missing: "ignored",
    s2: "   ",
  }),
  [
    { id: "s1", title: "manual title", updated_at: "2026-06-01T00:00:00.000Z" },
    { id: "s2", title: "keep me", updated_at: "2026-06-01T00:00:01.000Z" },
  ],
);

// disambiguateSessionTitles — collisions get a relative-time suffix; uniques don't.
{
  const now = new Date();
  const iso = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60000).toISOString();
  const rows = [
    { id: "a", title: "New chat", updated_at: iso(5) },
    { id: "b", title: "New chat", updated_at: iso(120) },
    { id: "c", title: "Fix the parser bug", updated_at: iso(10) },
  ];
  const map = disambiguateSessionTitles(rows);
  assert.notEqual(map.get("a"), "New chat", "colliding title gets a suffix");
  assert.match(map.get("b") ?? "", /^New chat · /, "the other colliding title gets a suffix");
  assert.notEqual(map.get("a"), map.get("b"), "the two collisions are now distinct");
  assert.match(map.get("a") ?? "", /^New chat · /, "suffix is appended after the title");
  assert.equal(map.get("c"), "Fix the parser bug", "a unique title is unchanged");
}
// missing updated_at on a collision → no crash, falls back to the bare title.
{
  const map = disambiguateSessionTitles([
    { id: "x", title: "New chat" },
    { id: "y", title: "New chat" },
  ]);
  assert.equal(map.get("x"), "New chat", "no time => no suffix, no crash");
  assert.equal(map.get("y"), "New chat");
}

// chatSummaryTitle — auto-naming threads from the first exchange.
{
  // Short prompts pass through filler-cleaned, already title-shaped.
  assert.equal(
    chatSummaryTitle({ userText: "please fix the search bar" }),
    "Fix the search bar",
  );
  // Long prompts fall back to an opening assistant heading when one exists.
  const longAsk =
    "I have been thinking about how our retry policy interacts with the queue " +
    "backoff settings and I want to understand what the best configuration is " +
    "for high-throughput consumers under sustained load";
  assert.equal(
    chatSummaryTitle({
      userText: longAsk,
      assistantText: "## Retry policy vs queue backoff\n\nHere is how they interact…",
    }),
    "Retry policy vs backoff",
  );
  // No usable heading → the question's own request, named.
  const noHeading = chatSummaryTitle({
    userText: "what's the best way to configure retry backoff for high-throughput queue consumers under sustained load",
    assistantText: "They interact in a few ways.",
  });
  assert.ok(noHeading !== null && noHeading.length <= MAX_SUMMARY_TITLE_LENGTH, "clamped to summary length");
  assert.equal(noHeading, "Configure retry backoff", "lead-in stripped, capitalized, ends on its own noun");
  // Nothing meaningful → null (caller keeps the current title).
  assert.equal(chatSummaryTitle({ userText: "   ", assistantText: "" }), null);
  assert.equal(chatSummaryTitle({}), null);
}

// titleFromAssistantReply — only clean, early, plausible headings count.
{
  assert.equal(
    titleFromAssistantReply("# **Fixing the parser** 🎉\nbody"),
    "Fixing the parser",
    "markdown syntax and edge emoji stripped",
  );
  assert.equal(titleFromAssistantReply("no headings here\njust text"), null);
  assert.equal(
    titleFromAssistantReply("line one\nline two\nline three\n# Too late"),
    null,
    "headings after the opening lines are ignored",
  );
  assert.equal(titleFromAssistantReply(null), null);
}

// ── Generated title contract ─────────────────────────────────────────────────
// MAX_SUMMARY_TITLE_WORDS is the word cap for all auto-generated titles.
assert.equal(typeof MAX_SUMMARY_TITLE_WORDS, "number");

// Question/request framing stripped in generated titles.
assert.equal(
  chatSummaryTitle({ userText: "How do I configure retry backoff?" }),
  "Configure retry backoff",
  "question lead-in and trailing ? stripped from short user prompt",
);

// Long user prompt: ≤40 chars, ≤7 words, word-boundary truncated.
{
  const longPrompt =
    "Please help me carefully investigate and repair the unusually slow project session synchronization behavior today";
  const title = chatSummaryTitle({ userText: longPrompt });
  assert.ok(title !== null, "long prompt yields a title");
  assert.ok(title.length <= 40, `title ≤40 chars (got ${title.length}): "${title}"`);
  const wordCount = title.replace(/…$/, "").trimEnd().split(/\s+/).length;
  assert.ok(
    wordCount <= MAX_SUMMARY_TITLE_WORDS,
    `title ≤${MAX_SUMMARY_TITLE_WORDS} words (got ${wordCount}): "${title}"`,
  );
}

// Answer-heading boilerplate stripped from assistant headings.
assert.equal(
  titleFromAssistantReply("## **Here is the deployment rollback safety checklist** 🎉"),
  "Deployment rollback safety checklist",
  "answer-heading boilerplate and markdown stripped from assistant heading",
);

// All generated results must satisfy ≤40 chars and ≤7 words.
{
  const cases: Array<[string, string | null]> = [
    ["short user prompt", chatSummaryTitle({ userText: "please fix the search bar" })],
    ["question lead-in", chatSummaryTitle({ userText: "How do I configure retry backoff?" })],
    ["markdown heading", titleFromAssistantReply("# **Fixing the parser** 🎉\nbody")],
    ["boilerplate heading", titleFromAssistantReply("## **Here is the deployment rollback safety checklist** 🎉")],
  ];
  for (const [label, t] of cases) {
    assert.ok(t !== null, `${label}: expected non-null result`);
    assert.ok(t.length <= 40, `${label}: ≤40 chars — "${t}" (${t.length})`);
    const wc = t.replace(/…$/, "").trimEnd().split(/\s+/).length;
    assert.ok(wc <= MAX_SUMMARY_TITLE_WORDS, `${label}: ≤${MAX_SUMMARY_TITLE_WORDS} words — "${t}" (${wc})`);
  }
}

// Empty/unusable input remains null (no regression).
assert.equal(chatSummaryTitle({ userText: null }), null);
assert.equal(chatSummaryTitle({ userText: "" }), null);
assert.equal(titleFromAssistantReply(""), null);

// normalizeChatTitle max stays at 120 — manual titles not shortened.
assert.equal(normalizeChatTitle("x".repeat(130))!.length, 120, "manual title max 120 unchanged");

// ── Review issue 1: clamp must not return null for multiword strings ──────────
// When the last space falls before the 60% threshold, the old code returned null
// so the caller kept the current (stale) title. The fix always backs up to the
// last word boundary — only a *truly* single-token over-length string (no spaces
// at all) may yield null. Multiword strings must never be silently dropped.
{
  // "A " + 50 a's: space at index 1 < 24 (= 60 % of 40). Buggy code → null.
  // Fixed code → "A…" (cut at the only word boundary).
  const r = legacyChatSummaryTitle("A " + "a".repeat(50));
  assert.ok(r !== null, "multiword long title must not collapse to null — must cut at last word boundary");
  assert.equal(r, "A…", "clamp backs up to word boundary even when space is before 60% threshold");
}

// ── Review issue 2: Markdown stripping ───────────────────────────────────────
// Image syntax: already handled (was the bug that produced "!diagram"; fixed).
assert.equal(
  chatSummaryTitle({ userText: "![diagram](https://example.com/img.png)" }),
  "Diagram",
  "image syntax stripped to alt text (no leading !)",
);
// Strikethrough: ~~text~~ must reduce to its plain content.
assert.equal(
  titleFromAssistantReply("# ~~Fix parser~~"),
  "Fix parser",
  "strikethrough syntax stripped in assistant heading",
);
assert.equal(
  chatSummaryTitle({ userText: "~~Fix parser~~" }),
  "Fix parser",
  "strikethrough syntax stripped in user text",
);
assert.equal(
  chatSummaryTitle({ userText: "> Fix parser" }),
  "Fix parser",
  "blockquote marker stripped from user text",
);
assert.equal(
  titleFromAssistantReply("> ## Retry policy"),
  "Retry policy",
  "blockquote marker stripped before assistant heading detection",
);
assert.equal(
  chatSummaryTitle({ userText: "[Retry docs][retries]" }),
  "Retry docs",
  "full reference link yields its label",
);
assert.equal(
  chatSummaryTitle({ userText: "[Retry docs][]" }),
  "Retry docs",
  "collapsed reference link yields its label",
);
assert.equal(
  chatSummaryTitle({ userText: "[Retry docs]" }),
  "Retry docs",
  "shortcut reference link yields its label",
);

// ── Review issue 3: VS16 / ZWJ emoji sequences fully stripped at edges ────────
// ❤️ = U+2764 (Extended_Pictographic) + U+FE0F (VS16, variation selector).
// Without the fix U+FE0F is not in EMOJI_RE and leaks into the output as an
// invisible combining character, producing "️ Fix parser" or "Trailing ❤️".
assert.equal(
  titleFromAssistantReply("# \u2764\uFE0F Fix parser"),
  "Fix parser",
  "leading emoji with VS16 variation selector fully stripped",
);
{
  const r = chatSummaryTitle({ userText: "trailing \u2764\uFE0F" });
  assert.equal(r, "Trailing", "trailing emoji with VS16 fully stripped — no invisible residue");
}
// ZWJ sequence: 👩‍💻 = U+1F469 + U+200D (ZWJ) + U+1F4BB.
// Without the fix the ZWJ and second emoji leak past the strip, producing
// "‍💻 Fix parser" as the title.
assert.equal(
  titleFromAssistantReply("# \u{1F469}\u200D\u{1F4BB} Fix parser"),
  "Fix parser",
  "leading ZWJ emoji sequence fully stripped",
);
// Multi-member ZWJ family: 👨‍👩‍👧‍👦 = U+1F468 ZWJ U+1F469 ZWJ U+1F467 ZWJ U+1F466.
// Four emojis joined by three ZWJ codes — must be consumed as a single sequence.
assert.equal(
  chatSummaryTitle({ userText: "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466} Fix" }),
  "Fix",
  "leading multi-member ZWJ family sequence fully stripped",
);
assert.equal(
  titleFromAssistantReply("# \u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466} Fix parser"),
  "Fix parser",
  "leading ZWJ family sequence in heading fully stripped",
);
// VS15 (U+FE0E) requests text presentation; the base character is still
// Extended_Pictographic and its VS15 suffix must be consumed as part of the
// cluster so it does not leak as an invisible residue in the stripped output.
// "❤︎ Fix" = U+2764 + U+FE0E (VS15) + space + Fix.
assert.equal(
  chatSummaryTitle({ userText: "\u2764\uFE0E Fix" }),
  "Fix",
  "leading emoji with VS15 (text variation selector) fully stripped",
);
assert.equal(
  titleFromAssistantReply("# \u2764\uFE0E Fix parser"),
  "Fix parser",
  "leading VS15 emoji in heading fully stripped",
);
{
  const r = chatSummaryTitle({ userText: "trailing \u2764\uFE0E" });
  assert.equal(r, "Trailing", "trailing VS15 emoji fully stripped — no U+FE0E residue");
}
assert.equal(
  chatSummaryTitle({ userText: "1\uFE0F\u20E3 Fix parser" }),
  "Fix parser",
  "leading keycap emoji sequence fully stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix parser #\uFE0F\u20E3" }),
  "Fix parser",
  "trailing keycap emoji sequence fully stripped",
);

// ── Review issue 4: Unicode sentence-ending punctuation stripped at title end ──
// ASCII .!? were already stripped; 。(U+3002) ！(U+FF01) ？(U+FF1F) were not.
assert.equal(
  chatSummaryTitle({ userText: "Fix the parser\u3002" }),
  "Fix the parser",
  "ideographic full stop \u3002 stripped from title end",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix the parser\uFF01" }),
  "Fix the parser",
  "fullwidth exclamation mark \uFF01 stripped from title end",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix the parser\uFF1F" }),
  "Fix the parser",
  "fullwidth question mark \uFF1F stripped from title end",
);

// ── Task 2 sanitizer issue 2: interrobang and Arabic question mark ────────────
// ‽ (U+203D) and ؟ (U+061F) are sentence-ending characters not previously
// included in the trailing punctuation strip; they must be removed before
// a truncation ellipsis is appended (same contract as .!?。！？).
assert.equal(
  chatSummaryTitle({ userText: "Fix parser\u203D" }),
  "Fix parser",
  "interrobang \u203D (U+203D) stripped from bare title end",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix parser\u061F" }),
  "Fix parser",
  "Arabic question mark \u061F (U+061F) stripped from bare title end",
);
// Mixed with closing delimiter — same lookahead contract as existing types.
assert.equal(
  chatSummaryTitle({ userText: '"Fix parser\u203D"' }),
  '"Fix parser"',
  "interrobang before closing double-quote stripped; quote preserved",
);
// Before truncation: a source interrobang must not appear in the output
// alongside the formatter-appended … when the title is long enough to truncate.
{
  const interrobangTrunc = lineTitle({
    userText: "one two three four five six seven eight\u203D",
  });
  assert.ok(interrobangTrunc !== null, "interrobang truncation: must yield a title");
  assert.ok(
    !interrobangTrunc!.includes("\u203D"),
    `interrobang removed before truncation ellipsis appended, got "${interrobangTrunc}"`,
  );
  assert.ok(interrobangTrunc!.endsWith("…"), "truncation ellipsis appended after interrobang stripped");
}

// Sentence punctuation immediately before a closing quote is stripped;
// the closing quote itself is preserved.
assert.equal(
  chatSummaryTitle({ userText: '"Fix parser."' }),
  '"Fix parser"',
  'period before straight double-quote stripped; quote preserved',
);
assert.equal(
  chatSummaryTitle({ userText: "'Fix parser.'" }),
  "'Fix parser'",
  "period before straight single-quote stripped; quote preserved",
);
// Unicode right double quotation mark U+201D.
assert.equal(
  chatSummaryTitle({ userText: "\u201CFix parser.\u201D" }),
  "\u201CFix parser\u201D",
  "period before Unicode right double quote \u201D stripped; quote preserved",
);

// Punctuation immediately before a closing paren is stripped.
assert.equal(
  chatSummaryTitle({ userText: "(Fix parser.)" }),
  "(Fix parser)",
  "period before closing paren stripped; paren preserved",
);

// Mixed punctuation runs before a closing delimiter are fully stripped.
assert.equal(
  chatSummaryTitle({ userText: '"Fix parser!?"' }),
  '"Fix parser"',
  "mixed punctuation run before closing double-quote fully stripped",
);

// Formatter-added truncation ellipsis is NOT affected by the cleanup —
// it is added AFTER cleanup runs, so it must appear in the output when the
// source is long enough to trigger truncation.
{
  // 8 content words + period before closing quote → period cleaned, then word
  // cap fires and the formatter appends its own … signal.
  const truncResult = lineTitle({
    userText: '"Implement the new feature for the search component right now."',
  });
  assert.ok(truncResult !== null, "truncation test: long source must yield a title");
  assert.ok(truncResult!.endsWith("…"), `truncation test: formatter must add … for long source, got "${truncResult}"`);
  assert.ok(!truncResult!.includes("."), `truncation test: source period must be cleaned before truncation, got "${truncResult}"`);
}

// ── Formatter edge cases (Task 2 spec gaps) ──────────────────────────────────

// Gap 2a: Markdown link syntax → label only, destination discarded.
assert.equal(
  chatSummaryTitle({ userText: "[our docs](https://example.com)" }),
  "Our docs",
  "markdown link yields label, destination discarded",
);

// Gap 2b: Emoji removal works adjacent to trailing punctuation.
assert.equal(
  titleFromAssistantReply("# Fix parser 🎉."),
  "Fix parser",
  "emoji removal works adjacent to trailing punctuation",
);

// Gap 2c: Conversational framing stripped even when passed directly through
// the shared formatter (not only via cleanPromptForTitle pre-pass).
assert.equal(
  chatSummaryTitle({ userText: "Can you configure retries?" }),
  "Configure retries",
  "conversational framing stripped in shared formatter path",
);

// Gap 2d: Boilerplate-only input yields null, not a stub title.
assert.equal(
  chatSummaryTitle({ userText: "This is." }),
  null,
  "boilerplate-only yields null",
);

// Gap 2e: Two-character meaningful topics are preserved.
assert.equal(
  chatSummaryTitle({ userText: "AI" }),
  "AI",
  "two-character meaningful topic preserved",
);

// Gap 2f: A single token longer than 40 chars yields null — no mid-word
// fragment. Callers retain the current/default title.
{
  const longToken = "a".repeat(41);
  const result = chatSummaryTitle({ userText: longToken });
  assert.equal(result, null, "single token >40 chars yields null, not a fragment");
}

// ── Long/over-limit inputs: ≤40 chars, ≤7 words, differs from raw input ──────
{
  const overLimitUser =
    "I need detailed guidance on designing and implementing a robust distributed caching layer " +
    "with automatic failover for high-throughput microservices handling session management at scale";
  const result = chatSummaryTitle({ userText: overLimitUser });
  assert.ok(result !== null, "over-limit user text yields a title");
  assert.ok(
    result.length <= MAX_SUMMARY_TITLE_LENGTH,
    `over-limit user text ≤${MAX_SUMMARY_TITLE_LENGTH} chars: "${result}" (${result.length})`,
  );
  const wc = result.replace(/…$/, "").trimEnd().split(/\s+/).length;
  assert.ok(
    wc <= MAX_SUMMARY_TITLE_WORDS,
    `over-limit user text ≤${MAX_SUMMARY_TITLE_WORDS} words: "${result}" (${wc})`,
  );
  assert.notEqual(result, overLimitUser, "output differs from raw input");
}

// ── Task 2 follow-up: C formatter gaps ──────────────────────────────────────

// C1: Here's (straight apostrophe) boilerplate stripped, same as "Here is".
assert.equal(
  chatSummaryTitle({ userText: "Here's the fix" }),
  "Fix",
  "Here's (straight apostrophe) boilerplate stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "Here's your answer" }),
  "Your answer",
  "Here's (straight apostrophe) strips boilerplate and article",
);

// C1: Here's (Unicode right single quote U+2019) treated identically.
assert.equal(
  chatSummaryTitle({ userText: "Here\u2019s the deployment guide" }),
  "Deployment guide",
  "Here\u2019s (Unicode right single quote) boilerplate stripped",
);

// C7: Boilerplate-only variants with trailing punctuation → null.
assert.equal(
  chatSummaryTitle({ userText: "Here's." }),
  null,
  "Here's. (boilerplate + period, no content) yields null",
);
assert.equal(
  chatSummaryTitle({ userText: "Here\u2019s." }),
  null,
  "Here\u2019s. (Unicode, boilerplate + period, no content) yields null",
);

// C2: Trailing ,  :  ; stripped (in addition to existing . ! ?).
assert.equal(
  titleFromAssistantReply("## Fix the parser,"),
  "Fix the parser",
  "trailing comma stripped from generated title",
);
assert.equal(
  chatSummaryTitle({ userText: "Deployment guide:" }),
  "Deployment guide",
  "trailing colon stripped from title",
);

// C3: Leading separator exposed after emoji removal is stripped.
assert.equal(
  chatSummaryTitle({ userText: "🎉: Fix parser" }),
  "Fix parser",
  "🎉: prefix — leading separator after emoji removal is stripped",
);

// C4: Markdown image → alt text kept; empty alt → nothing (yields null).
assert.equal(
  chatSummaryTitle({ userText: "![diagram](img.png)" }),
  "Diagram",
  "markdown image with non-empty alt → alt text as title",
);
assert.equal(
  chatSummaryTitle({ userText: "![](img.png)" }),
  null,
  "markdown image with empty alt → null (no content)",
);
// ! must not leak from image syntax into the title.
{
  const imageResult = chatSummaryTitle({ userText: "![diagram](img.png)" });
  assert.ok(imageResult !== null && !imageResult.includes("!"), "! does not leak from markdown image syntax");
}

// C5: Markdown link with one level of nested parentheses in destination.
assert.equal(
  chatSummaryTitle({ userText: "[Docs](https://x.test/a_(b))" }),
  "Docs",
  "markdown link with nested parens in destination → label only, no URL or parens leak",
);

// C6: Multiword input where the only word boundary is before the 60% threshold —
// must cut at the word boundary and yield a title, not null. Returning null here
// would silently discard the title for any prompt with a short first word and a
// long second token (the exact bug fixed in Review issue 1).
{
  const prefixedGiant = "Fix " + "a".repeat(38); // 42 chars: "Fix " + 38 a's
  const r = lineTitle({ userText: prefixedGiant });
  assert.ok(r !== null, "prefixed giant: multiword string must yield a result at word boundary, not null");
  assert.equal(r, "Fix…", "prefixed giant: cut at word boundary even when space is before 60% threshold");
}

// Important follow-up: preserve newlines until line-oriented Markdown cleanup.
assert.equal(
  chatSummaryTitle({
    userText: "Fix parser\n> quoted context\n[details]: https://example.com/parser",
  }),
  "Fix parser quoted context",
  "multiline blockquote markers and reference definitions are cleaned before whitespace collapses",
);
assert.equal(
  lineTitle({
    userText: "- Fix parser\n* Add focused tests\n+ Keep the text",
  }),
  "Fix parser Add focused tests Keep the…",
  "unordered list markers are stripped per line before whitespace collapses",
);
assert.equal(
  lineTitle({
    userText: "1. Fix parser\n2) Add focused tests",
  }),
  "Fix parser Add focused tests",
  "ordered list markers are stripped per line before whitespace collapses",
);
assert.equal(
  lineTitle({
    userText: "> 1. Fix parser\n> 2) Add focused tests",
  }),
  "Fix parser Add focused tests",
  "list markers exposed by blockquote cleanup are stripped without losing text",
);
// ── Task 2 sanitizer issue 1: reference definition must not leak URL ──────────
// The raw userText must pass through stripLineMarkdown BEFORE whitespace is
// collapsed so that a reference definition on its own line (`[label]: url`)
// is consumed by the line-oriented regex and never reaches formatGeneratedTitle.
assert.equal(
  chatSummaryTitle({ userText: "topic\n[retries]: https://example.com" }),
  "Topic",
  "reference definition on its own line stripped before whitespace collapse; URL does not leak",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix network\n[retries]: https://example.com\nconfig" }),
  "Fix network config",
  "reference definition embedded between content lines is stripped; URL does not leak",
);

// Unicode subdivision flags are emoji tag sequences: a pictograph followed by
// tag characters U+E0020–U+E007E and cancel tag U+E007F.
{
  const englandFlag = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
  assert.equal(
    chatSummaryTitle({ userText: `${englandFlag} Fix parser ${englandFlag}` }),
    "Fix parser",
    "Unicode emoji tag sequences are removed at title edges",
  );
}

// ── Task 2 sanitizer issue 3: lone tag chars at title edges ───────────────────
// Tag chars (U+E0020–U+E007F) that appear without a preceding base pictographic
// are invisible and must be stripped at title edges. They appear e.g. when only
// part of a subdivision-flag sequence is present. Middle emoji are unaffected.
{
  // Lone CANCEL TAG (U+E007F) at start — invisible garbage.
  assert.equal(
    stripLeadingTrailingEmoji("\u{E007F}Fix parser"),
    "Fix parser",
    "lone cancel tag (U+E007F) at title start is stripped",
  );
  // Lone tag letter (U+E0067 = TAG LATIN SMALL LETTER G) at end.
  assert.equal(
    stripLeadingTrailingEmoji("Fix parser\u{E0067}"),
    "Fix parser",
    "lone tag char (U+E0067) at title end is stripped",
  );
  // Orphan tag sequence at start (multiple tag chars, no base pictographic).
  assert.equal(
    stripLeadingTrailingEmoji("\u{E0067}\u{E0062}\u{E007F}Fix parser"),
    "Fix parser",
    "orphan tag-char sequence at title start is stripped",
  );
  // Via chatSummaryTitle: the same cleanup runs through the formatter pipeline.
  assert.equal(
    chatSummaryTitle({ userText: "\u{E0067}Fix parser" }),
    "Fix parser",
    "lone tag char at start of userText is stripped via chatSummaryTitle",
  );
  // A full subdivision-flag emoji in the MIDDLE of a title is not touched.
  {
    const walesFlag = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}";
    assert.equal(
      stripLeadingTrailingEmoji(`Fix ${walesFlag} parser`),
      `Fix ${walesFlag} parser`,
      "tag sequence inside a middle emoji is not consumed by edge cleanup",
    );
  }
}
assert.equal(
  lineTitle({ userText: "one two three four five six seven eight" }),
  "One two three four five six seven…",
  "word-limit truncation appends an ellipsis to the final retained word",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix parser…" }),
  "Fix parser",
  "a source ellipsis is removed when the formatter does not truncate",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix parser. …" }),
  "Fix parser",
  "spaced source sentence punctuation and ellipsis do not survive normalization",
);
assert.equal(
  chatSummaryTitle({ userText: "Plan… then execute" }),
  "Plan then execute",
  "an intra-text Unicode ellipsis is removed when no truncation occurs",
);
assert.equal(
  chatSummaryTitle({ userText: "Plan... then execute" }),
  "Plan then execute",
  "an intra-text ASCII ellipsis is removed when no truncation occurs",
);
assert.equal(
  chatSummaryTitle({ userText: "\u201CFix parser 🎉\u201D" }),
  "\u201CFix parser\u201D",
  "edge emoji immediately before a closing quote is stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "\u201CFix 🎉 parser\u201D" }),
  "\u201CFix 🎉 parser\u201D",
  "meaningful emoji inside quoted title text is preserved",
);
assert.equal(
  chatSummaryTitle({ userText: "(Fix parser 🎉)" }),
  "(Fix parser)",
  "edge emoji is removed without consuming a closing delimiter",
);
assert.equal(
  chatSummaryTitle({ userText: "<https://example.com>" }),
  null,
  "a Markdown URL autolink is stripped without leaking angle-bracket syntax",
);
assert.equal(
  chatSummaryTitle({ userText: "Read <https://example.com> docs" }),
  "Read docs",
  "an inline Markdown URL autolink is removed without disturbing surrounding text",
);
assert.equal(
  lineTitle({ userText: "one two three four five six seven. eight" }),
  "One two three four five six seven…",
  "word-limit truncation replaces retained sentence punctuation with exactly one ellipsis",
);
assert.equal(
  lineTitle({ userText: "Alpha bravo charlie delta echo. foxtrotlong" }),
  "Alpha bravo charlie delta echo…",
  "character-limit truncation replaces retained sentence punctuation with exactly one ellipsis",
);
{
  const title = lineTitle({
    userText: "alpha bravo charlie delta echo foxtrot golf hotel",
  });
  assert.equal(title, "Alpha bravo charlie delta echo foxtrot…");
  assert.ok(title.length <= MAX_SUMMARY_TITLE_LENGTH, "word-truncated title remains within the character cap");
  assert.ok(
    title.replace(/…$/, "").split(/\s+/).length <= 7,
    "attached ellipsis does not add a word",
  );
}

// ── Issue 1: Linear link/image scanner — malformed/adversarial inputs ────────
// Long inputs assert deterministic correctness rather than wall-clock timing.
{
  const longDestination = `https://example.test/${"a".repeat(5000)}`;
  assert.equal(
    chatSummaryTitle({ userText: `[Fix parser](${longDestination}) safely` }),
    "Fix parser safely",
    "a valid link is parsed before the generated-title source is clamped",
  );
}
{
  const malformedLink = "[Docs](https://x.test/" + "b".repeat(5000);
  assert.equal(
    chatSummaryTitle({ userText: malformedLink }),
    "Docs",
    "a long unclosed destination is discarded without leaking URL text",
  );
}
{
  const nestedDest = "[label](" + "(".repeat(80) + "a".repeat(200) + ")".repeat(80) + ")";
  assert.equal(
    chatSummaryTitle({ userText: nestedDest }),
    "Label",
    "deeply nested balanced destinations reduce to their label",
  );
}
assert.equal(
  chatSummaryTitle({
    userText: '[Docs](https://x.test/a_(b) "see ) details") safely',
  }),
  "Docs safely",
  "parentheses inside an optional quoted link title do not terminate the destination or leak title text",
);
{
  const malformedAtManualLimit = `[Docs](${"a".repeat(113)}`;
  assert.equal(malformedAtManualLimit.length, 120, "performance fixture stays at the manual-title limit");
  const startedAt = performance.now();
  for (let iteration = 0; iteration < 200; iteration++) {
    assert.equal(
      chatSummaryTitle({ userText: malformedAtManualLimit }),
      "Docs",
      "an unclosed destination is safely reduced to its label",
    );
  }
  assert.ok(
    performance.now() - startedAt < 3_000,
    "manual-length malformed links are processed repeatedly without catastrophic backtracking",
  );
}
assert.equal(
  chatSummaryTitle({ userText: "[outer [inner]](https://example.test)" }),
  "Outer inner",
  "nested brackets in a link label are flattened to plain text",
);
assert.equal(
  chatSummaryTitle({ userText: "[a [b [c]]](x)" }),
  "A b c",
  "deeply nested link labels are flattened without leaking bracket artifacts",
);
assert.equal(
  chatSummaryTitle({ userText: "[outer \\[inner\\]](https://example.test)" }),
  "Outer inner",
  "escaped brackets do not terminate the label scan or leak Markdown escapes",
);
assert.equal(
  chatSummaryTitle({ userText: "[\\*literal\\*](x)" }),
  "Literal",
  "CommonMark-escaped emphasis punctuation does not leak backslashes",
);
assert.equal(
  chatSummaryTitle({
    userText: "[\\#hash \\+plus \\@at \\{brace\\}](x)",
  }),
  "#hash +plus @at {brace}",
  "CommonMark-escapable punctuation is unescaped",
);
assert.equal(
  chatSummaryTitle({
    userText: "[escaped \\[brackets\\] \\\\backslash](x)",
  }),
  "Escaped brackets \\backslash",
  "escaped brackets and backslashes do not leak Markdown escapes",
);
assert.equal(
  chatSummaryTitle({ userText: "[\\#hash]" }),
  "#hash",
  "shortcut labels unescape CommonMark punctuation consistently",
);
assert.equal(
  chatSummaryTitle({ userText: "[\\+plus][reference]" }),
  "+plus",
  "full reference labels unescape CommonMark punctuation consistently",
);
assert.equal(
  lineTitle({ userText: "Fix \\#hash but keep \\alpha" }),
  "Fix #hash but keep \\alpha",
  "CommonMark punctuation escapes are removed without consuming non-punctuation escapes",
);
assert.equal(
  lineTitle({ userText: "Keep ordinary [bracket prose intact" }),
  "Keep ordinary bracket prose intact",
  "an unmatched prose bracket is sanitized without discarding its content",
);
assert.equal(
  lineTitle({ userText: "Keep ordinary [bracket] prose intact" }),
  "Keep ordinary bracket prose intact",
  "ordinary balanced bracket prose keeps all visible words",
);
assert.equal(
  chatSummaryTitle({ userText: "[outer [inner]](https://example.test/unclosed" }),
  "Outer inner",
  "an unclosed destination after a nested label keeps only the safe visible label",
);
assert.equal(
  chatSummaryTitle({ userText: "[a [b [c]]](unclosed" }),
  "A b c",
  "malformed destinations still emit a flattened safe label",
);
{
  const longNestedLink = `[outer [inner]](https://example.test/${"x".repeat(5_000)})`;
  assert.equal(
    chatSummaryTitle({ userText: longNestedLink }),
    "Outer inner",
    "long nested links are reduced without leaking destination text",
  );
}
{
  const depth = 5_000;
  const deeplyNestedLabel = `${"[".repeat(depth)}deep${"]".repeat(depth)}(x)`;
  const startedAt = performance.now();
  assert.equal(
    chatSummaryTitle({ userText: deeplyNestedLabel }),
    "Deep",
    "arbitrarily deep labels flatten without a depth-specific parser limit",
  );
  assert.ok(
    performance.now() - startedAt < 1_000,
    "deep balanced labels are processed linearly",
  );
}

assert.equal(
  chatSummaryTitle({ userText: '"🎉 Fix parser"' }),
  '"Fix parser"',
  "leading emoji inside straight quotes is stripped without removing the quotes",
);
assert.equal(
  chatSummaryTitle({ userText: "(👩‍💻 Fix parser)" }),
  "(Fix parser)",
  "leading ZWJ emoji inside parentheses is stripped without removing the delimiters",
);
assert.equal(
  chatSummaryTitle({ userText: '"Fix 🎉 parser"' }),
  '"Fix 🎉 parser"',
  "meaningful emoji inside delimited title text is preserved",
);

// ── Issue 2: Preserve programming symbols; strip Markdown contextually ────────
assert.equal(
  chatSummaryTitle({ userText: "C# programming" }),
  "C# programming",
  "C# symbol preserved — # is not stripped when adjacent to word char",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix #123" }),
  "Fix #123",
  "issue reference #123 preserved — # not stripped before digit",
);
assert.equal(
  chatSummaryTitle({ userText: "Handle *.ts files" }),
  "Handle *.ts files",
  "glob *.ts preserved — unpaired * not stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "**bold text**" }),
  "Bold text",
  "paired ** bold emphasis stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "*italic*" }),
  "Italic",
  "paired * italic emphasis stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "_underscored_" }),
  "Underscored",
  "paired _ emphasis stripped at word boundaries",
);
assert.equal(
  chatSummaryTitle({ userText: "snake_case naming" }),
  "Snake_case naming",
  "intra-word underscore preserved in snake_case",
);
// Heading from assistant reply — paired ** inside heading content stripped
assert.equal(
  titleFromAssistantReply("# **Fix C# parser** for #123"),
  "Fix C# parser",
  "paired ** stripped from heading; C# preserved",
);
assert.equal(titleFromAssistantReply("# **Fix parser** for #123"), "Fix parser for #123", "#123 preserved");

// ── Issue 3: Balance truncation delimiters ────────────────────────────────────
// Quoted long input: 10-word quoted prompt is truncated at 7 words; the
// leading " has no matching " in the retained stem → strip it.
{
  const quotedLong = '"Implement the new feature for the search component right now"';
  const r = lineTitle({ userText: quotedLong });
  assert.ok(r !== null, "quoted long: yields a title");
  assert.ok(r!.endsWith("…"), "quoted long: truncation ellipsis appended");
  assert.ok(!r!.startsWith('"'), 'quoted long: unmatched leading " removed after truncation');
  assert.ok(r!.length <= 40, "quoted long: ≤40 chars");
}
// Parenthesized long input: leading ( has no matching ) in retained stem.
{
  const parenLong = "(Handle the configuration right now to fix all the performance issues)";
  const r = lineTitle({ userText: parenLong });
  assert.ok(r !== null, "parens long: yields a title");
  assert.ok(r!.endsWith("…"), "parens long: truncation ellipsis appended");
  assert.ok(!r!.startsWith("("), "parens long: unmatched leading ( removed after truncation");
  assert.ok(r!.length <= 40, "parens long: ≤40 chars");
}
// Short balanced title: both delimiters present → keep both.
assert.equal(
  chatSummaryTitle({ userText: '"Short quote"' }),
  '"Short quote"',
  "balanced short: leading and closing quotes preserved",
);

// ── Issue: Direct ATX heading cleanup ────────────────────────────────────────
// #{1,6} at line start followed by whitespace is an ATX heading prefix in
// Markdown. Strip it so "# Fix parser" → "Fix parser". Non-heading hashes
// (C#, Fix #123) are mid-line and are preserved.
assert.equal(
  chatSummaryTitle({ userText: "# Fix parser" }),
  "Fix parser",
  "h1 ATX heading prefix stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "## Fix parser" }),
  "Fix parser",
  "h2 ATX heading prefix stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "###### Fix parser" }),
  "Fix parser",
  "h6 ATX heading prefix stripped from user text",
);

// ── Issue: ATX closing markers ────────────────────────────────────────────────
// "# Fix parser ###" and "## Fix parser ##" must become "Fix parser".
// Strip optional ATX closing sequence: whitespace + 1-6 hashes at end.
// Internal hashes (C#, #123) are not affected.
assert.equal(
  titleFromAssistantReply("# Fix parser ###"),
  "Fix parser",
  "ATX closing markers stripped from assistant heading (h1 opening, ### closing)",
);
assert.equal(
  titleFromAssistantReply("## Fix parser ##"),
  "Fix parser",
  "ATX closing markers stripped from assistant heading (h2 opening, ## closing)",
);
assert.equal(
  chatSummaryTitle({ userText: "# Fix parser ###" }),
  "Fix parser",
  "ATX closing markers stripped from direct user h1 heading",
);
assert.equal(
  chatSummaryTitle({ userText: "## Fix parser ##" }),
  "Fix parser",
  "ATX closing markers stripped from direct user h2 heading",
);
// Internal hashes must not be stripped — no leading whitespace before the hash.
assert.equal(
  chatSummaryTitle({ userText: "Programming in C#" }),
  "Programming in C#",
  "internal C# hash not stripped — no leading whitespace before it",
);
// Issue reference hash must not be stripped — digits follow the hash.
assert.equal(
  chatSummaryTitle({ userText: "Fix issue #123" }),
  "Fix issue #123",
  "issue ref #123 not stripped — non-hash characters follow it",
);

// ── Issue: Escaped parentheses in link destination parser ─────────────────────
// \) in a destination must not close the paren depth counter — it is part of
// the URL. \( must not open a new nesting level. Both must be skipped as
// opaque content so the scanner stays linear and never leaks URL fragments.
assert.equal(
  chatSummaryTitle({ userText: "[Docs](https://x.test/a\\)b) safely" }),
  "Docs safely",
  "escaped ) in destination not treated as closing paren — no URL fragment leak",
);
assert.equal(
  chatSummaryTitle({ userText: "[Docs](https://x.test/a\\(b)" }),
  "Docs",
  "escaped ( in destination not treated as nesting opener",
);
{
  // Long malformed input after an escaped ): consumed as unclosed destination.
  const malformedEscaped = "[Docs](https://x.test/a\\)" + "b".repeat(5000);
  assert.equal(
    chatSummaryTitle({ userText: malformedEscaped }),
    "Docs",
    "long malformed destination after escaped ) discarded without leaking content",
  );
}

// ── Issue: Nested unmatched leading delimiters after truncation ───────────────
// When truncation leaves (" or [" or any stack of openers without their
// corresponding closers in the retained stem, all must be stripped, not just
// the outermost one. The fix iterates until no unmatched leading opener remains.
{
  const nestedLong = '("Implement the new feature for the search component right now")';
  const r = lineTitle({ userText: nestedLong });
  assert.ok(r !== null, "nested delimiters long: yields a title");
  assert.ok(r!.endsWith("…"), "nested delimiters long: truncation ellipsis appended");
  assert.ok(!r!.startsWith("("), "nested delimiters long: unmatched ( stripped after truncation");
  assert.ok(!r!.startsWith('"'), 'nested delimiters long: unmatched " stripped after ( removal');
}
// Balanced short: no truncation → delimiter loop never runs → preserved.
assert.equal(
  chatSummaryTitle({ userText: '("short")' }),
  '("short")',
  "balanced short nested delimiters preserved when no truncation occurs",
);

// ── Issue: Angle-quote leading delimiter stripping after truncation ───────────
// «…» (U+00AB/U+00BB) and ‹…› (U+2039/U+203A) were missing from the closers
// map in stripUnmatchedLeadingDelimiter. After word-limit or char-limit
// truncation the closing angle quote falls outside the retained stem, leaving
// an unmatched leading opener that must be stripped.
{
  // Word-limit path: 10-word «-quoted input is truncated at 7 words;
  // the leading « has no matching » in the retained stem → strip it.
  const doubleAngleLong =
    "\u00ABImplement the new feature for the search component right now\u00BB";
  const r = lineTitle({ userText: doubleAngleLong });
  assert.ok(r !== null, "\u00AB angle-quote long: yields a title");
  assert.ok(r!.endsWith("\u2026"), "\u00AB angle-quote long: truncation ellipsis appended");
  assert.ok(
    !r!.startsWith("\u00AB"),
    "\u00AB angle-quote long: unmatched leading \u00AB removed after truncation",
  );
}
{
  // Char-limit path: 4-word ‹-quoted input (48 chars) is clamped at a word
  // boundary within 40 chars; the leading ‹ has no matching › in the retained
  // stem → strip it.
  const singleAngleLong =
    "\u2039Reconfigure the authentication synchronization\u203A";
  const r = lineTitle({ userText: singleAngleLong });
  assert.ok(r !== null, "\u2039 angle-quote long: yields a title");
  assert.ok(r!.endsWith("\u2026"), "\u2039 angle-quote long: truncation ellipsis appended");
  assert.ok(
    !r!.startsWith("\u2039"),
    "\u2039 angle-quote long: unmatched leading \u2039 removed after char-limit truncation",
  );
}
// Balanced short titles: both angle quotes present → kept intact (no truncation).
assert.equal(
  chatSummaryTitle({ userText: "\u00ABFix parser\u00BB" }),
  "\u00ABFix parser\u00BB",
  "balanced \u00AB\u00BB short: leading and closing angle quotes preserved",
);
assert.equal(
  chatSummaryTitle({ userText: "\u2039Fix parser\u203A" }),
  "\u2039Fix parser\u203A",
  "balanced \u2039\u203A short: leading and closing single angle quotes preserved",
);

// ── Issue: Common user-directed framing ──────────────────────────────────────
// "I need you to", "I want you to", "I'd like you to", "I would like you to"
// are added as `you to` extensions of existing patterns in LEADING_FILLER_RE.
// "I need help" (no "you to") is not matched and is preserved.
assert.equal(
  chatSummaryTitle({ userText: "I need you to fix parser errors" }),
  "Fix parser errors",
  "I need you to stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "I want you to fix parser errors" }),
  "Fix parser errors",
  "I want you to stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "I'd like you to fix parser errors" }),
  "Fix parser errors",
  "I'd like you to stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "I would like you to fix parser errors" }),
  "Fix parser errors",
  "I would like you to stripped from user text",
);
assert.equal(
  chatSummaryTitle({ userText: "I need help with parsers" }),
  "Help with parsers",
  "I need help keeps the help: one topic word alone would name too little",
);

// ── P2: Markdown email autolink ───────────────────────────────────────────────
// <user@example.com> is a valid Markdown autolink whose content (the address
// itself) IS useful. Strip the angle brackets but preserve the address text,
// unlike URL autolinks whose destination is always discarded.
assert.equal(
  chatSummaryTitle({ userText: "<user@example.com>" }),
  "User@example.com",
  "bare Markdown email autolink: angle brackets stripped, address text preserved",
);
assert.equal(
  chatSummaryTitle({ userText: "Contact <user@example.com> now" }),
  "Contact user@example.com now",
  "inline Markdown email autolink: angle brackets stripped, address stays lowercase",
);
assert.equal(
  chatSummaryTitle({ userText: "<https://example.com>" }),
  null,
  "URL autolink is still fully stripped (no content preserved)",
);

// ── P2: Fullwidth full stop U+FF0E stripped at sentence end ──────────────────
// U+FF0E (FULLWIDTH FULL STOP ．) is a sentence-ending character that must be
// stripped from title ends, just like its ASCII counterpart and 。！？.
assert.equal(
  chatSummaryTitle({ userText: "Fix parser\uFF0E" }),
  "Fix parser",
  "fullwidth full stop U+FF0E stripped from bare title end",
);
assert.equal(
  chatSummaryTitle({ userText: '"Fix parser\uFF0E"' }),
  '"Fix parser"',
  "fullwidth full stop before closing quote stripped; quote preserved",
);
// U+FF0E must not survive truncation (same contract as . before ellipsis).
{
  const fullwidthTrunc = lineTitle({
    userText: "one two three four five six seven eight\uFF0E",
  });
  assert.ok(fullwidthTrunc !== null, "fullwidth-stop truncation: yields a title");
  assert.ok(
    !fullwidthTrunc!.includes("\uFF0E"),
    `fullwidth stop removed before truncation ellipsis, got "${fullwidthTrunc}"`,
  );
  assert.ok(fullwidthTrunc!.endsWith("…"), "truncation ellipsis appended after fullwidth stop stripped");
}

// ── P2: Edge emoji after opening quotes ──────────────────────────────────────
// Emoji immediately following an opening delimiter (quote, paren, bracket)
// must be stripped while the delimiter itself is preserved.
assert.equal(
  chatSummaryTitle({ userText: '"🎉 Fix parser"' }),
  '"Fix parser"',
  "leading emoji after straight double-quote stripped; quote preserved",
);
assert.equal(
  chatSummaryTitle({ userText: "(\uD83D\uDC69\u200D\uD83D\uDCBB Fix parser)" }),
  "(Fix parser)",
  "leading ZWJ emoji after opening paren stripped; paren preserved",
);
assert.equal(
  chatSummaryTitle({ userText: '"\uD83C\uDF89 Fix 🎉 parser"' }),
  '"\uD83C\uDF89 Fix 🎉 parser"'.replace(/^"\uD83C\uDF89 /, '"'),
  "leading emoji after quote stripped; meaningful mid-title emoji preserved",
);

// ── P2: VS15 keycap sequences stripped at edges ──────────────────────────────
// Keycap sequences with the text-presentation selector VS15 (U+FE0E) instead
// of VS16 (U+FE0F) must also be consumed at title edges. The EMOJI_SEQUENCE
// matcher handles [#*0-9][\uFE0F\uFE0E]?\u20E3 so both variation selectors
// (and no selector at all) are covered.
assert.equal(
  chatSummaryTitle({ userText: "1\uFE0E\u20E3 Fix parser" }),
  "Fix parser",
  "leading keycap with VS15 (text presentation selector) fully stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "Fix parser #\uFE0E\u20E3" }),
  "Fix parser",
  "trailing keycap with VS15 fully stripped",
);
assert.equal(
  chatSummaryTitle({ userText: "*\uFE0E\u20E3 Fix parser" }),
  "Fix parser",
  "leading asterisk-keycap with VS15 stripped",
);
// VS16 keycap (existing contract) remains unaffected.
assert.equal(
  chatSummaryTitle({ userText: "1\uFE0F\u20E3 Fix parser" }),
  "Fix parser",
  "leading keycap with VS16 still stripped (no regression)",
);


// ── promptSubjectLine ───────────────────────────────────────────────────────
// A machine-composed brief may name itself on line 1 so the session it launches
// is tellable apart in the list (cave-dkdev). Untested when it landed (flagged
// in review on #5283), and it is the one rule here that ALREADY had to be
// tightened once: a first version keyed only on length and punctuation, which
// promoted "Hey" and "Do these:" out of ordinary human prompts. These pin the
// narrowness, because widening it silently renames real conversations.

// Accepted: the two shapes a person does not type before a blank line.
assert.equal(promptSubjectLine("Signal sweep · 5 signals\n\nResolve these 5 signals."), "Signal sweep · 5 signals");
assert.equal(promptSubjectLine("Low signal score · 1 signal\n\nResolve this signal."), "Low signal score · 1 signal");
assert.equal(promptSubjectLine("# Refactor the parser\n\nSplit it into two passes."), "Refactor the parser");
assert.equal(promptSubjectLine("### Deep heading\n\nbody"), "Deep heading");
assert.equal(promptSubjectLine("Subject · qualifier\r\n\r\nCRLF bodies count too."), "Subject · qualifier");

// Rejected: ordinary human openings. Every one of these is a real prompt shape.
assert.equal(promptSubjectLine("Hey\n\ncan you fix the login bug?"), null, "a greeting is not a title");
assert.equal(promptSubjectLine("fix the parser\n\nit breaks on empty input"), null, "a bare ask is not a title");
assert.equal(promptSubjectLine("Do these:\n\n- one\n- two"), null, "a colon lead-in is not a title");
assert.equal(promptSubjectLine("ERROR: cannot read property\n\nwhat does this mean"), null, "a pasted log is not a title");

// Rejected: shapes that look close but must not qualify.
assert.equal(promptSubjectLine("Signal sweep · 5 signals"), null, "no blank line, so nothing is named");
assert.equal(promptSubjectLine("Signal sweep · 5 signals\n\n   "), null, "a subject with no body names nothing");
assert.equal(promptSubjectLine("Broken · thing.\n\nbody"), null, "sentence punctuation means prose");
assert.equal(promptSubjectLine("wrapped line one\nwrapped line two\n\nbody"), null, "a wrapped paragraph is prose");
assert.equal(promptSubjectLine(`${"A".repeat(80)} · x\n\nbody`), null, "over the length ceiling");
assert.equal(promptSubjectLine("lower · case\n\nbody"), null, "the middot form requires a capitalised subject");
assert.equal(promptSubjectLine("#\n\nbody"), null, "a bare hash names nothing");
assert.equal(promptSubjectLine(null), null);
assert.equal(promptSubjectLine(undefined), null);

// Precedence: a self-naming brief beats the normal cleaning path outright,
// which is the whole point — the instruction below it is identical on every
// launch from the same surface.
assert.equal(
  chatTitleFromPrompt("Signal sweep · 5 signals\n\nResolve these 5 signals surfaced by your thread self-reports:"),
  "Signal sweep · 5 signals",
);
// …and a prompt that names nothing still derives exactly as it always did.
assert.equal(chatTitleFromPrompt("please fix the search bar"), "Fix the search bar");
assert.equal(
  chatSummaryTitle({ userText: "Low signal score · 1 signal\n\nResolve this low signal score." }),
  "Low signal score · 1 signal",
  "the assistant's own heading must not overrule a brief that named itself",
);

// Generated sources are sanitized before any length cap, including the
// deliberately longer self-named-brief path. These fixtures are synthetic.
{
  const generators: [string, (source: string) => string | null][] = [
    ["summary", (source) => chatSummaryTitle({ userText: source })],
    ["prompt", chatTitleFromPrompt],
    ["assistant", (source) => titleFromAssistantReply(`# ${source}`)],
  ];
  for (const [name, generate] of generators) {
    assert.equal(generate("Fix cafe\u0301 parser"), "Fix café parser", `${name}: NFC`);
    assert.equal(generate("ΐ parser")?.normalize("NFC"), generate("ΐ parser"), `${name}: capitalization stays NFC`);
    assert.equal(generate("Fix\u0000\u0007\u202E parser\u2069"), "Fix parser", `${name}: controls/bidi`);
    for (const secret of [
      `sk-proj-${"a".repeat(180)}`,
      `github_pat_${"b".repeat(90)}`,
      `AKIA${"A".repeat(16)}`,
      `AIza${"a".repeat(35)}`,
      `sk_live_${"a".repeat(24)}`,
      `xoxb-${"a".repeat(24)}`,
      `123456789:${"a".repeat(35)}`,
      `Bearer ${"a".repeat(30)}`,
      `eyJ${"a".repeat(12)}.eyJ${"b".repeat(12)}.${"c".repeat(12)}`,
      "password=hunter-test-value",
      'api_key="synthetic phrase value"',
      "client_secret=synthetic-value",
      "Authorization: Basic dXNlcjpwYXNz",
      'token={"nested": "synthetic-value", "other": "private-value"}',
      'credentials=["synthetic-value", "private-value"]',
      `ghp_${"a".repeat(24)}`,
      `Bearer ${"a".repeat(16)}`,
      "https://alice:synthetic-password@example.test/private",
      "https://alice@example.test/private",
      "https://example.test/?%61pi_key=synthetic-value",
      "https://example.test/#token=synthetic-value",
      "ssh://alice:synthetic-password@example.test/private",
      "//alice:synthetic-password@example.test/private",
      `https://example.test/private/github_pat_${"a".repeat(24)}`,
      "/private?token=synthetic-value",
      "?api_key=synthetic-value",
      "#token=synthetic-value",
    ]) {
      const title = generate(`Fix ${secret} parser`);
      assert.equal(title, "Fix parser", `${name}: strips complete known credential source`);
    }
    assert.equal(generate('Authorization: Digest response="private-response"'), null, `${name}: Digest-only input has no title`);
    // The token is not recognizable until inline markup has been rejoined.
    for (const token of [
      `sk-**proj**-${"x".repeat(180)}`,
      `sk-\`proj\`-${"x".repeat(180)}`,
      `sk-~~proj~~-${"x".repeat(180)}`,
      `sk-[proj](https://example.test)-${"x".repeat(180)}`,
      `sk-proj-${"x".repeat(12)}**${"x".repeat(12)}**`,
      `sk-proj-${"x".repeat(24)}**${"y".repeat(24)}**`,
      `ghp_${"x".repeat(35)}\`${"y".repeat(24)}\``,
      `sk-\u200Bproj-${"x".repeat(180)}`,
      `sk-<b>proj</b>-${"x".repeat(180)}`,
      `sk-<span class="hl">proj</span>-${"x".repeat(180)}`,
      `sk-<scr<script>ipt>proj</scr<script>ipt>-${"x".repeat(180)}`,
    ]) {
      assert.equal(generate(`Fix ${token} parser`), "Fix parser", `${name}: markup/control-rejoined token`);
    }
    assert.equal(generate("Fix snake_case C# #123"), "Fix snake_case C# #123", `${name}: symbols`);
    assert.equal(generate("Fix *.ts globs"), "Fix *.ts globs", `${name}: globs`);
    assert.equal(generate("Fix 👩🏽‍💻 parser"), "Fix 👩🏽‍💻 parser", `${name}: intact inner emoji`);
  }
  for (const generate of [chatTitleFromPrompt, (source: string) => chatSummaryTitle({ userText: source })]) {
    assert.equal(generate(buildPromptWithCovenIdentityCanon("Fix parser", "fixture")), "Fix parser", "real canon builder remains aligned");
    assert.equal(generate("Fix\n-----BEGIN PRIVATE KEY-----\nsynthetic key bytes\n-----END PRIVATE KEY-----\nparser"), "Fix parser");
    assert.equal(generate("Fix parser\n-----BEGIN OPENSSH PRIVATE KEY-----\nunfinished synthetic bytes"), "Fix parser");
    assert.equal(generate(`sk-proj-${"a".repeat(180)}`), null, "only secret material does not name a chat");
    assert.equal(generate('Fix token="synthetic\nmultiline private value" parser'), "Fix parser", "multiline assignment stays whole until redaction");
    assert.equal(generate("Fix token_count=12 parser"), "Fix token_count=12 parser", "safe secret-related metadata is not removed");
    assert.equal(generate('Fix Authorization: Digest username="alice", nonce="private-nonce", response="private-response"\nparser'), "Fix parser", "Digest header fields never become metadata");
    assert.equal(generate('Fix Proxy-Authorization: Custom response="private-response", nonce="private-nonce"\nparser'), "Fix parser", "parameterized authorization schemes remain whole");
    assert.equal(generate("Session: restore state"), "Session: restore state", "ordinary colon prose stays intact");
    assert.equal(generate("Token: parser"), "Token: parser", "ordinary token heading stays intact");
    assert.equal(generate(`Fix <A ${'""'.repeat(20_000)}`), "Fix", "unterminated quoted attributes are consumed without backtracking");
  }
}

// Hidden prompt/reasoning/tool content is not a title source, even when it has
// a plausible heading or a complete self-named brief of its own.
{
  const wrappers = [
    ["FAMILIAR_CONTRACT", ""],
    ["KNOWLEDGE_VAULT", ""],
    ["INSTRUCTIONS", ""],
    ["system", ' role="system"'],
    ["system-reminder", ""],
    ["identity", ""],
    ["runtime", ""],
    ["canon", ""],
    ["thinking", ""],
    ["thinking", ' note="a < b"'],
    ["thinking", ' note="a > b"'],
    ["think", ""],
    ["reasoning", ""],
    ["analysis", ""],
    ["tool_call", ' name="bash"'],
    ["tool_result", ""],
  ];
  for (const [tag, attrs] of wrappers) {
    const hidden = `<${tag}${attrs}>\n# Hidden subject\n\nHidden body\n</${tag}>`;
    assert.equal(chatSummaryTitle({ userText: `${hidden}\nFix parser` }), "Fix parser", `${tag}: summary`);
    assert.equal(chatTitleFromPrompt(`${hidden}\nFix parser`), "Fix parser", `${tag}: prompt`);
    assert.equal(titleFromAssistantReply(`${hidden}\n# Visible heading`), "Visible heading", `${tag}: heading`);
    assert.equal(titleFromAssistantReply(`<${tag}${attrs}>\n# Still hidden`), null, `${tag}: unclosed`);
  }
  assert.equal(
    titleFromAssistantReply("<thinking><thinking>nested</thinking>\n# Still hidden\n</thinking>\n# Visible heading"),
    "Visible heading",
    "same-tag nesting stays hidden until the outer block closes",
  );
  assert.equal(chatSummaryTitle({ userText: "<!-- # Hidden subject -->\nFix parser" }), "Fix parser");
  assert.equal(titleFromAssistantReply("<!--\n# Hidden unfinished comment"), null);
  const wrapped = [
    "Runtime filesystem boundary:\n- hidden path",
    "Current user message:\nCoven identity canon (binding):\n- hidden identity",
    "Current user message:\n# Signal review · parser regressions\n\nResolve the task",
  ].join("\n\n");
  for (const generate of [chatTitleFromPrompt, (source: string) => chatSummaryTitle({ userText: source })]) {
    assert.equal(generate(wrapped), "Signal review · parser regressions", "nested runtime/canon preambles removed");
    assert.equal(generate("Runtime filesystem boundary:\n- hidden path"), null, "no user boundary means no title");
    assert.equal(generate("Coven identity canon:\n- hidden identity"), null, "no canon body leakage");
  }
}

{
  const longSubject = "Signal resolution review · 5 independent parser regression signals";
  assert.ok(longSubject.length > MAX_SUMMARY_TITLE_LENGTH && longSubject.length <= 72);
  for (const generate of [promptSubjectLine, chatTitleFromPrompt, (source: string) => chatSummaryTitle({ userText: source })]) {
    assert.equal(generate(`${longSubject}\n\nResolve these signals`), longSubject, "named brief keeps explicit long subject");
    assert.equal(
      generate("# Café\u202E parser · token=synthetic-value review\n\nResolve the task"),
      "Café parser · review",
      "named brief is sanitized without the generic summary formatter",
    );
    assert.equal(generate(`# Fix sk-**proj**-${"a".repeat(150)} parser\n\nResolve the task`), "Fix parser");
  }
  assert.equal(normalizeChatTitle("x".repeat(130)), "x".repeat(120), "manual titles retain their 120-code-unit policy");
  assert.equal(normalizeChatTitle("token=manually-chosen-label"), "token=manually-chosen-label", "generated redaction does not rewrite manual titles");
}

// Legacy caps still count UTF-16 units, but no truncation may bisect a grapheme.
{
  const stem = "界".repeat(61);
  for (const grapheme of ["👩🏽‍💻", "🇺🇸", "a\u0308\u0301", "क्\u200Dष"]) {
    const source = `${stem}${grapheme}終わり`;
    const result = chatTitleFromPrompt(source);
    assert.ok(result !== null && result.length <= 64, "prompt cap remains 64 UTF-16 units");
    const kept = result.replace(/…$/, "");
    const boundaries = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(source.normalize("NFC"))]
      .map(({ index, segment }) => index + segment.length);
    assert.ok(boundaries.includes(kept.length), "prompt truncation lands on a complete grapheme boundary");
  }
  assert.equal(
    lineTitle({ userText: `${"界".repeat(32)} 👩🏽‍💻 parser` }),
    `${"界".repeat(32)}…`,
    "summary keeps the existing 40-code-unit cap and word-boundary truncation",
  );
}

// A cut-off summary title can be shown at more length, from the same opening
// message and through the same cleaning, so the short title is its prefix.
{
  const prompt =
    "Can you close issue #99 if #153 fully covers it, and leave a note on #153 saying which parts moved over? Then check the board.";
  const summary = legacyChatSummaryTitle(prompt);
  const opening = chatOpeningTitle(prompt);
  assert.equal(summary, "Close issue #99 if #153 fully covers…");
  assert.ok(opening !== null && opening.startsWith("Close issue #99 if #153 fully covers it"), opening ?? "no opening title");
  assert.ok(opening.length <= MAX_OPENING_TITLE_LENGTH, "opening keeps its own cap");
  assert.equal(expandedChatTitle(summary, opening), opening, "a cut-off auto title expands");

  assert.equal(chatOpeningTitle("please fix the parser"), "Fix the parser", "short openings are cleaned the same way");
  assert.equal(chatOpeningTitle(""), null);
  assert.equal(chatOpeningTitle(null), null);
  assert.equal(
    chatOpeningTitle("Use key sk-proj-abcdefghijklmnopqrstuvwxyz0123456789 for the deploy script today"),
    "Use key for the deploy script today",
    "secrets stay redacted",
  );
  const long = chatOpeningTitle(`Review ${"the very long opening message ".repeat(20)}`);
  assert.ok(long !== null && long.endsWith("…") && long.length <= MAX_OPENING_TITLE_LENGTH, "long openings are cut with an ellipsis");

  // Only a genuine shortening of the opening expands.
  assert.equal(expandedChatTitle("Close issue #99 if #153 fully covers it", opening), null, "a title without an ellipsis is kept");
  assert.equal(expandedChatTitle("My own name for this…", opening), null, "a title the user chose is kept");
  assert.equal(expandedChatTitle("Close issue #99 if #153 fully cov…", opening), null, "a stem that ends mid-word does not match");
  assert.equal(expandedChatTitle("close  issue #99 if #153 FULLY covers…", opening), opening, "case and spacing do not matter");
  assert.equal(expandedChatTitle("Fix the parser…", "Fix the parser"), null, "nothing longer to show");
  assert.equal(expandedChatTitle(summary, null), null);

  // #7104: a short name has no "…", so it expands only when the caller knows
  // the name was made from this opening, and only while that name still stands.
  const short = chatSummaryTitle({ userText: prompt });
  assert.equal(short, "Close issue #99");
  assert.equal(expandedChatTitle(short, opening, short), opening, "a short name made from the opening expands");
  assert.equal(expandedChatTitle(short, opening), null, "the same words without that knowledge are kept");
  assert.equal(expandedChatTitle("Issue cleanup", opening, short), null, "a rename wins");
  assert.equal(expandedChatTitle("Fix the parser", "Fix the parser", "Fix the parser"), null, "nothing longer to show");
  // Only the start of a very long message is read; the line is the same.
  assert.equal(
    chatOpeningTitle(`${prompt} ${"x ".repeat(200_000)}`),
    "Close issue #99 if #153 fully covers it, and leave a note on #153 saying which parts moved over? Then check the board…",
    "a huge paste reads only its start, and is shown as cut",
  );
  assert.equal(expandedChatTitle("…", opening), null);
}

console.log("cave-chat-titles.test.ts ok");
