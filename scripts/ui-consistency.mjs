import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  ACTIVE_RULES,
  LIVE_SOURCE_ROOTS,
  SEMANTIC_EXCEPTIONS,
  TSX_COPY_PROP_NAMES,
  isExcludedSource,
} from "./ui-consistency-policy.mjs";

const ACTIVE_RULE_IDS = new Set(ACTIVE_RULES.map((rule) => rule.id));
const TSX_COPY_PROPS = new Set(TSX_COPY_PROP_NAMES);

function toPosix(value) {
  return value.split(path.sep).join("/");
}

export function normalizeExcerpt(line) {
  return line.trim().replace(/\s+/g, " ");
}

export function findingKey(finding) {
  return [finding.rule, finding.path, finding.excerpt].join("\u0000");
}

function compareByKey(a, b) {
  return findingKey(a).localeCompare(findingKey(b));
}

function uniqueSortedFindings(findings) {
  const byKey = new Map();
  for (const finding of findings) byKey.set(findingKey(finding), finding);
  return [...byKey.values()].sort(compareByKey);
}

function jsxTagNameText(tagName, sourceFile) {
  return tagName.getText(sourceFile);
}

function renderedStringLiterals(expression) {
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return [expression.text];
  }
  if (ts.isTemplateExpression(expression)) {
    return [
      [
        expression.head.text,
        ...expression.templateSpans.map((span) => span.literal.text),
      ].join(""),
      ...expression.templateSpans.flatMap((span) =>
        renderedStringLiterals(span.expression),
      ),
    ];
  }
  if (ts.isConditionalExpression(expression)) {
    return [
      ...renderedStringLiterals(expression.whenTrue),
      ...renderedStringLiterals(expression.whenFalse),
    ];
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return [
      ...renderedStringLiterals(expression.left),
      ...renderedStringLiterals(expression.right),
    ];
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return renderedStringLiterals(expression.right);
  }
  if (
    ts.isBinaryExpression(expression) &&
    (expression.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expression.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    return [
      ...renderedStringLiterals(expression.left),
      ...renderedStringLiterals(expression.right),
    ];
  }
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    return renderedStringLiterals(expression.expression);
  }
  return [];
}

function tsxStringValues(initializer) {
  if (!initializer) return [];
  if (ts.isStringLiteral(initializer)) return [initializer.text];
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    return renderedStringLiterals(initializer.expression);
  }
  return [];
}

const migratedAdapters = new Set([
  "button", "icon-button", "tabs", "disclosure", "popover", "text-input", "text-area",
  "search-input", "error-state", "empty-state", "modal", "undo-toast", "settings-save-toast",
  "select", "property-pill", "settings-controls", "drawer-layer", "lifecycle-badge", "session-status-pill",
].map(name => `src/components/ui/${name}.tsx`));
migratedAdapters.add("src/components/composer-submit-button.tsx");
migratedAdapters.add("src/components/familiar-heal-card.tsx");
migratedAdapters.add("src/components/github-card/review-section.tsx");
migratedAdapters.add("src/components/role-surfaces/x-comms/dispatch-card.tsx");
for (const name of ["marketplace-card", "skill-explore-card", "marketplace-entry-button"]) {
  migratedAdapters.add(`src/components/marketplace/${name}.tsx`);
}
for (const name of ["article-editor", "post-editor"]) {
  migratedAdapters.add(`src/components/role-surfaces/x-comms/${name}.tsx`);
}
const nativeControls = new Set(["button", "input", "textarea", "select", "details", "summary"]);

// These host-owned actions also receive dropped files or open the chooser from
// a portaled menu. Their single hidden backing input is outside the tab order.
const nativeFileTriggers = new Map([
  ["src/components/chat-view.tsx", "fileInputRef"],
  ["src/components/board-inspector.tsx", "fileInputRef"],
  ["src/components/board-inspector/board-inspector-sections.tsx", "fileInputRef"],
]);

const backdropLabels = new Map([
  ["src/components/chat-broadcast-composer.tsx", "Cancel broadcast"],
  ["src/components/chat-threads-sheet.tsx", "Close chat list"],
  ["src/components/workspace-rail-sheet.tsx", "Close code rail"],
  ["src/components/role-surfaces/chart-room-step-sheet.tsx", "Close step"],
  ["src/components/role-surfaces/navigator-surface.tsx", "Close project stats"],
]);

const checkboxSurfaces = new Set([
  "src/components/marketplace/craft-detail.tsx",
  "src/components/marketplace/craft-create-drawer.tsx",
  "src/components/settings-github.tsx",
  "src/components/code-new-session.tsx",
  "src/components/vault-panel.tsx",
  "src/components/settings-shell.tsx",
  "src/components/thread-signals-section.tsx",
  "src/components/grimoire-graph-view.tsx",
  "src/components/first-use-guide.tsx",
  "src/components/settings-device-access.tsx",
  "src/components/projects-view.tsx",
  "src/components/ui/beautiful/RecordsTable.tsx",
]);
const textInputTypes = new Set(["text", "search", "email", "url", "password", "tel"]);

const standardInputSurfaces = new Set([
  "canvas-editor", "chat-settings-view", "familiar-studio-brain-tab", "github-view", "group-chat-view",
  "settings-shell", "stitch-intake", "vault-panel", "voice-provider-settings",
].map(name => `src/components/${name}.tsx`));
const standardInputTypes = new Set([...textInputTypes, "number"]);

const boardFieldSurfaces = new Set([
  "board-inspector", "board-inspector/board-inspector-integrations",
  "board-inspector/board-inspector-sections", "board-inspector/board-inspector-enhance",
  "board-inspector-debug", "board-view", "board-gantt",
  "new-card-modal", "project-settings-modal", "asana-connect-inline",
].map(name => `src/components/${name}.tsx`));
const segmentedChoiceSurfaces = new Set([
  "src/components/weave-map.tsx",
  "src/components/weave-rail.tsx",
  "src/components/role-surfaces/chart-room-chain.tsx",
  "src/components/role-surfaces/navigator-surface.tsx",
]);
const setupInputTypes = new Set([...textInputTypes, "radio"]);
const seedInputTypes = new Set([...textInputTypes, "radio", "checkbox"]);
const subscriptionInputTypes = new Set([...textInputTypes, "checkbox"]);
const boardInputTypes = new Set([...textInputTypes, "date"]);

function isNativeTextField(node, sourceFile, types) {
  const tag = node.tagName.getText(sourceFile);
  if (tag === "textarea") return true;
  if (tag !== "input") return false;
  const type = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === "type");
  return !type || tsxStringValues(type.initializer).some(value => types.has(value.toLowerCase()));
}

// Resolve against the reviewed package pin. Its exports map owns the public
// module names, including any new families introduced in future releases.
const packageImports = new Map();
function isMissingUiExport(specifier) {
  if (specifier !== "@opencoven/ui" && !specifier.startsWith("@opencoven/ui/")) return false;
  if (!packageImports.has(specifier)) {
    try {
      packageImports.set(specifier, !statSync(fileURLToPath(import.meta.resolve(specifier))).isFile());
    } catch {
      packageImports.set(specifier, true);
    }
  }
  return packageImports.get(specifier);
}

function scanTsxSource(sourcePath, source) {
  const sourceFile = ts.createSourceFile(
    sourcePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const findings = [];
  const addFinding = (rule, node) => {
    findings.push({
      rule,
      path: toPosix(sourcePath),
      excerpt: normalizeExcerpt(
        source.slice(node.getStart(sourceFile), node.getEnd()),
      ),
    });
  };
  let fileTriggerUsed = false;
  const inspectCopy = (values, node) => {
    if (values.some((value) => value.includes("..."))) {
      addFinding("copy/no-ascii-ellipsis", node);
    }
    if (values.some((value) => value.trim() === "Submit")) {
      addFinding("copy/no-generic-submit", node);
    }
  };

  const visit = (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
        ? node.arguments[0]
        : undefined;
    if (specifier && ts.isStringLiteralLike(specifier) && isMissingUiExport(specifier.text)) {
      addFinding("components/no-private-ui-import", specifier);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const path = toPosix(sourcePath);
      const tag = node.tagName.getText(sourceFile);
      const attribute = name => node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(sourceFile) === name);
      if (tag === "button" && backdropLabels.has(path)) {
        const classes = tsxStringValues(attribute("className")?.initializer).flatMap(value => value.split(/\s+/));
        if (classes.includes("inset-0") || classes.includes("cr-modal__scrim") || tsxStringValues(attribute("aria-label")?.initializer).includes(backdropLabels.get(path))) {
          addFinding("components/no-native-migrated-control", node);
        }
      }
      if (tag === "details" && (path === "src/components/chat-reasoning-disclosure.tsx" ||
        (path === "src/components/chat-view.tsx" && tsxStringValues(attribute("className")?.initializer).some(value => value.split(/\s+/).includes("cave-tool-group"))))) {
        addFinding("components/no-native-migrated-control", node);
      }
      if (tag === "input") {
        const types = tsxStringValues(attribute("type")?.initializer).map(value => value.toLowerCase());
        if (standardInputSurfaces.has(path) && (!attribute("type") || types.some(type => standardInputTypes.has(type)))) {
          addFinding("components/no-native-migrated-control", attribute("aria-label") ?? node);
        }
        if (types.includes("search")) addFinding("components/no-native-search", node);
        if (types.includes("range")) addFinding("components/no-native-range", node);
        if (checkboxSurfaces.has(path) && types.includes("checkbox")) {
          addFinding("components/no-native-migrated-control", node);
        }
        if (types.includes("file")) {
          const ref = attribute("ref")?.initializer;
          const hidden = attribute("hidden");
          const backingInput = !fileTriggerUsed && hidden && !hidden.initializer && ref && ts.isJsxExpression(ref) &&
            ref.expression && ts.isIdentifier(ref.expression) && nativeFileTriggers.get(path) === ref.expression.text;
          if (backingInput) fileTriggerUsed = true;
          else addFinding("components/no-native-file-picker", node);
        }
      }
      const isSegmentedChoice = segmentedChoiceSurfaces.has(path) && tag === "button" &&
        node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === "aria-pressed");
      const role = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === "role");
      const isComposerRadio = path === "src/components/composer-options-menu.tsx" && /^[a-z]/.test(tag) && tsxStringValues(role?.initializer).includes("radio");
      const isXRadio = path === "src/components/role-surfaces/x-comms/segmented.tsx" && tag === "button";
      const isFeedbackControl = path === "src/components/auto-mode-feedback-modal.tsx" && (tag === "button" || tag === "textarea");
      if (path === "src/components/chat-find-band.tsx" && (tag === "button" || tag === "input")) {
        addFinding("components/no-native-migrated-control", node);
      }
      const isHostField = path === "src/components/composer-host-chip.tsx" && isNativeTextField(node, sourceFile, textInputTypes);
      // The pane carousel owns listbox option focus. The drawer header controls its mounted shell.
      const isTerminalAction = tag === "button" && (
        (path === "src/components/code-terminal-workspace.tsx" && !tsxStringValues(role?.initializer).includes("option")) ||
        (path === "src/components/code-terminal-drawer.tsx" && !node.attributes.properties.some(
          item => ts.isJsxAttribute(item) && item.name.getText(sourceFile) === "aria-controls",
        ))
      );
      const isSetupControl = path === "src/components/first-use-guide.tsx" &&
        (tag === "button" || isNativeTextField(node, sourceFile, setupInputTypes));
      const isSeedField = path === "src/components/marketplace/knowledge-pack-seed-modal.tsx" &&
        (isNativeTextField(node, sourceFile, seedInputTypes) || (tag === "button" && tsxStringValues(role?.initializer).includes("radio")));
      const isSubscriptionField = path === "src/components/github-subscriptions-modal.tsx" && isNativeTextField(node, sourceFile, subscriptionInputTypes);
      if (isTerminalAction || isSetupControl || isSeedField || isSubscriptionField || isFeedbackControl || isHostField || isComposerRadio || isXRadio || isSegmentedChoice || (path === "src/components/quick-chat-controls.tsx" && tag === "textarea")) {
        addFinding("components/no-native-migrated-control", node);
      }
      if (/^[a-z]/.test(tag) && tsxStringValues(role?.initializer).includes("switch")) {
        addFinding("components/no-native-switch", node);
      }
      if (path.startsWith("src/components/role-surfaces/") && isNativeTextField(node, sourceFile, textInputTypes)) {
        addFinding("components/no-native-room-text-field", node);
      }
      if (boardFieldSurfaces.has(path) && isNativeTextField(node, sourceFile, boardInputTypes)) {
        addFinding("components/no-native-board-field", node);
      }
    }
    if (migratedAdapters.has(toPosix(sourcePath)) && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && nativeControls.has(node.tagName.getText(sourceFile))) {
      addFinding("components/no-native-adapter-control", node.tagName);
    }
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      jsxTagNameText(node.tagName, sourceFile) === "select"
    ) {
      addFinding("components/no-native-select", node);
    }

    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sourceFile);
      if (TSX_COPY_PROPS.has(name)) {
        inspectCopy(tsxStringValues(node.initializer), node);
      }
    } else if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(sourceFile).replace(/^["']|["']$/g, "");
      if (TSX_COPY_PROPS.has(name)) {
        inspectCopy(renderedStringLiterals(node.initializer), node);
      }
    } else if (ts.isJsxText(node)) {
      inspectCopy([node.text], node);
    } else if (
      ts.isJsxExpression(node) &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
      node.expression
    ) {
      inspectCopy(renderedStringLiterals(node.expression), node);
    }

    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return uniqueSortedFindings(findings);
}

export function scanSource({ path: sourcePath, source }) {
  const extension = path.extname(sourcePath);
  if (extension === ".tsx") return scanTsxSource(sourcePath, source);
  const findings = [];
  for (const line of source.split(/\r?\n/)) {
    for (const rule of ACTIVE_RULES) {
      if (!rule.matches({ extension, line })) continue;
      findings.push({
        rule: rule.id,
        path: toPosix(sourcePath),
        excerpt: normalizeExcerpt(line),
      });
    }
  }
  return uniqueSortedFindings(findings);
}

function walk(directory, files = []) {
  const entries = readdirSync(directory, { withFileTypes: true });

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === "target" ||
      entry.name === "gen" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(fullPath, files);
    else files.push(fullPath);
  }
  return files;
}

export function scanRepository(repoRoot) {
  const findings = [];
  for (const sourceRoot of LIVE_SOURCE_ROOTS) {
    const absoluteRoot = path.join(repoRoot, sourceRoot.directory);
    if (!statSync(absoluteRoot).isDirectory()) {
      throw new Error(
        `UI consistency source root is not a directory: ${sourceRoot.directory}`,
      );
    }
    for (const absolutePath of walk(absoluteRoot, [])) {
      const relativePath = toPosix(path.relative(repoRoot, absolutePath));
      if (isExcludedSource(relativePath, sourceRoot)) continue;
      if (!sourceRoot.extensions.includes(path.extname(relativePath))) continue;
      findings.push(
        ...scanSource({
          path: relativePath,
          source: readFileSync(absolutePath, "utf8"),
        }),
      );
    }
  }
  return uniqueSortedFindings(findings);
}

function duplicateKeys(findings) {
  const seen = new Set();
  const duplicates = new Set();
  for (const finding of findings) {
    const key = findingKey(finding);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return [...duplicates].sort();
}

function isFinding(value) {
  return (
    value &&
    typeof value === "object" &&
    ACTIVE_RULE_IDS.has(value.rule) &&
    typeof value.path === "string" &&
    value.path.length > 0 &&
    value.path === toPosix(value.path) &&
    typeof value.excerpt === "string" &&
    value.excerpt.length > 0 &&
    value.excerpt === normalizeExcerpt(value.excerpt)
  );
}

function isSorted(findings) {
  return findings.every(
    (finding, index) =>
      index === 0 || compareByKey(findings[index - 1], finding) <= 0,
  );
}

export function compareFindings(findings, baselineFindings, exceptions) {
  const invalidBaselineFindings = baselineFindings.filter(
    (finding) => !isFinding(finding),
  );
  const validBaselineFindings = baselineFindings.filter(isFinding);
  const invalidExceptions = exceptions.filter(
    (exception) => !isFinding(exception) || !exception.reason?.trim(),
  );
  const validExceptions = exceptions.filter(
    (exception) => isFinding(exception) && exception.reason?.trim(),
  );
  const liveKeys = new Set(findings.map(findingKey));
  const exceptionKeys = new Set(validExceptions.map(findingKey));
  const activeFindings = findings.filter(
    (finding) => !exceptionKeys.has(findingKey(finding)),
  );
  const activeKeys = new Set(activeFindings.map(findingKey));
  const baselineKeys = new Set(validBaselineFindings.map(findingKey));
  const newFindings = activeFindings.filter(
    (finding) => !baselineKeys.has(findingKey(finding)),
  );
  const resolvedBaseline = validBaselineFindings.filter(
    (finding) => !activeKeys.has(findingKey(finding)),
  );
  const staleExceptions = validExceptions.filter(
    (exception) => !liveKeys.has(findingKey(exception)),
  );
  const duplicateBaselineKeys = duplicateKeys(validBaselineFindings);
  const duplicateExceptionKeys = duplicateKeys(validExceptions);
  const outOfOrderBaseline = isSorted(validBaselineFindings) ? [] : validBaselineFindings;

  return {
    ok:
      newFindings.length === 0 &&
      resolvedBaseline.length === 0 &&
      staleExceptions.length === 0 &&
      invalidExceptions.length === 0 &&
      invalidBaselineFindings.length === 0 &&
      duplicateBaselineKeys.length === 0 &&
      duplicateExceptionKeys.length === 0 &&
      outOfOrderBaseline.length === 0,
    activeFindings,
    newFindings,
    resolvedBaseline,
    staleExceptions,
    invalidExceptions,
    invalidBaselineFindings,
    duplicateBaselineKeys,
    duplicateExceptionKeys,
    outOfOrderBaseline,
  };
}

export function readBaseline(filePath) {
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  if (
    parsed.version !== 1 ||
    typeof parsed.sourceRevision !== "string" ||
    !/^[0-9a-f]{7,40}$/.test(parsed.sourceRevision) ||
    !parsed.inventory ||
    typeof parsed.inventory !== "object" ||
    Array.isArray(parsed.inventory) ||
    !Array.isArray(parsed.findings)
  ) {
    throw new Error(
      "UI consistency baseline must have version 1, a Git sourceRevision, an inventory object, and a findings array.",
    );
  }
  return parsed;
}

function printFindings(title, findings) {
  if (!findings.length) return;
  console.error(`\n${title}:`);
  for (const finding of findings) {
    console.error(`  ${finding.rule} · ${finding.path} · ${finding.excerpt}`);
  }
}

/** A budget belongs to one file and one exact native presentation. */
function comparePresentations(baseline, entries) {
  if (baseline?.version !== 1 || !baseline.files || typeof baseline.files !== "object" || Array.isArray(baseline.files)) {
    throw new Error("Invalid native presentation baseline");
  }
  const files = {};
  const increases = [];
  const reductions = [];
  for (const { path, signature, lines } of entries) {
    const actual = lines.length;
    (files[path] ??= {})[signature] = actual;
    const allowed = baseline.files[path]?.[signature] ?? 0;
    if (actual > allowed) increases.push({ path, signature, allowed, actual, lines });
  }
  for (const [path, signatures] of Object.entries(baseline.files)) {
    if (!signatures || typeof signatures !== "object" || Array.isArray(signatures) || !Object.keys(signatures).length) {
      throw new Error(`Invalid native presentation entries for ${path}`);
    }
    for (const [signature, allowed] of Object.entries(signatures)) {
      if (!Number.isSafeInteger(allowed) || allowed < 1) {
        throw new Error(`Invalid native presentation count for ${path}: ${signature}`);
      }
      const actual = files[path]?.[signature] ?? 0;
      if (actual < allowed) reductions.push({ path, signature, allowed, actual });
    }
  }
  return { increases, reductions, files };
}

export function checkPresentations(root, ratchet = false) {
  const inventory = fileURLToPath(new URL("./inventory-canonical-ui.mjs", import.meta.url));
  const entries = JSON.parse(execFileSync(process.execPath, [inventory, "--presentation-counts"], {
    cwd: root, encoding: "utf8",
  }));
  const file = path.join(root, "scripts/native-presentation-baseline.json");
  const baseline = JSON.parse(readFileSync(file, "utf8"));
  const { increases, reductions, files } = comparePresentations(baseline, entries);
  if (ratchet && !increases.length && reductions.length) {
    const budgets = {};
    for (const name of Object.keys(files).sort()) {
      budgets[name] = Object.fromEntries(Object.keys(files[name]).sort().map(key => [key, files[name][key]]));
    }
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ version: 1, files: budgets }, null, 2) + "\n", { flag: "wx" });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    return { ok: true, entryCount: entries.length, increases, reductions: [], retired: reductions };
  }
  return { ok: !increases.length && !reductions.length, entryCount: entries.length, increases, reductions };
}

function runCli() {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const baseline = readBaseline(
    path.join(repoRoot, "scripts/ui-consistency-baseline.json"),
  );
  const findings = scanRepository(repoRoot);
  const existing = compareFindings(
    findings,
    baseline.findings,
    SEMANTIC_EXCEPTIONS,
  );

  const presentations = checkPresentations(repoRoot, process.argv.includes("--ratchet-presentations"));
  const result = { ...existing, presentations, ok: existing.ok && presentations.ok };

  if (process.argv.includes("--json")) {
    console.log(
      JSON.stringify(
        {
          sourceRevision: baseline.sourceRevision,
          inventory: baseline.inventory,
          findings,
          exceptions: SEMANTIC_EXCEPTIONS,
          result,
        },
        null,
        2,
      ),
    );
  } else if (result.ok) {
    console.log(
      `✓ UI consistency baseline matches ${result.activeFindings.length} finding(s); ` +
        `${SEMANTIC_EXCEPTIONS.length} semantic exception(s); ${presentations.entryCount} repeated native presentation entries`,
    );
  } else {
    for (const change of presentations.increases) {
      console.error(`New or expanded native styling at ${change.path}:${change.lines.join(",")} (${change.allowed} → ${change.actual}): ${change.signature}`);
    }
    if (presentations.reductions.length) {
      console.error("Retire reduced native presentation counts with node scripts/ui-consistency.mjs --ratchet-presentations");
      for (const change of presentations.reductions) console.error(`  ${change.path} (${change.allowed} → ${change.actual}): ${change.signature}`);
    }
    printFindings("New findings", result.newFindings);
    printFindings(
      "Resolved baseline entries that must be removed",
      result.resolvedBaseline,
    );
    printFindings("Stale semantic exceptions", result.staleExceptions);
    printFindings(
      "Semantic exceptions without valid reasons",
      result.invalidExceptions,
    );
    printFindings("Invalid baseline findings", result.invalidBaselineFindings);
    if (result.duplicateBaselineKeys.length) {
      console.error("\nDuplicate baseline keys:");
      for (const key of result.duplicateBaselineKeys) console.error(`  ${key}`);
    }
    if (result.duplicateExceptionKeys.length) {
      console.error("\nDuplicate semantic exception keys:");
      for (const key of result.duplicateExceptionKeys) console.error(`  ${key}`);
    }
    if (result.outOfOrderBaseline.length) {
      console.error("\nBaseline findings must be sorted by rule, path, and excerpt.");
    }
  }
  if (!result.ok) process.exitCode = 1;
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) runCli();
