// Discovery is deliberately separate from contract verification (#6303).
// Foreign sources and third-party imports are obligations, never an implicit pass.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { javascriptModuleFacts, connectJavascriptModules } from "./process-boundary-javascript-graph.mjs";

// The standalone sidecar source is at the root, outside the three source trees.
// Its generated server.mjs is not an additional authoritative source boundary.
const ROOTS = ["src", "scripts", "src-tauri", "server.ts", "package.json", "pnpm-lock.yaml", "tsconfig.json"];
const JS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
// JSON/TOML and lockfiles can configure executable hooks or change delegated
// implementations. Until their semantics are resolved, keep source-bound review.
const INERT = new Set([".css", ".md", ".jsonl", ".txt", ".svg", ".png", ".jpg", ".jpeg", ".ico", ".icns", ".rgba", ".woff", ".woff2", ".sha256", ".gitkeep"]);
const CAPABILITIES = new Set(["child_process", "net", "tls", "http", "https", "http2", "dgram", "cluster", "worker_threads", "node-pty", "ws", "@tauri-apps/plugin-shell", "electron"]);
const AMBIENT = new Set(["fetch", "WebSocket", "Worker", "SharedWorker", "eval", "Function"]);
const GLOBAL_ROOTS = new Set(["globalThis", "global", "window", "self"]);
const LOADER = "@module-loader";
const sha = (value) => createHash("sha256").update(value).digest("hex");
const normalizeModule = (value) => value.replace(/^node:/, "");

function moduleCapability(value) {
  const name = normalizeModule(value);
  return CAPABILITIES.has(name) ? name : null;
}

function isExternal(value) {
  return !value.startsWith(".") && !value.startsWith("/") && !value.startsWith("@/");
}

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

function compilerDirectives(ast) {
  return Boolean(ast.amdDependencies?.length || ast.moduleName || ast.referencedFiles?.length
    || ast.typeReferenceDirectives?.length || ast.libReferenceDirectives?.length
    || ast.hasNoDefaultLib || ast.pragmas?.size || ast.commentDirectives?.length);
}

// A positive, closed syntax class. Absence of a recognized capability alone
// never proves a module safe: executable/delegating/unknown forms stay pending.
function closedLiteralSource(ast) {
  if (ast.parseDiagnostics.length || compilerDirectives(ast)) return false;
  const typed = [ts.ScriptKind.TS, ts.ScriptKind.TSX].includes(ast.scriptKind);
  const locals = new Set();
  const modifiers = (node, kinds) => !node.modifiers?.some((modifier) => !kinds.includes(modifier.kind));
  function literal(node) {
    if (!node) return false;
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isBigIntLiteral(node) || ts.isRegularExpressionLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)) return true;
    if (ts.isParenthesizedExpression(node)) return literal(node.expression);
    if (typed && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node))) return literal(node.expression);
    if (ts.isPrefixUnaryExpression(node)) return [ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken].includes(node.operator) && (ts.isNumericLiteral(node.operand) || ts.isBigIntLiteral(node.operand));
    if (ts.isArrayLiteralExpression(node)) return node.elements.every((element) => ts.isOmittedExpression(element) || literal(element));
    if (ts.isObjectLiteralExpression(node)) return node.properties.every((property) => ts.isPropertyAssignment(property)
      && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) || ts.isNumericLiteral(property.name)) && literal(property.initializer));
    return false;
  }
  for (const statement of ast.statements) {
    if (ts.isVariableStatement(statement)) {
      if (!modifiers(statement, [ts.SyntaxKind.ExportKeyword]) || !(statement.declarationList.flags & ts.NodeFlags.Const)) return false;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || (!typed && declaration.type) || !literal(declaration.initializer)) return false;
        locals.add(declaration.name.text);
      }
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      if (!typed || !modifiers(statement, [ts.SyntaxKind.ExportKeyword, ts.SyntaxKind.DefaultKeyword, ts.SyntaxKind.DeclareKeyword])) return false;
      locals.add(statement.name.text);
    } else if (ts.isImportDeclaration(statement)) {
      if (!typed || !statement.importClause?.isTypeOnly) return false;
    } else if (ts.isImportEqualsDeclaration(statement)) {
      if (!typed || !statement.isTypeOnly) return false;
    } else if (ts.isExportAssignment(statement)) {
      if (statement.isExportEquals || !literal(statement.expression)) return false;
    } else if (!ts.isEmptyStatement(statement) && !ts.isExportDeclaration(statement)) return false;
  }
  return ast.statements.every((statement) => !ts.isExportDeclaration(statement)
    || (typed && statement.isTypeOnly)
    || (!statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)
      && statement.exportClause.elements.every((element) => locals.has((element.propertyName ?? element.name).text))));
}

function javascriptRows(file, source, models, sourceHash, allowLiteralReview) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const rows = [];
  const aliases = new Map();
  const add = (node, kind, capability) => {
    const start = node.getStart(ast);
    const point = ast.getLineAndCharacterOfPosition(start);
    rows.push({ file, line: point.line + 1, column: point.character + 1, kind, capability });
  };
  if (compilerDirectives(ast)) add(ast, "source-review", "javascript-compiler-directive-delegation");
  const bind = (name, caps) => {
    if (!caps.size) return false;
    const known = aliases.get(name) ?? new Set();
    let changed = false;
    for (const cap of caps) {
      if (!known.has(cap)) { known.add(cap); changed = true; }
    }
    aliases.set(name, known);
    return changed;
  };
  const property = (base, name) => new Set([...base].flatMap((cap) => {
    if (cap === "@global") {
      if (GLOBAL_ROOTS.has(name)) return ["@global"];
      if (name === "process") return ["@process"];
      if (name === "Reflect") return ["@reflect"];
      if (name === "require") return [LOADER];
      if (AMBIENT.has(name)) return [`ambient.${name}`];
      return name === "*" ? ["ambient-global.*"] : [];
    }
    if (cap === "@process") {
      if (name === "getBuiltinModule") return [LOADER];
      return name === "*" ? [LOADER, "ambient-process.*"] : [];
    }
    return [`${cap}.${name}`];
  }));
  const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : null;
  function resolve(node) {
    if (!node) return new Set();
    if (ts.isIdentifier(node)) return new Set([...(aliases.get(node.text) ?? []), ...(node.text === "Reflect" ? ["@reflect"] : []), ...(node.text === "require" ? [LOADER] : []), ...(node.text === "process" ? ["@process"] : []), ...(GLOBAL_ROOTS.has(node.text) ? ["@global"] : []), ...(AMBIENT.has(node.text) ? [`ambient.${node.text}`] : [])]);
    if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return resolve(node.expression);
    if (ts.isPropertyAccessExpression(node)) {
      if (resolve(node.expression).has("@reflect")) return property(resolve(node.expression), node.name.text);
      if (["bind", "call", "apply"].includes(node.name.text)) return resolve(node.expression);
      return property(resolve(node.expression), node.name.text);
    }
    if (ts.isElementAccessExpression(node)) return property(resolve(node.expression), literal(node.argumentExpression) ?? "*");
    if (ts.isConditionalExpression(node)) return new Set([...resolve(node.whenTrue), ...resolve(node.whenFalse)]);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) return resolve(node.right);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) {
      return new Set([...resolve(node.left), ...resolve(node.right)]);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const expressionCaps = resolve(node.expression);
      const target = invocationTarget(node, expressionCaps);
      const called = target === node.expression ? expressionCaps : new Set([...expressionCaps, ...resolve(target)]);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || called.has(LOADER)) {
        const name = literal(invocationArguments(node, expressionCaps)?.[0]);
        const cap = name && moduleCapability(name);
        return cap ? new Set([cap]) : new Set();
      }
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "bind") return resolve(node.expression.expression);
      if (called.has("module.createRequire")) return new Set([LOADER]);
      if (called.has("util.promisify")) return resolve(node.arguments?.[0]);
      const handles = [...called].filter((cap) => /^(?:net|tls|http|https|http2|dgram)\.(?:createServer|createSocket|connect|createConnection|Server|Socket)$/.test(cap));
      if (handles.length) return new Set(handles.map((cap) => `${cap}()`));
      if (node.expression.getText(ast) === "process.getBuiltinModule") {
        const cap = literal(node.arguments?.[0]);
        return cap && moduleCapability(cap) ? new Set([normalizeModule(cap)]) : new Set();
      }
    }
    return new Set();
  }
  function invocationTarget(node, caps = resolve(node.expression)) {
    return caps.has("@reflect.apply") || caps.has("@reflect.construct")
      ? node.arguments?.[0] : node.expression;
  }
  function invocationArguments(node, caps) {
    if (!caps.has("@reflect.apply") && !caps.has("@reflect.construct")) return node.arguments;
    const packed = node.arguments?.[caps.has("@reflect.apply") ? 2 : 1];
    return packed && ts.isArrayLiteralExpression(packed) ? packed.elements : undefined;
  }
  const bindPattern = (name, caps) => {
    if (ts.isIdentifier(name)) return bind(name.text, caps);
    if (ts.isBinaryExpression(name) && name.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      return bindPattern(name.left, new Set([...caps, ...resolve(name.right)]));
    }
    let changed = false;
    if (ts.isObjectBindingPattern(name)) {
      for (const part of name.elements) {
        const key = part.dotDotDotToken ? "*" : (part.propertyName ?? part.name).getText(ast).replace(/^['"]|['"]$/g, "");
        changed = bindPattern(part.name, new Set([...property(caps, key), ...resolve(part.initializer)])) || changed;
      }
    }
    if (ts.isArrayBindingPattern(name) || ts.isArrayLiteralExpression(name)) {
      for (const [index, part] of name.elements.entries()) {
        if (ts.isOmittedExpression(part)) continue;
        const binding = ts.isBindingElement(part);
        const rest = binding ? part.dotDotDotToken : ts.isSpreadElement(part);
        const target = binding ? part.name : ts.isSpreadElement(part) ? part.expression : part;
        const defaults = binding ? resolve(part.initializer) : new Set();
        changed = bindPattern(target, new Set([...property(caps, rest ? "*" : String(index)), ...defaults])) || changed;
      }
    }
    if (ts.isObjectLiteralExpression(name)) {
      for (const part of name.properties) {
        if (ts.isPropertyAssignment(part)) changed = bindPattern(part.initializer, property(caps, part.name.getText(ast).replace(/^['"]|['"]$/g, ""))) || changed;
        else if (ts.isShorthandPropertyAssignment(part)) changed = bindPattern(part.name, new Set([...property(caps, part.name.text), ...resolve(part.objectAssignmentInitializer)])) || changed;
        else if (ts.isSpreadAssignment(part)) changed = bindPattern(part.expression, caps) || changed;
      }
    }
    return changed;
  };
  visit(ast, (node) => {
    if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
      const name = literal(node.moduleReference.expression);
      if (name) {
        const cap = moduleCapability(name);
        add(node, !isExternal(name) ? "source-review" : cap ? "capability-import" : "module-review", !isExternal(name) ? `local-module-delegation:${name}` : cap ?? name);
        if (cap) bind(node.name.text, new Set([cap]));
      } else add(node, "dynamic-load", "unresolved-module");
    }
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const name = literal(node.moduleSpecifier);
      const cap = name && moduleCapability(name);
      if (name && isExternal(name)) add(node, cap ? "capability-import" : "module-review", cap ?? name);
      else if (name) add(node, "source-review", `local-module-delegation:${name}`);
      const clause = node.importClause;
      const bindingCap = cap ?? (["module", "util"].includes(normalizeModule(name ?? "")) ? normalizeModule(name) : null);
      if (!bindingCap || !clause) return;
      if (clause.name) bind(clause.name.text, new Set([bindingCap]));
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) bind(clause.namedBindings.name.text, new Set([bindingCap]));
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const spec of clause.namedBindings.elements) bind(spec.name.text, new Set([`${bindingCap}.${(spec.propertyName ?? spec.name).text}`]));
      }
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
      const name = literal(node.moduleSpecifier);
      if (name && isExternal(name)) add(node, "module-review", moduleCapability(name) ?? name);
      else if (name) add(node, "source-review", `local-module-delegation:${name}`);
    }
  });
  // A conservative union by name over-approximates shadowed bindings. It never
  // treats a same-named local declaration as evidence that a capability vanished.
  for (let round = 0; round < 32; round++) {
    let changed = false;
    visit(ast, (node) => {
      if (ts.isVariableDeclaration(node) || ts.isParameter(node)) changed = bindPattern(node.name, resolve(node.initializer)) || changed;
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) changed = bindPattern(node.left, resolve(node.right)) || changed;
    });
    if (!changed) break;
    if (round === 31) add(ast, "source-review", "alias-analysis-limit");
  }
  for (const diagnostic of ast.parseDiagnostics) {
    const location = { getStart: () => diagnostic.start ?? 0 };
    add(location, "source-review", `parse-error:${diagnostic.code}`);
  }
  visit(ast, (node) => {
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) {
      const stored = new Set();
      visit(node, (part) => { for (const cap of resolve(part)) stored.add(cap); });
      if (stored.size) add(node, "source-review", `capability-storage:${[...stored].sort().join(" | ")}`);
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind) && !ts.isIdentifier(node.left)) {
      const stored = resolve(node.right);
      if (stored.size) add(node, "source-review", `capability-storage-assignment:${[...stored].sort().join(" | ")}`);
    }
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const spec of node.exportClause.elements) {
        const escaped = resolve(spec.propertyName ?? spec.name);
        if (escaped.size) add(spec, "escape", [...escaped].sort().join(" | "));
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const expression = node.expression;
      const expressionCaps = resolve(expression);
      const target = invocationTarget(node, expressionCaps);
      const caps = target === expression ? expressionCaps : new Set([...expressionCaps, ...resolve(target)]);
      if (caps.size) add(node, "call", [...caps].sort().join(" | "));
      const loader = expression.kind === ts.SyntaxKind.ImportKeyword || caps.has(LOADER) || expression.getText(ast) === "process.getBuiltinModule";
      if (loader) {
        const name = literal(invocationArguments(node, expressionCaps)?.[0]);
        if (!name) add(node, "dynamic-load", "unresolved-module");
        else if (isExternal(name)) add(node, moduleCapability(name) ? "capability-import" : "module-review", moduleCapability(name) ?? name);
        else add(node, "source-review", `local-module-delegation:${name}`);
      }
      for (const argument of node.arguments ?? []) {
        const escaped = resolve(argument);
        if (escaped.size) add(argument, "escape", [...escaped].sort().join(" | "));
      }
    }
    if (ts.isReturnStatement(node) && node.expression) {
      const escaped = resolve(node.expression);
      if (escaped.size) add(node, "escape", [...escaped].sort().join(" | "));
    }
  });
  // An unsupported/global-only form must not make a whole source unit vanish
  // from drift checks. This is an unresolved obligation, not a safe-file label.
  if (!rows.length) {
    if (allowLiteralReview && closedLiteralSource(ast)) add(ast, "data-review", "javascript-closed-literal-source");
    else add(ast, "source-review", "javascript-no-classified-capabilities");
  }
  models.set(file, { ...javascriptModuleFacts(file, ast, aliases, resolve, invocationTarget, moduleCapability), sourceHash });
  return rows;
}

/** Known executable JSON hooks are definitions, not parsed shell programs.
 * Keep the whole-file obligation for delegation and unsupported configuration. */
function jsonRows(file, source) {
  const rows = [{ file, line: 1, column: 1, kind: "source-review", capability: "whole-file:.json" }];
  try { JSON.parse(source); } catch {
    return [...rows, { file, line: 1, column: 1, kind: "source-review", capability: "json-parse-failed" }];
  }
  const ast = ts.parseJsonText(file, source);
  const root = ast.statements[0]?.expression;
  const properties = (node, name) => node && ts.isObjectLiteralExpression(node)
    ? node.properties.filter((p) => ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name) && p.name.text === name)
    : [];
  const add = (node, kind, capability) => {
    const position = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    rows.push({ file, line: position.line + 1, column: position.character + 1, kind, capability });
  };
  const command = (node, capability) => ts.isStringLiteral(node)
    ? add(node, "call", capability)
    : add(node, "source-review", `json-command-shape:${capability}`);
  if (path.basename(file) === "package.json") {
    for (const scripts of properties(root, "scripts")) {
      if (!ts.isObjectLiteralExpression(scripts.initializer)) {
        add(scripts.initializer, "source-review", "json-command-shape:package-scripts");
        continue;
      }
      for (const entry of scripts.initializer.properties) {
        if (ts.isPropertyAssignment(entry) && ts.isStringLiteral(entry.name)) command(entry.initializer, `configuration:package-script:${entry.name.text}`);
      }
    }
  }
  if (/^tauri(?:\.[^.]+)?\.conf\.json$/.test(path.basename(file))) {
    for (const build of properties(root, "build")) {
      if (!ts.isObjectLiteralExpression(build.initializer)) {
        add(build.initializer, "source-review", "json-command-shape:tauri-build");
        continue;
      }
      for (const hook of ["beforeDevCommand", "beforeBuildCommand", "beforeBundleCommand"]) {
        for (const entry of properties(build.initializer, hook)) {
          const node = entry.initializer;
          if (ts.isStringLiteral(node)) command(node, `configuration:tauri-hook:${hook}`);
          else {
            const scripts = properties(node, "script");
            if (!scripts.length) add(node, "source-review", `json-command-shape:tauri-hook:${hook}`);
            for (const script of scripts) command(script.initializer, `configuration:tauri-hook:${hook}`);
          }
        }
      }
    }
  }
  return rows;
}

/** Read source without evaluating it; statically observed symlinks stay unresolved. */
export function discoverBoundaries(root) {
  const rows = [];
  const python = [];
  const rust = [];
  const shell = [];
  const c = [];
  const powershell = [];
  const javascript = new Map();
  const resolutionContext = [];
  let aliasPaths;
  const scan = (relative) => {
    // This canonical generated output is reviewed by auditContracts, not an
    // executable input. Hashing it inside itself would make drift perpetual.
    if (relative === "scripts/process-boundary-inventory.json") return;
    const absolute = path.join(root, relative);
    const stat = lstatSync(absolute, { bigint: true });
    if (stat.isSymbolicLink()) {
      const sourceHash = sha(readlinkSync(absolute));
      if (relative === "tsconfig.json") { resolutionContext.push([relative, sourceHash]); aliasPaths = {}; }
      rows.push({ file: relative, line: 1, column: 1, kind: "symlink-review", capability: "unfollowed-link", sourceHash });
      return;
    }
    if (stat.isDirectory()) {
      // Only these exact build directories are outside authoritative source.
      // Inspect type first: a file or symlink at either path is not a cache.
      if (["src-tauri/target", "scripts/process-boundary-rust/target"].includes(relative)) return;
      if (path.basename(relative).toLowerCase() === ".git") {
        // Do not read repository metadata or credentials. The location remains
        // unresolved, not a content-bound non-boundary or a silent omission.
        rows.push({ file: relative, line: 1, column: 1, kind: "source-review", capability: "unread-git-metadata-directory", sourceHash: sha(`unread-git-metadata-directory:${relative}`) });
        return;
      }
      for (const name of readdirSync(absolute).sort()) scan(`${relative}/${name}`);
      return;
    }
    if (!stat.isFile()) {
      rows.push({ file: relative, line: 1, column: 1, kind: "source-review", capability: "non-regular-source", sourceHash: "unread" });
      return;
    }
    const extension = path.extname(relative);
    const bytes = readSourceBytes(absolute, stat);
    // An extension is not execution authority: shebangs and POSIX executable
    // metadata take precedence over nominal data/document formats.
    const shebang = bytes.subarray(0, 4096).toString("utf8").replace(/^\uFEFF/, "").startsWith("#!");
    if (INERT.has(extension) && !(stat.mode & 0o111n) && !shebang) return;
    const sourceHash = sha(bytes);
    if (relative === "tsconfig.json") {
      resolutionContext.push([relative, sourceHash]);
      // This text-only compiler parser does not read extends/targets or execute
      // anything. Unsupported compiler resolution remains a review obligation.
      const config = ts.parseConfigFileTextToJson(relative, bytes.toString("utf8"));
      const paths = !config.error && config.config?.compilerOptions?.paths;
      aliasPaths = paths && typeof paths === "object" && !Array.isArray(paths) ? paths : {};
    }
    if (extension === ".py") {
      python.push({ file: relative, source: bytes.toString("utf8"), sourceHash });
    } else if ([".ps1", ".psm1", ".psd1"].includes(extension.toLowerCase())) {
      try {
        let source;
        if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
          const encoding = bytes[0] === 0xff ? "utf-16le" : "utf-16be";
          source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
          rows.push({ file: relative, line: 1, column: 1, kind: "source-review", capability: `powershell:decoded-${encoding}-positions`, sourceHash });
        } else {
          source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        }
        powershell.push({ file: relative, source, sourceHash });
      } catch {
        rows.push({ file: relative, line: 1, column: 1, kind: "source-review", capability: "powershell:source-encoding-unqualified", sourceHash });
      }
    } else if ([".c", ".h"].includes(extension)) {
      c.push({ file: relative, source: bytes.toString("utf8"), sourceHash });
    } else if (extension === ".rs") {
      rust.push({ file: relative, source: bytes.toString("utf8"), sourceHash });
    } else if ([".sh", ".bash"].includes(extension) || /^#![ \t]*(?:\S*\/(?:bash|sh)|\/usr\/bin\/env(?:[ \t]+-S)?[ \t]+(?:bash|sh))(?:[ \t\r\n]|$)/.test(bytes.toString("utf8"))) {
      shell.push({ file: relative, source: bytes.toString("utf8"), sourceHash });
    } else if (JS.has(extension)) {
      for (const row of javascriptRows(relative, bytes.toString("utf8"), javascript, sourceHash, !(stat.mode & 0o111n) && !shebang && Buffer.from(bytes.toString("utf8")).equals(bytes))) rows.push({ ...row, sourceHash });
    } else if (extension === ".json") {
      for (const row of jsonRows(relative, bytes.toString("utf8"))) rows.push({ ...row, sourceHash });
    } else {
      rows.push({ file: relative, line: 1, column: 1, kind: "source-review", capability: `whole-file:${extension || "extensionless"}`, sourceHash });
    }
  };
  for (const name of ROOTS) {
    try { scan(name); } catch (error) {
      if (error.code === "ENOENT" && !relativeExists(root, name)) continue;
      throw error;
    }
  }
  const graph = connectJavascriptModules(javascript, { resolutionContext, ...(aliasPaths ? { aliasPaths } : {}) });
  for (const row of graph.rows) rows.push({ ...row, sourceHash: javascript.get(row.file).sourceHash });
  for (const row of rows) if (javascript.has(row.file)) row.dependencyHash = graph.dependencyHashes.get(row.file);
  if (python.length) {
    try {
      const input = JSON.stringify(python.map(({ file, source }) => ({ file, source })));
      if (Buffer.byteLength(input) > 8 * 1024 * 1024) throw new Error("Python source input exceeds parser budget");
      // The only executed code is our parser, with isolated stdlib imports.
      // Target source is JSON input to ast.parse, never imported or evaluated.
      const env = Object.fromEntries(["PATH", "SYSTEMROOT", "WINDIR", "TMPDIR", "TEMP", "TMP", "LANG"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
      const output = execFileSync(process.platform === "win32" ? "python" : "python3", ["-I", fileURLToPath(new URL("./process-boundary-python.py", import.meta.url))], {
        input, env, stdio: ["pipe", "pipe", "pipe"], shell: false, timeout: 10_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
      });
      const reply = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(output));
      rows.push(...validateParserRows(reply, python, "Python", ["call", "escape", "source-review", "capability-import", "module-review", "dynamic-load"]));
    } catch {
      for (const { file, sourceHash } of python) rows.push({ file, line: 1, column: 1, kind: "source-review", capability: "python-parser-unavailable-or-failed", sourceHash });
    }
  }
  if (rust.length || shell.length || c.length || powershell.length) {
    const native = [...rust.map((unit) => ({ ...unit, language: "rust" })), ...shell.map((unit) => ({ ...unit, language: "shell" })), ...c.map((unit) => ({ ...unit, language: "c" })), ...powershell.map((unit) => ({ ...unit, language: "powershell" }))];
    try {
      const input = JSON.stringify(native.map(({ file, source, language }) => ({ file, source, language })));
      if (Buffer.byteLength(input) > 8 * 1024 * 1024) throw new Error("Native source input exceeds parser budget");
      const helperRoot = new URL("./process-boundary-rust/", import.meta.url);
      const identity = {
        parserSource: readFileSync(new URL("src/main.rs", helperRoot), "utf8"),
        parserManifest: readFileSync(new URL("Cargo.toml", helperRoot), "utf8"),
        parserLock: readFileSync(new URL("Cargo.lock", helperRoot), "utf8"),
      };
      // Build this fixed parser explicitly before discovery. Never compile or
      // execute target source, and never launch Cargo from an inventory request.
      const executable = fileURLToPath(new URL(`target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, helperRoot));
      const env = Object.fromEntries(["PATH", "SYSTEMROOT", "WINDIR", "TMPDIR", "TEMP", "TMP", "LANG"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
      const output = execFileSync(executable, [], {
        input, env, stdio: ["pipe", "pipe", "pipe"], shell: false, timeout: 10_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
      });
      rows.push(...validateRustParserReply(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(output)), native, identity));
    } catch {
      for (const { file, sourceHash, language } of native) rows.push({ file, line: 1, column: 1, kind: "source-review", capability: `${language}-parser-unavailable-or-stale`, sourceHash });
    }
  }
  rows.sort((a, b) => a.file.localeCompare(b.file, "en") || a.line - b.line || a.column - b.column || a.kind.localeCompare(b.kind, "en") || a.capability.localeCompare(b.capability, "en"));
  const seen = new Map();
  return rows.map((row) => {
    const base = `${row.file}:${row.line}:${row.column}:${row.kind}`;
    const index = (seen.get(base) ?? 0) + 1;
    seen.set(base, index);
    return { id: `${base}:${index}`, ...row };
  });
}

/** A stale or partial native discovery result must never erase a source unit. */
export function validateRustParserReply(reply, inputs, identity) {
  if (reply?.schemaVersion !== 1 || !Array.isArray(reply.rows)) throw new Error("Invalid Rust parser reply schema");
  for (const key of ["parserSource", "parserManifest", "parserLock"]) {
    if (reply[key] !== identity[key]) throw new Error("Rust parser executable is stale");
  }
  return validateParserRows(reply.rows, inputs, "Rust", ["call", "escape", "source-review"]);
}

// Parser output describes syntax, never record IDs or review authority. Validate
// the whole batch before publishing any candidate so partial replies retain all units.
function validateParserRows(reply, inputs, language, kinds) {
  if (!Array.isArray(reply)) throw new Error(`Invalid ${language} parser reply schema`);
  const hashes = new Map(inputs.map(({ file, sourceHash }) => [file, sourceHash]));
  const seen = new Set();
  const fields = ["file", "line", "column", "kind", "capability"];
  const rows = reply.map(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)
      || Object.keys(row).length !== fields.length || Object.keys(row).some(key => !fields.includes(key))) throw new Error(`Invalid ${language} parser boundary record`);
    if (!hashes.has(row.file)) throw new Error(`${language} parser returned an unknown source unit`);
    if (!Number.isSafeInteger(row.line) || row.line < 1 || !Number.isSafeInteger(row.column) || row.column < 1
      || !kinds.includes(row.kind) || typeof row.capability !== "string") throw new Error(`Invalid ${language} parser boundary record`);
    seen.add(row.file);
    return { file: row.file, line: row.line, column: row.column, kind: row.kind, capability: row.capability, sourceHash: hashes.get(row.file) };
  });
  if (seen.size !== hashes.size) throw new Error(`${language} parser reply is missing source units`);
  return rows;
}

function relativeExists(root, name) {
  try { lstatSync(path.join(root, name)); return true; } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** Registration drift is not a statement that any registered contract is proven. */
export function compareInventory(discovered, recorded) {
  const current = new Map(discovered.map((row) => [row.id, row]));
  const prior = new Map(recorded.map((row) => [row.id, row]));
  return {
    missing: discovered.filter((row) => !prior.has(row.id)),
    changed: discovered.filter((row) => prior.has(row.id) && ["file", "kind", "capability", "sourceHash", "dependencyHash"].some((key) => row[key] !== prior.get(row.id)[key])),
    removed: recorded.filter((row) => !current.has(row.id)),
  };
}

export const CONTRACT_DIMENSIONS = ["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"];

function hasEvidenceBinding(proof) {
  return ["test", "command", "platform"].every((key) => typeof proof?.[key] === "string" && proof[key].trim())
    && typeof proof?.receiptSha256 === "string" && /^[a-f0-9]{64}$/.test(proof.receiptSha256);
}

const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
const RECEIPT_FIELDS = ["dev", "ino", "mode", "nlink", "uid", "gid", "size", "mtimeNs", "ctimeNs"];
const sameReceiptNode = (left, right) => RECEIPT_FIELDS.every((field) => left[field] === right[field]);

// Retain the admitted regular inode while reading. This detects selected file
// replacement/mutation races; it is not an atomic snapshot of all ancestors.
function readSourceBytes(filename, before) {
  if (!Number.isInteger(constants.O_NOFOLLOW) || !constants.O_NOFOLLOW
    || !Number.isInteger(constants.O_NONBLOCK) || !constants.O_NONBLOCK) throw new Error("Source descriptor guards are unsupported on this platform");
  const size = Number(before.size);
  if (!Number.isSafeInteger(size) || size < 0 || size >= Number.MAX_SAFE_INTEGER) throw new Error("Source size is not admissible");
  let descriptor;
  try {
    descriptor = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = fstatSync(descriptor, { bigint: true });
    if (!opened.isFile() || !sameReceiptNode(before, opened)) throw new Error("Source changed before descriptor admission");
    const bytes = Buffer.alloc(size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(descriptor, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length !== size || !sameReceiptNode(opened, fstatSync(descriptor, { bigint: true }))
      || !sameReceiptNode(before, lstatSync(filename, { bigint: true }))) throw new Error("Source changed during descriptor reading");
    return bytes.subarray(0, length);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

// The root is supplied by the caller, never by a receipt. Receipt contents are
// data: no commands or source paths from them are executed or opened.
function readEvidenceReceipt(root, relative) {
  if (typeof relative !== "string" || relative.length > 240
    || !/^docs\/superpowers\/evidence\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(relative)) throw new Error("receipt path is outside the evidence directory");
  if (!Number.isInteger(constants.O_NOFOLLOW) || !constants.O_NOFOLLOW
    || !Number.isInteger(constants.O_NONBLOCK) || !constants.O_NONBLOCK) throw new Error("receipt descriptor guards are unsupported on this platform");
  const directories = [];
  let directory = path.resolve(root);
  for (const part of ["", "docs", "superpowers", "evidence"]) {
    if (part) directory = path.join(directory, part);
    const stat = lstatSync(directory, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("receipt ancestor is not a regular directory");
    directories.push([directory, stat]);
  }
  const filename = path.join(path.resolve(root), relative);
  const before = lstatSync(filename, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n) throw new Error("receipt must be a single-link regular file");
  if (before.size > BigInt(MAX_RECEIPT_BYTES)) throw new Error("receipt exceeds the byte limit");
  let descriptor;
  try {
    descriptor = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = fstatSync(descriptor, { bigint: true });
    if (!opened.isFile() || !sameReceiptNode(before, opened)) throw new Error("receipt changed before descriptor admission");
    for (const [name, stat] of directories) if (!sameReceiptNode(stat, lstatSync(name, { bigint: true }))) throw new Error("receipt ancestor changed during admission");
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(descriptor, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length !== Number(before.size) || !sameReceiptNode(opened, fstatSync(descriptor, { bigint: true }))
      || !sameReceiptNode(before, lstatSync(filename, { bigint: true }))) throw new Error("receipt changed during bounded read");
    for (const [name, stat] of directories) if (!sameReceiptNode(stat, lstatSync(name, { bigint: true }))) throw new Error("receipt ancestor changed during read");
    const content = bytes.subarray(0, length);
    return { hash: sha(content), document: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)) };
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function receiptBindingProblem(root, row, proof) {
  try {
    const receipt = readEvidenceReceipt(root, proof?.receipt);
    if (receipt.hash !== proof.receiptSha256) return "receipt byte hash mismatch";
    if (receipt.document?.sourceSha256?.[row.file] !== row.sourceHash) return "receipt source binding mismatch";
    const records = [receipt.document?.record, ...(Array.isArray(receipt.document?.records) ? receipt.document.records : [])];
    if (!records.some((record) => record?.id === row.id && record.file === row.file && record.sourceHash === row.sourceHash && record.dependencyHash === row.dependencyHash)) return "receipt record/dependency binding mismatch";
    return null;
  } catch (error) {
    return `receipt unavailable or invalid: ${error.code ?? error.message}`;
  }
}

/** Validate records and optional pinned receipt bytes, never execution truth. */
export function auditContracts(discovered, recorded, { evidenceRoot } = {}) {
  const invalid = [];
  const unverified = [];
  const ids = new Set();
  for (const row of recorded) {
    if (ids.has(row.id)) invalid.push(`${row.id}: duplicate contract ID`);
    ids.add(row.id);
    const contract = row.contract;
    if (!contract || !["unverified", "verified"].includes(contract.status)) {
      invalid.push(`${row.id}: missing contract status`);
      continue;
    }
    if (contract.status === "unverified") {
      if (!contract.reason?.trim()) invalid.push(`${row.id}: missing review blocker`);
      unverified.push(row.id);
      continue;
    }
    const problems = [];
    if (!["boundary", "not-a-boundary"].includes(contract.classification)) problems.push("boundary classification");
    if (row.kind === "data-review" && contract.classification !== "not-a-boundary") problems.push("literal-source disposition");
    if (contract.classification === "boundary" && !CONTRACT_DIMENSIONS.some((dimension) => contract.dimensions?.[dimension]?.status === "verified")) problems.push("behavior evidence");
    if (contract.classification === "not-a-boundary") {
      const witness = contract.classificationEvidence;
      if (typeof witness?.reason !== "string" || !witness.reason.trim() || !hasEvidenceBinding(witness)) problems.push("classification evidence");
      if (!CONTRACT_DIMENSIONS.every((dimension) => contract.dimensions?.[dimension]?.status === "not-applicable")) problems.push("non-boundary dimensions");
    }
    if (!contract.owner?.trim()) problems.push("review owner");
    if (!contract.reviewedSourceHash || contract.reviewedSourceHash !== row.sourceHash) problems.push("reviewed source hash");
    if (row.dependencyHash && contract.reviewedDependencyHash !== row.dependencyHash) problems.push("reviewed dependency hash");
    if (["source-review", "symlink-review", "dynamic-load"].includes(row.kind)) problems.push("unresolved discovery obligation");
    for (const dimension of CONTRACT_DIMENSIONS) {
      const proof = contract.dimensions?.[dimension];
      if (!proof || !["verified", "not-applicable"].includes(proof.status) || !proof.reason?.trim()) {
        problems.push(dimension);
        continue;
      }
      if (proof.status === "verified" && !hasEvidenceBinding(proof)) problems.push(`${dimension} evidence binding`);
    }
    if (evidenceRoot !== undefined) {
      const proofs = contract.classification === "not-a-boundary" ? [contract.classificationEvidence] : [];
      for (const dimension of CONTRACT_DIMENSIONS) if (contract.dimensions?.[dimension]?.status === "verified") proofs.push(contract.dimensions[dimension]);
      for (const proof of proofs) {
        const problem = receiptBindingProblem(evidenceRoot, row, proof);
        if (problem) problems.push(problem);
      }
    }
    if (problems.length) invalid.push(`${row.id}: missing ${problems.join(", ")}`);
  }
  return { drift: compareInventory(discovered, recorded), invalid, unverified };
}

const REVIEW_REASONS = {
  call: "Review all eight dimensions against exact behavioral/platform receipts.",
  "module-review": "Inspect dependency delegation; the imported module is not assumed safe.",
  "capability-import": "Reconcile this capability with every consumer, re-export and wrapper.",
  "data-review": "Review the positive closed-literal source witness; no automatic non-boundary disposition.",
  "source-review": "Replace unsupported syntax or whole-file obligations with proven individual discovery.",
  escape: "Resolve indirect consumers; a reference is not execution proof.",
  "dynamic-load": "Resolve or bound this module lookup before claiming discovery completeness.",
  "symlink-review": "Resolve authorized source ownership without following external links.",
};

/** Factor repeated source hashes/review blockers, keeping the denominator lossless. */
export function packInventory(rows) {
  const files = {};
  const contracts = {};
  for (const row of rows) {
    const file = files[row.file] ??= { sourceHash: row.sourceHash, entries: [] };
    if (row.dependencyHash) file.dependencyHash = row.dependencyHash;
    file.entries.push([row.line, row.column, row.kind, row.capability, Number(row.id.split(":").at(-1))]);
    if (row.contract) contracts[row.id] = row.contract;
  }
  return { schemaVersion: 2, status: "incomplete-contract-review", files, contracts };
}

export function unpackInventory(document) {
  if (document.schemaVersion !== 2 || !document.files || typeof document.files !== "object" || Array.isArray(document.files) || !document.contracts || typeof document.contracts !== "object") throw new Error("Unsupported boundary inventory schema");
  const rows = [];
  for (const [file, data] of Object.entries(document.files)) {
    if (!Array.isArray(data.entries) || !/^[a-f0-9]{64}$/.test(data.sourceHash ?? "") || (data.dependencyHash !== undefined && !/^[a-f0-9]{64}$/.test(data.dependencyHash))) throw new Error(`Invalid inventory file ${file}`);
    for (const entry of data.entries) {
      const [line, column, kind, capability, ordinal] = entry;
      if (entry.length !== 5 || !Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1 || !Number.isSafeInteger(ordinal) || ordinal < 1 || !(kind in REVIEW_REASONS) || typeof capability !== "string") throw new Error(`Invalid inventory entry in ${file}`);
      const id = `${file}:${line}:${column}:${kind}:${ordinal}`;
      rows.push({ id, file, line, column, kind, capability, sourceHash: data.sourceHash,
        ...(data.dependencyHash ? { dependencyHash: data.dependencyHash } : {}),
        contract: document.contracts[id] ?? { status: "unverified", reason: REVIEW_REASONS[kind] },
      });
    }
  }
  const known = new Set(rows.map((row) => row.id));
  for (const id of Object.keys(document.contracts)) if (!known.has(id)) throw new Error(`Orphaned contract ${id}`);
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const [mode, manifest] = args;
  if (args.length && (args.length !== 2 || !["--check", "--require-proof"].includes(mode) || !manifest || manifest.startsWith("--"))) {
    process.stderr.write("Usage: node scripts/process-boundary-inventory.mjs [--check|--require-proof <manifest.json>]\n");
    process.exit(2);
  }
  const rows = discoverBoundaries(root);
  if (!mode) {
    process.stdout.write(`${JSON.stringify(packInventory(rows), null, 2)}\n`);
  } else if (["--check", "--require-proof"].includes(mode) && manifest) {
    const document = JSON.parse(readFileSync(path.resolve(root, manifest), "utf8"));
    const audit = auditContracts(rows, unpackInventory(document), { evidenceRoot: root });
    const drift = Object.values(audit.drift).some((entries) => entries.length > 0);
    process.stdout.write(`${JSON.stringify({ discovered: rows.length, invalid: audit.invalid, unverified: audit.unverified.length, drift: Object.fromEntries(Object.entries(audit.drift).map(([key, entries]) => [key, entries.map((row) => row.id)])), proof: "record-and-receipt-binding-only; execution and behavioral truth require independent review" }, null, 2)}\n`);
    if (drift || audit.invalid.length || (mode === "--require-proof" && audit.unverified.length)) process.exitCode = 1;
  } else {
    process.stderr.write("Usage: node scripts/process-boundary-inventory.mjs [--check|--require-proof <manifest.json>]\n");
    process.exitCode = 2;
  }
}
