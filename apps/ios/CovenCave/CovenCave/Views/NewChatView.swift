import SwiftUI
import UniformTypeIdentifiers

/// Familiar and access selection belong to this launch, not the shell.
struct NewChatView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.chrome) private var chrome
    let fixedFamiliarId: String?
    var onStart: (ChatThread) -> Void

    @State private var selected: Set<String>
    /// Set only when the one familiar there is was chosen for the person.
    @State private var chosenForYou: String?
    /// Kept as first shown, so rows never move or swap under a finger.
    @State private var suggestions: [NewChatSuggestion]?
    @State private var groupName = ""
    @State private var selectedProject: ProjectInfo?
    @State private var selectedRoot: String?
    @State private var projectResolved = false
    @State private var projectRefreshToken = 0
    @State private var isLaunching = false
    @State private var launchError: String?
    @State private var importingFile = false
    @State private var importLaunchContext: NewChatImportLaunchContext?
    @State private var importConnectionLease: AppModel.ConnectionDispatchLease?

    private var selectedFamiliarIds: [String] {
        ChatProjectSelection.familiarKey(Array(selected))
    }
    private var availableFamiliars: [Familiar] { app.familiars }
    private var isGroup: Bool { selectedFamiliarIds.count > 1 }
    private var canLaunchChat: Bool {
        projectResolved && selectedProject != nil
            && !selectedFamiliarIds.isEmpty && !isLaunching
            && selectedFamiliarIds.allSatisfy { id in availableFamiliars.contains { $0.id == id } }
    }

    init(
        initialFamiliarIds: [String] = [],
        fixedFamiliarId: String? = nil,
        onStart: @escaping (ChatThread) -> Void
    ) {
        self.fixedFamiliarId = fixedFamiliarId
        self.onStart = onStart
        let seededFamiliarIDs = fixedFamiliarId.map { [$0] } ?? initialFamiliarIds
        _selected = State(initialValue: Set(seededFamiliarIDs))
    }

    var body: some View {
        NavigationStack {
            List {
                if isLaunching {
                    Section { ProgressView("Checking chat access…") }
                }
                if let launchError {
                    Section {
                        Label(launchError, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(chrome.textSecondary)
                            .accessibilityAddTraits(.updatesFrequently)
                    }
                }
                suggestionSection
                familiarSection
                if isGroup {
                    Section("Group name (Optional)") {
                        TextField("e.g., Research crew", text: $groupName)
                            .accessibilityLabel("Group name")
                    }
                }
                Section("Project") {
                    ChatProjectPicker(
                        familiarIds: selectedFamiliarIds,
                        recentRoots: [],
                        selectedRoot: $selectedRoot,
                        isResolved: $projectResolved,
                        refreshToken: projectRefreshToken,
                        requiresExplicitSelection: true,
                        onSelection: { project in
                            selectedProject = project
                            launchError = nil
                        }
                    )
                    Text("Where this chat works. Manage familiar access on your computer, then refresh.")
                        .font(.footnote)
                        .foregroundStyle(chrome.textSecondary)
                    Button("Refresh access") {
                        Task {
                            await app.refreshChatAccess()
                            projectRefreshToken += 1
                        }
                    }
                    .frame(minHeight: 44)
                }
                // The rare path comes last; it needs the same two choices.
                Section {
                    Button { beginImport() } label: {
                        Label("Import from Markdown…", systemImage: "square.and.arrow.down")
                            .frame(minHeight: 44)
                    }
                    .disabled(!canLaunchChat)
                } footer: {
                    if !canLaunchChat { Text("Choose a familiar and a project first.") }
                }
            }
            .disabled(isLaunching)
            .themedListBackground()
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(isLaunching)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isGroup ? "Create group" : "Start chat") { start() }
                        .disabled(!canLaunchChat)
                }
            }
            .task {
                if !app.familiarsLoaded { await app.refreshChatAccess() }
            }
            // With one familiar there is nothing to choose.
            .onChange(of: availableFamiliars.map(\.id), initial: true) { _, ids in
                guard fixedFamiliarId == nil else { return }
                if selected.isEmpty, ids.count == 1 {
                    selected = Set(ids)
                    chosenForYou = ids.first
                } else if let chosen = chosenForYou, ids.count > 1, selected == [chosen] {
                    // Now there is a choice, so tapping another must not make a group.
                    toggle(chosen)
                }
            }
            .onChange(of: accessKnown, initial: true) { _, known in
                if known, suggestions == nil { suggestions = currentSuggestions() }
            }
            .onChange(of: app.connection?.host) { suggestions = nil }
            .fileImporter(
                isPresented: $importingFile,
                allowedContentTypes: [.plainText, .text],
                allowsMultipleSelection: false,
                onCompletion: importFromFile
            )
        }
        .themedSheetBackground()
        .interactiveDismissDisabled(isLaunching)
        .caveNavigationExitBlocked(isLaunching)
    }

    /// The usual path: the familiar and project you last used, in one tap.
    @ViewBuilder
    private var suggestionSection: some View {
        if let suggestions, !suggestions.isEmpty {
            Section("Start again with") {
                ForEach(suggestions) { suggestion in
                    Button { start(suggestion) } label: {
                        HStack(spacing: 12) {
                            AvatarView(
                                familiar: suggestion.familiar,
                                source: app.client?.familiarAvatarSource(for: suggestion.familiar),
                                size: 40,
                                showStatus: true
                            )
                            VStack(alignment: .leading, spacing: 4) {
                                Text(suggestion.familiar.displayName).font(.body).foregroundStyle(chrome.textPrimary)
                                Text(suggestion.project.name).font(.caption).foregroundStyle(chrome.textSecondary)
                            }
                            Spacer()
                            Image(systemName: "arrow.forward")
                                .foregroundStyle(chrome.accent)
                                .accessibilityHidden(true)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!accessKnown)
                    .accessibilityElement(children: .ignore)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel("Start a chat with \(suggestion.familiar.displayName) in \(suggestion.project.name)")
                }
            }
        }
    }

    private var accessKnown: Bool { app.projectMembershipLoaded && app.projectContextError == nil }

    private func currentSuggestions() -> [NewChatSuggestion] {
        let list = ChatListSnapshot(
            threads: app.chatThreads,
            sessions: app.chatServerSessions + app.chatArchivedServerSessions,
            familiars: app.familiars,
            projects: app.projects,
            reflectionSessions: app.threadReflectionSessions
        )
        return NewChatSuggestion.recent(
            from: NewChatSuggestion.chats(in: list),
            familiars: availableFamiliars,
            projects: app.projects,
            membership: app.projectMembership,
            membershipLoaded: accessKnown,
            fixedFamiliarId: fixedFamiliarId
        )
    }

    @ViewBuilder
    private var familiarSection: some View {
        Section(fixedFamiliarId == nil ? "Choose familiars" : "Familiar") {
            if app.canLoadChatProjects && !app.familiarsLoaded && app.familiarsError == nil {
                ProgressView("Loading familiars…")
            }
            if let error = app.familiarsError {
                Label(error, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(chrome.textSecondary)
            }
            if availableFamiliars.isEmpty {
                Text("No familiars available. Connect to your Cave in Settings, then refresh access.")
                    .foregroundStyle(chrome.textSecondary)
            }
            ForEach(availableFamiliars.filter { fixedFamiliarId == nil || $0.id == fixedFamiliarId }) { familiar in
                if fixedFamiliarId == nil {
                    Button { toggle(familiar.id) } label: { familiarRow(familiar) }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selected.contains(familiar.id) ? [.isSelected] : [])
                } else {
                    // Already decided, so it is shown rather than dimmed.
                    familiarRow(familiar)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(.isSelected)
                }
            }
            ForEach(selectedFamiliarIds.filter { id in !availableFamiliars.contains { $0.id == id } }, id: \.self) { id in
                Label("\(id) is unavailable. Refresh access or choose another familiar.", systemImage: "person.crop.circle.badge.exclamationmark")
                if fixedFamiliarId == nil {
                    Button("Remove \(id)") { toggle(id) }.frame(minHeight: 44)
                }
            }
        }
    }

    private func familiarRow(_ familiar: Familiar) -> some View {
        HStack(spacing: 12) {
            AvatarView(
                familiar: familiar,
                source: app.client?.familiarAvatarSource(for: familiar),
                size: 40,
                showStatus: true
            )
            VStack(alignment: .leading, spacing: 4) {
                Text(familiar.displayName).font(.body).foregroundStyle(chrome.textPrimary)
                if let role = familiar.role, !role.isEmpty {
                    Text(role).font(.caption).foregroundStyle(chrome.textSecondary)
                }
            }
            Spacer()
            Image(systemName: selected.contains(familiar.id) ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(selected.contains(familiar.id) ? chrome.accent : chrome.textSecondary)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func toggle(_ id: String) {
        chosenForYou = nil
        if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
        projectResolved = false
        launchError = nil
    }

    private func reportLaunchError(_ message: String) {
        launchError = message
        app.showToast(message, systemImage: "exclamationmark.triangle", style: .warning)
    }

    private func beginImport() {
        guard canLaunchChat,
              let context = NewChatImportLaunchContext(
                selectedProject: selectedProject,
                selectedFamiliarIds: selectedFamiliarIds
              ) else {
            reportLaunchError("Choose familiars and a registered project before importing.")
            return
        }
        importLaunchContext = context
        importConnectionLease = app.captureConnectionDispatchLease()
        importingFile = true
    }

    private func importFromFile(_ result: Result<[URL], Error>) {
        let context = importLaunchContext
        let lease = importConnectionLease
        importLaunchContext = nil
        importConnectionLease = nil
        do {
            guard let url = try result.get().first else { return }
            guard let context, let lease else {
                reportLaunchError("Import access expired. Choose a project and import again.")
                return
            }
            isLaunching = true
            Task { @MainActor in
                defer { isLaunching = false }
                guard await validate(context, lease: lease) else { return }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                do {
                    let text = try String(contentsOf: url, encoding: .utf8)
                    onStart(app.importMarkdown(
                        text,
                        fallbackTitle: url.deletingPathExtension().lastPathComponent,
                        familiarIds: context.familiarIds,
                        projectRoot: context.projectRoot
                    ))
                } catch {
                    reportLaunchError("Could not read the Markdown file: \(error.localizedDescription)")
                }
            }
        } catch {
            if (error as NSError).code != CocoaError.userCancelled.rawValue {
                reportLaunchError("Could not import the chat: \(error.localizedDescription)")
            }
        }
    }

    private func start() {
        guard canLaunchChat,
              let context = NewChatImportLaunchContext(
                selectedProject: selectedProject,
                selectedFamiliarIds: selectedFamiliarIds
              ) else {
            reportLaunchError("Choose familiars and a registered project before starting.")
            return
        }
        launch(context, title: groupName)
    }

    private func start(_ suggestion: NewChatSuggestion) {
        guard !isLaunching else { return }
        guard let context = NewChatImportLaunchContext(
                selectedProject: suggestion.project,
                selectedFamiliarIds: [suggestion.familiar.id]
              ) else {
            reportLaunchError("That project changed. Choose a familiar and project below.")
            return
        }
        launchError = nil
        launch(context, title: "")
    }

    /// Every start goes through here, so none can skip the access check.
    private func launch(_ context: NewChatImportLaunchContext, title: String) {
        let lease = app.captureConnectionDispatchLease()
        isLaunching = true
        Task { @MainActor in
            defer { isLaunching = false }
            guard await validate(context, lease: lease) else { return }
            let thread = context.familiarIds.count == 1
                ? app.startFreshThread(familiarIds: context.familiarIds, projectRoot: context.projectRoot)
                : app.createGroup(familiarIds: context.familiarIds, title: title, projectRoot: context.projectRoot)
            onStart(thread)
        }
    }

    @MainActor
    private func validate(
        _ context: NewChatImportLaunchContext,
        lease: AppModel.ConnectionDispatchLease
    ) async -> Bool {
        guard app.connectionDispatchLeaseIsCurrent(lease) else {
            reportLaunchError("Your Cave connection changed. Reopen New chat and try again.")
            return false
        }
        await app.refreshChatAccess()
        guard app.connectionDispatchLeaseIsCurrent(lease) else {
            reportLaunchError("Your Cave connection changed. Reopen New chat and try again.")
            return false
        }
        do {
            let accessible = try await app.loadChatProjects(familiarIds: context.familiarIds)
            try Task.checkCancellation()
            guard app.connectionDispatchLeaseIsCurrent(lease) else {
                reportLaunchError("Your Cave connection changed. Reopen New chat and try again.")
                return false
            }
            switch context.validate(
                registeredProjects: app.projects,
                accessibleProjects: accessible,
                projectMembership: app.projectMembership,
                membershipLoaded: app.projectMembershipLoaded && app.projectContextError == nil
            ) {
            case .valid:
                return true
            case .accessUnavailable:
                reportLaunchError("Could not verify access to the selected project. Refresh access or manage grants on your desktop.")
            case .projectChanged:
                reportLaunchError("The selected project changed or was removed. Refresh access and choose a project again.")
            case .familiarAccessRevoked(let ids):
                let names = ids.map { app.familiar($0)?.displayName ?? $0 }.joined(separator: ", ")
                reportLaunchError("Project access was revoked for \(names). Refresh access and choose again.")
            }
        } catch is CancellationError {
            return false
        } catch {
            reportLaunchError("Could not verify chat access: \(error.localizedDescription)")
        }
        return false
    }
}
