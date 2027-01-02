import SwiftUI

/// Resolves the launch project shared by every familiar in a new chat. The
/// server remains authoritative; this picker prevents avoidable first-turn
/// failures and repairs legacy or stale local threads.
struct ChatProjectPicker: View {
    @Environment(AppModel.self) private var app
    @Environment(\.chrome) private var chrome

    let familiarIds: [String]
    let recentRoots: [String]
    @Binding var selectedRoot: String?
    @Binding var isResolved: Bool
    // Declaration order must preserve the memberwise initializer: required
    // refreshToken, then the defaulted requiresExplicitSelection flag, then
    // the optional callbacks in the order onResolved, onManageAccess.
    let refreshToken: Int
    var requiresExplicitSelection = false
    var onResolved: (() -> Void)?
    var onManageAccess: (() -> Void)?
    var onSelection: ((ProjectInfo?) -> Void)?

    @State private var projects: [ProjectInfo] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var resolvedLoadKey: LoadKey?
    @State private var reloadToken = 0
    @State private var loadGeneration = 0

    private struct LoadKey: Hashable {
        let familiarIds: [String]
        let refreshToken: Int
        let reloadToken: Int
        let requiresExplicitSelection: Bool
    }

    private struct LoadIdentity: Hashable {
        let key: LoadKey
        let generation: Int
    }

    private var familiarKey: [String] {
        ChatProjectSelection.familiarKey(familiarIds)
    }

    private var loadKey: LoadKey {
        LoadKey(
            familiarIds: familiarKey,
            refreshToken: refreshToken,
            reloadToken: reloadToken,
            requiresExplicitSelection: requiresExplicitSelection
        )
    }

    #if DEBUG
    private enum PreviewInitialState {
        case empty
        case failure
    }

    private var previewInitialState: PreviewInitialState? {
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("--ui-preview-new-chat-project-retry") {
            return .failure
        }
        if arguments.contains("--ui-preview-new-chat-project-empty-retry") {
            return .empty
        }
        return nil
    }
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if familiarKey.isEmpty {
                Label(
                    "Choose a familiar before selecting a project.",
                    systemImage: "person.crop.circle.badge.questionmark"
                )
                .foregroundStyle(chrome.textSecondary)
            } else if resolvedLoadKey != loadKey {
                ProgressView("Finding shared projects…")
            } else if let errorMessage {
                VStack(alignment: .leading, spacing: 8) {
                    Label(errorMessage, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(chrome.textSecondary)
                    Button { reloadToken += 1 } label: { wideLabel("Retry") }
                }
            } else if projects.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Label(
                        familiarKey.count == 1
                            ? "This familiar has no accessible projects."
                            : "These familiars do not share an accessible project.",
                        systemImage: "folder.badge.questionmark"
                    )
                    .foregroundStyle(chrome.textSecondary)
                    HStack(spacing: 12) {
                        Button { reloadToken += 1 } label: { wideLabel("Retry") }
                        if let onManageAccess {
                            Button(action: onManageAccess) { wideLabel("Project access") }
                        }
                    }
                }
            } else {
                projectPicker
            }
        }
        .font(.body)
        .task(id: loadKey) {
            await loadProjects()
        }
    }

    /// The room is inside the button, so all of it takes the tap.
    private func wideLabel(_ title: String) -> some View {
        Text(title).frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }

    private var projectPicker: some View {
        Picker(
            "Project",
            selection: Binding(
                get: { selectedRoot },
                set: { root in
                    selectedRoot = root
                    let project = projects.first { $0.root == root }
                    isResolved = project != nil
                    onSelection?(project)
                    if isResolved { onResolved?() }
                }
            )
        ) {
            Text("Choose a project").tag(String?.none)
            if let selectedRoot, !projects.contains(where: { $0.root == selectedRoot }) {
                Text("Selected project unavailable").tag(Optional(selectedRoot))
            }
            ForEach(projects) { project in
                Text(projectOptionLabel(project))
                    .tag(Optional(project.root))
                    .accessibilityLabel(projectAccessibilityLabel(project))
            }
        }
        .pickerStyle(.menu)
        .frame(minHeight: 44)
        .accessibilityIdentifier("New chat project")
        .accessibilityHint("Chooses where this chat can work")
    }

    private func projectOptionLabel(_ project: ProjectInfo) -> String {
        guard let access = project.access else { return project.name }
        return "\(project.name) · \(projectAccessLabel(access))"
    }

    private func projectAccessibilityLabel(_ project: ProjectInfo) -> String {
        guard let access = project.access else { return project.name }
        return "\(project.name), \(projectAccessLabel(access).lowercased()) access"
    }

    private func projectAccessLabel(_ access: ProjectAccessLevel) -> String {
        access == .read ? "Read" : "Full"
    }

    @MainActor
    private func loadProjects() async {
        loadGeneration &+= 1
        let identity = LoadIdentity(key: loadKey, generation: loadGeneration)

        resolvedLoadKey = nil
        projects = []
        errorMessage = nil
        isResolved = false

        guard !familiarKey.isEmpty else {
            isLoading = false
            return
        }

        #if DEBUG
        if refreshToken == 0, reloadToken == 0 {
            switch previewInitialState {
            case .failure:
                errorMessage = "Couldn’t load projects."
                resolvedLoadKey = identity.key
                return
            case .empty:
                resolvedLoadKey = identity.key
                return
            case nil:
                break
            }
        }
        #endif

        isLoading = true
        defer {
            if loadGeneration == identity.generation {
                isLoading = false
            }
        }

        guard app.canLoadChatProjects else {
            guard loadGeneration == identity.generation else { return }
            isLoading = false
            errorMessage = "Connect to your Cave to load projects."
            resolvedLoadKey = identity.key
            return
        }

        do {
            let loaded = try await ChatProjectSelection.loadProjectsWithRecovery(
                load: {
                    try await app.loadChatProjects(familiarIds: familiarKey)
                },
                recover: { _ in
                    guard app.canRecoverChatProjectConnection else { return false }
                    await app.recoverConnectionInBackground()
                    return app.connectionState == .connected
                }
            )
            try Task.checkCancellation()
            guard loadGeneration == identity.generation, loadKey == identity.key else {
                return
            }
            isLoading = false
            projects = loaded
            // A refresh may invalidate a choice, but must never replace it.
            if selectedRoot == nil, !requiresExplicitSelection {
                selectedRoot = ChatProjectSelection.resolvedRoot(
                    current: nil,
                    recent: recentRoots,
                    projects: loaded
                )
                onSelection?(loaded.first { $0.root == selectedRoot })
            }
            isResolved = loaded.contains { $0.root == selectedRoot }
            resolvedLoadKey = identity.key
            if isResolved { onResolved?() }
        } catch is CancellationError {
            return
        } catch {
            guard loadGeneration == identity.generation, loadKey == identity.key else {
                return
            }
            isLoading = false
            projects = []
            isResolved = false
            errorMessage = error.localizedDescription
            resolvedLoadKey = identity.key
        }
    }
}
