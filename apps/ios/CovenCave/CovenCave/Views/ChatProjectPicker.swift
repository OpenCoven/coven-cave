import SwiftUI

/// Resolves the launch project shared by every familiar in a new chat. The
/// server remains authoritative; this picker prevents avoidable first-turn
/// failures and repairs legacy or stale local threads.
struct ChatProjectPicker: View {
    @Environment(AppModel.self) private var app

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
    @State private var choosingProject = false
    @State private var projectQuery = ""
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
                .foregroundStyle(.secondary)
            } else if resolvedLoadKey != loadKey {
                ProgressView("Finding shared projects…")
            } else if let errorMessage {
                VStack(alignment: .leading, spacing: 8) {
                    Label(errorMessage, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.secondary)
                    Button("Retry") { reloadToken += 1 }
                        .frame(minHeight: 44)
                }
            } else if projects.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Label(
                        familiarKey.count == 1
                            ? "This familiar has no accessible projects."
                            : "These familiars do not share an accessible project.",
                        systemImage: "folder.badge.questionmark"
                    )
                    .foregroundStyle(.secondary)
                    HStack(spacing: 12) {
                        Button("Retry") { reloadToken += 1 }
                            .frame(minHeight: 44)
                        if let onManageAccess {
                            Button("Project access", action: onManageAccess)
                                .frame(minHeight: 44)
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

    private var projectPicker: some View {
        let current = projects.first { $0.root == selectedRoot }
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                projectQuery = ""
                choosingProject.toggle()
            } label: {
                HStack {
                    Label(current?.name ?? "Choose a project", systemImage: "folder")
                    Spacer()
                    if let access = current?.access {
                        Text(projectAccessLabel(access)).foregroundStyle(.secondary)
                    }
                    Image(systemName: choosingProject ? "chevron.up" : "chevron.down")
                        .foregroundStyle(.secondary)
                }
                .frame(minHeight: ChatChrome.touchTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("New chat project")
            .accessibilityHint("Chooses where this chat can work")
            .accessibilityValue(choosingProject ? "Expanded" : "Collapsed")

            if choosingProject {
                projectChoices
            }
        }
    }

    private var projectChoices: some View {
        VStack(alignment: .leading, spacing: 0) {
            Divider()
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                TextField("Search projects", text: $projectQuery)
                    .accessibilityLabel("Search projects")
                if !projectQuery.isEmpty {
                    Button {
                        projectQuery = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .frame(width: ChatChrome.touchTarget, height: ChatChrome.touchTarget)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear project search")
                }
            }
            .frame(minHeight: ChatChrome.touchTarget)

            let matching = projects.filter {
                projectQuery.isEmpty || $0.name.localizedStandardContains(projectQuery)
            }
            if matching.isEmpty {
                Text("No matching projects")
                    .foregroundStyle(.secondary)
                    .frame(minHeight: ChatChrome.touchTarget)
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(matching) { project in
                            Button {
                                selectedRoot = project.root
                                isResolved = true
                                onSelection?(project)
                                choosingProject = false
                                onResolved?()
                            } label: {
                                HStack {
                                    Text(project.name)
                                    Spacer()
                                    if let access = project.access {
                                        Text(projectAccessLabel(access)).font(.subheadline).foregroundStyle(.secondary)
                                    }
                                    if selectedRoot == project.root {
                                        Image(systemName: "checkmark").foregroundStyle(Color.accentColor)
                                    }
                                }
                                .frame(minHeight: ChatChrome.touchTarget)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityElement(children: .combine)
                            .accessibilityAddTraits(selectedRoot == project.root ? [.isSelected] : [])
                        }
                    }
                }
                .frame(idealHeight: CGFloat(min(matching.count, 5)) * ChatChrome.touchTarget,
                       maxHeight: 5 * ChatChrome.touchTarget)
            }
        }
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
            }
            isResolved = loaded.contains { $0.root == selectedRoot }
            resolvedLoadKey = identity.key
            onSelection?(loaded.first { $0.root == selectedRoot })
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
