// Three- to four-word names for chats, from text rules alone.
//
// cave-chat-titles.ts owns source safety: hidden blocks, secrets, Markdown and
// emoji are gone before any text reaches this module. What is left is prose,
// and the job here is to name it rather than cut it off: pick the clause that
// carries the request, drop the words that frame it, and keep a phrase that
// ends on its own noun ("Refactor payment webhook handler"), never on "the" or
// "for". Nothing here adds an ellipsis.
//
// The rules read English. Other languages get their opening words with no
// trailing function word, and a message with fewer than three useful words
// keeps the words it has: a rule cannot invent a topic.

export const SHORT_TITLE_MAX_WORDS = 4;
const MIN_WORDS = 3;

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));

const DETERMINERS = words(
  "a an the this that these those my our your its their his her some any all every each both another",
);
const PRONOUNS = words("i me we us you it them they he him she myself yourself itself something anything everything someone anyone everyone somebody");
const ADVERBS = words(
  "really just actually very so too quite also maybe currently basically simply properly now again still already always " +
  "here there today tonight tomorrow yesterday please carefully quickly completely totally entirely literally probably somehow " +
  "ever even suddenly constantly randomly sometimes often immediately overnight",
);
const PREPOSITIONS = words(
  "for of in on at to from into onto with without about across over under between against through during via within inside per as by like toward towards around near",
);
/** Words that start a new thought. A name stops here once it says enough. */
const CLAUSE_BREAKS = words(
  "but so because when whenever while if which who whom whose where that then than instead since unless until after before " +
  "using vs versus although though whether how why what every less more and or & + is are was were be been being has have had does do did " +
  "can could should would will must might may isn't aren't doesn't don't didn't can't won't not " +
  "asking telling saying explaining requesting covering including regarding",
);
/** Adjectives that can go first when a phrase has to lose a word. */
const WEAK_ADJECTIVES = words(
  "new old whole entire current existing latest small large big short long simple quick basic good nice great better little few several various different specific certain detailed robust",
);
// Common function words in languages these rules do not otherwise read.
const FOREIGN = words(
  "de del la el los las un una y en con para por que le les des du et dans pour sur avec der die das den dem ein eine und mit für zu von im il lo gli di e o da os um uma com si mir du ist nicht",
);
const DANGLING = new Set([
  ...DETERMINERS, ...PREPOSITIONS, ...CLAUSE_BREAKS,
  ...FOREIGN,
]);

const ACTION_VERBS = words(
  "add adjust analyze analyse apply archive ask audit automate backport book brainstorm break build bump calculate change check choose " +
  "clean clone close combine compare compile compose configure connect convert cook copy count create customize cut debug define delete deploy " +
  "describe design diagnose disable document download draft edit enable enhance estimate evaluate expand explain explore export extend extract " +
  "figure find finish fix format generate get give group handle hide host identify implement import improve increase inspect install integrate " +
  "investigate keep launch learn link list load lower make map measure merge migrate mock monitor move name open optimize optimise order organize organise " +
  "outline pick plan polish port prepare prevent print prioritize profile propose prototype prove publish pull push rank read rebase rebuild " +
  "recommend record redesign reduce refactor release remove rename render reorder replace reply reproduce research resolve restore restructure " +
  "revert review revise rewrite rotate run save scaffold schedule scrape search secure seed send separate set setup share shorten show simplify sketch " +
  "sort split speed start stop store streamline suggest summarize summarise support swap switch sync tag teach test tidy track train translate " +
  "trim troubleshoot tune turn undo unify update upgrade use validate verify visualize wire wrap write",
);
const PARTICLES = words("up out off down");

/** Heads that say little without what they are of or for: "tests", "summary". */
const GENERIC_HEADS = words(
  "test tests docs documentation summary overview plan script page list report guide notes changelog review audit analysis outline names ideas " +
  "practices checklist proposal roadmap article paper essay post presentation trip itinerary ci config schema design mockup poem haiku story comparison history",
);

/** What went wrong, as the word a name uses. */
const PROBLEM_VERBS: ReadonlyMap<string, string> = new Map(
  ("fail:failing crash:crashing hang:hanging freeze:freezing flicker:flickering break:breaking disappear:disappearing leak:leaking " +
    "stutter:stuttering lag:lagging reload:reloading reconnect:reconnecting restart:restarting overlap:overlapping scroll:scrolling jump:jumping exit:exiting")
    .split(" ")
    .flatMap((pair) => {
      const [base, gerund] = pair.split(":");
      const plural = /(?:sh|ch|x|s|z)$/.test(base) ? `${base}es` : `${base}s`;
      return [[base, gerund], [plural, gerund], [gerund, gerund]] as [string, string][];
    }),
);
const STATE_ADJECTIVES = words(
  "slow broken missing empty blank wrong stuck flaky noisy laggy unresponsive unreadable outdated inconsistent invisible unavailable misaligned expensive hot",
);
const LOWERCASE_NAMES = words("npm pnpm npx");

type Token = {
  text: string;
  key: string;
  /** Punctuation after this word ends the phrase. */
  ends: boolean;
};

const EDGE_PUNCTUATION_RE = /^[\s"'“”‘’«»‹›([{<]+|[\s"'“”‘’«»‹›)\]}>.,:;!?…‽؟。！？．]+$/gu;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const raw of text.split(/\s+/)) {
    const bare = raw.replace(EDGE_PUNCTUATION_RE, "");
    if (!/[\p{L}\p{N}]/u.test(bare)) {
      if (tokens.length) tokens[tokens.length - 1].ends = true;
      continue;
    }
    if (/^[(\[{]/.test(raw) && tokens.length) tokens[tokens.length - 1].ends = true;
    const shown = shortReference(bare);
    tokens.push({
      text: shown,
      key: shown.toLowerCase().replace(/[’]/g, "'"),
      ends: /[,;:!?)\]}‽؟。！？．]["'”’]*$/.test(raw) || /\.["'”’]*$/.test(raw),
    });
  }
  return tokens;
}

/** A path is named by its last part. */
function shortReference(word: string): string {
  if (!word.includes("/") || /[^\w@.[\]/~-]/.test(word)) return word;
  const parts = word.split("/").filter(Boolean);
  // "and/or", "client/server" are words; a path has a root, a depth or a file.
  if (parts.length < 3 && !/^[~./]/.test(word) && !/\.\w+$/.test(word)) return word;
  return parts.at(-1) ?? word;
}

/** GitHub links become what a person calls them; any other address goes. */
export function nameLinks(text: string): string {
  return text
    .replace(/https?:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/(pull|issues)\/(\d+)[^\s]*/gi, (_, repo, kind, number) =>
      `${repo} ${String(kind).toLowerCase() === "pull" ? "PR" : "issue"} #${number}`)
    .replace(/\bhttps?:\/\/[^\s<>]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Greeting, thanks and go-ahead words that name nothing on their own. */
const SMALL_TALK_RE =
  /^(?:@[\w-]+(?=[\s,])|hey+|hi+|hello|yo|thanks|thank you|thx|ok(?:ay)?|great|perfect|nice|cool|awesome|yes|yep|yeah|no|nope|sure|sounds good|looks good|lgtm|correct|agreed|please|go ahead|do (?:it|that|this|so)|ship it|continue|keep going|carry on|proceed|go on|good (?:morning|afternoon|evening)|quick question|question|btw|also|now|so|well|alright|right|and|then|next)(?=$|[\s,.!?:;–—-])[\s,.!?:;–—-]*/i;

/** Request wording around the thing asked for. */
const FRAME_RE = new RegExp(
  "^(?:" + [
    "what do you think (?:about|of)",
    "please", "kindly", "can you", "could you", "would you", "will you", "can we", "could we", "should we", "let'?s",
    "do you know", "do you think", "i was wondering", "i(?:'m| am) wondering", "wondering",
    "(?:i|we)(?:'d| would) like(?: you)? to", "(?:i|we)(?: really)? (?:want|need|have|wanna)(?: you)? to", "(?:i|we) should",
    "i(?:'m| am) trying to(?: understand| figure out)?", "we(?:'re| are) trying to", "i(?:'d| would) love to", "i need help(?: with)?", "i want", "i need",
    "help me(?: to| with)?", "help(?: with)?", "go ahead(?: and)?", "make sure(?: that| to)?", "try to", "tell me", "show me", "give me",
    "(?:take|have) a (?:quick |close )?look (?:at|into)", "look (?:at|into)", "walk me through", "figure out",
    "is there (?:an?|any) (?:\\w+ )?way to", "is it possible to", "what(?:'s| is) the best way to", "what(?:'s| is) the easiest way to",
    "how (?:do|can|would|should|could) (?:i|we|you)", "how to", "what (?:should|can|do|would) (?:i|we|you)", "where (?:do|can|should) (?:i|we)",
    "(?:i|we) think", "it (?:looks|seems)(?: like)?", "(?:i|we)(?:'m| am|'re| are| keep)? (?:getting|seeing|get|see)",
    "there(?:'s| is| are)(?: an?| some)? (?:bugs?|issues?|problems?)(?: where| with| in| that| when)?", "there(?:'s| is| are)",
    "using", "which", "what(?:'s| is| are)", "who", "where(?:'s| is| are)", "when(?:'s| is| are)",
    "explain(?: to me)?(?: how| why| what)?", "understand(?: how| why| what)?", "how(?: does| do| did| is| are)?", "do an?", "if you (?:can|could)", "if (?:we|i) (?:can|could|should)", "whether",
  ].join("|") + ")(?=$|[\\s,.:;!?])[\\s,.:;!?]*",
  "i",
);

/** When, which a name leaves out. */
const TIME_RE = /\s+(?:(?:by|before|on|for) )?(?:next|last|this) (?:week|weekend|month|quarter|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;

/** Sentences that set the scene rather than ask for something. */
const CONTEXT_RE = /^(?:i(?:'m| am|'ve| have| was| had| just| use| work)|we(?:'re| are|'ve| have| use| were)|my name|here(?:'s| is| are)|this is|for context|context|background|fyi)\b/i;
const REQUEST_RE = /^(?:please|can|could|would|will|should|help|let'?s|how|what|why|where|which|is there|is it|do you|(?:i|we) (?:want|need|would|should)|i'd)\b/i;

function peel(text: string, pattern: RegExp): string {
  let current = text;
  for (;;) {
    const next = current.replace(pattern, "").trim();
    if (next === current) return current;
    current = next;
  }
}

function peelFrames(text: string): string {
  let current = text;
  for (;;) {
    const next = peel(peel(current, SMALL_TALK_RE), FRAME_RE);
    if (next === current) return current;
    current = next;
  }
}

/** A greeting, a thank-you or a go-ahead ("Ok, do that"): no topic at all. */
export function namesNothing(source: string): boolean {
  const left = peel(source, SMALL_TALK_RE);
  return left === "" || /^\w+ (?:it|this|that|them)[.!?]?$/i.test(left) || !/[\p{L}\p{N}]/u.test(left) || /^(?:there|it|that|this|all|everyone|team|where we left off|from (?:here|there))[.!]?$/i.test(left);
}

/** Sentences and clauses, leaving "Next.js", "v1.2" and "10:30" whole. */
function clauses(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？])["'”’)]*\s+|(?<=[:;])\s+|\s+[–—-]\s+|\n+/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

function usefulWords(text: string): number {
  return tokenize(text).filter(({ key }) =>
    !DETERMINERS.has(key) && !PRONOUNS.has(key) && !ADVERBS.has(key) && !PREPOSITIONS.has(key) && !CLAUSE_BREAKS.has(key)).length;
}

/** The clause to name the chat after: a request that says what it is about,
 *  else a sentence that describes something, else whatever opens the message. */
function topicClause(parts: readonly string[]): string | null {
  let best: { part: string; score: number } | null = null;
  for (const raw of parts.slice(0, 12)) {
    const part = peel(raw, SMALL_TALK_RE);
    const bare = peelFrames(part);
    const count = usefulWords(bare);
    if (count === 0) continue;
    const asks = REQUEST_RE.test(part) || ACTION_VERBS.has(tokenize(bare)[0]?.key ?? "");
    const trying = /^(?:i(?:'m| am)|we(?:'re| are)) trying to\b/i.test(part);
    let score = count >= 2 ? 2 : 0;
    if (asks || trying) score += 2;
    else if (CONTEXT_RE.test(part)) score -= 1;
    if (!best || score > best.score) best = { part, score };
  }
  return best?.part ?? null;
}

/** Leave out the words a name does without. One that opens a new thought
 *  ("… so it works", "the query that loads", "every 30 seconds") still ends the
 *  phrase before it. */
const drop = (tokens: Token[]): Token[] => {
  const kept: Token[] = [];
  for (const token of tokens) {
    if (DETERMINERS.has(token.key) || PRONOUNS.has(token.key) || ADVERBS.has(token.key)) {
      const opens = /^(?:i|we|they|he|she)$/.test(token.key)
        || (/^(?:it|you|that|this)$/.test(token.key) && kept.length >= 2)
        || (token.key === "every" && kept.length > 0 && !(kept.length === 1 && ACTION_VERBS.has(kept[0].key)));
      if ((token.ends || opens) && kept.length) kept[kept.length - 1].ends = true;
      continue;
    }
    kept.push({ ...token });
  }
  return kept;
};

/** The words up to the next preposition, break or comma. */
function phrase(tokens: readonly Token[], from: number): { items: Token[]; next: number } {
  const items: Token[] = [];
  let index = from;
  while (index < tokens.length) {
    const token = tokens[index];
    if (PREPOSITIONS.has(token.key) || CLAUSE_BREAKS.has(token.key)) break;
    items.push(token);
    index += 1;
    if (token.ends) break;
  }
  return { items, next: index };
}

/** English names end on the word that matters, so a long phrase loses its
 *  weak adjectives first and then its front. */
function fit(items: readonly Token[], room: number): Token[] {
  // "React Server Components stream data": a run of names ends the phrase.
  let named = 0;
  while (named < items.length && /^\p{Lu}/u.test(items[named].text)) named += 1;
  let kept = named >= 2 && named < items.length && items.length > room ? items.slice(0, named) : [...items];
  for (let i = 0; kept.length > room && i < kept.length - 1;) {
    if (WEAK_ADJECTIVES.has(kept[i].key)) kept = kept.filter((_, index) => index !== i);
    else i += 1;
  }
  return kept.length > room ? kept.slice(kept.length - room) : kept;
}

const text = (items: readonly Token[]): string => items.map((item) => item.text).join(" ");

const opensOrNames = (items: readonly Token[]): boolean => items.length > 0 && !items.at(-1)!.ends;

function problemName(tokens: readonly Token[], opensWithNoun: boolean): string | null {
  // "Sidebar flickers every time I …", "Build is failing on Windows",
  // "Startup is so slow", "Checkout page keeps crashing when …".
  const { items, next } = phrase(tokens, 0);
  let subject = items;
  let after = next;
  let problem: string | null = null;
  let state = false;
  // "The checkout page throws a 500 when …" is a "checkout page 500 error".
  const throws = items.findIndex((item, index) => index > 0 && /^(?:throws?|throwing|returns?|returning)$/.test(item.key));
  if (throws > 0 && throws < items.length - 1 && (opensWithNoun || !ACTION_VERBS.has(items[0].key))) {
    const thrown = items.slice(throws + 1);
    const outcome = /^\d+$/.test(thrown.at(-1)!.key) ? `${thrown.at(-1)!.text} error` : text(fit(thrown, 2));
    return `${text(fit(items.slice(0, throws), 2))} ${outcome}`;
  }
  const last = items.findIndex((item, index) => index > 0 && PROBLEM_VERBS.has(item.key));
  if (last > 0) {
    subject = items.slice(0, last).filter((item) => !/^keeps?$/.test(item.key));
    problem = PROBLEM_VERBS.get(items[last].key) ?? null;
    after = last + 1;
  } else if (/^(?:is|are)$/.test(tokens[next]?.key ?? "") && tokens[next + 1]?.key === "missing" && !tokens[next + 1].ends && opensOrNames(items)) {
    // "Search results are missing items": what is missing is the point.
    const gap = phrase(tokens, next + 2).items;
    if (gap.length) return `${text(fit(items, 2))} missing ${text(fit(gap, 1))}`;
  } else if (/^(?:is|are|was|were|keeps?)$/.test(tokens[next]?.key ?? "") && !tokens[next - 1]?.ends) {
    const word = tokens[next + 1]?.key ?? "";
    problem = PROBLEM_VERBS.get(word) ?? null;
    if (!problem && STATE_ADJECTIVES.has(word)) {
      problem = word;
      state = true;
    }
    after = next + 2;
  } else if (tokens[next]?.key === "does" && tokens[next + 1]?.key === "nothing" && opensOrNames(items)) {
    return `${text(fit(items, 2))} does nothing`;
  } else if (/^ha(?:s|ve)$/.test(tokens[next]?.key ?? "") && /^(?:been|started)$/.test(tokens[next + 1]?.key ?? "")) {
    // "The backup job has been failing since Tuesday".
    problem = PROBLEM_VERBS.get(tokens[next + 2]?.key ?? "") ?? null;
    after = next + 3;
  } else if (items.length > 1 && STATE_ADJECTIVES.has(items.at(-1)?.key ?? "")) {
    subject = items.slice(0, -1);
    problem = items.at(-1)?.key ?? null;
    state = true;
  }
  if (!problem || subject.length === 0 || (!opensWithNoun && ACTION_VERBS.has(subject[0].key))) return null;
  if (state) {
    const named = `${problem} ${text(fit(subject, 3))}`;
    return subject.length === 1 ? `${named} issue` : named;
  }
  const head = fit(subject, 3);
  const base = `${text(head)} ${problem}`;
  const prep = tokens[after];
  if (!tokens[after - 1]?.ends && prep && /^(?:on|in|at|during)$/.test(prep.key) && head.length === 1) {
    const place = fit(phrase(tokens, after + 1).items, 1);
    if (place.length) return `${base} ${prep.text} ${text(place)}`;
  }
  return head.length === 1 ? `${base} issue` : base;
}

/** "The modal doesn't close", "Users can't log in". */
function refusalName(tokens: readonly Token[]): string | null {
  const { items, next } = phrase(tokens, 0);
  const refusal = tokens[next];
  const verb = tokens[next + 1];
  if (!items.length || items.at(-1)?.ends || !verb || refusal.ends || ACTION_VERBS.has(items[0].key)) return null;
  if (!/^(?:can't|won't|doesn't|don't|didn't|isn't|aren't)$/.test(refusal.key)) return null;
  const particle = !verb.ends && /^(?:in|up|out|off|down)$/.test(tokens[next + 2]?.key ?? "") ? [tokens[next + 2]] : [];
  return text([...fit(items, 2 - particle.length), refusal, verb, ...particle]);
}

function isForeign(source: string): boolean {
  const keys = tokenize(source).map(({ key }) => key);
  const foreign = keys.filter((key) => FOREIGN.has(key)).length;
  const english = keys.filter((key) =>
    !FOREIGN.has(key) && (DETERMINERS.has(key) || PRONOUNS.has(key) || PREPOSITIONS.has(key) || CLAUSE_BREAKS.has(key) || ACTION_VERBS.has(key))).length;
  return foreign > english;
}

function pairName(tokens: readonly Token[]): string | null {
  const between = /^differences?$/.test(tokens[0]?.key ?? "") && tokens[1]?.key === "between";
  const left = phrase(tokens, between ? 2 : 0);
  if (!(between ? /^and$/ : /^(?:vs|versus)$/).test(tokens[left.next]?.key ?? "")) return null;
  if (!between && ACTION_VERBS.has(tokens[0].key)) return null;
  const right = phrase(tokens, left.next + 1);
  if (!left.items.length || !right.items.length) return null;
  const leftWords = fit(left.items, 2);
  return `${text(leftWords)} vs ${text(fit(right.items, 3 - leftWords.length))}`;
}

function errorName(source: string): string | null {
  const match = /(?:^|\s)((?:[A-Z][A-Za-z]*)?(?:Error|Exception)):\s+(\S.*)$/.exec(source);
  if (!match || match[1].length < 6) return null;
  const file = /(?:^|[\s(/])([\w-]+\.(?:[cm]?[jt]sx?|py|rs|go|rb|java|kt|swift|css|vue|svelte|php|cs))\b/.exec(match[2]);
  if (file) return `${match[1]} in ${file[1]}`;
  const { items } = phrase(drop(tokenize(match[2])), 0);
  return items.length ? `${match[1]} ${text(items.slice(0, 3))}` : match[1];
}

function nameTokens(tokens: readonly Token[]): string {
  let verb: Token[] = [];
  let start = 0;
  if (ACTION_VERBS.has(tokens[0].key) && tokens.length > 1 && !tokens[0].ends) {
    const particle = PARTICLES.has(tokens[1].key) && tokens.length > 2;
    verb = tokens.slice(0, particle ? 2 : 1);
    start = verb.length;
    // "Debug why the socket …": the question word adds nothing after a verb.
    while (/^(?:why|how|what|whether|if|that)$/.test(tokens[start]?.key ?? "") && start < tokens.length - 1) start += 1;
  }
  const room = SHORT_TITLE_MAX_WORDS - verb.length;
  const first = phrase(tokens, start);
  if (first.items.length === 0) {
    // "Prepare for a system design interview", "Cook with chicken".
    const prep = tokens[first.next];
    if (!prep || !PREPOSITIONS.has(prep.key)) return text(tokens.slice(0, SHORT_TITLE_MAX_WORDS));
    const rest = fit(phrase(tokens, first.next + 1).items, room - 1);
    return text([...verb, prep, ...rest]);
  }

  // "Make the onboarding flow less confusing" is an improvement to the flow.
  if (verb[0]?.key === "make" && /^(?:less|more)$/.test(tokens[first.next]?.key ?? "")) {
    return `Improve ${text(fit(first.items, 3))}`;
  }

  const object = fit(first.items, room);
  const link = tokens[first.next];
  const open = !first.items.at(-1)?.ends && link !== undefined;
  const length = verb.length + object.length;
  // "a button to export the report" is a "report export button".
  const purpose = open && link.key === "to" ? tokens[first.next + 1] : undefined;
  if (purpose && ACTION_VERBS.has(purpose.key)) {
    const target = phrase(tokens, first.next + 2);
    if (verb.length !== 1 || object.length !== 1 || !target.items.length) return text([...verb, ...object]);
    return text([...verb, ...fit(target.items, 1), purpose, ...object]);
  }
  if (open && length < MIN_WORDS && /^(?:instead|when|while)$/.test(link.key)) {
    const of = tokens[first.next + 1]?.key === "of" ? 1 : 0;
    const other = phrase(tokens, first.next + 1 + of);
    const lead = [...verb, ...object, ...tokens.slice(first.next, first.next + 1 + of)];
    const space = SHORT_TITLE_MAX_WORDS - lead.length;
    if (space > 0 && other.items.length) return text([...lead, ...fit(other.items, space)]);
  }
  if (open && PREPOSITIONS.has(link.key)) {
    const target = phrase(tokens, first.next + 1);
    if (target.items.length) {
      const whole = length + 1 + target.items.length;
      if (whole <= SHORT_TITLE_MAX_WORDS) return text([...verb, ...object, link, ...target.items]);
      const generic = GENERIC_HEADS.has(object.at(-1)?.key ?? "");
      const compounds = /^(?:for|of|about)$/.test(link.key) || (link.key === "to" && generic);
      if (compounds && (object.length < MIN_WORDS || link.key === "to") && (generic || length < MIN_WORDS)) {
        // "tests for the invoice parser" is "invoice parser tests".
        const lead = generic && object.length > 1 && (verb.length || /^\d/.test(object[0].key)) ? object.slice(-1) : object;
        const space = SHORT_TITLE_MAX_WORDS - verb.length - lead.length;
        // "a checklist for launching our podcast": the podcast comes first.
        const doing = target.items.length === 2 && /^\w{2,}ing$/.test(target.items[0].key);
        if (doing && generic && space > 1) return text([...verb, target.items[1], target.items[0], ...lead]);
        // "a workout plan for someone recovering …": whom, not what.
        if (generic && object.length > 1 && verb.length && /^\w{2,}ing$/.test(target.items[0].key)) return text([...verb, ...object]);
        if (space > 0) return text([...verb, ...fit(target.items, Math.min(space, 2)), ...lead]);
      }
      if (length < MIN_WORDS) {
        const space = SHORT_TITLE_MAX_WORDS - length - 1;
        if (space > 0) return text([...verb, ...object, link, ...fit(target.items, space)]);
      }
    }
  }
  if (open && link.key === "and" && length < MIN_WORDS) {
    const other = phrase(tokens, first.next + 1);
    const space = SHORT_TITLE_MAX_WORDS - length - 1;
    if (space > 0 && other.items.length && !ACTION_VERBS.has(other.items[0].key)) {
      return text([...verb, ...object, link, ...fit(other.items, space)]);
    }
  }
  return text([...verb, ...object]);
}

function finish(name: string): string | null {
  const parts = name.split(/\s+/).filter(Boolean);
  while (parts.length > 1 && DANGLING.has(parts.at(-1)!.toLowerCase())) parts.pop();
  const joined = parts.slice(0, SHORT_TITLE_MAX_WORDS).join(" ");
  if (joined.length < 2) return null;
  return capitalize(joined);
}

/** "npm" and "iOS" keep their own spelling. */
function capitalize(name: string): string {
  return LOWERCASE_NAMES.has(name.split(" ")[0]) || /^\p{Ll}\p{Lu}/u.test(name)
    ? name
    : name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Name a chat from already-clean text. `parts` are the message's lines, in
 * order. Null when there is nothing to name it after.
 */
export function shortTitleFromText(parts: readonly string[]): string | null {
  const lines = parts.map(nameLinks).filter(Boolean);
  for (const line of lines.slice(0, 3)) {
    const error = errorName(line);
    if (error) return finish(error);
  }
  const clause = topicClause(lines.flatMap(clauses));
  if (!clause) return null;

  const allowed = /^is it (safe|ok|okay|worth|better|bad) to\s+(.+)$/i.exec(clause);
  if (allowed) {
    const { items } = phrase(drop(tokenize(allowed[2])), 0);
    if (items.length) return finish(`${allowed[1].toLowerCase()} to ${text(items.slice(0, 2))}`);
  }
  const changed = /^what(?:'s| has| have| is)? changed (?:in|since|with)\s+(.+)$/i.exec(clause);
  if (changed) {
    const { items } = phrase(drop(tokenize(changed[1])), 0);
    if (items.length) return finish(`${text(fit(items, 3))} changes`);
  }
  if (isForeign(clause)) return finish(text(tokenize(clause).slice(0, SHORT_TITLE_MAX_WORDS)));
  const why = /^why (?:is|are|was|were|does|do|did|has|have|would|can't|won't|doesn't)\s+(.+)$/i.exec(clause);
  // "Which laptop should I buy for video editing" is about the laptop.
  const choice = /^(?:which|what)\s+(.+?)\s+(?:should|do|can|would|could) (?:i|we|you)\s+\w+\s*(.*)$/i.exec(clause);
  // "figure out why the build fails": the question is about the build.
  const wonder = /^why (?:is |are |does |do )?(.+)$/i.exec(peelFrames(clause));
  const bare = why ? why[1] : wonder ? wonder[1] : choice ? `${choice[1]} ${choice[2]}` : peelFrames(clause);
  const help = /\bhelp with\s+(.+)$/i.exec(clause);
  const all = tokenize(bare.replace(TIME_RE, ","));
  const tokens = drop(all);
  if (tokens.length === 0) return null;
  // "Should we use Redis or Memcached": the choice is the topic.
  const either = tokens.findIndex(({ key }) => key === "or");
  if (either > 0 && /^(?:should|do|would|is it better)\b/i.test(clause)) {
    const from = ACTION_VERBS.has(tokens[0].key) && either > 1 ? 1 : 0;
    const [left, right] = [phrase(tokens, from), phrase(tokens, either + 1)];
    if (left.next === either && left.items.length && right.items.length) {
      const leftWords = fit(left.items, 2);
      return finish(`${text(leftWords)} vs ${text(fit(right.items, 3 - leftWords.length))}`);
    }
  }
  // "I need help with my taxes": one word alone would name too little.
  if (help && tokens.length === 1) return finish(`help with ${tokens[0].text}`);
  const opensWithNoun = Boolean(why ?? wonder) || DETERMINERS.has(all[0].key);
  // "Fix it" names no topic. Leave the chat's current name alone.
  if (tokens.length === 1 && ACTION_VERBS.has(tokens[0].key) && all.some(({ key }) => PRONOUNS.has(key) || key === "this" || key === "that")) return null;
  const refusal = refusalName(tokens);
  if (refusal) return capitalize(refusal);
  const named = pairName(tokens) ?? problemName(tokens, opensWithNoun);
  if (named) return finish(named);
  // "How does garbage collection work in Go": the subject is the topic.
  const works = tokens.findIndex(({ key }, index) => index > 0 && /^works?$/.test(key));
  if (works > 0 && (works === tokens.length - 1 || PREPOSITIONS.has(tokens[works + 1].key) || CLAUSE_BREAKS.has(tokens[works + 1].key))) {
    // Too short alone, so the question is the name: "How database indexes work".
    const alone = works === tokens.length - 1 || !PREPOSITIONS.has(tokens[works + 1].key);
    if (works === 2 && alone && /\bhow\b/i.test(clause)) return finish(`how ${text(tokens.slice(0, 3))}`);
    if (tokens[works].ends) tokens[works - 1].ends = true;
    tokens.splice(works, 1);
  }
  return finish(nameTokens(tokens));
}
