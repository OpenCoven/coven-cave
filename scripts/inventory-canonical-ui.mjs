// Emit source locations for migration and review. A JSX use is not itself a duplicate.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import postcss from "postcss";
import ts from "typescript";

const families = {
  actions: /button/i,
  fields: /input|textarea|search|select|combobox|checkbox|switch|radio|slider/i,
  menus: /menu|popover|disclosure|accordion|details|summary|tooltip/i,
  navigation: /tab(?!le|ility)|rail|navigation|sidebar|breadcrumb/i,
  overlays: /dialog|modal|sheet|drawer/i,
  feedback: /toast|notification|alert|banner|status|badge|progress|skeleton/i,
  content: /card|list|row|table|section|item/i,
  states: /empty|errorstate|loadingstate/i,
  composer: /composer|composemode|sendcontrol/i,
};
const familyOf = (name) => Object.keys(families).find(key => families[key].test(name));
// A legacy import counts only when its exported adapter actually delegates to
// the package. Feature components remain candidates even when one child is shared.
const adapters = {
  StandardSelect: "ui/select", Segmented: ["ui/settings-controls", "role-surfaces/x-comms/segmented"], PropertyPill: "ui/property-pill",
  SessionStatusPill: "ui/session-status-pill", LifecycleBadge: "ui/lifecycle-badge",
  Button: "ui/button", IconButton: "ui/icon-button", TextInput: "ui/text-input",
  TextArea: "ui/text-area", SearchInput: "ui/search-input", Tabs: "ui/tabs",
  Modal: "ui/modal", EmptyState: "ui/empty-state", ErrorState: "ui/error-state",
  Disclosure: "ui/disclosure", DisclosureButton: "ui/disclosure",
  DisclosureSection: "ui/disclosure", DisclosureFacts: "ui/disclosure",
  Popover: "ui/popover", PopoverItem: "ui/popover", PopoverSubmenu: "ui/popover",
  UndoToast: "ui/undo-toast", SettingsSaveToast: "ui/settings-save-toast",
  ComposerModeTabs: "composer-mode-tabs", ComposerSubmitButton: "composer-submit-button",
};

const confirmedAdapters = new Set();
for (const [name, paths] of Object.entries(adapters)) {
  for (const component of [paths].flat()) {
    const module = "src/components/" + component;
    if (!existsSync(module + ".tsx")) continue;
    const code = readFileSync(module + ".tsx", "utf8");
    if (code.includes('from "@opencoven/ui/') ||
      (name === "ComposerModeTabs" && confirmedAdapters.has("src/components/ui/tabs#Tabs") && code.includes("<Tabs"))) {
      confirmedAdapters.add(module + "#" + name);
    }
  }
}

function importedComponents(source, path) {
  const bindings = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
    const items = statement.importClause?.namedBindings;
    if (!items || !ts.isNamedImports(items)) continue;
    const specifier = statement.moduleSpecifier.text;
    const resolved = specifier.startsWith(".") ? normalize(join(dirname(path), specifier)) : specifier.replace(/^@\//, "src/");
    for (const item of items.elements) {
      const exported = (item.propertyName ?? item.name).text;
      let adoption = "feature";
      if (specifier.startsWith("@opencoven/ui")) adoption = "public";
      else if (confirmedAdapters.has(resolved + "#" + exported)) adoption = "adapter";
      bindings.set(item.name.text, { exported, specifier, adoption });
    }
  }
  return bindings;
}

// Later JSX attributes override earlier spreads. Preserve uncertainty when a spread
// or expression owns the type so the native field review can distinguish OS pickers.
function nativeInputType(node) {
  for (const attribute of [...node.attributes.properties].reverse()) {
    if (ts.isJsxSpreadAttribute(attribute)) return "dynamic";
    if (!ts.isIdentifier(attribute.name) || attribute.name.text !== "type") continue;
    const value = attribute.initializer;
    if (value && ts.isStringLiteral(value)) return value.text.toLowerCase();
    if (value && ts.isJsxExpression(value) && value.expression && ts.isStringLiteralLike(value.expression)) {
      return value.expression.text.toLowerCase();
    }
    return "dynamic";
  }
  return "text";
}

// A factory call has no JSX opening tag. Keep its locations separate so JSX
// adoption counts remain comparable across revisions.
function reactElementFactories(source) {
  const names = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "react") continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) names.add(clause.name.text + ".createElement");
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) names.add(bindings.name.text + ".createElement");
    else for (const item of bindings.elements) {
      if (!item.isTypeOnly && (item.propertyName ?? item.name).text === "createElement") names.add(item.name.text);
    }
  }
  return names;
}

function factoryInputType(props) {
  if (!props || props.kind === ts.SyntaxKind.NullKeyword) return "text";
  if (!ts.isObjectLiteralExpression(props)) return "dynamic";
  for (const prop of [...props.properties].reverse()) {
    if (ts.isSpreadAssignment(prop) || (prop.name && ts.isComputedPropertyName(prop.name))) return "dynamic";
    if (prop.name?.text !== "type") continue;
    return ts.isPropertyAssignment(prop) && ts.isStringLiteralLike(prop.initializer)
      ? prop.initializer.text.toLowerCase() : "dynamic";
  }
  return "text";
}

function staticJsxText(attribute) {
  const value = attribute?.initializer;
  const literal = value && ts.isJsxExpression(value) ? value.expression : value;
  return literal && ts.isStringLiteralLike(literal) ? literal.text : undefined;
}

// Only tokens bounded on both sides by literal whitespace or the edge of
// the template are certain. An interpolation can complete a partial name.
function conditionalComponentClasses(attribute) {
  const value = attribute?.initializer;
  if (!value || !ts.isJsxExpression(value) || !value.expression || !ts.isTemplateExpression(value.expression)) return [];
  const { head, templateSpans } = value.expression;
  const parts = [head, ...templateSpans.map(span => span.literal)];
  const names = new Set();
  for (const [index, part] of parts.entries()) {
    let literal = part.text;
    if (index > 0) literal = literal.replace(/^\S+/, "");
    if (index < parts.length - 1) literal = literal.replace(/\S+$/, "");
    for (const token of literal.split(/\s+/)) {
      if (/^[a-z][\w-]*__[a-z][\w-]*$/.test(token) && !token.includes("--")) names.add(token);
    }
  }
  return names;
}

const conditionalControls = new Map();
const factoryControls = [];
const sites = [];
const components = [];
const selectors = [];
const repeatedControls = new Map();
const controlTags = new Set(["button", "input", "select", "textarea", "summary"]);
const scan = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { scan(path); continue; }
    if (/\.(test|spec)\./.test(path)) continue;
    if (path.endsWith(".css")) {
      const sheet = postcss.parse(readFileSync(path, "utf8"), { from: path });
      sheet.walkRules(rule => {
        const family = familyOf(rule.selector);
        if (family) selectors.push({ path, line: rule.source.start.line, family, selector: rule.selector });
      });
      continue;
    }
    if (!/\.[jt]sx?$/.test(path) || path.endsWith(".d.ts")) continue;
    const code = readFileSync(path, "utf8");
    const isTsx = path.endsWith(".tsx");
    if (!isTsx && !code.includes("createElement")) continue;
    const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    const reactFactories = reactElementFactories(source);
    const imports = importedComponents(source, path);
    const visit = node => {
      if (ts.isCallExpression(node) && node.arguments.length && ts.isStringLiteralLike(node.arguments[0])) {
        const tag = node.arguments[0].text;
        if (controlTags.has(tag)) {
          const callee = node.expression.getText(source);
          const origin = reactFactories.has(callee) ? "react"
            : /^(?:document|window\.document|(?:[\w$.]+\.)?ownerDocument)\.createElement$/.test(callee) ? "dom" : null;
          if (origin) factoryControls.push({
            path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, origin, tag,
            ...(tag === "input" ? { inputType: origin === "react" ? factoryInputType(node.arguments[1]) : "inspect assignments" } : {}),
          });
        }
      }
      if (isTsx && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
        const tag = node.tagName.getText(source);
        const role = node.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText(source) === "role");
        const roleName = staticJsxText(role) ?? "";
        const binding = imports.get(tag);
        const name = binding?.exported ?? tag;
        const family = ({ComposerModeTabs:"composer", Segmented:"fields", SegmentedControl:"fields", SegmentedRadioGroup:"fields", PropertyPill:"actions", SessionStatusPill:"feedback", Notice:"feedback"})[name] ?? familyOf(roleName) ?? familyOf(name) ?? familyOf(tag) ??
          ({ TextArea: "fields", Modal: "overlays", Notice: "feedback", li: "content", ul: "content", ol: "content", tr: "content", td: "content", Disclosure: "menus" })[name];
        // An exact static class match identifies repeated presentation across
        // files. Keep dynamic classes and unstyled semantic elements out of this
        // count: a shared CSS rule alone doesn't prove duplicated behavior.
        if (controlTags.has(tag)) {
          const classAttribute = node.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText(source) === "className");
          for (const token of conditionalComponentClasses(classAttribute)) {
            const signature = [tag, roleName, "conditional", token].join(" ");
            const locations = conditionalControls.get(signature) ?? [];
            locations.push({ path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
            conditionalControls.set(signature, locations);
          }
          const className = staticJsxText(classAttribute);
          if (className) {
            const classes = className.trim().split(/\s+/).filter(Boolean).sort();
            if (classes.some(value => value !== "focus-ring" && value !== "sr-only")) {
              const key = [tag, roleName, ...classes].join(" ");
              const locations = repeatedControls.get(key) ?? [];
              locations.push({ path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
              repeatedControls.set(key, locations);
            }
          }
        }
        if (family) sites.push({ path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, family, tag, role: roleName, ...(tag === "input" ? { inputType: nativeInputType(node) } : {}), adoption: binding?.adoption ?? (/^[a-z]/.test(tag) ? "native" : "feature"), source: binding?.specifier });
      }
      if (isTsx && (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node))) {
        const name = node.name?.getText(source) ?? "";
        if (/^[A-Z][a-z]/.test(name) && familyOf(name) && (node.body || node.initializer)) components.push({ path, name, family: familyOf(name) });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
};
scan("src");
const totals = Object.fromEntries(Object.keys(families).map(key => [key, {
  jsxSites: sites.filter(site => site.family === key).length,
  publicSites: sites.filter(site => site.family === key && site.adoption === "public").length,
  adapterSites: sites.filter(site => site.family === key && site.adoption === "adapter").length,
  nativeSites: sites.filter(site => site.family === key && site.adoption === "native").length,
  candidateDefinitions: components.filter(site => site.family === key).length,
  cssRules: selectors.filter(site => site.family === key).length,
}]));
const repeatedPresentation = [];
const fileLocalPresentation = [];
const presentationCounts = [];
for (const [signature, locations] of repeatedControls) {
  if (locations.length < 2) continue;
  const byFile = Map.groupBy(locations, location => location.path);
  if (byFile.size > 1) repeatedPresentation.push({ signature, locations });
  for (const [path, uses] of byFile) {
    const entry = { signature, path: path.split(sep).join("/"), lines: uses.map(use => use.line) };
    presentationCounts.push(entry);
    if (uses.length > 1) fileLocalPresentation.push(entry);
  }
}
repeatedPresentation.sort((a, b) => b.locations.length - a.locations.length || a.signature.localeCompare(b.signature));
fileLocalPresentation.sort((a, b) => b.lines.length - a.lines.length || a.signature.localeCompare(b.signature) || a.path.localeCompare(b.path));
const conditionalPresentation = [];
for (const [signature, locations] of conditionalControls) {
  if (locations.length < 2) continue;
  conditionalPresentation.push({ signature, locations });
  for (const [path, uses] of Map.groupBy(locations, location => location.path)) {
    presentationCounts.push({ signature, path: path.split(sep).join("/"), lines: uses.map(use => use.line) });
  }
}
conditionalPresentation.sort((a, b) => a.signature.localeCompare(b.signature));
const report = { conditionalPresentation, totals, sites, factoryControls, components, selectors, repeatedPresentation, fileLocalPresentation };
if (process.argv[2] === "--presentation-counts") {
  console.log(JSON.stringify(presentationCounts));
} else {
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
  console.table(totals);
  console.log(`Found ${factoryControls.length} additional native controls created with React or DOM factories.`);
}
