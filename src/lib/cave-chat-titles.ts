import { COVEN_IDENTITY_CANON_HEADER } from "./coven-identity-canon.ts";
import { relativeTime } from "./daily-report.ts";
import { stripInlineMarkdown } from "./plain-text-preview.ts";
import { redact } from "./redact.ts";
import { namesNothing, SHORT_TITLE_MAX_WORDS, shortTitleFromText } from "./chat-short-title.ts";
import { REDACTED_SECRET, redactSecretText, scanAuthorizationCredential } from "./secret-redaction.ts";

type SessionLike = {
  id: string;
  title: string;
};

export const MAX_CHAT_TITLE_LENGTH = 120;

// Strip complete emoji grapheme sequences at title edges without treating plain
// digits, #, or * as emoji. This covers:
//   - keycaps such as 1️⃣ ([#*0-9] + optional VS16 + U+20E3)
//   - variation selectors VS15 (U+FE0E, text presentation) and VS16 (U+FE0F)
//   - Fitzpatrick skin-tone modifiers (Emoji_Modifier)
//   - tag sequences used for regional-indicator flag sequences
//   - ZWJ compounds such as 👩‍💻 and multi-member family sequences 👨‍👩‍👧‍👦
const PICTOGRAPHIC = String.raw`(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})`;
const EMOJI_TAG_SEQUENCE = String.raw`(?:[\u{E0020}-\u{E007E}]+\u{E007F})`;
// VS15 (U+FE0E) requests text presentation; VS16 (U+FE0F) requests emoji
// presentation. Both must be consumed as part of the preceding base character
// so they do not leak into the stripped output (e.g. "❤︎ Fix" → "Fix").
const EMOJI_COMPONENT = String.raw`${PICTOGRAPHIC}(?:\uFE0F|\uFE0E|\p{Emoji_Modifier})?(?:${EMOJI_TAG_SEQUENCE})?`;
const EMOJI_SEQUENCE = String.raw`(?:[#*0-9][\uFE0F\uFE0E]?\u20E3|${EMOJI_COMPONENT}(?:\u200D${EMOJI_COMPONENT})*)`;
// Lone tag characters (U+E0020–U+E007F) at a title edge are invisible garbage
// that can be left behind when a subdivision-flag sequence is only partially
// present (e.g. tag chars without a preceding base pictographic). They must be
// consumed at edges without touching tag chars inside a meaningful middle emoji.
const LONE_TAG_CHAR = String.raw`[\u{E0020}-\u{E007F}]`;
const LEADING_EMOJI_RE = new RegExp(String.raw`^(?:\s|${EMOJI_SEQUENCE}|${LONE_TAG_CHAR})+`, "gu");
const TITLE_OPENING_DELIMITER = String.raw`['"(\[{\u2018\u2019\u201C\u201D\u2039\u00AB]`;
const LEADING_DELIMITED_EMOJI_RE = new RegExp(
  String.raw`^((?:${TITLE_OPENING_DELIMITER})+)\s*(?:${EMOJI_SEQUENCE}|${LONE_TAG_CHAR})(?:\s|${EMOJI_SEQUENCE}|${LONE_TAG_CHAR})*`,
  "u",
);
const TITLE_CLOSING_DELIMITER = String.raw`['")\]}\u2018\u2019\u201C\u201D\u203A\u00BB]`;
const TRAILING_EMOJI_RE = new RegExp(
  String.raw`(?:\s|${EMOJI_SEQUENCE}|${LONE_TAG_CHAR})+(?=(?:${TITLE_CLOSING_DELIMITER})*$)`,
  "gu",
);
export function stripLeadingTrailingEmoji(title: string): string {
  return title
    .replace(LEADING_EMOJI_RE, "")
    .replace(LEADING_DELIMITED_EMOJI_RE, "$1")
    .replace(TRAILING_EMOJI_RE, "")
    .trim();
}

export function normalizeChatTitle(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const title = input.trim().replace(/\s+/g, " ");
  if (!title) return null;
  return title.slice(0, MAX_CHAT_TITLE_LENGTH);
}

const MAX_PROMPT_TITLE_LENGTH = 64;

// High-precision lead-ins that carry no information in a title: politeness and
// explicit request framing. Stripped (case-insensitively, repeatedly) from the
// front so "please fix the search bar" → "Fix the search bar" and "can you add
// a youtube viewer" → "Add a youtube viewer". Deliberately conservative —
// content-initial words like "now"/"just"/"and" are left alone to avoid eating
// real titles ("Now and Then is a Beatles song …").
const LEADING_FILLER_RE =
  /^(?:please|pls|plz|kindly|can you|could you|would you|will you|can we|could we|would we|let'?s|i (?:want|need|wanna)(?: you)? to|i'?d like(?: you)? to|i would like(?: you)? to|help me(?: to)?|go ahead(?: and)?)\b[\s,:;.!?\-–—]*/i;

// Trailing politeness ("restart it please", "fix this, thanks").
const TRAILING_FILLER_RE =
  /[\s,;.!?\-–—]*\b(?:please|pls|plz|kindly|thanks|thank you|thx|ty)\b[\s.!?]*$/i;

/** Strip conversational filler from a prompt so it reads like a title: drop
 *  leading politeness/request framing and trailing politeness, then capitalize.
 *  Falls back to the raw (whitespace-collapsed) prompt when stripping would
 *  leave nothing meaningful. */
export function cleanPromptForTitle(prompt: string): string {
  const normalized = prompt.trim().replace(/\s+/g, " ");
  let s = normalized;
  let prev = "";
  while (s && s !== prev) {
    prev = s;
    s = s.replace(LEADING_FILLER_RE, "");
  }
  s = s.replace(TRAILING_FILLER_RE, "").trim();
  if (s.length < 3) return normalized;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * A prompt that NAMES ITSELF keeps its own name (cave-dkdev).
 *
 * A machine-composed brief — a signal-resolution launch, a board handoff, any
 * generated seed prompt — opens with the instruction, because that is what the
 * familiar has to read first. Every brief from the same launcher therefore
 * opens with the SAME instruction, and a title derived from its opening words
 * is identical across all of them: the Sessions list filled with rows reading
 * "Resolve these 2 signals surfaced by…", "Resolve these 5 signals surfaced
 * by…", truncated before the only words that differed.
 *
 * So a brief may state its subject on the first line, separated from the body
 * by a blank line. That line becomes the title — the discriminator, decided at
 * write time by the surface that knows what it launched, rather than salvaged
 * at render time from prose written for someone else.
 *
 * Deliberately narrow, because a human's first line is very often NOT a title:
 * "Hey", "fix the parser", "Do these:" are all real openings that a looser
 * rule happily promoted to a session name. Length and punctuation checks alone
 * did not separate the two populations, so the line must additionally carry a
 * shape a person does not type by accident before a blank line — a markdown
 * heading, or the middot-qualified subject grammar these briefs are written in
 * ("Signal sweep · 5 signals"). Everything else falls through to the normal
 * derivation, which is the safe default: a slightly long title beats a wrong
 * one.
 */
const MAX_SUBJECT_LINE_LENGTH = 72;

/** `# Heading` — unambiguous, and never the first line of a typed message. */
const SUBJECT_HEADING_RE = /^#{1,6}\s+\S/;

/** `Subject · qualifier` — the composed-brief grammar. Requires the middot
 *  specifically: a hyphen or colon is ordinary typing, U+00B7 is not. */
const SUBJECT_QUALIFIED_RE = /^[A-Z][^\n]*\s·\s\S/;

export function promptSubjectLine(prompt: string | null | undefined): string | null {
  const source = normalizeGeneratedTitleSource(prompt);
  if (!source) return null;
  // A blank line is the separator, so a prompt without one names nothing.
  const parts = source.split("\n\n");
  if (parts.length < 2) return null;
  const first = parts[0].trim();
  const body = parts.slice(1).join("\n\n").trim();
  if (!first || !body) return null;
  // One line only — a wrapped paragraph before the first blank line is prose.
  if (first.includes("\n")) return null;
  if (!SUBJECT_HEADING_RE.test(first) && !SUBJECT_QUALIFIED_RE.test(first)) return null;
  // Explicit subjects share source safety, not the generic summary/filler
  // policy: their deliberate wording and longer 72-unit ceiling are retained.
  const heading = cleanGeneratedTitleText(first);
  const headingPrefixLength = first.match(/^#{1,6}\s+/)?.[0].length ?? 0;
  if (heading.length + headingPrefixLength > MAX_SUBJECT_LINE_LENGTH) return null;
  // Sentence punctuation means it is a sentence, not a heading.
  if (/[.!?]/.test(heading)) return null;
  return heading.length >= 3 ? heading : null;
}

/** Default title for a chat session started from a user prompt: the prompt
 *  cleaned of conversational filler (see cleanPromptForTitle), whitespace-
 *  collapsed and truncated to a title-sized string. The cut backs up to the
 *  last word boundary (unless that would lose too much) so the title doesn't end
 *  mid-word — "…the changes we made" not "…the changes we ma". */
export function chatTitleFromPrompt(prompt: string | null | undefined): string | null {
  // A self-naming brief wins outright: it was written to be this title, and
  // running it through the filler-stripper would only re-flatten it into the
  // instruction that follows it.
  const subject = promptSubjectLine(prompt);
  if (subject) return subject;
  const normalized = typeof prompt === "string" ? cleanGeneratedTitleText(prompt) : null;
  if (!normalized) return null;
  const cleaned = cleanPromptForTitle(normalized).normalize("NFC");
  if (cleaned.length <= MAX_PROMPT_TITLE_LENGTH) return cleaned;
  const slice = sliceAtGraphemeBoundary(cleaned, MAX_PROMPT_TITLE_LENGTH - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const trimmed = lastSpace >= MAX_PROMPT_TITLE_LENGTH * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${trimmed.trimEnd()}…`;
}

// --- Auto-naming: short summary titles -------------------------------------

/** A generated name is three or four words (#7104); see chat-short-title.ts. */
export const MAX_SUMMARY_TITLE_LENGTH = 40;
export const MAX_SUMMARY_TITLE_WORDS = SHORT_TITLE_MAX_WORDS;

/** Caps for the longer opening line a list may show when the summary title
 *  above was cut short (see chatOpeningTitle). Roughly two lines of a row. */
export const MAX_OPENING_TITLE_LENGTH = 120;
export const MAX_OPENING_TITLE_WORDS = 24;
const OPENING_SOURCE_CHARS = 1_000;

type TitleLimits = { maxLength: number; maxWords: number };
/** Limits generated names had before #7104. Only used to recognise one. */
const LEGACY_SUMMARY_TITLE_LIMITS: TitleLimits = { maxLength: 40, maxWords: 7 };

// Question/request lead-ins that frame a topic without being part of it.
// Stripped once from the front of an already filler-cleaned prompt so
// "What's the best way to cache sessions" → "Best way to cache sessions".
// Anchored and conservative — if stripping leaves nothing meaningful the
// caller keeps the unstripped text.
const QUESTION_LEAD_IN_RE =
  /^(?:what(?:['’]s| is| are)(?: the)?|how (?:do|can|would|should) (?:i|we|you)|how to|why (?:is|are|does|do|did)|where (?:is|are|can|do)|when (?:is|are|does|do|should)|who (?:is|are)|is there (?:a|any) way to|tell me about|explain(?: to me)?|show me(?: how to)?)\b[\s,:;\-–—]*/i;

// Answer-heading boilerplate: "Here is the ...", "Here are ...", "Here's the ...",
// "Here's ...", "This is a ..." Stripped once from the front of assistant heading
// text so the title names the topic, not the meta-framing.
// Covers the contraction forms with straight (') and Unicode (', ') apostrophes.
const ANSWER_HEADING_RE =
  /^(?:here\s+(?:is|are)|here['\u2018\u2019]s|this is)(?:\s+(?:a|an|the))?\s+/i;

// Boilerplate-only guard: "This is.", "Here is.", "Here's.", etc. with no content
// after the framing phrase must collapse to null, not produce a stub title.
// Checked before stripping so "This is a test" goes through normally.
const BOILERPLATE_ONLY_RE =
  /^(?:here\s+(?:is|are)|here['\u2018\u2019]s|this is)(?:\s+(?:a|an|the))?\s*[.,:;!?]?\s*$/i;

// Returns null only when no word boundary exists (lastSpace < 0), so a truly
// single over-length token with no spaces produces null and the caller keeps
// its current title. Multiword strings are always cut at the last word boundary,
// even when that boundary is early in the string — a short first word followed
// by a long second word must not collapse to null.
// Matches sentence-ending punctuation (including Unicode ellipsis U+2026) that
// immediately precedes only closing delimiter characters (straight and curly
// quotes, apostrophes, parentheses, brackets, angle-quote marks) and/or the
// end of the string. The closing delimiters are matched by a lookahead so they
// are NOT consumed — `"Fix parser."` becomes `"Fix parser"`, not `Fix parser`.
// Placing the delimiters in the lookahead also means a bare trailing punct run
// (`Fix parser.`) is handled identically: zero closing chars before `$`.
// U+203D = interrobang ‽, U+061F = Arabic question mark ؟, U+FF0E = fullwidth
// full stop ．— all sentence-ending characters not covered by ASCII .!? and
// must be stripped.
const TRAILING_TITLE_PUNCTUATION_RE =
  /[.,:;!?\u2026\u203D\u061F\u3002\uFF01\uFF1F\uFF0E][\s.,:;!?\u2026\u203D\u061F\u3002\uFF01\uFF1F\uFF0E]*(?=['")\]}\u2018\u2019\u201C\u201D\u203A\u00BB]*$)/u;
const TRAILING_TRUNCATION_PUNCTUATION_RE =
  /[.,:;!?\-–—\u2026\u203D\u061F\u3002\uFF01\uFF1F\uFF0E][\s.,:;!?\-–—\u2026\u203D\u061F\u3002\uFF01\uFF1F\uFF0E]*$/u;

function stripTrailingTitlePunctuation(text: string): string {
  return text.replace(TRAILING_TITLE_PUNCTUATION_RE, "").trimEnd();
}

function appendTruncationEllipsis(text: string): string {
  const stem = text
    .trimEnd()
    .replace(TRAILING_TRUNCATION_PUNCTUATION_RE, "")
    .trimEnd();
  return `${stem}…`;
}

function clampAtWordBoundary(text: string, maxLen: number): string | null {
  if (text.length <= maxLen) return text;
  const slice = sliceAtGraphemeBoundary(text, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace < 0) return null;
  return appendTruncationEllipsis(slice.slice(0, lastSpace));
}

function stripLineMarkdown(text: string): string {
  return text
    .replace(/^(?:\s{0,3}>\s*)+/gm, "")
    .replace(/^[\t ]*(?:[-+*]|\d{1,9}[.)])[\t ]+(?:\[[ xX]\][\t ]+)?/gm, "")
    .replace(/^\s{0,3}\[[^\]]+\]:\s+\S+.*$/gm, " ")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/[ \t]+#{1,6}[ \t]*$/gm, "");
}

const TITLE_GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function sliceAtGraphemeBoundary(text: string, maxUnits: number): string {
  let end = 0;
  for (const { index, segment } of TITLE_GRAPHEMES.segment(text)) {
    if (index + segment.length > maxUnits) break;
    end = index + segment.length;
  }
  return text.slice(0, end);
}

// Keep joiners/variation selectors used by real graphemes; remove C0/C1
// controls (except layout whitespace), bidi controls and zero-width clutter.
const UNSAFE_TITLE_CONTROLS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const HIDDEN_TITLE_BLOCK_RE = /<!--[\s\S]*?(?:-->|$)|<(\/?)(FAMILIAR_CONTRACT|KNOWLEDGE_VAULT|INSTRUCTIONS|system(?:[-_]reminder)?|identity|runtime|canon|thinking|think|reasoning|analysis|tool(?:s|[-_]call|[-_]result|[-_]use|[-_]response)?)(?=[\s/>])/gi;
const PRIVATE_KEY_BLOCK_RE = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g;
// Generic inline HTML (<b>, <code>, <span class="…">, …) — drop the tag but
// keep its text. Requires a tag-name-shaped run right after '<'/'</', so a
// Markdown autolink (<https://…>, <user@example.com>) never matches: ':' and
// '@' break the run before any '>' or attribute whitespace is reached.
function stripInlineHtmlTags(text: string): string {
  const chunks: string[] = [];
  let copiedThrough = 0;
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== "<") continue;
    let cursor = start + 1;
    if (text[cursor] === "/") cursor++;
    if (!/[A-Za-z]/.test(text[cursor] ?? "")) continue;
    while (cursor < text.length && /[A-Za-z0-9-]/.test(text[cursor])) cursor++;
    if (!/[\s/<>]/.test(text[cursor] ?? "")) continue;
    // Consume malformed nested tags together: stripping only the inner tag
    // could manufacture a new tag and leave a split credential unrecognized.
    let depth = 1;
    let quote: string | null = null;
    for (; cursor < text.length; cursor++) {
      const char = text[cursor];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === "<") {
        depth++;
      } else if (char === ">" && --depth === 0) {
        cursor++;
        break;
      }
    }
    chunks.push(text.slice(copiedThrough, start));
    copiedThrough = cursor;
    start = cursor - 1;
  }
  chunks.push(text.slice(copiedThrough));
  return chunks.join("");
}

function stripHiddenTitleSources(text: string): string {
  const visible: string[] = [];
  const stack: string[] = [];
  let cursor = 0;
  HIDDEN_TITLE_BLOCK_RE.lastIndex = 0;
  for (let match; (match = HIDDEN_TITLE_BLOCK_RE.exec(text));) {
    let end = HIDDEN_TITLE_BLOCK_RE.lastIndex;
    let selfClosing = false;
    if (match[2]) {
      // Scan attributes once, respecting quotes. A '<' or '>' inside a quoted
      // attribute must not expose the body of a hidden reasoning/tool block.
      let quote: string | null = null;
      for (; end < text.length; end++) {
        const char = text[end];
        if (quote) {
          if (char === quote) quote = null;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === ">") {
          selfClosing = text[end - 1] === "/";
          end++;
          break;
        }
      }
      HIDDEN_TITLE_BLOCK_RE.lastIndex = end;
    }
    if (stack.length === 0) visible.push(text.slice(cursor, match.index));
    if (match[2]) {
      const tag = match[2].toLowerCase();
      if (match[1]) {
        if (stack.at(-1) === tag) stack.pop();
      } else if (!selfClosing) {
        stack.push(tag);
      }
    }
    cursor = end;
  }
  if (stack.length === 0) visible.push(text.slice(cursor));
  let source = visible.join("").trim();
  // The canon/runtime builders wrap the prior prompt with this boundary.
  // No boundary means a preamble-only/unfinished source, not visible prose.
  while (CANON_TITLE_LEAK_RE.test(source) || RUNTIME_SCOPE_TITLE_LEAK_RE.test(source)) {
    const boundary = /\n[ \t]*Current user message:[ \t]*\n/.exec(source);
    if (!boundary) return "";
    source = source.slice(boundary.index + boundary[0].length).trim();
  }
  return source.replace(/^Current user message:[ \t]*\n/, "").trim();
}

function redactTitleAssignments(text: string): string {
  const assignments = /((?:\b[a-z][a-z0-9+.-]*:\/\/|[/?#])[^\s<>"'`]+)|(?:"[^"\n]+"|'[^'\n]+'|\b[A-Za-z][\w.-]*)[ \t]*[:=][ \t]*/gi;
  const chunks: string[] = [];
  let copiedThrough = 0;
  for (let match; (match = assignments.exec(text));) {
    if (match[1]) continue;
    // A plain heading such as "Session: restore state" is not an assignment.
    // Quoted JSON keys and explicit credential headers still use colons.
    if (match[0].trimEnd().endsWith(":") &&
        !/^["']/.test(match[0]) &&
        !/^(?:authorization|proxy-authorization|password|passwd|api[_-]?key|client[_-]?secret)\s*:/i.test(match[0])) continue;
    let end = assignments.lastIndex;
    while (/\s/.test(text[end] ?? "") && end < text.length) end++;
    const first = text[end];
    if (first === "[" || first === "{" || first === '"' || first === "'") {
      // Preserve a whole assignment value while checking it with the shared
      // redactor. Otherwise Markdown treats a secret array as a shortcut link,
      // exposing everything after its first quoted item.
      const stack: string[] = [];
      let quote: string | null = null;
      for (; end < text.length; end++) {
        const char = text[end];
        if (quote) {
          if (char === "\\") end++;
          else if (char === quote) quote = null;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === "[" || char === "{") {
          stack.push(char === "[" ? "]" : "}");
        } else if (char === stack.at(-1)) {
          stack.pop();
        }
        if (!quote && stack.length === 0) {
          end++;
          break;
        }
      }
    } else {
      const authorizationEnd = /^(?:proxy-)?authorization\s*[:=]/i.test(match[0])
        ? scanAuthorizationCredential(text, end)
        : undefined;
      const authorization = /^(?:Basic|Bearer)[ \t]+[^\s,;]+/i.exec(text.slice(end));
      if (authorizationEnd !== undefined) end = authorizationEnd;
      else if (authorization) end += authorization[0].length;
      else while (end < text.length && !/[\s,;]/.test(text[end])) end++;
    }
    const candidate = text.slice(match.index, end);
    assignments.lastIndex = end;
    if (!redactSecretText(candidate).includes(REDACTED_SECRET)) continue;
    chunks.push(text.slice(copiedThrough, match.index), " ");
    copiedThrough = end;
  }
  return chunks.length ? chunks.join("") + text.slice(copiedThrough) : text;
}

function redactKnownTitleTokens(text: string): string {
  return redact(text).text
    .replace(/\b(?:github_pat_|gh[pousr]_|rk-)[A-Za-z0-9_-]{20,}\b/g, " ")
    .replace(/\[REDACTED:[a-z_]+\]/gi, " ");
}

function redactGeneratedTitleSecrets(text: string): string {
  let source = text.replace(PRIVATE_KEY_BLOCK_RE, " ");
  // Discard whole credential-bearing URLs, not just the password: usernames,
  // hosts, paths and fragments need not become sidebar metadata either.
  source = source.replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|[/?#])[^\s<>"'`]+/gi, (candidate) => {
    const urlText = candidate.replace(/[)\]},.;!?]+$/, "");
    try {
      const url = new URL(urlText, "https://title.invalid");
      const parameters = [...url.searchParams, ...new URLSearchParams(url.hash.slice(1))];
      const sensitive = url.username || url.password || parameters.some(([key, value]) =>
        value && (key.toLowerCase() === "key" || redactSecretText(`${key}=${JSON.stringify(value)}`).includes(REDACTED_SECRET)),
      ) || redactKnownTitleTokens(urlText) !== urlText;
      return sensitive ? ` ${candidate.slice(urlText.length)}` : candidate;
    } catch {
      // Malformed userinfo URLs must not escape the URL parser's failure path.
      return /^[^/]*\/\/[^/\s]*@/.test(urlText) ? " " : candidate;
    }
  });
  source = redactTitleAssignments(source);
  source = source.replace(/\bBearer[ \t]+[A-Za-z0-9._~+/=-]+/gi, (credential) =>
    Object.keys(redact(credential).redactions).length > 0
      || redactSecretText(credential).includes(REDACTED_SECRET) ? " " : credential,
  );
  return redactKnownTitleTokens(source);
}

function normalizeGeneratedTitleSource(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const source = input
    .replace(/\r\n?/g, "\n")
    .replace(UNSAFE_TITLE_CONTROLS_RE, "")
    .normalize("NFC");
  // Flatten remaining inline HTML before either redaction pass: a secret can
  // otherwise be split across a tag boundary (e.g. "sk-<b>proj</b>-…") and
  // never match a contiguous-token pattern.
  return redactTitleAssignments(
    stripInlineHtmlTags(stripHiddenTitleSources(source)).replace(PRIVATE_KEY_BLOCK_RE, " "),
  ).trim() || null;
}

function isCommonMarkEscapablePunctuation(char: string): boolean {
  const code = char.charCodeAt(0);
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  );
}

function unescapeCommonMarkPunctuation(text: string): string {
  let result = "";
  for (let i = 0; i < text.length; i++) {
    if (
      text[i] === "\\" &&
      i + 1 < text.length &&
      isCommonMarkEscapablePunctuation(text[i + 1])
    ) {
      result += text[++i];
    } else {
      result += text[i];
    }
  }
  return result;
}

function flattenMarkdownLabel(label: string): string {
  let result = "";
  for (let i = 0; i < label.length; i++) {
    if (
      label[i] === "\\" &&
      i + 1 < label.length &&
      isCommonMarkEscapablePunctuation(label[i + 1])
    ) {
      const escaped = label[++i];
      result += `\\${escaped}`;
    } else if (label[i] === "[" || label[i] === "]") {
      if (result && !/\s/u.test(result[result.length - 1])) result += " ";
    } else {
      result += label[i];
    }
  }
  return result;
}

/**
 * Linear normalizer for inline Markdown image and link syntax.
 * Walks the input once: `![alt](dest)` → alt text, `[label](dest)` → label.
 * For malformed / unclosed constructs emits the safe human label text without
 * backtracking. Destination content is always discarded. Labels remain whole
 * until the post-Markdown secret check; truncating here can expose a fragment
 * of a credential whose prefix was interrupted by inline Markdown.
 */
function normalizeMarkdownInlineLinks(s: string): string {
  const len = s.length;
  if (len === 0) return s;
  let result = "";
  const append = (value: string) => {
    result += value;
  };
  let i = 0;
  while (i < len) {
    if (
      s[i] === "\\" &&
      i + 1 < len &&
      isCommonMarkEscapablePunctuation(s[i + 1])
    ) {
      append(s.slice(i, i + 2));
      i += 2;
      continue;
    }
    const isImage = s[i] === "!" && i + 1 < len && s[i + 1] === "[";
    const bracketPos = isImage ? i + 1 : i;
    if (s[bracketPos] !== "[") {
      append(s[i++]);
      continue;
    }
    const labelStart = bracketPos + 1;
    let labelEnd = -1;
    let labelDepth = 1;
    for (let k = labelStart; k < len; k++) {
      if (
        s[k] === "\\" &&
        k + 1 < len &&
        isCommonMarkEscapablePunctuation(s[k + 1])
      ) {
        k++;
        continue;
      }
      if (s[k] === "[") {
        labelDepth++;
      } else if (s[k] === "]") {
        labelDepth--;
        if (labelDepth === 0) {
          labelEnd = k;
          break;
        }
      }
    }
    if (labelEnd < 0) {
      append(flattenMarkdownLabel(s.slice(labelStart)));
      i = len;
      continue;
    }
    if (labelEnd + 1 >= len || s[labelEnd + 1] !== "(") {
      append(s.slice(i, labelEnd + 1));
      i = labelEnd + 1;
      continue;
    }
    // Scan the destination exactly once with a depth counter. This handles
    // long URLs and balanced nested parentheses without a backtracking regex.
    // Backslash-escaped characters are consumed as destination content and
    // never treated as nesting or closing delimiters.
    const destStart = labelEnd + 2;
    let depth = 1;
    let j = destStart;
    let quotedTitle: '"' | "'" | null = null;
    while (j < len && depth > 0) {
      if (s[j] === "\\") {
        j += 2; // escaped char is neither opener nor closer
        continue;
      }
      if (quotedTitle) {
        if (s[j] === quotedTitle) quotedTitle = null;
        j++;
        continue;
      }
      if (
        depth === 1 &&
        (s[j] === '"' || s[j] === "'") &&
        j > destStart &&
        /\s/.test(s[j - 1])
      ) {
        quotedTitle = s[j] as '"' | "'";
        j++;
        continue;
      }
      if (s[j] === "(") depth++;
      else if (s[j] === ")") depth--;
      j++;
    }
    const rawLabel = isImage
      ? s.slice(labelStart, labelEnd).trim()
      : s.slice(labelStart, labelEnd);
    const label = flattenMarkdownLabel(rawLabel);
    append(label);
    // A malformed destination consumes the remainder rather than exposing URL
    // text. A balanced destination resumes immediately after its closing `)`.
    i = depth === 0 ? j : len;
  }
  return result;
}

/** Remove unmatched leading opening delimiters when their corresponding closers
 *  are absent from the truncated stem. Applied repeatedly until no unmatched
 *  leading opener remains or the stem is balanced. Only runs when the title
 *  ends with an ellipsis (i.e. was truncated). Balanced pairs (closer present)
 *  are kept, so short balanced titles pass through unchanged. */
function stripUnmatchedLeadingDelimiter(text: string): string {
  if (text.length < 2 || !text.endsWith("…")) return text;
  const closers: Record<string, string> = {
    '"': '"', "'": "'",
    "\u201C": "\u201D", "\u2018": "\u2019",
    "\u00AB": "\u00BB", "\u2039": "\u203A",
    "(": ")", "[": "]", "{": "}",
  };
  let s = text;
  let changed = true;
  while (changed && s.length >= 2 && s.endsWith("…")) {
    changed = false;
    const closer = closers[s[0]];
    if (closer === undefined) break;
    if (s.indexOf(closer, 1) < 0) {
      s = s.slice(1).trimStart();
      changed = true;
    }
  }
  return s;
}

/** Full-source safety and Markdown cleanup, shared with explicit brief subjects. */
function cleanGeneratedTitleText(text: string): string {
  // Remove reference definitions and blockquote prefixes before line structure
  // is collapsed. Nested blockquotes are consumed as one prefix.
  let s = stripLineMarkdown(normalizeGeneratedTitleSource(text) ?? "");
  // Normalize markdown images and links linearly (no backtracking regex).
  // ![alt](dest) → alt text; [label](dest) → label; destination discarded.
  s = normalizeMarkdownInlineLinks(s);
  // Markdown URL/mailto autolinks have no human-readable label, so discard
  // the entire construct rather than leaking URL text or angle brackets.
  s = s.replace(/<(?:https?:\/\/|mailto:)[^>\s]+>/gi, " ");
  // Markdown email autolinks (<user@example.com>) carry useful content — strip
  // only the angle brackets so the address remains legible in the title.
  // RFC 5321 local-part: printable ASCII except <>@,;:\"/[]{}
  s = s.replace(/<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+)>/g, "$1");
  s = unescapeCommonMarkPunctuation(s);
  // Normalize full/collapsed reference links and shortcut reference links.
  // These simple patterns are safe (no nested quantifiers).
  s = s
    .replace(/\[([^\]]+)\]\s*\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]+)\](?!\s*\()/g, "$1");
  // Strip strikethrough: ~~text~~ → text.
  s = s.replace(/~~([^~]+)~~/g, "$1");
  // Source ellipses are prose punctuation, not a truncation signal. Remove them
  // before measuring; appendTruncationEllipsis is the only path that adds one.
  s = s.replace(/(?:\u2026|\.{3,})+/g, " ");
  // Strip paired emphasis and code spans contextually, preserving programming
  // symbols such as C#, issue refs (#123), globs (*.ts), and intra-word
  // underscores (snake_case). Only paired markers are removed; unpaired `#`,
  // `*`, and `_` that form part of meaningful content are left intact.
  // Bold: **text** or __text__
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1");
  // Italic *text*: strip only when the marker is not adjacent to a word char
  // or another * on the outside, so globs (*.ts) and ** runs are unaffected.
  s = s.replace(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, "$1");
  // Code span: `text`
  s = s.replace(/`([^`\n]+)`/g, "$1");
  // Remaining isolated backticks (incomplete code spans)
  s = s.replace(/`+/g, " ");
  // Underscore emphasis _text_: only when markers are not adjacent to
  // alphanumeric chars on the outside (preserves snake_case, C_CONSTANT, etc.).
  s = s.replace(/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g, "$1");
  // Redact whole sources AFTER rejoining Markdown and before ANY length cap.
  // Earlier token redaction can remove a recognizable prefix but leave an
  // unrecognizable secret suffix on the other side of an inline marker.
  return redactGeneratedTitleSecrets(s.normalize("NFC")).replace(/\s+/g, " ").trim();
}

/**
 * Offline line formatter: strip edge emoji, boilerplate and request framing,
 * then cap at the given words / UTF-16 units on whole grapheme/word boundaries.
 * Explicit prompt subjects bypass this policy, but not source safety.
 */
function formatGeneratedTitle(text: string, limits: TitleLimits): string | null {
  let s = cleanGeneratedTitleText(text);
  // Cleanup loop: trailing punctuation → edge emoji → leading separators exposed by
  // emoji removal → trailing punctuation again, so "🎉: Fix parser." → "Fix parser"
  // and "Fix parser 🎉." are both fully cleaned.
  // Unicode sentence-ending punct (。！？) stripped alongside ASCII .!?
  s = stripTrailingTitlePunctuation(s).trim();
  s = stripLeadingTrailingEmoji(s);
  s = s.replace(/^[\s,:;.!?\-–—]+/, "").trim(); // strip separators exposed after emoji removal
  s = stripTrailingTitlePunctuation(s).trim();
  // Boilerplate-only: "This is.", "Here is.", "Here's." → null (no meaningful fallback).
  if (BOILERPLATE_ONLY_RE.test(s)) return null;
  // Strip answer-heading boilerplate: "Here is the …", "Here are …", "Here's the …", "This is a …"
  s = s.replace(ANSWER_HEADING_RE, "").trim();
  // Strip conversational filler (leading politeness/request framing such as
  // "can you", "please") so framing is removed from any input path, not only
  // from text pre-processed through cleanPromptForTitle.
  let prev = "";
  while (s && s !== prev) {
    prev = s;
    s = s.replace(LEADING_FILLER_RE, "");
  }
  s = s.replace(TRAILING_FILLER_RE, "").trim();
  // Strip question/request lead-ins: "How do I …", "What's the best …", etc.
  s = s.replace(QUESTION_LEAD_IN_RE, "").trim();
  // Final trailing-punctuation pass in case stripping exposed new punctuation.
  // Unicode sentence-ending punct (。！？) stripped alongside ASCII .!?
  s = stripTrailingTitlePunctuation(s).trim();
  // Allow two-character acronyms such as "AI"; single chars are not meaningful.
  if (s.length < 2) return null;
  // Capitalize.
  s = (s.charAt(0).toUpperCase() + s.slice(1)).normalize("NFC");
  // Cap at the word limit and make the omission visible. The ellipsis remains
  // attached to the final retained word, so it does not increase word count.
  const words = s.split(/\s+/);
  if (words.length > limits.maxWords) {
    s = appendTruncationEllipsis(
      words
        .slice(0, limits.maxWords)
        .join(" "),
    );
  }
  // Clamp at character limit; null when no word boundary exists (prevents
  // mid-word fragments from single over-length tokens).
  const clamped = clampAtWordBoundary(s, limits.maxLength);
  if (clamped === null) return null;
  // Remove an unmatched leading opening delimiter when truncation left its
  // closer outside the retained stem (e.g. '"Implement...' → 'Implement...').
  return stripUnmatchedLeadingDelimiter(clamped);
}

const NO_LIMITS: TitleLimits = { maxLength: Infinity, maxWords: Infinity };
const SHORT_TITLE_SOURCE_LINES = 12;
/** Up to here a prompt is its own best name, whatever the reply is headed. */
const SHORT_PROMPT_LENGTH = 40;

/** The source's lines, each cleaned on its own. A line counts only when the
 *  cleaned whole contains it, so reading line by line can never show text that
 *  the whole-message secret and hidden-block passes removed. */
function safeTitleLines(source: string, whole: string): string[] {
  const visible = normalizeGeneratedTitleSource(source) ?? "";
  const prose = visible.replace(/```[^`]*(?:```|$)/g, "\n");
  const lines: string[] = [];
  for (const raw of prose.split("\n")) {
    if (!raw.trim()) continue;
    const line = cleanGeneratedTitleText(raw);
    if (line && whole.includes(line)) lines.push(line);
    if (lines.length === SHORT_TITLE_SOURCE_LINES) break;
  }
  return lines;
}

/** A three- or four-word name (chat-short-title.ts) for already-safe text. Text
 *  that short to begin with keeps its own words. */
function shortGeneratedTitle(source: string): string | null {
  const plain = formatGeneratedTitle(source, NO_LIMITS);
  if (!plain) return null;
  const whole = cleanGeneratedTitleText(source);
  if (namesNothing(whole)) return null;
  const asksWhy = /^(?:why|is it)\b/i.test(whole);
  const fits = plain.length <= MAX_SUMMARY_TITLE_LENGTH &&
    plain.split(/\s+/).length <= MAX_SUMMARY_TITLE_WORDS;
  if (fits && !asksWhy && !/https?:\/\//i.test(plain)) return plain;
  const lines = safeTitleLines(source, whole);
  let name = shortTitleFromText(lines.length ? lines : [whole]);
  while (name && name.length > MAX_SUMMARY_TITLE_LENGTH) {
    const cut = name.lastIndexOf(" ");
    name = cut > 0 ? name.slice(0, cut) : null;
  }
  return name?.normalize("NFC") ?? null;
}

/** Headings that name the reply's shape rather than the chat's subject. */
const GENERIC_HEADINGS = new Set([
  "tldr", "tl;dr", "summary", "overview", "answer", "short answer", "plan", "result", "results", "finding", "findings",
  "what i found", "what changed", "changes", "done", "next step", "next steps", "step", "steps", "introduction",
  "background", "analysis", "update", "status", "conclusion", "recommendation", "recommendations",
]);

function isGenericHeading(heading: string): boolean {
  return heading.toLowerCase().split(":").every((part) => !part.trim() || GENERIC_HEADINGS.has(part.trim()));
}

/** First markdown heading (h1–h3) in the opening lines of an assistant reply,
 *  normalized through shortGeneratedTitle. Assistant headings are often a
 *  genuine summary of a long ask ("# Retry policy options"). Null when the
 *  reply doesn't open with a usable heading. */
export function titleFromAssistantReply(assistantText: string | null | undefined): string | null {
  const source = normalizeGeneratedTitleSource(assistantText);
  if (!source) return null;
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:>\s*)+/, ""))
    .filter(Boolean)
    .slice(0, 3);
  for (const line of lines) {
    const match = /^#{1,3}\s+(.+)$/.exec(line);
    if (!match) continue;
    const formatted = shortGeneratedTitle(match[1]);
    if (formatted && !isGenericHeading(formatted)) return formatted;
  }
  return null;
}

/** Short name for a chat thread, derived from one exchange. Pure text rules,
 *  no model call: a short prompt names itself; a longer one is named by the
 *  reply's opening heading when it has a usable one, else by the prompt's own
 *  request. Null when nothing meaningful can be derived — callers keep their
 *  current title. */
export function chatSummaryTitle(input: {
  userText?: string | null;
  assistantText?: string | null;
}): string | null {
  // Same precedence as chatTitleFromPrompt: a brief that named itself already
  // decided this, and the assistant's own heading must not overrule it — the
  // launcher knows what it launched, the reply only knows what it answered.
  const subject = promptSubjectLine(input.userText);
  if (subject) return subject;
  const source = typeof input.userText === "string" ? input.userText : "";
  const prepared = cleanGeneratedTitleText(source);
  const cleaned = prepared ? cleanPromptForTitle(prepared) : null;
  const fromPrompt = cleaned ? shortGeneratedTitle(source) : null;
  if (fromPrompt && cleaned && cleaned.length <= SHORT_PROMPT_LENGTH) return fromPrompt;
  // Long prompts (or short prompts that collapsed to nothing): prefer an
  // assistant heading — often a more informative summary than the ask.
  return titleFromAssistantReply(input.assistantText) ?? fromPrompt;
}

/** The automatic name this message got before #7104 (seven words, often cut
 *  with "…"). Saved names are never rewritten to the new form; this only lets
 *  a refresh recognise one that was saved without provenance as automatic. */
export function legacyChatSummaryTitle(userText: string | null | undefined): string | null {
  const prepared = typeof userText === "string" ? cleanGeneratedTitleText(userText) : "";
  return prepared ? formatGeneratedTitle(cleanPromptForTitle(prepared), LEGACY_SUMMARY_TITLE_LIMITS) : null;
}

/** A longer line from a chat's opening message, for lists that have room for
 *  more than the summary title. Same cleaning as chatSummaryTitle's prompt path
 *  (preambles, secrets, filler, question lead-ins), with the longer caps, so a
 *  summary title cut from the same message is a prefix of this line. Null when
 *  nothing meaningful can be derived. */
export function chatOpeningTitle(userText: string | null | undefined): string | null {
  // Every chat list scan that misses the summary index runs this, and a first
  // message can be a 400 KB paste. The line keeps 120 characters, so the
  // start of the message decides it: on one real profile, a 1,000-character
  // window changed 3 of 6,300 lines (all pasted JSON) and cut the cold cost
  // from 7.0 s to 1.8 s. A line the window got wrong cannot surface, because
  // expandedChatTitle shows it only when the saved title is its prefix.
  const head = typeof userText === "string" ? userText.slice(0, OPENING_SOURCE_CHARS) : userText;
  const normalized = normalizeGeneratedTitleSource(head);
  const prepared = normalized ? cleanGeneratedTitleText(normalized) : null;
  const cleaned = prepared ? cleanPromptForTitle(prepared) : null;
  if (!cleaned) return null;
  return formatGeneratedTitle(cleaned, {
    maxLength: MAX_OPENING_TITLE_LENGTH,
    maxWords: MAX_OPENING_TITLE_WORDS,
  });
}

function comparableTitle(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The opening line to show in place of a shorter title, or null to keep the
 *  title. Two kinds of title are replaced, and a name the user chose or one
 *  taken from the reply is never one of them:
 *   - `openingTitle`, the short name made from this same opening. The caller
 *     passes it only when it knows the saved title is automatic.
 *   - a name saved before #7104 that ends in "…" and whose words begin the
 *     opening line (ignoring case and spacing, ending on a word boundary). */
export function expandedChatTitle(
  title: string | null | undefined,
  opening: string | null | undefined,
  openingTitle?: string | null,
): string | null {
  if (!title || !opening) return null;
  if (openingTitle && title.trim() === openingTitle) {
    return opening.split(/\s+/).length > title.trim().split(/\s+/).length ? opening : null;
  }
  const trimmed = title.trim();
  if (!trimmed.endsWith("\u2026")) return null;
  const stem = comparableTitle(trimmed.slice(0, -1));
  if (stem.length < 2) return null;
  const line = comparableTitle(opening);
  if (!line.startsWith(stem)) return null;
  const rest = line.slice(stem.length).replace(/\u2026$/, "");
  // Ends mid-word in the opening, or nothing more to show.
  if (!rest || /^[\p{L}\p{N}]/u.test(rest)) return null;
  if (!/[\p{L}\p{N}]/u.test(rest)) return null;
  return opening;
}

// Matches the current header ("Coven identity canon:") and legacy variants
// with a parenthetical before the colon ("Coven identity canon (binding):"),
// which ~17 historical sessions still carry. A colon-less title like
// "Coven identity canon (binding)" is a legitimate human-chosen name and
// passes through.
const CANON_TITLE_LEAK_RE = new RegExp(
  `^${COVEN_IDENTITY_CANON_HEADER.replace(/:$/, "")}\\s*(\\([^)]*\\))?\\s*:`,
);

// The other preamble the chat route prepends to every harness prompt is the
// runtime filesystem boundary (see buildRuntimeScopePreamble in
// chat-runtime-scope.ts, kept server-only — hence the literal here, tied to the
// source by session-title-canon.test.ts). Daemon-derived titles leak it as
// "Runtime filesystem boundary: - This is the local…", duplicated across every
// chat in a project. Reject it so those fall back to a neutral title.
const RUNTIME_SCOPE_TITLE_LEAK_RE = /^Runtime filesystem boundary\s*:/;

// The chat-history fallback block ("## Prior conversation **User:** …", see
// chat-history-fallback.ts) is a transcript scaffold, not a name. Daemon
// titles that start with it are rejected after markdown stripping so the row
// falls back to a neutral title instead of showing the scaffold heading.
const PRIOR_CONVERSATION_LEAK_RE = /^prior conversation\b/i;

/** Reject harness-derived titles that leaked one of the preambles the chat
 *  route prepends to every harness prompt (identity canon or runtime scope).
 *  Returns the normalized title, or null when the caller should fall back to a
 *  default. */
export function sanitizeSessionTitle(title: string | null | undefined): string | null {
  const normalized = normalizeChatTitle(title);
  if (!normalized) return null;
  if (CANON_TITLE_LEAK_RE.test(normalized)) return null;
  if (RUNTIME_SCOPE_TITLE_LEAK_RE.test(normalized)) return null;
  // Harness-derived titles can carry markdown syntax ("## Prior conversation
  // **User:** …"); rows render plain text, so strip it at this boundary.
  const plain = normalizeChatTitle(stripInlineMarkdown(normalized));
  if (!plain) return null;
  // Re-run the preamble checks on the stripped text: a heading-wrapped leak
  // ("## Runtime filesystem boundary: …") only becomes anchored once the
  // markdown is gone.
  if (CANON_TITLE_LEAK_RE.test(plain)) return null;
  if (RUNTIME_SCOPE_TITLE_LEAK_RE.test(plain)) return null;
  if (PRIOR_CONVERSATION_LEAK_RE.test(plain)) return null;
  return plain;
}

/**
 * Neutral title for an untitled session. We intentionally do NOT encode the
 * session id (the old "New Session <first-8-of-id>" was pure noise); rows are
 * disambiguated at display time by `disambiguateSessionTitles`. `sessionId` is
 * kept in the signature for call-site stability.
 */
export function defaultChatTitleForSession(_sessionId?: string | null): string {
  return "New chat";
}

export function mergeSessionTitleOverrides<T extends SessionLike>(
  sessions: T[],
  titles: Record<string, string | undefined>,
): T[] {
  return sessions.map((session) => {
    const title = normalizeChatTitle(titles[session.id]);
    return title ? { ...session, title } : session;
  });
}

/**
 * Within one rendered session list, suffix any title shared by 2+ rows with its
 * relative time so the rows stay distinguishable (two "New chat" or two
 * "Workflow: Annotate Document" sessions). Titles appearing once are returned
 * unchanged. Pure — returns a map keyed by row id.
 */
export function disambiguateSessionTitles(
  rows: { id: string; title: string; updated_at?: string | null }[],
): Map<string, string> {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.title, (counts.get(r.title) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const r of rows) {
    if ((counts.get(r.title) ?? 0) > 1) {
      const when = relativeTime(r.updated_at ?? undefined);
      out.set(r.id, when ? `${r.title} · ${when}` : r.title);
    } else {
      out.set(r.id, r.title);
    }
  }
  return out;
}
