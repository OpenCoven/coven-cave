// Finds the controls that change what a page shows: tab strips, filters,
// toggles and overlays. `src/lib/navigation-inventory.test.ts` compares the
// result with the inventory, so a new control needs a decision about Back.
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");

const TAGS = {
  tabs: /^(Tabs|PageTabs|Segmented|SegmentedControl|SegmentedRadioGroup)$/,
  filter: /^(StandardSelect|SearchInput|SearchField|select)$/,
  overlay: /^(Modal|DialogSurface|DrawerLayer|SidePanel)$/,
};
const ROLES = {
  tabs: /^(tablist|radiogroup)$/,
  overlay: /^(dialog|alertdialog)$/,
};

const nameOf = (attribute, source) => (ts.isJsxAttribute(attribute) ? attribute.name.getText(source) : "");

/** Every control in one file, as `{ kind, line, label }`. */
export function navigationControls(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const attributes = new Map(node.attributes.properties.map((attribute) => [
        nameOf(attribute, source),
        ts.isJsxAttribute(attribute) ? attribute.initializer?.getText(source).replace(/^["'{]+|["'}]+$/g, "") ?? "" : "",
      ]));
      const role = attributes.get("role") ?? "";
      const kind = ["tabs", "filter", "overlay"].find((each) => TAGS[each].test(tag) || ROLES[each]?.test(role))
        ?? (attributes.has("aria-pressed") ? "toggle" : null);
      if (kind) {
        const label = ["ariaLabel", "aria-label", "label", "title", "aria-labelledby", "breadcrumb", "id", "placeholder", "aria-pressed"]
          .map((key) => attributes.get(key)).find(Boolean) ?? "";
        found.push({ kind, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, label: label.replace(/\s+/g, " ").slice(0, 80) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const HOOKS = /^(useSurfaceHistory|useTrackedSurfaceValue|useOverlayHistory|useDetailOverlayHistory|registerLevel)$/;

/** The ids of the levels one file adds to the history. `*` stands for a part filled in at run time. */
export function navigationLevels(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const ids = [];
  const defaults = new Map();
  const collect = (node) => {
    if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isStringLiteralLike(node.initializer) || ts.isIdentifier(node.initializer))) defaults.set(node.name.text, node.initializer);
    ts.forEachChild(node, collect);
  };
  collect(source);
  const read = (node) => {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `*${span.literal.text}`).join("");
    if (!ts.isIdentifier(node)) return node.getText(source);
    // A constant, or a prop with a constant default.
    return defaults.has(node.text) ? read(defaults.get(node.text)) : node.text;
  };
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText(source);
      const [options] = node.arguments;
      if (HOOKS.test(name) && options && ts.isObjectLiteralExpression(options)) {
        const id = options.properties.find((property) => property.name?.getText(source) === "id");
        if (id) ids.push(read(ts.isPropertyAssignment(id) ? id.initializer : id.name));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return ids;
}
