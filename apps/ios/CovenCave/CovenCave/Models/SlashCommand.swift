import Foundation

/// Native slash-command catalog for the iOS app.
///
/// Mirrors the applicable web/TUI vocabulary (`src/lib/slash-commands.ts` →
/// `coven/crates/coven-cli/src/tui/chat/app.rs`) so a muscle-memory `/clear`
/// does the same thing on the phone as on the desktop. Terminal
/// commands are intentionally absent because iOS has no terminal surface.
/// Aliases are first-class: `/h`, `/cls`, `/q` resolve to their canonical command.
///
/// Each command also carries an `action` (what it does on mobile) and an
/// `availability`. Commands whose surface only exists on the desktop are still
/// recognised and answered with an honest redirect rather than being silently
/// sent to the familiar as text, but they are not shown in mobile command lists.
struct SlashCommand: Identifiable, Hashable {
    enum Section: String, CaseIterable {
        case chat, familiar, daemon, view, launch

        var label: String {
            switch self {
            case .chat: return "Chat"
            case .familiar: return "Familiars"
            case .daemon: return "Daemon"
            case .view: return "View / Sessions"
            case .launch: return "Launch"
            }
        }
    }

    /// Whether the command has a real surface on mobile, or politely redirects.
    enum Availability { case native, desktopOnly }

    /// The second-level picker a command opens once an argument follows it
    /// (`/model op…`). `.none` means the argument is free text.
    enum ArgCompletion { case none, model, familiar, skill, prompt }

    /// What dispatch should do when this command runs.
    enum Action: Hashable {
        case help                  // present the Commands reference sheet
        case clearTranscript
        case quitToList            // pop back to the chat list
        case newChat               // start a fresh chat with the same familiar(s)
        case familiarPicker        // switch familiar (arg = name) or open the picker
        case openSessions          // jump to the Chats list
        case sendAsPrompt          // /run /codex /claude — send the args as a message
        case daemonStatus          // /daemon — fetch + show status inline
        case doctor                // /doctor — run `coven doctor` inline
        case switchModel           // /model — pick or set the chat model
        case startDiagram          // /diagram — start the guided diagram intake
        case invokeSkill           // /skill <name> [args] — send the skill directive (#5876)
        case insertPrompt          // /prompt <name> — drop the template into the composer
        case browseSkills          // /skills — open the skill picker
        case browsePrompts         // /prompts — open the prompt picker
        case desktopOnly(String)   // recognised, but lives on the desktop
    }

    let name: String
    var aliases: [String] = []
    let hint: String
    let description: String
    var argPlaceholder: String?
    var argCompletion: ArgCompletion = .none
    let section: Section
    let availability: Availability
    let action: Action

    var id: String { name }

    var sendsChatMessage: Bool {
        switch action {
        case .sendAsPrompt, .startDiagram, .invokeSkill: return true
        default: return false
        }
    }

    /// Every typeable token for this command (canonical name + aliases).
    var tokens: [String] { [name] + aliases }
}

enum SlashCatalog {
    /// The full iOS catalog, ordered for display. It tracks the web
    /// `SLASH_COMMANDS` array except for features deliberately absent on mobile.
    static let all: [SlashCommand] = [
        // MARK: Chat
        SlashCommand(name: "/help", aliases: ["/h"], hint: "show help",
                     description: "Show every command grouped by section.",
                     section: .chat, availability: .native, action: .help),
        SlashCommand(name: "/clear", aliases: ["/cls"], hint: "clear transcript",
                     description: "Clear the local view (the session is untouched).",
                     section: .chat, availability: .native, action: .clearTranscript),
        SlashCommand(name: "/quit", aliases: ["/exit", "/q"], hint: "back to chats",
                     description: "Close this chat and return to the chat list.",
                     section: .chat, availability: .native, action: .quitToList),
        SlashCommand(name: "/new", hint: "new chat",
                     description: "Start a fresh chat with the same familiar.",
                     section: .chat, availability: .native, action: .newChat),
        SlashCommand(name: "/palette", hint: "commands",
                     description: "Open the command reference.",
                     section: .chat, availability: .native, action: .help),
        SlashCommand(name: "/shortcuts", aliases: ["/keys"], hint: "commands",
                     description: "Show the command reference.",
                     section: .chat, availability: .native, action: .help),
        SlashCommand(name: "/model", aliases: ["/m"], hint: "switch model",
                     description: "Pick or set the model for this chat. Pass an id/name or open the picker.",
                     argPlaceholder: "model", argCompletion: .model, section: .chat,
                     availability: .native, action: .switchModel),
        SlashCommand(name: "/skill", hint: "run a skill",
                     description: "Invoke a skill — pass a name or pick from the menu as you type.",
                     argPlaceholder: "name", argCompletion: .skill, section: .chat,
                     availability: .native, action: .invokeSkill),
        SlashCommand(name: "/skills", hint: "browse skills",
                     description: "Show every available skill to pick from.",
                     argCompletion: .skill, section: .chat,
                     availability: .native, action: .browseSkills),
        SlashCommand(name: "/prompt", aliases: ["/snippets"], hint: "insert a prompt",
                     description: "Drop a starter prompt into the composer for editing.",
                     argPlaceholder: "name", argCompletion: .prompt, section: .chat,
                     availability: .native, action: .insertPrompt),
        SlashCommand(name: "/prompts", hint: "browse prompts",
                     description: "Show every prompt template to pick from.",
                     argCompletion: .prompt, section: .chat,
                     availability: .native, action: .browsePrompts),
        SlashCommand(name: "/image", aliases: ["/img", "/imagine"], hint: "generate an image",
                     description: "Generate an image inline in chat (provider set in Familiar Studio → Brain).",
                     argPlaceholder: "describe an image…", section: .chat,
                     availability: .desktopOnly, action: .desktopOnly("Image generation")),
        SlashCommand(name: "/diagram", hint: "design a diagram",
                     description: "Start a guided diagram session and generate an accessible HTML/SVG artifact.",
                     argPlaceholder: "what to diagram…", section: .chat,
                     availability: .native, action: .startDiagram),

        // MARK: Familiar
        SlashCommand(name: "/familiar", aliases: ["/agent"], hint: "switch",
                     description: "Open the familiar picker. Pass a name to switch directly.",
                     argPlaceholder: "name", argCompletion: .familiar, section: .familiar,
                     availability: .native, action: .familiarPicker),

        // MARK: Daemon / health
        SlashCommand(name: "/daemon", hint: "daemon status",
                     description: "Show the desktop daemon status inline.",
                     section: .daemon, availability: .native, action: .daemonStatus),
        SlashCommand(name: "/doctor", hint: "setup checks",
                     description: "Run `coven doctor` and print the result inline.",
                     section: .daemon, availability: .native, action: .doctor),
        SlashCommand(name: "/login", aliases: ["/signin"], hint: "runtime sign-in",
                     description: "Sign in to this chat's runtime on the desktop.",
                     section: .daemon, availability: .desktopOnly, action: .desktopOnly("Runtime sign-in")),

        // MARK: View / Sessions
        SlashCommand(name: "/sessions", hint: "all sessions",
                     description: "Open the chat list.",
                     section: .view, availability: .native, action: .openSessions),
        SlashCommand(name: "/chats", aliases: ["/agents", "/chat"], hint: "Chats",
                     description: "Switch back to the Chats view.",
                     section: .view, availability: .native, action: .openSessions),
        SlashCommand(name: "/board", aliases: ["/tasks", "/task"], hint: "Tasks",
                     description: "Manage tasks on the desktop.",
                     section: .view, availability: .desktopOnly, action: .desktopOnly("Tasks")),
        SlashCommand(name: "/journal", hint: "Journal",
                     description: "Your daily journal — open it on the desktop.",
                     section: .view, availability: .desktopOnly, action: .desktopOnly("Journal")),
        SlashCommand(name: "/auto", aliases: ["/autopilot"], hint: "hands-off mission",
                     description: "Autonomous missions run on the desktop for now.",
                     argPlaceholder: "mission…", section: .chat,
                     availability: .desktopOnly, action: .desktopOnly("Missions")),
        SlashCommand(name: "/automations", hint: "Automations",
                     description: "Automations live on the desktop.",
                     section: .view, availability: .desktopOnly, action: .desktopOnly("Automations")),
        SlashCommand(name: "/remind", hint: "new reminder",
                     description: "Create a reminder — on the desktop for now.",
                     argPlaceholder: "when + text", section: .view,
                     availability: .desktopOnly, action: .desktopOnly("Reminders")),
        SlashCommand(name: "/attach", hint: "open session",
                     description: "Open a daemon session by id — desktop for now.",
                     argPlaceholder: "session-id", section: .view,
                     availability: .desktopOnly, action: .desktopOnly("Attach session")),
        SlashCommand(name: "/tui", hint: "open in Coven Code",
                     description: "Open the session in the desktop Coven Code TUI.",
                     section: .view, availability: .desktopOnly, action: .desktopOnly("Coven Code")),
        SlashCommand(name: "/toggle-agent", hint: "toggle panel",
                     description: "Toggle the Familiar Chat side panel on desktop.",
                     section: .view, availability: .desktopOnly,
                     action: .desktopOnly("Familiar side panel")),
        SlashCommand(name: "/evals", aliases: ["/eval-loops"], hint: "Eval Loops",
                     description: "Familiar eval loops live on the desktop.",
                     section: .view, availability: .desktopOnly, action: .desktopOnly("Eval Loops")),

        // MARK: Launch
        SlashCommand(name: "/run", hint: "send a prompt",
                     description: "Send a prompt to the active familiar.",
                     argPlaceholder: "message…", section: .launch,
                     availability: .native, action: .sendAsPrompt),
        SlashCommand(name: "/codex", hint: "codex runtime",
                     description: "Send a prompt through the active familiar on mobile.",
                     argPlaceholder: "message…", section: .launch,
                     availability: .native, action: .sendAsPrompt),
        SlashCommand(name: "/claude", hint: "claude runtime",
                     description: "Send a prompt through the active familiar on mobile.",
                     argPlaceholder: "message…", section: .launch,
                     availability: .native, action: .sendAsPrompt),
    ]

    /// Commands that have a real native iOS target. Desktop-only commands stay
    /// parseable in `all`, but the mobile autocomplete/help surfaces use this.
    static let available: [SlashCommand] = all.filter { $0.availability == .native }

    /// alias/name → command, for O(1) canonical resolution.
    private static let byToken: [String: SlashCommand] = {
        var map: [String: SlashCommand] = [:]
        for command in all {
            for token in command.tokens { map[token.lowercased()] = command }
        }
        return map
    }()

    /// Resolve a leading `/token` to its command, or nil if unknown.
    static func command(for token: String) -> SlashCommand? {
        guard token.hasPrefix("/") else { return nil }
        return byToken[token.lowercased()]
    }

    /// Typeahead: every native command whose name or an alias starts with `prefix`.
    /// `prefix` is the partial first word, e.g. `/sa`. Empty after `/` → all.
    static func matches(_ prefix: String) -> [SlashCommand] {
        guard prefix.hasPrefix("/") else { return [] }
        let q = prefix.lowercased()
        if q == "/" { return available }
        return available.filter { command in
            command.tokens.contains { $0.lowercased().hasPrefix(q) }
        }
    }
}

/// A parsed composer input: either a recognised command (+ its arguments),
/// an unknown `/token`, or plain prose to send as a message.
enum SlashInput {
    case command(SlashCommand, args: String)
    case unknown(token: String)
    case prose(String)

    /// Parse raw composer text. Only treats it as a command when it starts with
    /// `/` and the leading token has no embedded slash beyond the first char.
    static func parse(_ raw: String) -> SlashInput {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("/") else { return .prose(trimmed) }

        let firstSpace = trimmed.firstIndex(where: { $0 == " " || $0 == "\n" })
        let token = firstSpace.map { String(trimmed[trimmed.startIndex..<$0]) } ?? trimmed
        let args = firstSpace
            .map { String(trimmed[trimmed.index(after: $0)...]) }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""

        if let command = SlashCatalog.command(for: token) {
            return .command(command, args: args)
        }

        return .unknown(token: token)
    }

    /// Whether the in-progress text should surface the autocomplete menu:
    /// a leading `/` on the first word (no whitespace committed yet).
    static func isTypingCommand(_ raw: String) -> Bool {
        guard raw.hasPrefix("/") else { return false }
        return !raw.contains(" ") && !raw.contains("\n")
    }
}

enum DiagramCommandPrompt {
    static let start = "Help me create a diagram."

    static func build(_ userBrief: String) -> String {
        let brief = userBrief.trimmingCharacters(in: .whitespacesAndNewlines)
        let startingBrief = brief.isEmpty ? "No brief yet." : brief
        let nextStep = brief.isEmpty
            ? "Begin by asking what the diagram should help its audience understand."
            : "Assess the starting brief now. Ask the single highest-value missing question, or present the plan if it is already complete."

        return """
        Guide the user through creating one clear, editorial-quality diagram in this chat.
        If the `diagram-design` skill is available, use it. If it is not available, continue with this workflow instead of asking the user to install anything.

        Gather only the missing essentials: what the audience should understand, the facts/nodes/relationships to show, the best visual type, output size or destination, and brand/style constraints. Ask exactly one concise, highest-value question per turn and do not repeat answered questions. When the brief is sufficient, state a compact plan naming the visual type, size, focal point, and anything omitted to stay legible. Ask for confirmation unless the user already pinned those choices.

        Target density 4/10 and usually no more than nine primary nodes. Use one or two focal accents. Avoid shadows, generic identical rounded boxes, decorative tech glow, and diagonal connectors. Default to a static diagram.

        After confirmation, return exactly one fenced `html` code block and no prose around it. Produce a complete self-contained HTML document with inline CSS and SVG. Include an accessible SVG name and description using `role="img"`, `aria-labelledby`, `<title>`, and `<desc>`.

        Starting brief: \(startingBrief)
        \(nextStep)
        """
    }
}
