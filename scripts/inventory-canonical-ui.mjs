// Emit source locations for migration and review. A JSX use is not itself a duplicate.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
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
    if (!path.endsWith(".tsx")) continue;
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const imports = importedComponents(source, path);
    const visit = node => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source);
        const role = node.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText(source) === "role");
        const roleName = role?.initializer && ts.isStringLiteral(role.initializer) ? role.initializer.text : "";
        const binding = imports.get(tag);
        const name = binding?.exported ?? tag;
        const family = ({ComposerModeTabs:"composer", Segmented:"fields", SegmentedControl:"fields", SegmentedRadioGroup:"fields", PropertyPill:"actions", SessionStatusPill:"feedback", Notice:"feedback"})[name] ?? familyOf(roleName) ?? familyOf(name) ?? familyOf(tag) ??
          ({ TextArea: "fields", Modal: "overlays", Notice: "feedback", li: "content", ul: "content", ol: "content", tr: "content", td: "content", Disclosure: "menus" })[name];
        // An exact static class match identifies repeated presentation across
        // files. Keep dynamic classes and unstyled semantic elements out of this
        // count: a shared CSS rule alone doesn't prove duplicated behavior.
        if (controlTags.has(tag)) {
          const classAttribute = node.attributes.properties.find(a => ts.isJsxAttribute(a) && a.name.getText(source) === "className");
          if (classAttribute?.initializer && ts.isStringLiteral(classAttribute.initializer)) {
            const classes = classAttribute.initializer.text.trim().split(/\s+/).filter(Boolean).sort();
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
      if (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) {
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
const repeatedPresentation = [...repeatedControls.entries()]
  .filter(([, locations]) => new Set(locations.map(location => location.path)).size > 1)
  .map(([signature, locations]) => ({ signature, locations }))
  .sort((a, b) => b.locations.length - a.locations.length || a.signature.localeCompare(b.signature));
const report = { totals, sites, components, selectors, repeatedPresentation };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
console.table(totals);
