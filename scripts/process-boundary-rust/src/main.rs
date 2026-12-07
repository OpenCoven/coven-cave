//! Read-only AST discovery: target source is never compiled or executed.
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Write};
use syn::spanned::Spanned;
use syn::visit::{self, Visit};

const BUDGET: usize = 8 * 1024 * 1024;

fn interesting(name: &str) -> bool {
    matches!(
        name,
        "new"
            | "spawn"
            | "spawn_command"
            | "spawn_blocking"
            | "spawn_pty"
            | "output"
            | "status"
            | "exec"
            | "connect"
            | "connect_timeout"
            | "connect_ipc"
            | "bind"
            | "listen"
            | "openpty"
            | "fork"
            | "posix_spawn"
            | "posix_spawnp"
            | "CreateProcessW"
            | "CreateProcessA"
            | "CreateNamedPipeW"
            | "CreateNamedPipeA"
            | "CreatePipe"
            | "ConnectNamedPipe"
            | "GetNamedPipeServerProcessId"
            | "ShellExecuteW"
    )
}

#[derive(Default)]
struct Imports {
    aliases: HashMap<String, BTreeSet<String>>,
}

impl Imports {
    fn bind(&mut self, name: String, path: String) {
        self.aliases.entry(name).or_default().insert(path);
    }

    fn tree(&mut self, prefix: &[String], tree: &syn::UseTree) {
        match tree {
            syn::UseTree::Path(part) => {
                let mut next = prefix.to_vec();
                next.push(part.ident.to_string());
                self.tree(&next, &part.tree);
            }
            syn::UseTree::Name(part) => {
                let mut target = prefix.to_vec();
                if part.ident != "self" {
                    target.push(part.ident.to_string());
                }
                let name = target.last().cloned().unwrap_or_default();
                self.bind(name, target.join("::"));
            }
            syn::UseTree::Rename(part) => {
                let mut target = prefix.to_vec();
                target.push(part.ident.to_string());
                self.bind(part.rename.to_string(), target.join("::"));
            }
            syn::UseTree::Group(group) => {
                for item in &group.items {
                    self.tree(prefix, item);
                }
            }
            syn::UseTree::Glob(_) => {}
        }
    }
}

impl<'ast> Visit<'ast> for Imports {
    fn visit_item_use(&mut self, item: &'ast syn::ItemUse) {
        self.tree(&[], &item.tree);
        visit::visit_item_use(self, item);
    }
}

struct Discovery<'a> {
    file: &'a str,
    aliases: HashMap<String, BTreeSet<String>>,
    rows: Vec<Value>,
}

impl Discovery<'_> {
    fn add(&mut self, span: proc_macro2::Span, kind: &str, capability: String) {
        let point = span.start();
        self.rows
            .push(json!({"file":self.file,"line":point.line.max(1),
            "column":point.column + 1,"kind":kind,"capability":capability}));
    }

    fn paths(&self, path: &syn::Path) -> BTreeSet<String> {
        let parts: Vec<_> = path
            .segments
            .iter()
            .map(|part| part.ident.to_string())
            .collect();
        let Some(first) = parts.first() else {
            return BTreeSet::new();
        };
        let suffix = parts[1..].join("::");
        match self.aliases.get(first) {
            Some(targets) => targets
                .iter()
                .map(|target| {
                    if suffix.is_empty() {
                        target.clone()
                    } else {
                        format!("{target}::{suffix}")
                    }
                })
                .collect(),
            None => [parts.join("::")].into_iter().collect(),
        }
    }
}

impl<'ast> Visit<'ast> for Discovery<'_> {
    fn visit_item_use(&mut self, item: &'ast syn::ItemUse) {
        self.add(
            item.span(),
            "source-review",
            "rust-use-delegation".to_owned(),
        );
        visit::visit_item_use(self, item);
    }

    fn visit_local(&mut self, local: &'ast syn::Local) {
        if let (syn::Pat::Ident(binding), Some(initializer)) = (&local.pat, &local.init) {
            if let syn::Expr::Path(target) = initializer.expr.as_ref() {
                let paths = self.paths(&target.path);
                let entry = self.aliases.entry(binding.ident.to_string()).or_default();
                // A by-name union over-approximates lexical shadowing. A large
                // or recursive alias set stays opaque rather than being dropped.
                if entry.len() + paths.len() <= 64 {
                    entry.extend(paths);
                } else {
                    self.add(local.span(), "source-review", "rust-alias-limit".to_owned());
                }
            }
        } else {
            self.add(
                local.span(),
                "source-review",
                "rust-binding-storage".to_owned(),
            );
        }
        visit::visit_local(self, local);
    }

    fn visit_expr_call(&mut self, call: &'ast syn::ExprCall) {
        if let syn::Expr::Path(target) = call.func.as_ref() {
            for target in self.paths(&target.path) {
                let name = target.rsplit("::").next().unwrap_or_default();
                let (kind, prefix) = if interesting(name) {
                    ("call", "rust:")
                } else {
                    ("source-review", "rust-call-delegation:")
                };
                self.add(call.span(), kind, format!("{prefix}{target}"));
            }
        } else {
            self.add(
                call.span(),
                "source-review",
                "rust-indirect-call".to_owned(),
            );
        }
        visit::visit_expr_call(self, call);
    }

    fn visit_expr_method_call(&mut self, call: &'ast syn::ExprMethodCall) {
        let name = call.method.to_string();
        let (kind, prefix) = if interesting(&name) {
            ("call", "rust-method:")
        } else {
            ("source-review", "rust-method-delegation:")
        };
        self.add(call.span(), kind, format!("{prefix}{name}"));
        visit::visit_expr_method_call(self, call);
    }

    fn visit_expr_path(&mut self, reference: &'ast syn::ExprPath) {
        for target in self.paths(&reference.path) {
            if interesting(target.rsplit("::").next().unwrap_or_default()) {
                self.add(reference.span(), "escape", format!("rust:{target}"));
            }
        }
        visit::visit_expr_path(self, reference);
    }

    fn visit_macro(&mut self, mac: &'ast syn::Macro) {
        let name = mac
            .path
            .segments
            .iter()
            .map(|part| part.ident.to_string())
            .collect::<Vec<_>>()
            .join("::");
        self.add(mac.span(), "source-review", format!("rust-macro:{name}"));
        // Never expand macros. Generated calls need a separate proof; string
        // contents and token text are not mistaken for executed invocations.
        visit::visit_macro(self, mac);
    }

    fn visit_attribute(&mut self, attribute: &'ast syn::Attribute) {
        let name = attribute
            .path()
            .segments
            .iter()
            .map(|part| part.ident.to_string())
            .collect::<Vec<_>>()
            .join("::");
        self.add(
            attribute.span(),
            "source-review",
            format!("rust-attribute:{name}"),
        );
        visit::visit_attribute(self, attribute);
    }
}

fn scan(file: &str, source: &str) -> Vec<Value> {
    let parsed = match syn::parse_file(source) {
        Ok(parsed) => parsed,
        Err(error) => {
            let point = error.span().start();
            return vec![
                json!({"file":file,"line":point.line.max(1),"column":point.column+1,
                "kind":"source-review","capability":"rust-parse-error"}),
            ];
        }
    };
    let mut imports = Imports::default();
    imports.visit_file(&parsed);
    let mut discovery = Discovery {
        file,
        aliases: imports.aliases,
        rows: Vec::new(),
    };
    discovery.visit_file(&parsed);
    if discovery.rows.is_empty() {
        discovery.add(
            proc_macro2::Span::call_site(),
            "source-review",
            "rust-no-classified-capabilities".to_owned(),
        );
    }
    discovery.rows
}

const SHELL_NODE_LIMIT: usize = 200_000;

fn shell_add(
    rows: &mut Vec<Value>,
    file: &str,
    node: tree_sitter::Node<'_>,
    kind: &str,
    capability: &str,
) {
    let point = node.start_position();
    rows.push(json!({"file":file,"line":point.row + 1,"column":point.column + 1,"kind":kind,"capability":capability}));
}

fn scan_shell(file: &str, source: &str, node_limit: usize) -> Vec<Value> {
    let mut parser = tree_sitter::Parser::new();
    if parser
        .set_language(&tree_sitter_bash::LANGUAGE.into())
        .is_err()
    {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"shell:grammar-unavailable"}),
        ];
    }
    let Some(tree) = parser.parse(source, None) else {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"shell:parse-unavailable"}),
        ];
    };
    let root = tree.root_node();
    let mut rows = Vec::new();
    // Individual syntax records do not prove expansion, execution, wrappers,
    // command bodies or platform semantics. Never promote this file implicitly.
    shell_add(
        &mut rows,
        file,
        root,
        "source-review",
        "shell:whole-file-semantics",
    );
    if let Some(shebang) = source
        .lines()
        .next()
        .and_then(|line| line.strip_prefix("#!"))
    {
        let words: Vec<_> = shebang.split_whitespace().collect();
        let program = words
            .first()
            .copied()
            .unwrap_or_default()
            .rsplit('/')
            .next()
            .unwrap_or_default();
        let dialect = if program == "env" {
            words
                .iter()
                .skip(1)
                .find(|word| !word.starts_with('-') && !word.contains('='))
                .copied()
                .unwrap_or_default()
        } else {
            program
        };
        if !matches!(dialect, "sh" | "bash") {
            shell_add(
                &mut rows,
                file,
                root,
                "source-review",
                "shell:dialect-unqualified",
            );
        }
    }
    if root.has_error() {
        shell_add(&mut rows, file, root, "source-review", "shell:parse-error");
    }
    let mut cursor = root.walk();
    let mut visited = 0;
    'walk: loop {
        let node = cursor.node();
        if visited >= node_limit {
            shell_add(
                &mut rows,
                file,
                root,
                "source-review",
                "shell:analysis-node-limit",
            );
            break;
        }
        visited += 1;
        match node.kind() {
            "command" | "declaration_command" | "unset_command" | "test_command" => {
                let name = node
                    .child_by_field_name("name")
                    .and_then(|n| n.utf8_text(source.as_bytes()).ok())
                    .unwrap_or_default();
                // Known plain tool names are safe labels; never copy arbitrary
                // executable paths, command strings or credential-like literals.
                let label = match name {
                    _ if node.kind() != "command" => node.kind(),
                    "node" | "python" | "python3" | "bash" | "sh" | "zsh" | "ssh" | "curl"
                    | "socat" | "nc" | "mkfifo" | "exec" | "env" | "source" | "." | "eval"
                    | "command" | "builtin" | "pnpm" | "npm" | "npx" => name,
                    _ if name.contains('$') || name.contains('`') => "dynamic",
                    _ => "static-name",
                };
                shell_add(
                    &mut rows,
                    file,
                    node,
                    "call",
                    &format!("shell:command:{label}"),
                );
                shell_add(
                    &mut rows,
                    file,
                    node,
                    "source-review",
                    "shell:command-delegation",
                );
                if label == "dynamic" {
                    shell_add(
                        &mut rows,
                        file,
                        node,
                        "source-review",
                        "shell:dynamic-command-target",
                    );
                }
            }
            "pipeline" => shell_add(&mut rows, file, node, "call", "shell:pipeline"),
            "subshell" => shell_add(&mut rows, file, node, "call", "shell:subshell"),
            "process_substitution" => {
                shell_add(&mut rows, file, node, "call", "shell:process-substitution")
            }
            "command_substitution" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:command-substitution",
            ),
            "file_redirect" | "herestring_redirect" | "heredoc_redirect" => {
                shell_add(&mut rows, file, node, "call", "shell:redirect")
            }
            "heredoc_body" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:here-document-delegation",
            ),
            "function_definition" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:function-delegation",
            ),
            "expansion" | "simple_expansion" | "arithmetic_expansion" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:runtime-expansion",
            ),
            "&" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:background-owner",
            ),
            _ => {}
        }
        if node.is_error() || node.is_missing() {
            shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "shell:syntax-recovery",
            );
        }
        // Cursor traversal avoids both Rust recursion and an unbounded sibling
        // queue. The parser's own AST allocation is still not a memory proof.
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                break 'walk;
            }
        }
    }
    rows
}

fn scan_c(file: &str, source: &str) -> Vec<Value> {
    let mut parser = tree_sitter::Parser::new();
    if parser
        .set_language(&tree_sitter_c::LANGUAGE.into())
        .is_err()
    {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"c:grammar-unavailable"}),
        ];
    }
    let Some(tree) = parser.parse(source, None) else {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"c:parse-unavailable"}),
        ];
    };
    let root = tree.root_node();
    let mut rows = Vec::new();
    shell_add(
        &mut rows,
        file,
        root,
        "source-review",
        "c:whole-file-semantics",
    );
    if root.has_error() {
        shell_add(&mut rows, file, root, "source-review", "c:parse-error");
    }
    let mut cursor = root.walk();
    let mut visited = 0;
    'walk: loop {
        let node = cursor.node();
        if visited >= SHELL_NODE_LIMIT {
            shell_add(
                &mut rows,
                file,
                root,
                "source-review",
                "c:analysis-node-limit",
            );
            break;
        }
        visited += 1;
        if node.kind() == "call_expression" {
            let function = node.child_by_field_name("function");
            let label = match function {
                Some(function) if function.kind() == "identifier" => {
                    match function.utf8_text(source.as_bytes()).unwrap_or_default() {
                        name @ ("system" | "popen" | "execve" | "execv" | "execvp" | "execl"
                        | "fork" | "posix_spawn" | "posix_spawnp" | "socket"
                        | "socketpair" | "connect" | "bind" | "listen" | "accept"
                        | "pipe" | "pipe2" | "mkfifo" | "CreateProcessW"
                        | "CreateProcessA" | "CreateNamedPipeW" | "CreateNamedPipeA"
                        | "CreatePipe" | "ConnectNamedPipe" | "ShellExecuteW") => name,
                        _ => "static-name",
                    }
                }
                _ => "indirect",
            };
            shell_add(&mut rows, file, node, "call", &format!("c:call:{label}"));
            shell_add(&mut rows, file, node, "source-review", "c:call-delegation");
        }
        if node.kind().starts_with("preproc_") {
            shell_add(&mut rows, file, node, "source-review", "c:preprocessor");
        }
        if node.is_error() || node.is_missing() {
            shell_add(&mut rows, file, node, "source-review", "c:syntax-recovery");
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                break 'walk;
            }
        }
    }
    rows
}

fn scan_powershell(file: &str, source: &str) -> Vec<Value> {
    let mut parser = tree_sitter::Parser::new();
    if parser
        .set_language(&tree_sitter_powershell::LANGUAGE.into())
        .is_err()
    {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"powershell:grammar-unavailable"}),
        ];
    }
    let Some(tree) = parser.parse(source, None) else {
        return vec![
            json!({"file":file,"line":1,"column":1,"kind":"source-review","capability":"powershell:parse-unavailable"}),
        ];
    };
    let root = tree.root_node();
    let mut rows = Vec::new();
    shell_add(
        &mut rows,
        file,
        root,
        "source-review",
        "powershell:whole-file-semantics",
    );
    if root.has_error() {
        shell_add(
            &mut rows,
            file,
            root,
            "source-review",
            "powershell:parse-error",
        );
    }
    let mut cursor = root.walk();
    let mut visited = 0;
    'walk: loop {
        let node = cursor.node();
        if visited >= SHELL_NODE_LIMIT {
            shell_add(
                &mut rows,
                file,
                root,
                "source-review",
                "powershell:analysis-node-limit",
            );
            break;
        }
        visited += 1;
        if node.kind() == "command" {
            let name = node
                .child_by_field_name("command_name")
                .and_then(|n| n.utf8_text(source.as_bytes()).ok())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let label = match name.as_str() {
                "start-process" | "invoke-expression" | "add-type" | "new-object"
                | "invoke-command" | "start-job" | "start-threadjob" | "set-alias"
                | "import-module" => name.as_str(),
                _ => "static-or-dynamic-name",
            };
            shell_add(
                &mut rows,
                file,
                node,
                "call",
                &format!("powershell:command:{label}"),
            );
            shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "powershell:command-delegation",
            );
            if label == "add-type" {
                shell_add(
                    &mut rows,
                    file,
                    node,
                    "source-review",
                    "powershell:embedded-program",
                );
            }
        }
        match node.kind() {
            "command_invokation_operator" => shell_add(
                &mut rows,
                file,
                node,
                "call",
                "powershell:dynamic-invocation",
            ),
            "invokation_expression" | "invokation_foreach_expression" => {
                shell_add(
                    &mut rows,
                    file,
                    node,
                    "call",
                    "powershell:member-invocation",
                );
                shell_add(
                    &mut rows,
                    file,
                    node,
                    "source-review",
                    "powershell:member-delegation",
                );
            }
            "script_block_expression"
            | "expandable_here_string_literal"
            | "verbatim_here_string_characters" => shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "powershell:embedded-program",
            ),
            _ => {}
        }
        if node.is_error() || node.is_missing() {
            shell_add(
                &mut rows,
                file,
                node,
                "source-review",
                "powershell:syntax-recovery",
            );
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                break 'walk;
            }
        }
    }
    rows
}

fn process_input(input: &str) -> Result<String, String> {
    if input.len() > BUDGET {
        return Err("Rust parser input budget exceeded".to_owned());
    }
    let documents: Value =
        serde_json::from_str(input).map_err(|_| "Rust parser input is not JSON")?;
    let documents = documents
        .as_array()
        .ok_or("Rust parser input must be an array")?;
    let mut rows = Vec::new();
    for document in documents {
        let file = document["file"]
            .as_str()
            .ok_or("Rust parser file must be a string")?;
        let source = document["source"]
            .as_str()
            .ok_or("Rust parser source must be a string")?;
        match document.get("language") {
            Some(Value::String(language)) if language == "powershell" => {
                rows.extend(scan_powershell(file, source))
            }
            Some(Value::String(language)) if language == "c" => rows.extend(scan_c(file, source)),
            Some(Value::String(language)) if language == "shell" => {
                rows.extend(scan_shell(file, source, SHELL_NODE_LIMIT))
            }
            None => rows.extend(scan(file, source)),
            Some(Value::String(language)) if language == "rust" => rows.extend(scan(file, source)),
            _ => return Err("Native parser language is unsupported".to_owned()),
        }
    }
    let response = json!({"schemaVersion":1,"parserSource":include_str!("main.rs"),
        "parserManifest":include_str!("../Cargo.toml"),"parserLock":include_str!("../Cargo.lock"),"rows":rows});
    let output =
        serde_json::to_string(&response).map_err(|_| "Rust parser output serialization failed")?;
    if output.len() > BUDGET {
        return Err("Rust parser output budget exceeded".to_owned());
    }
    Ok(output)
}

fn run() -> Result<(), String> {
    let mut input = String::new();
    std::io::stdin()
        .take((BUDGET + 1) as u64)
        .read_to_string(&mut input)
        .map_err(|_| "Rust parser input read failed")?;
    let output = process_input(&input)?;
    std::io::stdout()
        .write_all(output.as_bytes())
        .map_err(|_| "Rust parser output write failed")?;
    Ok(())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contains(rows: &[Value], kind: &str, capability: &str) -> bool {
        rows.iter().any(|row| {
            row["kind"] == kind
                && row["capability"]
                    .as_str()
                    .unwrap_or_default()
                    .contains(capability)
        })
    }

    #[test]
    fn renamed_commands_and_native_methods_are_individual_records() {
        let rows = scan(
            "src-tauri/a.rs",
            r#"
            use std::process::Command as Launch;
            fn run() { let mut child = Launch::new("tool"); child.spawn(); child.output(); }
        "#,
        );
        assert!(contains(&rows, "call", "std::process::Command::new"));
        assert!(contains(&rows, "call", "method:spawn"));
        assert!(contains(&rows, "call", "method:output"));
    }

    #[test]
    fn unix_tcp_and_windows_pipe_calls_are_visible_without_host_cfg_filtering() {
        let rows = scan(
            "src-tauri/endpoints.rs",
            r#"
            #[cfg(unix)] fn unix() { std::os::unix::net::UnixListener::bind("fixture.sock"); }
            #[cfg(windows)] fn windows() { unsafe { CreateNamedPipeW(name, flags); } }
            fn tcp() { std::net::TcpStream::connect_timeout(&address, timeout); }
        "#,
        );
        for target in [
            "UnixListener::bind",
            "CreateNamedPipeW",
            "TcpStream::connect_timeout",
        ] {
            assert!(contains(&rows, "call", target), "{target}");
        }
    }

    #[test]
    fn command_function_aliases_and_indirect_storage_are_not_lost() {
        let rows = scan(
            "src-tauri/indirect.rs",
            r#"
            use std::process::Command;
            fn run() { let make = Command::new; make("tool"); let makers = [Command::new]; makers[0]("tool"); }
        "#,
        );
        assert!(contains(&rows, "call", "std::process::Command::new"));
        assert!(contains(&rows, "escape", "std::process::Command::new"));
        assert!(contains(&rows, "source-review", "indirect-call"));
    }

    #[test]
    fn macros_and_dynamic_delegation_remain_unverified_obligations() {
        let rows = scan(
            "src-tauri/macros.rs",
            r#"
            macro_rules! launch { () => { std::process::Command::new("tool").spawn() } }
            fn run() { launch!(); wrapper("tool"); }
        "#,
        );
        assert!(contains(&rows, "source-review", "rust-macro:launch"));
        assert!(contains(
            &rows,
            "source-review",
            "rust-call-delegation:wrapper"
        ));
    }

    #[test]
    fn comments_and_raw_strings_are_not_invocations() {
        let rows = scan("src-tauri/inert.rs", "// Command::new(\"tool\").spawn()\nfn data() { let _ = r###\"Command::new(\"tool\").spawn()\"###; }");
        assert!(rows.iter().all(|row| row["kind"] != "call"));
        assert!(
            !rows.is_empty(),
            "unclassified source must stay in the denominator"
        );
    }

    #[test]
    fn malformed_rust_is_an_explicit_obligation() {
        assert!(contains(
            &scan("src-tauri/broken.rs", "fn broken("),
            "source-review",
            "rust-parse-error"
        ));
    }

    #[test]
    fn target_file_operations_are_never_executed() {
        let target =
            std::env::temp_dir().join(format!("cave-6303-not-executed-{}", std::process::id()));
        assert!(!target.exists());
        let rows = scan(
            "src-tauri/side-effect.rs",
            &format!(
                "fn run() {{ std::fs::write({:?}, b\"not executed\"); }}",
                target
            ),
        );
        assert!(!rows.is_empty());
        assert!(!target.exists());
    }

    fn shell_rows(source: &str) -> Vec<Value> {
        let response: Value = serde_json::from_str(
            &process_input(
                &json!([{
                    "file":"scripts/fixture.sh", "source":source, "language":"shell"
                }])
                .to_string(),
            )
            .unwrap(),
        )
        .unwrap();
        response["rows"].as_array().unwrap().clone()
    }

    #[test]
    fn shell_functions_commands_and_pipelines_have_individual_records() {
        let rows = shell_rows("wrap() { node \"$@\"; }\nwrap x | ssh fixture -- true\n");
        assert_eq!(
            rows.iter()
                .filter(|r| r["kind"] == "call"
                    && r["capability"]
                        .as_str()
                        .unwrap_or_default()
                        .starts_with("shell:command:"))
                .count(),
            3
        );
        assert!(contains(&rows, "call", "shell:pipeline"));
        assert!(contains(
            &rows,
            "source-review",
            "shell:function-delegation"
        ));
    }

    #[test]
    fn shell_substitutions_redirects_and_dynamic_commands_remain_visible() {
        let rows = shell_rows(
            r#"value=$(node -e 'fixture')
"$RUNNER" < <(printf fixture) > /dev/tcp/fixture/9
"#,
        );
        for capability in [
            "shell:command:node",
            "shell:command:dynamic",
            "shell:process-substitution",
            "shell:redirect",
        ] {
            assert!(contains(&rows, "call", capability), "{capability}");
        }
        assert!(contains(
            &rows,
            "source-review",
            "shell:command-substitution"
        ));
        assert!(contains(
            &rows,
            "source-review",
            "shell:dynamic-command-target"
        ));
    }

    #[test]
    fn shell_comments_and_quoted_data_do_not_become_commands() {
        let rows = shell_rows("# node secret-command\nprintf '%s' '$(node never-execute)'\ncat <<'TEXT'\n$(node never-execute)\nTEXT\n");
        assert!(!contains(&rows, "call", "shell:command:node"));
        assert_eq!(
            rows.iter()
                .filter(|r| r["kind"] == "call"
                    && r["capability"]
                        .as_str()
                        .unwrap_or_default()
                        .starts_with("shell:command:"))
                .count(),
            2
        );
        assert!(contains(
            &rows,
            "source-review",
            "shell:here-document-delegation"
        ));
    }

    #[test]
    fn shell_source_eval_and_embedded_programs_are_unresolved_delegation() {
        let rows = shell_rows("source \"$helper\"\neval \"$payload\"\nbash -c 'node fixture'\nnode -e 'private-command-literal'\n");
        for name in ["source", "eval", "bash", "node"] {
            assert!(contains(&rows, "call", &format!("shell:command:{name}")));
        }
        assert!(contains(&rows, "source-review", "shell:command-delegation"));
        assert!(!serde_json::to_string(&rows)
            .unwrap()
            .contains("private-command-literal"));
    }

    #[test]
    fn shell_errors_and_unknown_dialects_never_erase_source() {
        let rows = shell_rows("#!/usr/bin/env zsh\nif broken; then\nnode fixture\n");
        assert!(contains(&rows, "source-review", "shell:parse-error"));
        assert!(contains(
            &rows,
            "source-review",
            "shell:dialect-unqualified"
        ));
        assert!(contains(
            &rows,
            "source-review",
            "shell:whole-file-semantics"
        ));
    }

    #[test]
    fn shell_positions_are_physical_and_invocation_labels_do_not_copy_paths() {
        let rows = shell_rows(
            "# fixture\n  '/private path/credential-executable' argument\nnode fixture\n",
        );
        assert!(rows
            .iter()
            .any(|r| r["kind"] == "call" && r["line"] == 3 && r["column"] == 1));
        assert!(!serde_json::to_string(&rows)
            .unwrap()
            .contains("credential-executable"));
    }

    #[test]
    fn shell_builtin_command_shapes_are_not_silently_omitted() {
        let rows = shell_rows(
            "local value=$(node fixture)\nunset value\n[ -e fixture ]\n[[ -e fixture ]]\n",
        );
        for capability in [
            "shell:command:declaration_command",
            "shell:command:unset_command",
            "shell:command:test_command",
            "shell:command:node",
        ] {
            assert!(contains(&rows, "call", capability), "{capability}");
        }
    }

    #[test]
    fn shell_traversal_limit_is_an_unresolved_obligation() {
        let rows = scan_shell("scripts/limited.sh", "node one; node two; node three;", 1);
        assert!(contains(
            &rows,
            "source-review",
            "shell:analysis-node-limit"
        ));
        assert!(contains(
            &rows,
            "source-review",
            "shell:whole-file-semantics"
        ));
        assert!(!contains(&rows, "call", "shell:command:"));
    }

    #[test]
    fn shell_target_side_effects_are_never_executed() {
        let target = std::env::temp_dir().join(format!(
            "cave-6303-shell-not-executed-{}",
            std::process::id()
        ));
        assert!(!target.exists());
        let rows = shell_rows(&format!("touch '{}'\n", target.display()));
        assert!(!rows.is_empty());
        assert!(!target.exists());
        assert!(contains(&rows, "call", "shell:command:"));
    }

    #[test]
    fn c_comments_and_string_data_are_not_calls_or_copied_literals() {
        let rows = scan_c(
            "scripts/data.c",
            "/* system(quoted) */\nconst char *text = \"system(private-command-literal)\";\n",
        );
        assert!(!contains(&rows, "call", "c:call:"));
        assert!(contains(&rows, "source-review", "c:whole-file-semantics"));
        assert!(!serde_json::to_string(&rows)
            .unwrap()
            .contains("private-command-literal"));
    }

    #[test]
    fn c_malformed_source_retains_recovery_obligations() {
        let rows = scan_c("scripts/broken.c", "void run( { system(\"fixture\");");
        assert!(contains(&rows, "source-review", "c:parse-error"));
        assert!(contains(&rows, "source-review", "c:whole-file-semantics"));
    }

    #[test]
    fn c_targets_are_data_and_never_compiled_or_executed() {
        let target =
            std::env::temp_dir().join(format!("cave-6303-c-not-executed-{}", std::process::id()));
        assert!(!target.exists());
        let rows = scan_c(
            "scripts/side-effect.c",
            &format!(
                "int main(void) {{ system(\"touch {}\"); }}",
                target.display()
            ),
        );
        assert!(contains(&rows, "call", "c:call:system"));
        assert!(!target.exists());
    }

    #[test]
    fn powershell_command_case_and_member_invocations_are_candidates() {
        let rows = scan_powershell("scripts/fixture.ps1", "sTaRt-PrOcEsS fixture\n[System.Diagnostics.Process]::Start(\"fixture\")\n& $runner fixture\n");
        for capability in [
            "powershell:command:start-process",
            "powershell:member-invocation",
            "powershell:dynamic-invocation",
        ] {
            assert!(contains(&rows, "call", capability), "{capability}");
        }
        assert!(contains(
            &rows,
            "source-review",
            "powershell:command-delegation"
        ));
    }

    #[test]
    fn powershell_comments_and_quoted_data_are_not_process_calls() {
        let rows = scan_powershell(
            "scripts/data.ps1",
            "# Start-Process fixture\nWrite-Output 'Start-Process private-command-literal'\n",
        );
        assert!(!contains(&rows, "call", "powershell:command:start-process"));
        assert!(!serde_json::to_string(&rows)
            .unwrap()
            .contains("private-command-literal"));
    }

    #[test]
    fn powershell_malformed_source_retains_review() {
        let rows = scan_powershell(
            "scripts/broken.ps1",
            "if ($fixture) { Start-Process fixture",
        );
        assert!(contains(&rows, "source-review", "powershell:parse-error"));
        assert!(contains(
            &rows,
            "source-review",
            "powershell:whole-file-semantics"
        ));
    }

    #[test]
    fn powershell_comma_separated_command_arguments_do_not_require_recovery() {
        let rows = scan_powershell("scripts/comma.ps1", "$winner = @($candidates | Sort-Object clientArea, area -Descending | Select-Object -First 1)\n");
        assert!(!contains(&rows, "source-review", "powershell:parse-error"));
        assert!(!contains(
            &rows,
            "source-review",
            "powershell:syntax-recovery"
        ));
        assert!(contains(&rows, "call", "powershell:command:"));
    }

    #[test]
    fn powershell_keeps_launch_candidates_in_conditional_hashtable_values() {
        let rows = scan_powershell("scripts/conditional.ps1", "$row = @{ value = if ($flag) { Start-Process fixture }\nelse { Start-Process other } }\n");
        assert!(contains(
            &rows,
            "source-review",
            "powershell:whole-file-semantics"
        ));
        assert_eq!(
            rows.iter()
                .filter(|r| r["kind"] == "call"
                    && r["capability"] == "powershell:command:start-process")
                .count(),
            2
        );
    }

    #[test]
    fn powershell_targets_are_never_executed() {
        let target = std::env::temp_dir().join(format!(
            "cave-6303-powershell-not-executed-{}",
            std::process::id()
        ));
        assert!(!target.exists());
        let rows = scan_powershell(
            "scripts/side-effect.ps1",
            &format!("New-Item -ItemType File -Path '{}'", target.display()),
        );
        assert!(contains(&rows, "call", "powershell:command:"));
        assert!(!target.exists());
    }

    #[test]
    fn native_protocol_rejects_unknown_or_non_string_languages() {
        for language in [
            json!("unsupported-language"),
            json!(17),
            json!(true),
            Value::Null,
        ] {
            assert!(process_input(
                &json!([{"file":"scripts/a.sh","source":"node fixture","language":language}])
                    .to_string()
            )
            .is_err());
        }
    }

    #[test]
    fn protocol_is_bounded_and_invalid_input_fails() {
        assert!(process_input("not JSON").is_err());
        assert!(process_input(&" ".repeat(8 * 1024 * 1024 + 1)).is_err());
        let response: Value = serde_json::from_str(
            &process_input(&json!([{"file":"src-tauri/a.rs","source":"fn main() {}"}]).to_string())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(response["schemaVersion"], 1);
        assert_eq!(response["parserSource"], include_str!("main.rs"));
        assert!(response["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["file"] == "src-tauri/a.rs"));
    }
}
