// Finds every place that starts a program or opens a socket or pipe.
// `process-inventory.test.mjs` compares the result with the inventory, so a
// new one needs a reason and, where the input is risky, a behaviour test.
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");

const HTTP = { createServer: "socket", createSecureServer: "socket", request: "socket", get: "socket", connect: "socket", Server: "socket" };
/** The functions of each module that start a program or open a socket. */
const MODULES = {
  child_process: Object.fromEntries(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"].map((name) => [name, "program"])),
  "node-pty": { spawn: "program" },
  net: { createServer: "socket", createConnection: "socket", connect: "socket", Socket: "socket", Server: "socket" },
  tls: { createServer: "socket", connect: "socket" },
  dgram: { createSocket: "socket" },
  http: HTTP,
  https: HTTP,
  http2: HTTP,
  ws: { default: "socket", WebSocket: "socket", WebSocketServer: "socket", Server: "socket" },
};
const moduleOf = (node) => (node && ts.isStringLiteralLike(node) ? MODULES[node.text.replace(/^node:/, "")] : undefined);

/** The module a `require("net")`, `createRequire(from)("net")`, `await import("net")` or `getBuiltinModule("net")` loads. */
function loadedModule(node) {
  let inner = node;
  while (inner && (ts.isAwaitExpression(inner) || ts.isParenthesizedExpression(inner) || ts.isAsExpression(inner))) inner = inner.expression;
  if (!inner || !ts.isCallExpression(inner)) return undefined;
  const callee = inner.expression;
  const loads = callee.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(callee) && /require$/i.test(callee.text))
    || (ts.isCallExpression(callee) && /(^|\.)createRequire$/.test(callee.expression.getText()))
    || (ts.isPropertyAccessExpression(callee) && callee.name.text === "getBuiltinModule");
  return loads ? moduleOf(inner.arguments[0]) : undefined;
}

/** Whether a loaded module is returned or passed on, where its later uses can't be followed. */
function isHandedOn(node) {
  let { parent } = node;
  while (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent)) parent = parent.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name.text === "then";
  return !ts.isVariableDeclaration(parent);
}

/**
 * Every use of a starter in one TypeScript or JavaScript file, as
 * `{ kind, line, name }`. Any use counts, not only a call: a starter passed on
 * as a default argument or wrapped in `promisify` starts programs too.
 */
export function processUses(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const starters = new Map(); // local name -> [kind, name]
  const modules = new Map(); // local name of a whole module -> its functions
  const names = new Set(); // identifiers that only declare one of the above
  const found = [];
  const add = (node, kind, name) => found.push({ kind, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, name });
  const bind = (functions, imported, local) => {
    names.add(local);
    if (functions[imported]) starters.set(local.text, [functions[imported], imported]);
    else if (imported === "default") modules.set(local.text, functions);
  };

  const collect = (node) => {
    if (ts.isImportDeclaration(node)) {
      const functions = moduleOf(node.moduleSpecifier);
      const clause = node.importClause;
      if (functions && clause && !clause.isTypeOnly) {
        if (clause.name) {
          bind(functions, "default", clause.name);
          modules.set(clause.name.text, functions);
        }
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) modules.set(bindings.name.text, functions);
        else for (const each of bindings?.elements ?? []) if (!each.isTypeOnly) bind(functions, (each.propertyName ?? each.name).text, each.name);
      }
      return;
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const functions = loadedModule(node.initializer);
      if (functions && ts.isIdentifier(node.name)) {
        names.add(node.name);
        modules.set(node.name.text, functions);
      } else if (functions && ts.isObjectBindingPattern(node.name)) {
        for (const each of node.name.elements) if (ts.isIdentifier(each.name)) bind(functions, (each.propertyName ?? each.name).getText(source), each.name);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isExportDeclaration(node)) {
      const functions = moduleOf(node.moduleSpecifier);
      if (functions) for (const each of node.exportClause?.elements ?? []) {
        const name = (each.propertyName ?? each.name).text;
        if (functions[name]) add(each, functions[name], name);
      }
      return;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const functions = ts.isIdentifier(node.expression) ? modules.get(node.expression.text) : loadedModule(node.expression);
      if (functions?.[node.name.text]) return add(node, functions[node.name.text], node.name.text);
      return visit(node.expression);
    }
    if (ts.isCallExpression(node)) {
      const functions = loadedModule(node);
      // Counted once, under the module's own name.
      if (functions && isHandedOn(node)) add(node, Object.values(functions)[0], node.arguments[0].text.replace(/^node:/, ""));
    }
    if (ts.isIdentifier(node) && starters.has(node.text) && !names.has(node)) {
      const { parent } = node;
      const isName = (ts.isPropertyAssignment(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)
        || ts.isMethodDeclaration(parent) || ts.isPropertySignature(parent) || ts.isVariableDeclaration(parent)
        || ts.isPropertyDeclaration(parent)) && (parent.name === node || parent.propertyName === node);
      // `WebSocket.OPEN` reads a constant; it opens nothing.
      const isConstant = ts.isPropertyAccessExpression(parent) && parent.expression === node && /^[A-Z_]+$/.test(parent.name.text);
      if (!isName && !isConstant) add(node, ...starters.get(node.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const RUST = [
  ["program", /\bCommand::new\b|\bCreateProcess\w*\s*\(|\bShellExecute\w*\s*\(|\bspawn_command\s*\(|\bopenpty\s*\(/g],
  ["socket", /\b(?:TcpListener|UnixListener|UdpSocket)::bind\b|\b(?:TcpStream|UnixStream)::connect\w*\b|\bCreateNamedPipe\w*\s*\(/g],
];

const blank = (part) => part.replace(/[^\n]/g, " ");

/** Where the comment, string or character that starts at `at` ends, or `at`. */
function rustLiteralEnd(text, at) {
  const after = (mark, from) => {
    const found = text.indexOf(mark, from);
    return found < 0 ? text.length : found + mark.length;
  };
  if (text.startsWith("//", at)) return after("\n", at) - 1;
  if (text.startsWith("/*", at)) return after("*/", at + 2);
  if (text[at] === "r" && !/[^\Wb]/.test(text[at - 1] ?? "")) {
    let quote = at + 1;
    while (text[quote] === "#") quote += 1;
    if (text[quote] === '"') return after(`"${"#".repeat(quote - at - 1)}`, quote + 1);
  }
  if (text[at] === '"') {
    let end = at + 1;
    while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
    return end + 1;
  }
  // A character, not a lifetime such as `'a`.
  if (text[at] === "'") {
    if (text[at + 1] === "\\") return after("'", at + 3);
    if (text[at + 2] === "'") return at + 3;
  }
  return at;
}

/** Rust source with its comments, strings and test modules blanked, line for line. */
function rustCode(text) {
  let code = "";
  for (let at = 0; at < text.length;) {
    const end = rustLiteralEnd(text, at);
    code += end > at ? blank(text.slice(at, end)) : text[at];
    at = Math.max(end, at + 1);
  }
  for (const { index } of [...code.matchAll(/#\[cfg\((?:all\()?test\b/g)]) {
    const open = code.indexOf("{", index);
    // The attribute can also mark a function or an import, which ends sooner.
    if (open < 0 || !/^[^;]*\bmod \w+ $/.test(code.slice(index, open))) continue;
    let depth = 1;
    let end = open + 1;
    for (; depth > 0 && end < code.length; end += 1) {
      if (code[end] === "{") depth += 1;
      else if (code[end] === "}") depth -= 1;
    }
    code = code.slice(0, index) + blank(code.slice(index, end)) + code.slice(end);
  }
  return code;
}

/** The same for one Rust file. Test modules are left out, wherever they are. */
export function rustProcessUses(text) {
  const code = rustCode(text);
  return RUST.flatMap(([kind, pattern]) => [...code.matchAll(pattern)].map((match) => ({
    kind,
    line: code.slice(0, match.index).split("\n").length,
    name: match[0].replace(/\s*\($/, ""),
  }))).sort((a, b) => a.line - b.line);
}
