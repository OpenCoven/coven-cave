import Foundation
import Network
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

#if DEBUG
extension AppModel {
    func configureNativeActivityRecoveryPreview(_ fixture: NativeActivityRecoveryPreview.Configuration) {
        connection = CaveConnection(host: fixture.origin)
        familiars = [Familiar(id: fixture.familiarId, displayName: "Native activity", role: "Fixture",
            description: "Owned recovery gate", pronouns: nil, color: nil, status: "active",
            harness: fixture.runtimeHarness, model: "", icon: "moon.stars.fill", avatarUrl: nil,
            activeSessions: 1, memoryFreshness: nil)]
        familiarsLoaded = true
        tasksLoaded = true
        sessionsLoaded = true
        let project = ProjectInfo(id: "native-recovery", name: "Native recovery", root: fixture.projectRoot,
            color: nil, updatedAt: nil, access: fixture.providerCanary ? .read : .write)
        if fixture.startsEmpty {
            if ProcessInfo.processInfo.arguments.contains("--ui-native-activity-new-thread") {
                precondition(!FileManager.default.fileExists(atPath: fixture.threadStoreURL.path),
                             "A live-send fixture must start with a new isolated thread store")
                threads = [ChatThread(id: NativeActivityRecoveryPreview.threadId, title: "Native recovery",
                    familiarIds: [fixture.familiarId], projectRoot: fixture.projectRoot)]
            } else {
                // Relaunch uses the ordinary persisted phone snapshot. No
                // accepted run, partial activity or saved answer is reseeded.
                precondition(FileManager.default.fileExists(atPath: fixture.threadStoreURL.path),
                             "A live-send fixture relaunch requires its persisted thread store")
                threadsHydrated = false
                hydrateThreadsTask = Task { await self.hydrateThreads() }
            }
        } else {
            let user = DisplayMessage(role: .user, text: "Read the controlled marker.", queued: true,
                queuedRunIdsByFamiliarId: ["nativeactivity": fixture.runId],
                queuedAttemptedFamiliarIds: ["nativeactivity"], queuedTargetFamiliarIds: ["nativeactivity"],
                queuedContext: .init(projectRoot: fixture.projectRoot, sessionIds: ["nativeactivity": fixture.sessionId]))
            let thread = ChatThread(id: NativeActivityRecoveryPreview.threadId, title: "Native recovery",
                familiarIds: ["nativeactivity"], sessionIds: ["nativeactivity": fixture.sessionId],
                projectRoot: fixture.projectRoot, messages: [user])
            threads = [thread]
        }
        projects = [project]
        projectsLoaded = true
        previewChatProjects = [project]
        seedPreviewProjectContext()
        // Cached phone state only. The normal scene lifecycle must detect the
        // fixture outage and recover this accepted queue through its supervisor.
        connectionState = .connected
    }

    private static let previewCodeFamiliar = Familiar(
        id: "nyx",
        displayName: "Nyx",
        role: "Code familiar",
        description: "Keeps implementation work moving.",
        pronouns: nil,
        color: nil,
        status: "active",
        harness: "codex",
        model: "gpt-5.6",
        icon: "moon.stars.fill",
        avatarUrl: nil,
        activeSessions: 1,
        memoryFreshness: "Fresh"
    )

    func configureEmptyChatPreview() {
        let longIdentity = ProcessInfo.processInfo.arguments.contains("--ui-preview-long-chat-identity")
        connection = ChatSendPreview.isRequested ? CaveConnection(host: ChatSendPreview.origin) : nil
        // The send fixture owns a scratch thread store that is never read
        // back, so its delivery checkpoint may persist without hydration.
        if ChatSendPreview.isRequested { threadsHydrated = true }
        familiars = [
            Familiar(
                id: "nyx",
                displayName: longIdentity ? "Nyx, research and engineering companion for the observatory" : "Nyx",
                role: "Code familiar",
                description: "Keeps implementation work moving.",
                pronouns: nil,
                color: nil,
                status: "active",
                harness: "codex",
                model: "gpt-5.6",
                icon: "moon.stars.fill",
                avatarUrl: nil,
                activeSessions: 1,
                memoryFreshness: "Fresh"
            ),
        ]
        familiarsLoaded = true

        func card(
            id: String,
            title: String,
            status: CardStatus,
            priority: CardPriority,
            number: Int
        ) -> BoardCard {
            BoardCard(
                id: id,
                title: title,
                notes: nil,
                statusRaw: status.rawValue,
                priorityRaw: priority.rawValue,
                familiarId: "nyx",
                projectId: "coven-app",
                sessionId: nil,
                labels: nil,
                startDate: nil,
                endDate: nil,
                createdAt: nil,
                updatedAt: nil,
                needsHuman: nil,
                steps: nil,
                github: [
                    CardGitHubLink(
                        id: "pr-\(number)",
                        kind: "pr",
                        repo: "OpenCoven/coven-cave",
                        number: number,
                        title: title,
                        url: "https://github.com/OpenCoven/coven-cave/pull/\(number)",
                        state: "open"
                    ),
                ]
            )
        }

        tasks = [
            card(
                id: "cold-launch",
                title: "cold-launch bug",
                status: .running,
                priority: .urgent,
                number: 128
            ),
            card(
                id: "drawer-fidelity",
                title: "navigation fidelity",
                status: .running,
                priority: .high,
                number: 129
            ),
            card(
                id: "plugin-setup",
                title: "plugin setup",
                status: .blocked,
                priority: .medium,
                number: 130
            ),
        ]
        tasksLoaded = true
        sessionsLoaded = true
        let previewProject = ProjectInfo(
            id: "coven-app",
            name: "Coven Cave",
            root: "/repos/coven-cave",
            color: nil,
            updatedAt: nil,
            access: .write
        )
        threads = [
            ChatThread(
                id: "ui-preview-empty-chat",
                title: longIdentity ? "Planning the observatory migration and reviewing the complete research archive" : "Chat with Nyx on Jul 26",
                familiarIds: ["nyx"],
                projectRoot: previewProject.root
            ),
        ]
        if longIdentity {
            // A real pending-model choice, owned by the same thread state the
            // composer presents. No model inventory or capability is invented.
            threads.first?.pendingModelOverride = "preview-lab/observatory-research-model-with-an-extended-context-window"
        }
        previewChatProjects = [previewProject]
        projects = [previewProject]
        projectsLoaded = true
        seedPreviewProjectContext()

        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("--ui-preview-new-chat-access-revoked") {
            projectMembership = ProjectMembershipIndex()
            projectMembershipLoaded = true
        }
        if arguments.contains("--ui-preview-new-chat-unassigned") {
            threads.first?.projectRoot = nil
            projectContext = .unassigned
            projectContextSelectionSource = .user
        }

        // Rows for the composer's /skill and /prompt pickers (#5876).
        composerSuggestions.seed(
            skills: [
                SkillOption(id: "code-review", name: "code-review", description: "Review a change for bugs"),
                SkillOption(id: "release-notes", name: "release-notes", description: "Draft release notes",
                            argumentHint: "[version]"),
            ],
            prompts: [
                PromptOption(id: "standup", name: "Standup update", description: "Yesterday, today, blockers",
                             tags: ["daily"], body: "Yesterday:\nToday:\nBlockers:"),
            ]
        )
        // Files for the one-to-one chat's `@` picker (#6104).
        composerSuggestions.seedProjectFiles(
            [
                "README.md",
                "package.json",
                "src/components/chat-view.tsx",
                "src/lib/file-mention.ts",
                "apps/ios/CovenCave/CovenCave/Views/ChatView.swift",
            ],
            root: previewProject.root
        )

        connectionState = .connected
    }

    func configureLongChatScrollPreview(id: String, title: String, delayedHistory: Bool) {
        configureEmptyChatPreview()
        let projectRoot = projects.first?.root
        let messages = delayedHistory ? [] : Self.longChatScrollPreviewMessages()
        let thread = ChatThread(
            id: id,
            title: title,
            familiarIds: ["nyx"],
            projectRoot: projectRoot,
            messages: messages
        )
        if let latest = messages.last?.createdAt {
            thread.updatedAt = latest
        }
        threads = [thread]
        let seen = Self.longChatScrollPreviewSeenBoundary()
        threadViews[id] = seen
        projectContextDefaults.set(seen, forKey: Self.threadViewKey(id))

        guard delayedHistory else { return }
        Task { @MainActor [weak self, weak thread] in
            try? await Task.sleep(for: .seconds(1))
            guard let self, let thread, thread.messages.isEmpty else { return }
            let loaded = Self.longChatScrollPreviewMessages()
            thread.messages = loaded
            if let latest = loaded.last?.createdAt {
                thread.updatedAt = latest
            }
            self.touch(thread)
        }
    }

    /// #6090: history whose replies are much taller than the 12-line loading
    /// placeholder, so rows change height as WebKit measures them while the
    /// reader scrolls back to the latest reply. Optionally keeps streaming.
    func configureRichChatScrollPreview(id: String, title: String, streamsLatest: Bool, historyCount: Int = 40,
                                                 streamTicks: Int = 240, completionMarker: String? = nil) {
        configureEmptyChatPreview()
        let base = Date(timeIntervalSince1970: 1_786_000_000)
        var messages: [DisplayMessage] = []
        for index in 0..<historyCount {
            let created = base.addingTimeInterval(Double(index) * 60)
            if index.isMultiple(of: 2) {
                messages.append(DisplayMessage(
                    id: "rich-user-\(index)", role: .user, familiarId: nil,
                    text: "Operator checkpoint \(index) in the rich scroll fixture",
                    createdAt: created
                ))
            } else {
                messages.append(DisplayMessage(
                    id: "rich-assistant-\(index)", role: .assistant, familiarId: "nyx",
                    text: Self.richChatScrollPreviewReply(index),
                    createdAt: created
                ))
            }
        }
        var latest = DisplayMessage(
            id: "rich-latest", role: .assistant, familiarId: "nyx",
            text: """
            ## The latest rich reply

            \(Array(repeating: "This paragraph keeps the newest reply taller than one screen.", count: 8).joined(separator: "\n\n"))

            Latest bottom marker q3k9z
            """,
            createdAt: base.addingTimeInterval(Double(historyCount) * 60)
        )
        latest.streaming = streamsLatest
        messages.append(latest)

        let thread = ChatThread(
            id: id, title: title, familiarIds: ["nyx"],
            projectRoot: projects.first?.root, messages: messages
        )
        thread.updatedAt = latest.createdAt
        threads = [thread]
        threadViews[id] = latest.createdAt
        projectContextDefaults.set(latest.createdAt, forKey: Self.threadViewKey(id))

        guard streamsLatest else { return }
        Task { @MainActor [weak thread] in
            for tick in 0..<streamTicks {
                try? await Task.sleep(for: .milliseconds(400))
                guard let thread, let last = thread.messages.indices.last else { return }
                // Keep the sentinel unique to the newest line. Older lines
                // retain an equal-length token so the fixture's rich workload
                // and wrapping are not reduced while scrolling through history.
                thread.messages[last].text = thread.messages[last].text
                    .replacingOccurrences(of: "tail q3k9z", with: "tail q3k9x")
                    + "\n\nStreaming tail line \(tick) tail q3k9z"
            }
            guard let thread, let last = thread.messages.indices.last else { return }
            if let completionMarker { thread.messages[last].text += "\n\n" + completionMarker }
            thread.messages[last].streaming = false
        }
    }

    private static func richChatScrollPreviewReply(_ index: Int) -> String {
        let prose = Array(
            repeating: "This paragraph is long enough to wrap across several lines on every iPhone width, so the rendered reply is well beyond the twelve lines its loading placeholder shows.",
            count: 6
        ).joined(separator: "\n\n")
        let code = (0..<24).map { "let value\($0) = compute(\($0))" }.joined(separator: "\n")
        let table = (0..<12).map { "| row \($0) | value \($0 * index) |" }.joined(separator: "\n")
        return """
        ### Rich fixture reply \(index)

        \(prose)

        ```swift
        \(code)
        ```

        | Name | Value |
        | --- | --- |
        \(table)
        """
    }

    private static func longChatScrollPreviewSeenBoundary() -> Date {
        Date(timeIntervalSince1970: 1_786_000_000 + 9 * 60)
    }

    private static func longChatScrollPreviewMessages() -> [DisplayMessage] {
        let base = Date(timeIntervalSince1970: 1_786_000_000)
        var messages: [DisplayMessage] = []
        messages.reserveCapacity(19)
        messages.append(
            DisplayMessage(
                id: "scroll-top-marker",
                role: .user,
                familiarId: nil,
                text: "Top scroll marker p7h8u",
                createdAt: base
            )
        )
        for index in 1...17 {
            let created = base.addingTimeInterval(Double(index) * 60)
            if index.isMultiple(of: 2) {
                messages.append(
                    DisplayMessage(
                        id: "scroll-assistant-\(index)",
                        role: .assistant,
                        familiarId: "nyx",
                        text: """
                        ### Scroll fixture reply \(index)

                        This reply has enough markdown to settle after the native row appears.

                        - It keeps the row height varied.
                        - It exercises the lazy WebView renderer.
                        - It must not pull the reader away from an intentional scroll.
                        """,
                        createdAt: created
                    )
                )
            } else {
                messages.append(
                    DisplayMessage(
                        id: "scroll-user-\(index)",
                        role: .user,
                        familiarId: nil,
                        text: "Operator checkpoint \(index) in the long scroll fixture",
                        createdAt: created
                    )
                )
            }
        }
        messages.append(
            DisplayMessage(
                id: "scroll-latest-rich",
                role: .assistant,
                familiarId: "nyx",
                text: """
                ## A reply longer than the viewport

                The newest answer is a markdown-rendered reply. Jumping to latest must show this text immediately instead of parking on a blank transcript while WebKit finishes measuring.

                \(Array(repeating: "This paragraph makes the final reply taller than one screen. Its measured height arrives asynchronously; following latest must reach the end of the reply rather than merely its heading.", count: 8).joined(separator: "\n\n"))

                Latest rich reply bottom marker p7h8u

                [Scroll fixture link](https://example.com/scroll-fixture)
                """,
                createdAt: base.addingTimeInterval(18 * 60)
            )
        )
        return messages
    }

    /// Screenshot fixture for the remaining compatible Claude Design affordances:
    /// app-wide search, real project activity metadata, and paired GitHub/task
    /// context. It builds on the canonical preview so all values stay consistent.
    func configureDesignCloseoutPreview() {
        configureEmptyChatPreview()
        let projectRoot = "/Users/buns/Code/coven-cave"
        let docsRoot = "/Users/buns/Code/design-library"
        let covenProject = ProjectInfo(
            id: "coven-app",
            name: "Coven Cave",
            root: projectRoot,
            color: nil,
            updatedAt: "2026-08-06T09:00:00Z"
        )
        let designProject = ProjectInfo(
            id: "design-library",
            name: "Design Library",
            root: docsRoot,
            color: nil,
            updatedAt: "2026-08-05T11:30:00Z"
        )

        func previewTask(
            id: String,
            title: String,
            status: CardStatus,
            priority: CardPriority,
            familiarId: String?,
            projectId: String?
        ) -> BoardCard {
            BoardCard(
                id: id,
                title: title,
                notes: nil,
                statusRaw: status.rawValue,
                priorityRaw: priority.rawValue,
                familiarId: familiarId,
                projectId: projectId,
                sessionId: nil,
                labels: nil,
                startDate: nil,
                endDate: nil,
                createdAt: nil,
                updatedAt: nil,
                needsHuman: nil,
                steps: nil,
                github: nil
            )
        }

        projects = [covenProject, designProject]
        previewChatProjects = projects
        projectsLoaded = true
        familiars = [
            Self.previewCodeFamiliar,
            Familiar(
                id: "lyra",
                displayName: "Lyra",
                role: "Design familiar",
                description: "Helps reconcile component and token polish.",
                pronouns: nil,
                color: nil,
                status: "active",
                harness: "codex",
                model: "gpt-5.6",
                icon: "paintpalette.fill",
                avatarUrl: nil,
                activeSessions: 1,
                memoryFreshness: "Fresh"
            ),
            Familiar(
                id: "ember",
                displayName: "Ember",
                role: "Recovery familiar",
                description: "Finds projectless work that still needs attention.",
                pronouns: nil,
                color: nil,
                status: "active",
                harness: "codex",
                model: "gpt-5.6",
                icon: "sparkles",
                avatarUrl: nil,
                activeSessions: 1,
                memoryFreshness: "Fresh"
            ),
        ]
        familiarsLoaded = true

        if let currentThread = threads.first {
            currentThread.projectRoot = projectRoot
            currentThread.updatedAt = Date(timeIntervalSince1970: 1_000)
            currentThread.messages = [
                DisplayMessage(
                    role: .assistant,
                    familiarId: "nyx",
                    text: "## Closeout\n\nThe **iOS design closeout** is ready for review."
                ),
            ]
        }
        let designThread = ChatThread(
            id: "ui-preview-lyra-chat",
            title: "Lyra design review",
            familiarIds: ["lyra"],
            projectRoot: docsRoot,
            messages: [
                DisplayMessage(
                    role: .assistant,
                    familiarId: "lyra",
                    text: "The typography tokens are aligned with the design library."
                ),
            ]
        )
        designThread.updatedAt = Date(timeIntervalSince1970: 900)
        let renamedBoundThread = ChatThread(
            id: "ui-preview-renamed-local-chat",
            title: "Renamed local chat",
            familiarIds: ["nyx"],
            sessionIds: ["nyx": "ui-preview-bound-rename"],
            projectRoot: projectRoot,
            messages: [
                DisplayMessage(
                    role: .assistant,
                    familiarId: "nyx",
                    text: "The local title differs, but search should still honor the server metadata."
                ),
            ]
        )
        renamedBoundThread.updatedAt = Date(timeIntervalSince1970: 850)
        let unassignedThread = ChatThread(
            id: "ui-preview-orphaned-chat",
            title: "Recovered draft notes",
            familiarIds: ["ember"],
            projectRoot: nil,
            messages: [
                DisplayMessage(
                    role: .assistant,
                    familiarId: "ember",
                    text: "Recovered this chat from an unassigned project root."
                ),
            ]
        )
        unassignedThread.updatedAt = Date(timeIntervalSince1970: 800)
        threads = Array(threads.prefix(1)) + [designThread, renamedBoundThread, unassignedThread]

        tasks += [
            previewTask(
                id: "scope-anchor-current",
                title: "scope anchor current",
                status: .running,
                priority: .medium,
                familiarId: "nyx",
                projectId: covenProject.id
            ),
            previewTask(
                id: "scope-anchor-design",
                title: "scope anchor design",
                status: .review,
                priority: .medium,
                familiarId: "lyra",
                projectId: designProject.id
            ),
            previewTask(
                id: "scope-anchor-unassigned",
                title: "scope anchor unassigned",
                status: .blocked,
                priority: .medium,
                familiarId: "ember",
                projectId: "ghost-project"
            ),
        ]
        tasksLoaded = true

        serverSessions = [
            SessionRow(
                id: "ui-preview-server-only",
                title: "Desktop handoff",
                harness: nil,
                model: nil,
                runtime: nil,
                status: "idle",
                familiarId: "nyx",
                createdAt: "2026-08-06T03:30:00Z",
                updatedAt: "2026-08-06T04:45:00Z",
                archivedAt: nil,
                projectRoot: projectRoot,
                origin: nil,
                generated: false
            ),
            SessionRow(
                id: "ui-preview-unassigned-session",
                title: "Ghost recovery",
                harness: nil,
                model: nil,
                runtime: nil,
                status: "idle",
                familiarId: "ember",
                createdAt: "2026-08-06T01:30:00Z",
                updatedAt: "2026-08-06T02:00:00Z",
                archivedAt: nil,
                projectRoot: "/Users/buns/Code/deleted-project",
                origin: nil,
                generated: false
            ),
            SessionRow(
                id: "ui-preview-bound-rename",
                title: "Authoritative desktop handoff",
                harness: nil,
                model: nil,
                runtime: nil,
                status: "idle",
                familiarId: "nyx",
                createdAt: "2026-08-06T02:30:00Z",
                updatedAt: "2026-08-06T03:00:00Z",
                archivedAt: nil,
                projectRoot: projectRoot,
                origin: nil,
                generated: false
            ),
        ]
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-list-statuses") {
            serverSessions[0].status = "running"
            serverSessions[1].status = "failed"
        }
        sessionsLoaded = true

        cardThreadLinks["cold-launch"] = "ui-preview-empty-chat"
        projectMembership = ProjectMembershipIndex(
            familiarIDsByProjectID: [
                covenProject.id: Set(["nyx"]),
                designProject.id: Set(["lyra"]),
            ]
        )
        projectMembershipLoaded = true
        projectContext = .project(covenProject)
        projectContextSelectionSource = .automatic
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-search-unassigned") {
            projectContext = .unassigned
            projectContextSelectionSource = .user
        }
        if let projectContext {
            seedFamiliarViews(projectFamiliars.map(\.id), in: projectContext)
        }
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-avatar-editing") {
            connection = CaveConnection(host: "cave-desktop.example")
            let generatedAt = "2026-08-06T09:00:00Z"
            let unavailableOverview = FamiliarDashboardClientSection<FamiliarDashboardOverview>(
                presentation: .unavailable,
                serverState: .unavailable,
                generatedAt: generatedAt,
                data: nil
            )
            let profile = FamiliarDashboardProfile(
                description: "Keeps implementation work moving.",
                familiarType: "Code familiar",
                runtime: .init(
                    harness: "codex",
                    defaultHarness: nil,
                    harnessOverride: nil,
                    model: "gpt-5.6",
                    modelProvenance: "familiar"
                ),
                glyph: .init(icon: "moon.stars.fill", emoji: nil, color: nil),
                configuration: .init(note: nil, autoSelfReport: false),
                contract: nil
            )
            familiarDashboards.setEndpointKey(connection?.host)
            familiarDashboards.seedPreview(FamiliarDashboardSnapshot(
                familiarId: "nyx",
                version: FamiliarDashboardContract.version,
                generatedAt: generatedAt,
                identity: FamiliarDashboardIdentity(
                    id: "nyx",
                    displayName: "Nyx",
                    role: "Code familiar"
                ),
                overview: unavailableOverview,
                profile: FamiliarDashboardClientSection(
                    presentation: .fresh,
                    serverState: .fresh,
                    generatedAt: generatedAt,
                    data: profile
                ),
                analytics: FamiliarDashboardClientSection<FamiliarDashboardAnalytics>(
                    presentation: .unavailable,
                    serverState: .unavailable,
                    generatedAt: generatedAt,
                    data: nil
                )
            ))
        }
        projectContextError = nil
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-light") {
            chrome.colorScheme = .light
        }
    }

    /// Deterministic native screenshot fixture for the agent-activity trail.
    /// One settled assistant turn whose steps cover every status a tool row can
    /// carry: a succeeded call, a failed one with its reason, and an
    /// informational notice. Release builds never carry fixture state.
    func configureToolActivityPreview() {
        let previewOutput = ProcessInfo.processInfo.arguments.contains("--ui-preview-tool-output")
        connection = previewOutput ? CaveConnection(host: "http://tool-output-preview.invalid") : nil
        familiars = [
            Self.previewCodeFamiliar,
        ]
        familiarsLoaded = true
        tasksLoaded = true
        sessionsLoaded = true
        let previewProject = ProjectInfo(
            id: "coven-app",
            name: "Coven Cave",
            root: "/repos/coven-cave",
            color: nil,
            updatedAt: nil,
            access: .write
        )

        var reply = DisplayMessage(
            role: .assistant,
            familiarId: "nyx",
            text: "Fixed — the summary was reading the first line of a pretty-printed payload."
        )
        if previewOutput, let connection {
            reply.toolOutputReference = ToolOutputReference(sessionId: "ui-preview-tool-activity", connection: connection)
        }
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-refused-settings") {
            reply.desiredModel = "openai/gpt-6-astra"
            reply.modelApplicationState = "unsupported"
            reply.requestedControls = ["effort": "high", "speed": "fast"]
            reply.rejectedControlFamilies = ["effort", "speed"]
        }
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-reported-runtime") {
            // Display-only fixture values from the Claude HTTP canary. The
            // distinct request and familiar configuration must not replace
            // the response's report. This does not exercise native transport.
            reply.runtimeIdentity = ChatRuntimeIdentity(
                schemaVersion: 1, harness: "claude", version: "2.1.288",
                model: "claude-opus-5-5",
                activity: ChatRuntimeActivity(
                    schemaVersion: 1, path: "coven", tools: "supported", reasoning: "unknown"
                )
            )
            reply.requestedModel = "claude-sonnet-5"
        }
        reply.activity = [
            ActivityStep(id: "a", kind: .tool, title: "Read",
                         detail: "src/lib/tool-arg-summary.ts", status: .ok, durationMs: 42),
            ActivityStep(id: "b", kind: .tool, title: "Bash",
                         detail: "pnpm test --filter tool-arg", status: .error,
                         durationMs: 8_400,
                         errorOutput: "error: cannot find module 'foo'\n  at Object.<anonymous> (tool-arg.test.ts:12:9)"),
            ActivityStep(id: "c", kind: .progress, title: "Rate limited — retrying in 30s",
                         status: .notice),
            ActivityStep(id: "d", kind: .tool, title: "Edit",
                         detail: "apps/ios/CovenCave/CovenCave/Models/AgentActivity.swift",
                         status: .ok, durationMs: 1_200),
        ]

        let timelinePreview = ProcessInfo.processInfo.arguments.contains("--ui-preview-timeline")
        let liveTimeline = timelinePreview && ProcessInfo.processInfo.arguments.contains("--ui-preview-timeline-live")
        if timelinePreview {
            // Only the isolated DEBUG preview resets this preference. Production
            // keeps an existing opt-out and defaults to visible on new installs.
            UserDefaults.standard.removeObject(forKey: "cave.chat.showReasoningSummaries")
            if ProcessInfo.processInfo.arguments.contains("--ui-preview-reasoning-off") {
                UserDefaults.standard.set(false, forKey: "cave.chat.showReasoningSummaries")
            }
            reply = timelinePreviewMessage(reply, completed: !liveTimeline)
        }

        threads = [
            ChatThread(
                id: "ui-preview-tool-activity",
                title: "Chat with Nyx on Aug 3",
                familiarIds: ProcessInfo.processInfo.arguments.contains("--ui-preview-group-reply") ? ["nyx", "lyra"] : ["nyx"],
                projectRoot: previewProject.root,
                messages: [
                    DisplayMessage(role: .user, text: "fix the ios tool calls"),
                    reply,
                ]
            ),
        ]
        previewChatProjects = [previewProject]
        if previewOutput { threads.first?.sessionIds["nyx"] = "ui-preview-tool-activity" }
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-tool-output-rotated-session") {
            threads.first?.sessionIds["nyx"] = "different-conversation"
        }
        projects = [previewProject]
        projectsLoaded = true
        seedPreviewProjectContext()
        connectionState = .connected
        if liveTimeline {
            let previewMessage = reply
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(30))
                guard let self, let thread = self.threads.first(where: { $0.id == "ui-preview-tool-activity" }),
                      let index = thread.messages.firstIndex(where: { $0.id == previewMessage.id }) else { return }
                thread.messages[index] = self.timelinePreviewMessage(previewMessage, completed: true)
            }
        }
    }

    /// Render-only lifecycle fixture; it performs no provider or tool request.
    func timelinePreviewMessage(_ original: DisplayMessage, completed: Bool) -> DisplayMessage {
        var message = original
        let run = "57610000-0000-4000-8000-000000000001"
        let attempt = "57610000-0000-4000-8000-000000000002"
        let first = "Inspecting 🧙 café.\n"
        let producer = ToolActivity.Producer(harness: "hermes", version: nil, protocol: "responses")
        let failed = ProcessInfo.processInfo.arguments.contains("--ui-preview-timeline-failed")
        let statusArgument = ProcessInfo.processInfo.arguments.firstIndex(of: "--ui-preview-tool-status")
            .flatMap { ProcessInfo.processInfo.arguments.dropFirst($0 + 1).first }
            .flatMap { ActivityStep.Status(rawValue: $0) }
        let status: ActivityStep.Status = statusArgument ?? (completed ? (failed ? .error : .ok) : .running)
        message.text = first + (completed ? "Ready to review.\n" : "")
        message.streaming = !completed
        message.activity = [ActivityStep(
            id: "a", kind: .tool, title: "Read", detail: "src/example.ts", status: status,
            durationMs: completed ? 42 : nil,
            errorOutput: completed && failed ? "The requested file was not found." : nil,
            activity: ToolActivity(
                schemaVersion: 1, runId: run, attemptId: attempt, callId: "a", phase: status.rawValue,
                source: "runtime-report", producer: producer, firstObservedAt: 100, sequence: 1,
                updatedAt: completed ? 200 : 100, executionObservedAt: status.isRequested || status.isRejected ? nil : 100,
                terminalObservedAt: status.isKnownOutcome ? 200 : nil,
                authority: ["binding": "unavailable", "approval": "unavailable", "effect": "unavailable"]
            ), textOffset: first.utf16.count
        )]
        func summary(_ suffix: String, _ text: String, sequence: Int, offset: Int) -> ChatReasoningBlock {
            ChatReasoningBlock(
                schemaVersion: 1, id: "\(attempt):\(suffix)", representation: "provider-summary",
                phase: "complete", text: text, textOffset: offset, disclosure: "display-safe",
                observation: .init(runId: run, attemptId: attempt, source: "runtime-report",
                                   producer: producer, firstObservedAt: 100, sequence: sequence,
                                   updatedAt: 200, completedAt: 200, binding: "unavailable")
            )
        }
        message.reasoningBlocks = [summary("before", "Checking the relevant source.", sequence: 0, offset: 0)]
        if completed && ProcessInfo.processInfo.arguments.contains("--ui-preview-timeline-withheld") {
            // A provider-redacted block carries no text (#6057).
            message.reasoningBlocks?.append(ChatReasoningBlock(
                schemaVersion: 1, id: "\(attempt):after", representation: "provider-summary",
                phase: "unavailable", text: nil, textOffset: first.utf16.count, disclosure: "withheld",
                unavailableReason: "provider-withheld",
                observation: .init(runId: run, attemptId: attempt, source: "runtime-report",
                                   producer: producer, firstObservedAt: 100, sequence: 2,
                                   updatedAt: 200, completedAt: nil, binding: "unavailable")
            ))
        } else if completed {
            message.reasoningBlocks?.append(summary("after", "The source check is complete.", sequence: 2, offset: first.utf16.count))
        }
        return message
    }

    func seedPreviewProjectContext() {
        guard !projects.isEmpty else { return }
        let familiarIDs = Set(familiars.map(\.id))
        projectMembership = ProjectMembershipIndex(
            familiarIDsByProjectID: Dictionary(
                uniqueKeysWithValues: projects.map { ($0.id, familiarIDs) }
            )
        )
        projectMembershipLoaded = true
        projectContext = ProjectContext.defaultSelection(
            restored: nil,
            projects: projects,
            threads: threads,
            sessions: serverSessions,
            tasks: tasks
        )
        projectContextSelectionSource = projectContext == nil ? nil : .automatic
        if let projectContext {
            seedFamiliarViews(projectFamiliars.map(\.id), in: projectContext)
        }
        projectContextError = nil
    }
}
#endif
