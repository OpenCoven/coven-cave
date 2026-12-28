export const REDACTED_SECRET = "[redacted]";

const SECRET_TERMINAL_WORDS = new Set([
  "auth",
  "authorization",
  "bearer",
  "cookie",
  "credential",
  "credentials",
  "jwt",
  "oauth",
  "pass",
  "password",
  "secret",
  "session",
  "token",
]);

const SECRET_TERMINAL_PAIRS = new Set([
  "api:key",
  "auth:token",
  "client:secret",
  "private:key",
  "refresh:token",
  "secret:key",
]);

const SECRET_KEY_MARKERS = new Set(["api", "auth", "client", "private", "secret"]);

const SAFE_SECRET_TRAILING_WORDS = new Set([
  "count",
  "duration",
  "length",
  "limit",
  "total",
  "usage",
]);

const MAX_ASSIGNMENT_NESTING = 64;
const MAX_REDACTION_DEPTH = 64;
const MAX_REDACTION_ENTRIES = 4_096;
const MAX_REDACTION_STRING_BYTES = 256 * 1_024;
const AUTHORIZATION_TOKEN68_PATTERN = /^[A-Za-z0-9\-._~+/]+={0,}$/;

const WHOLE_SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi,
  /\bsk-or-v1-[A-Za-z0-9_-]{32,}\b/g,
  /\b(?:sk|rk)-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];
const GENERIC_BASE64_SECRET_PATTERN = /\b[A-Za-z0-9+/]{32,}={0,2}\b/g;
const URL_CANDIDATE_PATTERN = /(?:https?:)?\/\/[^\s<>"'`]+|[/?#][^\s<>"'`]+/gi;
const URL_PARAMETER_PATTERN = /([?#&])([^=&?#]+)=([^&#\s]*)/g;
const URL_PARSE_BASE = "https://secret-redaction.invalid";

export function redactSecretText(text: string, knownSecrets: readonly string[] = []): string {
  // Provider errors may echo arbitrary configured credentials without a recognizable prefix.
  for (const secret of [...new Set(knownSecrets)].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join(REDACTED_SECRET);
  }
  const jsonRedaction = redactJsonText(text);
  if (jsonRedaction !== undefined) return jsonRedaction;
  return redactSecretTextPlain(text);
}

const MAX_CARRIED_KEY_LENGTH = 128;
// No credential token or URL password contains these characters unescaped.
const TOKEN_BOUNDARY_PATTERN = /[\s"'`<>]/g;

/**
 * Drop the start of a long text without losing track of a secret in progress.
 *
 * Cutting between a label and its value would leave the rest of the value
 * looking like ordinary text. When the cut lands inside a secret, the returned
 * text starts with a short stand-in for what was dropped (the label and any
 * open quotes or brackets), so redactSecretText still hides the remainder and
 * stops where the value really ends.
 *
 * `midToken` reports that the text starts inside an unbroken token whose
 * beginning, and so whose kind, is unknown. Use redactMidTokenText to display it.
 */
export function dropSecretTextStart(
  text: string,
  start: number,
): { text: string; midToken: boolean } {
  // Move the cut past the token it lands in, so no unlabelled part is left.
  TOKEN_BOUNDARY_PATTERN.lastIndex = Math.max(0, start - 1);
  const boundary = TOKEN_BOUNDARY_PATTERN.exec(text)?.index;
  const cut = boundary ?? start;

  let index = 0;
  while (index < cut) {
    const assignment = readAssignment(text, index);
    if (!assignment) {
      index += 1;
      continue;
    }
    if (!isSecretKey(assignment.key)) {
      index = assignment.keyEnd;
      continue;
    }
    const valueEnd = scanAssignmentValue(
      text,
      assignment.valueStart,
      assignment.key,
      assignment.separator,
    );
    if (valueEnd > cut || valueEnd >= text.length) {
      return { text: carrySecretAssignment(text, assignment, cut), midToken: false };
    }
    index = Math.max(assignment.keyEnd, valueEnd);
  }
  if (boundary === undefined) return { text: text.slice(start), midToken: true };

  // "Bearer <token>" and "KEY   =" can be separated by whitespace. The word
  // before the gap may be the end of an unknown token, so carry its meaning only.
  const before = text.slice(0, boundary).trimEnd();
  const rest = text.slice(boundary);
  const label = secretLabelAtEnd(before.slice(-MAX_CARRIED_KEY_LENGTH));
  if (label && (label === "Bearer" || /^\s*(?:[=:]|$)/.test(rest))) {
    return { text: `${label} ${rest.trimStart()}`, midToken: false };
  }
  return { text: rest, midToken: false };
}

/**
 * Redact the recognisable tokens that have fully arrived. redactSecretText does
 * this before it reads labels, so a cut has to see the same text.
 */
export function redactArrivedSecretTokens(text: string): string {
  let lastToken = text.length;
  while (lastToken > 0 && !hasTokenBoundary(text[lastToken - 1]!)) lastToken -= 1;
  // "Bearer" belongs to the token after it, not to a token it is joined to.
  const arrived = text.slice(0, lastToken).trimEnd();
  if (secretLabelAtEnd(arrived.slice(-MAX_CARRIED_KEY_LENGTH)) === "Bearer") {
    lastToken = arrived.length - "Bearer".length;
  }
  return redactSecretTokens(text.slice(0, lastToken)) + text.slice(lastToken);
}

/** Redact a text that dropSecretTextStart reported as starting mid-token. */
export function redactMidTokenText(text: string): string {
  TOKEN_BOUNDARY_PATTERN.lastIndex = 0;
  const end = TOKEN_BOUNDARY_PATTERN.exec(text)?.index ?? text.length;
  // The token can end in the label of a secret that follows it.
  for (let index = 0; index < end; index += 1) {
    const assignment = readAssignment(text, index);
    if (!assignment || assignment.keyEnd > end) continue;
    if (isSecretKey(assignment.key)) {
      const carried = carrySecretAssignment(text, assignment, assignment.valueStart);
      return `${REDACTED_SECRET} ${redactSecretTextPlain(carried)}`;
    }
    index = assignment.keyEnd - 1;
  }
  const label = secretLabelAtEnd(text.slice(Math.max(0, end - MAX_CARRIED_KEY_LENGTH), end));
  const rest = text.slice(end);
  return label === "Bearer"
    ? `${REDACTED_SECRET} ${redactSecretTextPlain(`${label}${rest}`)}`
    : `${REDACTED_SECRET}${redactSecretTextPlain(rest)}`;
}

/** What the last word of a text would label, without repeating the word. */
function secretLabelAtEnd(text: string): string | undefined {
  if (/\bBearer$/i.test(text)) return "Bearer";
  const key = /([A-Za-z0-9_-]+)["']?$/.exec(text)?.[1];
  if (!key || !isSecretKey(key)) return undefined;
  return isAuthorizationKey(key) ? "authorization" : "secret";
}

function hasTokenBoundary(text: string): boolean {
  return /[\s"'`<>]/.test(text);
}

/** The rest of a secret value, behind a label and openers that keep it hidden. */
function carrySecretAssignment(text: string, assignment: Assignment, start: number): string {
  const { key, separator, valueStart } = assignment;
  const authorization = isAuthorizationKey(key);
  // The key itself can be joined to an unknown token, so it is not repeated.
  const label = authorization ? "authorization" : "secret";
  const first = text[valueStart];
  // Nothing of the value has arrived, so its form is still unknown.
  if (!first) return `${label}${separator} `;
  if (separator === ":" && (authorization || !"\"'`{[".includes(first))) {
    // The "x" keeps a quote or bracket at the cut from starting a new value.
    return `${label}: x${text.slice(Math.max(start, valueStart))}`;
  }
  // Digest is the widest authorization form: it hides every parameter up to
  // the end of the line, so it also covers the narrower ones.
  const open = readOpenValue(text, valueStart, start, authorization);
  return `${label}${separator}${authorization ? "Digest " : ""}${open.openers}${text.slice(open.index)}`;
}

/**
 * The unclosed quotes and brackets of a secret value at the first safe cut.
 * Nesting that is malformed or too deep hides everything after it, exactly as
 * scanAssignmentValue does, so its last character is carried to keep it so.
 */
function readOpenValue(
  text: string,
  valueStart: number,
  start: number,
  authorization: boolean,
): { openers: string; index: number } {
  const stack: string[] = [];
  const endless = (last: string) => ({ openers: stack.join("") + last, index: start });
  let index = valueStart;
  while (index < start) {
    const char = text[index]!;
    const inside = stack.at(-1);
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (inside === '"' || inside === "'" || inside === "`") {
      if (char === inside) stack.pop();
      index += 1;
      continue;
    }
    const balanced = inside === "{" || inside === "[";
    const substitution = inside === "$(" || inside === "(";
    if (char === '"' || char === "'" || (char === "`" && !balanced)) {
      stack.push(char);
    } else if (!authorization && (char === "{" || char === "[") && !substitution) {
      if (stack.length >= MAX_ASSIGNMENT_NESTING) return endless(char);
      stack.push(char);
    } else if (!authorization && char === "$" && text[index + 1] === "(" && !balanced) {
      if (stack.length >= MAX_ASSIGNMENT_NESTING) return endless("$(");
      stack.push("$(");
      index += 1;
    } else if (char === "(" && substitution) {
      if (stack.length >= MAX_ASSIGNMENT_NESTING) return endless("(");
      stack.push("(");
    } else if (char === ")" && substitution) {
      stack.pop();
    } else if ((char === "}" || char === "]") && balanced) {
      if ((inside === "{" ? "}" : "]") !== char) return endless(char);
      stack.pop();
    }
    index += 1;
  }
  return { openers: stack.join(""), index };
}

/**
 * Detects actual credential material without comparing against redacted output,
 * which may serialize otherwise safe JSON or authorization documentation.
 */
export function containsSecretText(
  text: string,
  options: { knownFilesystemPaths?: readonly string[] } = {},
): boolean {
  // Only explicitly supplied paths may exempt slash-joined base64 lookalikes.
  // Credential-shaped path segments and sensitive assignments still fail closed.
  const knownFilesystemPaths = (options.knownFilesystemPaths ?? []).slice(0, 9).filter((value) =>
    value.length <= 4096
    && /^(?:\/|[A-Za-z]:[\\/])/.test(value)
    && !/[?&#=\r\n`"'<>]/.test(value)
    && !containsSecretText(value.replace(/[\\/]/g, " ")),
  );
  const decoded = decodeJsonValue(text);
  return decoded !== undefined
    ? containsSecretJsonValue(decoded.value, knownFilesystemPaths)
    : containsSecretTextPlain(text, knownFilesystemPaths);
}

function containsSecretJsonValue(value: unknown, knownFilesystemPaths: readonly string[] = []): boolean {
  if (typeof value === "string") {
    const nested = decodeJsonValue(value);
    return containsSecretTextPlain(value, knownFilesystemPaths)
      || (nested !== undefined && containsSecretJsonValue(nested.value, knownFilesystemPaths));
  }
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((entry) => containsSecretJsonValue(entry, knownFilesystemPaths));

  return Object.entries(value).some(([key, entry]) => (
    containsStructuredSecretFieldValue(key, entry) || containsSecretJsonValue(entry, knownFilesystemPaths)
  ));
}

function containsSecretTextPlain(text: string, knownFilesystemPaths: readonly string[] = []): boolean {
  if (
    WHOLE_SECRET_PATTERNS.some((pattern) => matchesSecretPattern(pattern, text))
    || containsGenericBase64Secret(text, knownFilesystemPaths)
    || containsSecretUrlParameter(text)
  ) {
    return true;
  }
  if (/[?&](?:access_token|api_key|auth|password|secret|token)=[^&#\s]+/i.test(text)) return true;
  if (/\bhttps?:\/\/[^:/\s]+:[^@\s/]+@/i.test(text)) return true;

  let index = 0;
  while (index < text.length) {
    const assignment = readAssignment(text, index);
    if (!assignment) {
      index += 1;
      continue;
    }

    const valueEnd = scanAssignmentValue(
      text,
      assignment.valueStart,
      assignment.key,
      assignment.separator,
    );
    if (
      assignment.separator === "=" &&
      isAuthorizationKey(assignment.key) &&
      hasMeaningfulAuthorizationScalar(text.slice(assignment.valueStart, valueEnd))
    ) {
      return true;
    }
    if (containsSecretFieldValue(assignment.key, text.slice(assignment.valueStart, valueEnd))) return true;
    index = Math.max(assignment.keyEnd, valueEnd);
  }
  return false;
}

function containsStructuredSecretFieldValue(key: string, value: unknown): boolean {
  if (isAuthorizationKey(key) && hasMeaningfulAuthorizationScalar(value)) return true;
  return containsSecretFieldValue(key, value);
}

function containsSecretFieldValue(key: string, value: unknown): boolean {
  if (!isSecretKey(key)) return false;
  if (isAuthorizationKey(key)) {
    return typeof value === "string"
      ? containsAuthorizationCredential(value) || containsSecretTextPlain(value)
      : containsSecretJsonValue(value);
  }
  return hasCredentialValue(value);
}

function hasMeaningfulAuthorizationScalar(value: unknown): boolean {
  if (typeof value === "string") return hasCredentialValue(value);
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value === "boolean") return value;
  return false;
}

function containsAuthorizationCredential(value: string): boolean {
  const parsed = readAuthorizationSchemeAndCredential(value);
  if (!parsed) return hasOpaqueAuthorizationCredential(value);

  const { scheme, credential } = parsed;
  if (scheme === "digest") return hasDigestAuthorizationCredential(credential);
  return hasAuthorizationParameterList(credential)
    || (!/\s/.test(credential) && isSingleTokenAuthorizationCredential(credential));
}

function hasOpaqueAuthorizationCredential(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !/\s/.test(trimmed);
}

function hasDigestAuthorizationCredential(value: string): boolean {
  return /(?:^|[\s,])(?:username|nonce|response|cnonce|opaque)\s*=\s*(?:"[^"]+"|[^,\s]+)/i.test(value);
}

function hasCredentialValue(value: unknown): boolean {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length < 2) return trimmed.length > 0;
    if ((trimmed.startsWith("\"") && trimmed.endsWith("\"")) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
      return trimmed.slice(1, -1).trim().length > 0;
    }
    return true;
  }
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.length > 0;
  return value !== null && typeof value === "object" && Object.keys(value).length > 0;
}

function matchesSecretPattern(pattern: RegExp, text: string): boolean {
  pattern.lastIndex = 0;
  const matched = pattern.test(text);
  pattern.lastIndex = 0;
  return matched;
}

function containsGenericBase64Secret(text: string, knownFilesystemPaths: readonly string[]): boolean {
  GENERIC_BASE64_SECRET_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(GENERIC_BASE64_SECRET_PATTERN)) {
    const inKnownPath = knownFilesystemPaths.some((knownPath) => {
      const start = text.lastIndexOf(knownPath, match.index);
      return start >= 0 && match.index + match[0].length <= start + knownPath.length;
    });
    if (!inKnownPath) return true;
  }
  return false;
}

function isSingleTokenAuthorizationCredential(value: string): boolean {
  return AUTHORIZATION_TOKEN68_PATTERN.test(value);
}

function redactSecretTextPlain(text: string): string {
  const next = redactSecretAssignments(redactSecretTokens(text));
  return next.replace(/\b(https?:\/\/[^:/\s]+:)[^@\s/]+(@)/gi, `$1${REDACTED_SECRET}$2`);
}

/** Redact credentials that are recognisable without a label. */
function redactSecretTokens(text: string): string {
  let next = redactUrlParameters(text);
  for (const pattern of WHOLE_SECRET_PATTERNS) {
    next = next.replace(pattern, REDACTED_SECRET);
  }
  next = next.replace(
    GENERIC_BASE64_SECRET_PATTERN,
    REDACTED_SECRET,
  );
  return next.replace(
    /([?&](?:access_token|api_key|auth|password|secret|token)=)[^&#\s]+/gi,
    `$1${REDACTED_SECRET}`,
  );
}

function containsSecretUrlParameter(text: string): boolean {
  URL_CANDIDATE_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(URL_CANDIDATE_PATTERN)) {
    const candidate = match[0];
    if (!candidate) continue;
    const url = parseUrlCandidate(candidate);
    if (
      url &&
      (hasSecretUrlParameter(url.searchParams) || hasSecretUrlParameter(new URLSearchParams(url.hash.slice(1))))
    ) {
      URL_CANDIDATE_PATTERN.lastIndex = 0;
      return true;
    }
  }
  URL_CANDIDATE_PATTERN.lastIndex = 0;
  return false;
}

function hasSecretUrlParameter(parameters: URLSearchParams): boolean {
  for (const [key, value] of parameters) {
    if (isSecretUrlParameterKey(key) && hasCredentialValue(value)) return true;
  }
  return false;
}

function redactUrlParameters(text: string): string {
  URL_CANDIDATE_PATTERN.lastIndex = 0;
  const redacted = text.replace(URL_CANDIDATE_PATTERN, (candidate) => {
    if (!parseUrlCandidate(candidate)) return candidate;
    return candidate.replace(URL_PARAMETER_PATTERN, (parameter, prefix, encodedKey, value) => {
      let key: string;
      try {
        key = decodeURIComponent(encodedKey.replace(/\+/g, " "));
      } catch {
        return parameter;
      }
      return isSecretUrlParameterKey(key) && hasCredentialValue(value)
        ? `${prefix}${encodedKey}=${REDACTED_SECRET}`
        : parameter;
    });
  });
  URL_CANDIDATE_PATTERN.lastIndex = 0;
  return redacted;
}

function isSecretUrlParameterKey(key: string): boolean {
  return isSecretKey(key) || key.trim().toLowerCase() === "key";
}

function parseUrlCandidate(candidate: string): URL | undefined {
  try {
    return new URL(candidate, URL_PARSE_BASE);
  } catch {
    return undefined;
  }
}

export function redactSecretsDeep<T>(value: T): T {
  let result: unknown;
  const ancestors = new WeakSet<object>();
  const budget = { entries: 0, stringBytes: 0 };
  const stack: RedactionFrame[] = [
    {
      kind: "visit",
      value,
      depth: 0,
      assign: (next) => {
        result = next;
        return true;
      },
    },
  ];

  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (frame.kind === "serialize") {
      try {
        if (!frame.assign(JSON.stringify(frame.holder.value) ?? JSON.stringify(REDACTED_SECRET))) {
          return REDACTED_SECRET as T;
        }
      } catch {
        if (!frame.assign(JSON.stringify(REDACTED_SECRET))) return REDACTED_SECRET as T;
      }
      continue;
    }
    if (frame.kind === "exit") {
      ancestors.delete(frame.value);
      continue;
    }

    if (frame.key && isSecretKey(frame.key) && hasCredentialValue(frame.value)) {
      if (!frame.assign(REDACTED_SECRET)) return REDACTED_SECRET as T;
      continue;
    }

    if (typeof frame.value === "string") {
      if (!consumeStringBytes(frame.value, budget)) return REDACTED_SECRET as T;
      const decoded = decodeJsonValue(frame.value);
      if (decoded) {
        if (frame.depth >= MAX_REDACTION_DEPTH) return REDACTED_SECRET as T;
        const holder: { value?: unknown } = {};
        stack.push({ kind: "serialize", holder, assign: frame.assign });
        stack.push({
          kind: "visit",
          value: decoded.value,
          depth: frame.depth + 1,
          assign: (next) => {
            holder.value = next;
            return true;
          },
        });
        continue;
      }
      if (!frame.assign(redactSecretTextPlain(frame.value))) return REDACTED_SECRET as T;
      continue;
    }

    if (frame.value === null || typeof frame.value !== "object") {
      if (typeof frame.value === "function") return REDACTED_SECRET as T;
      if (!frame.assign(frame.value)) return REDACTED_SECRET as T;
      continue;
    }

    if (frame.depth > MAX_REDACTION_DEPTH || ancestors.has(frame.value)) {
      return REDACTED_SECRET as T;
    }

    const container = readContainer(frame.value, budget);
    if (!container || !frame.assign(container.output)) return REDACTED_SECRET as T;

    ancestors.add(frame.value);
    stack.push({ kind: "exit", value: frame.value });
    for (let index = container.children.length - 1; index >= 0; index -= 1) {
      const child = container.children[index]!;
      stack.push({
        kind: "visit",
        value: child.value,
        key: child.key,
        depth: frame.depth + 1,
        assign: child.assign,
      });
    }
  }

  return result as T;
}

interface RedactionBudget {
  entries: number;
  stringBytes: number;
}

interface RedactionChild {
  key: string;
  value: unknown;
  assign: (value: unknown) => boolean;
}

interface RedactionContainer {
  output: object;
  children: RedactionChild[];
}

type RedactionFrame =
  | {
      kind: "visit";
      value: unknown;
      key?: string;
      depth: number;
      assign: (value: unknown) => boolean;
    }
  | { kind: "exit"; value: object }
  | {
      kind: "serialize";
      holder: { value?: unknown };
      assign: (value: unknown) => boolean;
    };

function redactJsonText(text: string): string | undefined {
  const decoded = decodeJsonValue(text);
  if (!decoded) return undefined;

  const redacted = redactSecretsDeep(decoded.value);
  try {
    return JSON.stringify(redacted) ?? JSON.stringify(REDACTED_SECRET);
  } catch {
    return JSON.stringify(REDACTED_SECRET);
  }
}

function decodeJsonValue(value: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(value) };
  } catch {
    return undefined;
  }
}

function readContainer(value: object, budget: RedactionBudget): RedactionContainer | undefined {
  try {
    const prototype = Object.getPrototypeOf(value);
    const keys = Reflect.ownKeys(value);

    if (Array.isArray(value)) {
      if (prototype !== Array.prototype) return undefined;
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
      if (!lengthDescriptor || !("value" in lengthDescriptor)) return undefined;
      const length = lengthDescriptor.value;
      if (
        typeof length !== "number" ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > MAX_REDACTION_ENTRIES - budget.entries
      ) {
        return undefined;
      }
      if (keys.length - 1 > MAX_REDACTION_ENTRIES - budget.entries) return undefined;

      budget.entries += length;
      const output: unknown[] = new Array(length);
      const children: RedactionChild[] = [];
      for (const key of keys) {
        if (key === "length") continue;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor) return undefined;
        if (!descriptor.enumerable) continue;
        if (typeof key !== "string" || !("value" in descriptor)) return undefined;
        if (!isArrayIndex(key, length)) {
          if (budget.entries >= MAX_REDACTION_ENTRIES) return undefined;
          budget.entries += 1;
        }
        if (!consumeStringBytes(key, budget)) return undefined;
        children.push({
          key,
          value: descriptor.value,
          assign: (next) => defineEnumerableValue(output, key, next),
        });
      }
      return { output, children };
    }

    if (prototype !== Object.prototype && prototype !== null) return undefined;
    if (keys.length > MAX_REDACTION_ENTRIES - budget.entries) return undefined;
    budget.entries += keys.length;

    const output: Record<string, unknown> =
      prototype === null ? Object.create(null) : {};
    const children: RedactionChild[] = [];
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) return undefined;
      if (!descriptor.enumerable) continue;
      if (typeof key !== "string" || !("value" in descriptor)) return undefined;
      if (!consumeStringBytes(key, budget)) return undefined;
      children.push({
        key,
        value: descriptor.value,
        assign: (next) => defineEnumerableValue(output, key, next),
      });
    }
    return { output, children };
  } catch {
    return undefined;
  }
}

function defineEnumerableValue(target: object, key: string, value: unknown): boolean {
  try {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
    return true;
  } catch {
    return false;
  }
}

function isArrayIndex(key: string, length: number): boolean {
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
}

function consumeStringBytes(value: string, budget: RedactionBudget): boolean {
  let bytes = budget.stringBytes;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      index + 1 < value.length &&
      value.charCodeAt(index + 1) >= 0xdc00 &&
      value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
    if (bytes > MAX_REDACTION_STRING_BYTES) return false;
  }
  budget.stringBytes = bytes;
  return true;
}

function isSecretKey(key: string): boolean {
  const words = normalizeKeyWords(key).map(normalizeSecretWord);
  if (words.length === 0) return false;

  for (let index = 1; index < words.length; index += 1) {
    if (SECRET_TERMINAL_PAIRS.has(`${words[index - 1]}:${words[index]}`)) return true;
    if (
      words[index] === "key" &&
      words.slice(0, index).some((word) => SECRET_KEY_MARKERS.has(word))
    ) {
      return true;
    }
  }

  const secretIndex = words.findIndex((word) => SECRET_TERMINAL_WORDS.has(word));
  if (secretIndex === -1) return false;
  if (secretIndex === words.length - 1) return true;
  return !words.slice(secretIndex + 1).every((word) => SAFE_SECRET_TRAILING_WORDS.has(word));
}

function normalizeSecretWord(word: string): string {
  if (word === "keys") return "key";
  if (word === "passwords") return "password";
  if (word === "secrets") return "secret";
  if (word === "tokens") return "token";
  return word;
}

function normalizeKeyWords(key: string): string[] {
  const words: string[] = [];
  let word = "";

  const flush = () => {
    if (!word) return;
    words.push(word.toLowerCase());
    word = "";
  };

  for (let index = 0; index < key.length; index += 1) {
    const char = key[index]!;
    if (!isAsciiLetter(char) && !isAsciiDigit(char)) {
      flush();
      continue;
    }

    if (
      word &&
      isAsciiUpper(char) &&
      (isAsciiLower(key[index - 1]) ||
        isAsciiDigit(key[index - 1]) ||
        (isAsciiUpper(key[index - 1]) && isAsciiLower(key[index + 1])))
    ) {
      flush();
    }
    word += char;
  }
  flush();
  return words;
}

function redactSecretAssignments(text: string): string {
  const chunks: string[] = [];
  let copiedThrough = 0;
  let index = 0;

  while (index < text.length) {
    const assignment = readAssignment(text, index);
    if (!assignment) {
      index += 1;
      continue;
    }

    if (!isSecretKey(assignment.key)) {
      index = assignment.keyEnd;
      continue;
    }

    const valueEnd = scanAssignmentValue(
      text,
      assignment.valueStart,
      assignment.key,
      assignment.separator,
    );
    chunks.push(text.slice(copiedThrough, assignment.valueStart), REDACTED_SECRET);
    copiedThrough = valueEnd;
    index = valueEnd;
  }

  if (chunks.length === 0) return text;
  chunks.push(text.slice(copiedThrough));
  return chunks.join("");
}

interface Assignment {
  key: string;
  keyEnd: number;
  separator: "=" | ":";
  valueStart: number;
}

function readAssignment(text: string, start: number): Assignment | undefined {
  const first = text[start];
  if (!first) return undefined;

  let key = "";
  let keyEnd = start;
  let quoted = false;

  if (first === '"' || first === "'") {
    quoted = true;
    const quote = first;
    let index = start + 1;
    while (index < text.length) {
      const char = text[index]!;
      if (char === "\\") {
        if (index + 1 >= text.length) return undefined;
        key += text[index + 1];
        index += 2;
        continue;
      }
      if (char === quote) {
        keyEnd = index + 1;
        break;
      }
      key += char;
      index += 1;
    }
    if (keyEnd === start) return undefined;
  } else {
    if (!isAsciiLetter(first) || isAssignmentKeyChar(text[start - 1])) return undefined;
    let index = start;
    while (isAssignmentKeyChar(text[index])) {
      key += text[index];
      index += 1;
    }
    keyEnd = index;
  }

  let separator = keyEnd;
  while (isHorizontalWhitespace(text[separator])) separator += 1;
  const separatorChar = text[separator];
  if (separatorChar !== "=" && separatorChar !== ":") return undefined;
  if (!quoted && separatorChar === ":" && text.slice(Math.max(0, start - 2), start) === "//") {
    return undefined;
  }

  let valueStart = separator + 1;
  while (isHorizontalWhitespace(text[valueStart])) valueStart += 1;
  if (text[valueStart] === "\r" || text[valueStart] === "\n") {
    if (separatorChar === ":") {
      let nextLineStart = valueStart;
      if (text[nextLineStart] === "\r") nextLineStart += 1;
      if (text[nextLineStart] === "\n") nextLineStart += 1;
      let indentedValueStart = nextLineStart;
      while (isHorizontalWhitespace(text[indentedValueStart])) indentedValueStart += 1;
      if (indentedValueStart > nextLineStart) valueStart = indentedValueStart;
    } else {
      let multilineValueStart = valueStart;
      while (isWhitespace(text[multilineValueStart])) multilineValueStart += 1;
      if (
        text[multilineValueStart] === "{" ||
        text[multilineValueStart] === "[" ||
        isAuthorizationKey(key)
      ) {
        valueStart = multilineValueStart;
      }
    }
  }
  return { key, keyEnd, separator: separatorChar, valueStart };
}

function scanAssignmentValue(
  text: string,
  start: number,
  key: string,
  separator: "=" | ":",
): number {
  if (separator === ":") {
    const first = text[start];
    if (
      isAuthorizationKey(key) ||
      (first !== '"' && first !== "'" && first !== "`" && first !== "{" && first !== "[")
    ) {
      return scanColonTextValue(text, start);
    }
  }

  const authorizationEnd = isAuthorizationKey(key)
    ? scanAuthorizationCredential(text, start)
    : undefined;
  if (authorizationEnd !== undefined) return authorizationEnd;

  let index = start;

  while (index < text.length) {
    const char = text[index]!;
    if (char === "{" || char === "[") {
      index = scanBalancedValue(text, index);
      if (index >= text.length) return text.length;
      continue;
    }
    if (char === "$" && text[index + 1] === "(") {
      index = scanCommandSubstitution(text, index);
      if (index >= text.length) return text.length;
      continue;
    }
    if (char === "`") {
      const quoteEnd = scanBacktickValue(text, index);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === '"' || char === "'") {
      const quoteEnd = scanQuotedValue(text, index, char);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (isAssignmentDelimiter(char)) return index;
    index += 1;
  }
  return text.length;
}

function scanColonTextValue(text: string, start: number): number {
  let end = scanLineEnd(text, start);

  while (end < text.length) {
    let nextLine = end;
    if (text[nextLine] === "\r") nextLine += 1;
    if (text[nextLine] === "\n") nextLine += 1;
    if (nextLine === end) return end;

    let contentStart = nextLine;
    while (isHorizontalWhitespace(text[contentStart])) contentStart += 1;
    if (contentStart === nextLine) return end;
    end = scanLineEnd(text, contentStart);
  }

  return end;
}

function scanLineEnd(text: string, start: number): number {
  let end = start;
  while (end < text.length && text[end] !== "\r" && text[end] !== "\n") end += 1;
  return end;
}

/** End of a complete HTTP authorization value, including parameterized schemes. */
export function scanAuthorizationCredential(text: string, start: number): number | undefined {
  const schemeEnd = scanHttpTokenEnd(text, start);
  if (schemeEnd === start) return undefined;

  const scheme = text.slice(start, schemeEnd).toLowerCase();
  let credentialStart = schemeEnd;
  while (isHorizontalWhitespace(text[credentialStart])) credentialStart += 1;
  if (credentialStart === schemeEnd) return undefined;
  if (credentialStart >= text.length) return text.length;
  if (scheme === "digest") return scanDigestAuthorizationCredential(text, credentialStart);

  const first = text[credentialStart]!;
  if (first === '"' || first === "'") {
    const quoteEnd = scanQuotedValue(text, credentialStart, first);
    return quoteEnd === -1 ? text.length : quoteEnd;
  }
  if (first === "`") {
    const quoteEnd = scanBacktickValue(text, credentialStart);
    return quoteEnd === -1 ? text.length : quoteEnd;
  }

  const parameterEnd = scanAuthorizationParameterList(text, credentialStart);
  if (parameterEnd !== undefined) return parameterEnd;

  let credentialEnd = credentialStart;
  while (
    credentialEnd < text.length &&
    !isAuthorizationCredentialDelimiter(text[credentialEnd]!)
  ) {
    credentialEnd += 1;
  }
  if (credentialEnd === credentialStart) return text.length;
  return isSingleTokenAuthorizationCredential(text.slice(credentialStart, credentialEnd))
    ? credentialEnd
    : undefined;
}

function hasAuthorizationParameterList(value: string): boolean {
  return scanAuthorizationParameterList(value, 0) === value.length;
}

function scanAuthorizationParameterList(text: string, start: number): number | undefined {
  let index = start;
  let parameterEnd: number | undefined;

  while (index < text.length) {
    const nameEnd = scanHttpTokenEnd(text, index);
    if (nameEnd === index) return parameterEnd;
    if (parameterEnd === undefined && isSecretKey(text.slice(index, nameEnd))) return undefined;

    index = skipHorizontalWhitespace(text, nameEnd);
    if (text[index] !== "=") return parameterEnd;

    index = skipHorizontalWhitespace(text, index + 1);
    const valueStart = index;
    if (text[index] === '"' || text[index] === "'") {
      const valueEnd = scanQuotedValue(text, index, text[index]!);
      if (valueEnd === -1) return text.length;
      index = valueEnd;
    } else {
      while (index < text.length && !isWhitespace(text[index]) && text[index] !== ",") index += 1;
    }
    if (index === valueStart) return parameterEnd;
    parameterEnd = index;

    if (index === text.length) return index;
    if (text[index] === ",") {
      index = skipHorizontalWhitespace(text, index + 1);
      if (index === text.length) return parameterEnd;
      continue;
    }
    if (!isHorizontalWhitespace(text[index])) return parameterEnd;

    const next = skipHorizontalWhitespace(text, index);
    if (next === text.length) return next;
    const nextNameEnd = scanHttpTokenEnd(text, next);
    if (nextNameEnd === next || text[skipHorizontalWhitespace(text, nextNameEnd)] !== "=") {
      return parameterEnd;
    }
    index = next;
  }

  return parameterEnd;
}

function skipHorizontalWhitespace(text: string, start: number): number {
  let index = start;
  while (isHorizontalWhitespace(text[index])) index += 1;
  return index;
}

function readAuthorizationSchemeAndCredential(
  value: string,
): { scheme: string; credential: string } | undefined {
  let start = 0;
  while (isWhitespace(value[start])) start += 1;

  const schemeEnd = scanHttpTokenEnd(value, start);
  if (schemeEnd === start) return undefined;

  let credentialStart = schemeEnd;
  while (isWhitespace(value[credentialStart])) credentialStart += 1;
  if (credentialStart === schemeEnd) return undefined;

  const credential = value.slice(credentialStart).trim();
  if (credential.length === 0) return undefined;
  return {
    scheme: value.slice(start, schemeEnd).toLowerCase(),
    credential,
  };
}

function scanDigestAuthorizationCredential(text: string, start: number): number {
  let index = start;

  while (index < text.length) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      const quoteEnd = scanQuotedValue(text, index, char);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "`") {
      const quoteEnd = scanBacktickValue(text, index);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (isDigestAuthorizationCredentialDelimiter(char)) return index;
    index += 1;
  }
  return text.length;
}

function scanQuotedValue(text: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index]!;
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (char === quote) return index + 1;
    index += 1;
  }
  return -1;
}

function scanBacktickValue(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index]!;
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (char === "`") return index + 1;
    index += 1;
  }
  return -1;
}

function scanCommandSubstitution(text: string, start: number): number {
  let depth = 1;
  let index = start + 2;

  while (index < text.length) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      const quoteEnd = scanQuotedValue(text, index, char);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "`") {
      const quoteEnd = scanBacktickValue(text, index);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (char === "$" && text[index + 1] === "(") {
      if (depth >= MAX_ASSIGNMENT_NESTING) return text.length;
      depth += 1;
      index += 2;
      continue;
    }
    if (char === "(") {
      if (depth >= MAX_ASSIGNMENT_NESTING) return text.length;
      depth += 1;
      index += 1;
      continue;
    }
    if (char === ")") {
      depth -= 1;
      index += 1;
      if (depth === 0) return index;
      continue;
    }
    index += 1;
  }
  return text.length;
}

function scanBalancedValue(text: string, start: number): number {
  const closers: string[] = [];
  let index = start;

  while (index < text.length) {
    const char = text[index]!;
    if (char === '"' || char === "'") {
      const quoteEnd = scanQuotedValue(text, index, char);
      if (quoteEnd === -1) return text.length;
      index = quoteEnd;
      continue;
    }
    if (char === "\\") {
      index = Math.min(text.length, index + 2);
      continue;
    }
    if (char === "{" || char === "[") {
      if (closers.length >= MAX_ASSIGNMENT_NESTING) return text.length;
      closers.push(char === "{" ? "}" : "]");
      index += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      if (closers.pop() !== char) return text.length;
      index += 1;
      if (closers.length === 0) return index;
      continue;
    }
    index += 1;
  }
  return text.length;
}

function isAssignmentKeyChar(char: string | undefined): boolean {
  return Boolean(char && (isAsciiLetter(char) || isAsciiDigit(char) || char === "_" || char === "-"));
}

function isAssignmentDelimiter(char: string): boolean {
  return " \t\r\n\f\v,;|&<>()}]".includes(char);
}

function isAuthorizationCredentialDelimiter(char: string): boolean {
  return isWhitespace(char) || ",;|&<>".includes(char);
}

function isDigestAuthorizationCredentialDelimiter(char: string): boolean {
  return "\r\n;|&<>()[]{}".includes(char);
}

function isHorizontalWhitespace(char: string | undefined): boolean {
  return char === " " || char === "\t";
}

function isWhitespace(char: string | undefined): boolean {
  return Boolean(char && " \t\r\n\f\v".includes(char));
}

function isAuthorizationKey(key: string): boolean {
  return normalizeKeyWords(key).at(-1) === "authorization";
}

function isAsciiLetter(char: string | undefined): boolean {
  return isAsciiLower(char) || isAsciiUpper(char);
}

function isAsciiLower(char: string | undefined): boolean {
  return Boolean(char && char >= "a" && char <= "z");
}

function isAsciiUpper(char: string | undefined): boolean {
  return Boolean(char && char >= "A" && char <= "Z");
}

function isAsciiDigit(char: string | undefined): boolean {
  return Boolean(char && char >= "0" && char <= "9");
}

function scanHttpTokenEnd(text: string, start: number): number {
  let index = start;
  while (isHttpTokenChar(text[index])) index += 1;
  return index;
}

function isHttpTokenChar(char: string | undefined): boolean {
  return Boolean(
    char &&
    (
      isAsciiLetter(char) ||
      isAsciiDigit(char) ||
      "!#$%&'*+-.^_`|~".includes(char)
    ),
  );
}
