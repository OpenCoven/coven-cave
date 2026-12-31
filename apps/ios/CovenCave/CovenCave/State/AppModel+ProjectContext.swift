import Foundation
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
    // MARK: - Project context actions

    struct ProjectContextFailureSurfaces: OptionSet, Sendable {
        let rawValue: Int

        static let projects = Self(rawValue: 1 << 0)
        static let familiars = Self(rawValue: 1 << 1)
    }

    private struct ProjectContextSelectionResolution {
        var context: ProjectContext?
        var source: ProjectContextSelectionSource?
        var persistSelection: Bool
        var fetchedSessions: [SessionRow]? = nil
        var fetchedTasks: [BoardCard]? = nil
        var sessionsError: String? = nil
        var tasksError: String? = nil
        var sessionsLoadToken: CoordinatedLoadToken? = nil
        var tasksLoadToken: CoordinatedLoadToken? = nil

        var usedHistoryFallback: Bool {
            sessionsError != nil || tasksError != nil
        }
    }

    private func awaitThreadHydration() async {
        guard !threadsHydrated else { return }
        _ = await hydrateThreadsTask?.value
    }

    private func currentUserProjectContext(in projects: [ProjectInfo]) -> ProjectContext? {
        guard projectContextSelectionSource == .user,
              let projectContext else { return nil }
        switch projectContext {
        case .project(let project):
            guard let current = projects.first(where: { $0.id == project.id }) else { return nil }
            return .project(current)
        case .unassigned:
            return .unassigned
        }
    }

    private func explicitProjectContextSelectionCandidate(
        in projects: [ProjectInfo]
    ) -> (context: ProjectContext?, source: ProjectContextSelectionSource?) {
        if let currentUserProjectContext = currentUserProjectContext(in: projects) {
            return (currentUserProjectContext, .user)
        }
        if let restoredProjectContext = restoredProjectContext(in: projects) {
            return (restoredProjectContext, .restored)
        }
        return (nil, nil)
    }

    private func selectionThreadsForProjectContextSelection(
        from threads: [ChatThread],
        sessions: [SessionRow]
    ) -> [ChatThread] {
        guard !threads.isEmpty, !sessions.isEmpty else { return threads }
        let sessionsByID = Dictionary(uniqueKeysWithValues: sessions.map { ($0.id, $0) })
        return threads.map { thread in
            guard let projectRoot = authoritativeProjectRoot(
                for: thread,
                using: sessionsByID
            ),
            projectRoot != thread.projectRoot else {
                return thread
            }
            let projected = ChatThread(
                id: thread.id,
                title: thread.title,
                familiarIds: thread.familiarIds,
                sessionIds: thread.sessionIds,
                projectRoot: projectRoot
            )
            projected.updatedAt = thread.updatedAt
            return projected
        }
    }

    private func resolvedProjectContextSelection(
        explicitSelection: (context: ProjectContext?, source: ProjectContextSelectionSource?),
        projects: [ProjectInfo],
        threads: [ChatThread],
        sessions: [SessionRow],
        tasks: [BoardCard],
        allowAlphabeticalFallback: Bool = true
    ) -> ProjectContext? {
        resolvedProjectContextSelectionDecision(
            explicitSelection: explicitSelection,
            projects: projects,
            threads: threads,
            sessions: sessions,
            tasks: tasks,
            allowAlphabeticalFallback: allowAlphabeticalFallback
        ).context
    }

    private func resolvedProjectContextSelectionDecision(
        explicitSelection: (context: ProjectContext?, source: ProjectContextSelectionSource?),
        projects: [ProjectInfo],
        threads: [ChatThread],
        sessions: [SessionRow],
        tasks: [BoardCard],
        allowAlphabeticalFallback: Bool = true
    ) -> ProjectContext.SelectionDecision {
        if explicitSelection.source == .user, explicitSelection.context == .unassigned {
            return .init(context: .unassigned, reason: .suppliedSelection)
        }
        return ProjectContext.selectionDecision(
            restored: explicitSelection.context,
            projects: projects,
            threads: threads,
            sessions: sessions,
            tasks: tasks,
            allowAlphabeticalFallback: allowAlphabeticalFallback
        )
    }

    private func projectContextSelectionResolution(
        explicitSelection: (context: ProjectContext?, source: ProjectContextSelectionSource?),
        projects: [ProjectInfo],
        threads: [ChatThread],
        sessions: [SessionRow],
        tasks: [BoardCard],
        allowAlphabeticalFallback: Bool = true,
        fetchedSessions: [SessionRow]? = nil,
        fetchedTasks: [BoardCard]? = nil,
        sessionsError: String? = nil,
        tasksError: String? = nil,
        sessionsLoadToken: CoordinatedLoadToken? = nil,
        tasksLoadToken: CoordinatedLoadToken? = nil
    ) -> ProjectContextSelectionResolution {
        let context = resolvedProjectContextSelection(
            explicitSelection: explicitSelection,
            projects: projects,
            threads: threads,
            sessions: sessions,
            tasks: tasks,
            allowAlphabeticalFallback: allowAlphabeticalFallback
        )
        let source = derivedProjectContextSelectionSource(
            explicitSelection: explicitSelection,
            resolvedContext: context
        )
        return ProjectContextSelectionResolution(
            context: context,
            source: source,
            persistSelection: source != .user && source != .restored,
            fetchedSessions: fetchedSessions,
            fetchedTasks: fetchedTasks,
            sessionsError: sessionsError,
            tasksError: tasksError,
            sessionsLoadToken: sessionsLoadToken,
            tasksLoadToken: tasksLoadToken
        )
    }

    private func immediateProjectContextSelectionIsFinal(
        _ decision: ProjectContext.SelectionDecision,
        hasUsableSessions: Bool,
        needsAuthoritativeSessionHistory: Bool
    ) -> Bool {
        guard !needsAuthoritativeSessionHistory else { return false }
        switch decision.reason {
        case .suppliedSelection, .localThread, .serverSession:
            return decision.context != nil
        case .taskHistory:
            return hasUsableSessions
        case .alphabeticalFallback, .unassignedFallback, .none:
            return false
        }
    }

    private func needsAuthoritativeSessionHistoryForProjectContextSelection(
        explicitSelection: (context: ProjectContext?, source: ProjectContextSelectionSource?),
        projects: [ProjectInfo]
    ) -> Bool {
        guard explicitSelection.source != .user,
              explicitSelection.context == .unassigned else { return false }
        return threads.contains { thread in
            !thread.sessionIds.values.compactMap(normalizedSessionID).isEmpty
                && ProjectContext.registeredProject(
                    for: thread.projectRoot,
                    in: projects
                ) == nil
        }
    }

    private func resolveProjectContextSelection(
        using client: any ProjectContextLoadingClient,
        projects nextProjects: [ProjectInfo],
        loadNonce: UInt64,
        navigationGeneration: UInt64?,
        prefetchedSessions: CoordinatedSessionsResult? = nil
    ) async throws -> ProjectContextSelectionResolution {
        await awaitThreadHydration()
        guard !Task.isCancelled, loadNonce == projectContextLoadNonce else {
            throw CancellationError()
        }

        var haveUsableSessions = sessionsLoaded && sessionsError == nil
        let haveUsableTasks = tasksLoaded && tasksError == nil
        var resolvedSessions = haveUsableSessions ? serverSessions : []
        let resolvedTasks = haveUsableTasks ? tasks : []
        var fetchedSessions: [SessionRow]?
        var sessionsError: String?
        var sessionsLoadToken: CoordinatedLoadToken?
        if let prefetchedSessions {
            sessionsLoadToken = prefetchedSessions.token
            switch prefetchedSessions.result {
            case .success(let rows):
                haveUsableSessions = true
                resolvedSessions = rows.filter { $0.archivedAt == nil }
                fetchedSessions = rows
            case .failure(let error):
                haveUsableSessions = false
                resolvedSessions = []
                // Only applySessionsLoad may mutate connection state, after
                // its freshness fence. A superseded error is selection data.
                sessionsError = error.localizedDescription
            }
        }
        var explicitSelection = explicitProjectContextSelectionCandidate(in: nextProjects)
        let needsAuthoritativeSessionHistory = !haveUsableSessions
            && needsAuthoritativeSessionHistoryForProjectContextSelection(
                explicitSelection: explicitSelection,
                projects: nextProjects
            )
        let immediateThreads = selectionThreadsForProjectContextSelection(
            from: threads,
            sessions: resolvedSessions
        )

        let immediateDecision = resolvedProjectContextSelectionDecision(
            explicitSelection: explicitSelection,
            projects: nextProjects,
            threads: immediateThreads,
            sessions: resolvedSessions,
            tasks: resolvedTasks,
            allowAlphabeticalFallback: false
        )
        if sessionsError == nil && immediateProjectContextSelectionIsFinal(
            immediateDecision,
            hasUsableSessions: haveUsableSessions,
            needsAuthoritativeSessionHistory: needsAuthoritativeSessionHistory
        ) {
            return projectContextSelectionResolution(
                explicitSelection: explicitSelection,
                projects: nextProjects,
                threads: immediateThreads,
                sessions: resolvedSessions,
                tasks: resolvedTasks,
                allowAlphabeticalFallback: false,
                fetchedSessions: fetchedSessions,
                sessionsLoadToken: sessionsLoadToken
            )
        }

        // A refresh result is an attempted read even when it failed. Never
        // turn that failure into a second request through a different scope.
        // Legacy default selection may consult chat history, never task APIs.
        if !haveUsableSessions && prefetchedSessions == nil {
            let loadedSessions = await coordinatedSessionsLoad(
                using: client,
                generation: navigationGeneration,
                scope: .projectContext
            )
            guard !Task.isCancelled, loadNonce == projectContextLoadNonce else {
                throw CancellationError()
            }
            sessionsLoadToken = loadedSessions.token
            switch loadedSessions.result {
            case .success(let nextSessions):
                // Selection logic predates archived-inclusive fetches and counts
                // any unassigned session as an unassigned artifact; archived
                // rows must not tip a project-context decision.
                resolvedSessions = nextSessions.filter { $0.archivedAt == nil }
                fetchedSessions = nextSessions
            case .failure(let error):
                sessionsError = handleSurfaceError(error)
            }
        }
        guard !Task.isCancelled, loadNonce == projectContextLoadNonce else {
            throw CancellationError()
        }

        explicitSelection = explicitProjectContextSelectionCandidate(in: nextProjects)
        let postSessionThreads = selectionThreadsForProjectContextSelection(
            from: threads,
            sessions: resolvedSessions
        )
        if let sessionsError {
            return projectContextSelectionResolution(
                explicitSelection: explicitSelection,
                projects: nextProjects,
                threads: postSessionThreads,
                sessions: resolvedSessions,
                tasks: [],
                fetchedSessions: fetchedSessions,
                sessionsError: sessionsError,
                sessionsLoadToken: sessionsLoadToken
            )
        }

        guard !Task.isCancelled, loadNonce == projectContextLoadNonce else {
            throw CancellationError()
        }

        explicitSelection = explicitProjectContextSelectionCandidate(in: nextProjects)
        let finalThreads = selectionThreadsForProjectContextSelection(
            from: threads,
            sessions: resolvedSessions
        )
        return projectContextSelectionResolution(
            explicitSelection: explicitSelection,
            projects: nextProjects,
            threads: finalThreads,
            sessions: resolvedSessions,
            tasks: resolvedTasks,
            fetchedSessions: fetchedSessions,
            sessionsLoadToken: sessionsLoadToken
        )
    }

    func applyProjectContextSelection(
        _ context: ProjectContext?,
        source: ProjectContextSelectionSource?
    ) {
        projectContext = context
        projectContextSelectionSource = source
        if let context {
            seedFamiliarViews(projectFamiliars.map(\.id), in: context)
        }
    }

    private func derivedProjectContextSelectionSource(
        explicitSelection: (context: ProjectContext?, source: ProjectContextSelectionSource?),
        resolvedContext: ProjectContext?
    ) -> ProjectContextSelectionSource? {
        if resolvedContext == explicitSelection.context {
            return explicitSelection.source
        }
        if resolvedContext == nil {
            return nil
        }
        return .automatic
    }

    func refreshProjectContextSelectionFromCurrentData() {
        guard projectsLoaded else { return }
        let explicitSelection = explicitProjectContextSelectionCandidate(in: projects)
        let resolvedContext = resolvedProjectContextSelection(
            explicitSelection: explicitSelection,
            projects: projects,
            threads: selectionThreadsForProjectContextSelection(
                from: threads,
                sessions: serverSessions
            ),
            sessions: serverSessions,
            tasks: tasks
        )
        let resolvedSource = derivedProjectContextSelectionSource(
            explicitSelection: explicitSelection,
            resolvedContext: resolvedContext
        )
        guard resolvedContext != projectContext || resolvedSource != projectContextSelectionSource
        else { return }
        applyProjectContextSelection(resolvedContext, source: resolvedSource)
        if resolvedSource != .user && resolvedSource != .restored {
            persistProjectContextSelection(resolvedContext)
        }
        _ = resolvePendingProjectNavigationIntent()
    }

    func loadProjectContext() async {
        guard let client = coreResourceClient else { return }
        await loadProjectContext(using: client)
    }

    func refreshChatAccess() async {
        #if DEBUG
        // Access that was there when New chat opened and is gone at the check.
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-new-chat-access-revoked-later") {
            projectMembership = ProjectMembershipIndex()
            return
        }
        #endif
        guard let client = coreResourceClient else { return }
        await loadProjectContext(using: client, preservingSelection: true)
    }

    func loadProjects() async {
        guard let client = coreResourceClient else { return }
        await loadProjectContext(using: client, mirrorFailuresTo: [.projects])
    }

    func loadProjectContext(
        using client: any ProjectContextLoadingClient,
        mirrorFailuresTo mirroredSurfaces: ProjectContextFailureSurfaces = [],
        preservingSelection: Bool = false
    ) async {
        await loadProjectContext(using: client, mirrorFailuresTo: mirroredSurfaces,
                                 preservingSelection: preservingSelection, sessionsRefresh: nil)
    }

    func loadProjectContext(
        using client: any ProjectContextLoadingClient,
        mirrorFailuresTo mirroredSurfaces: ProjectContextFailureSurfaces,
        preservingSelection: Bool,
        sessionsRefresh: Task<CoordinatedSessionsResult, Never>?
    ) async {
        let navigationGeneration = currentProjectNavigationConnectionGeneration()
        noteProjectNavigationSurfaceAttempt(.projects, generation: navigationGeneration)
        projectContextLoadNonce &+= 1
        let loadNonce = projectContextLoadNonce
        let hadMembership = projectMembershipLoaded || projectsLoaded
        projectMembershipLoaded = false

        do {
            async let loadedProjects = client.projects()
            async let loadedGrants = client.projectGrants()
            async let loadedFamiliars = client.familiars()

            let nextProjects = try await loadedProjects
            let grants = try await loadedGrants
            let nextFamiliars = try await loadedFamiliars
            let prefetchedSessions = await sessionsRefresh?.value

            guard !Task.isCancelled, loadNonce == projectContextLoadNonce else { return }

            let membership = ProjectMembershipIndex.build(
                projects: nextProjects,
                familiars: nextFamiliars,
                directGrants: grants.grants ?? [],
                groups: grants.accessGroups ?? []
            )
            let selectionResolution = try await resolveProjectContextSelection(
                using: client,
                projects: nextProjects,
                loadNonce: loadNonce,
                navigationGeneration: navigationGeneration,
                prefetchedSessions: prefetchedSessions
            )

            guard !Task.isCancelled, loadNonce == projectContextLoadNonce else { return }

            projects = nextProjects
            projectsError = nil
            projectsLoaded = true
            noteProjectNavigationSurfaceSuccess(.projects, generation: navigationGeneration)
            familiars = nextFamiliars
            seedFamiliarViews(nextFamiliars.map(\.id), in: nil)
            familiarsError = nil
            familiarsLoaded = true
            projectMembership = membership
            projectMembershipLoaded = true
            if let fetchedSessions = selectionResolution.fetchedSessions,
               let token = selectionResolution.sessionsLoadToken,
               coordinatedLoadShouldApply(token, state: sessionsLoadState) {
                markCoordinatedLoadApplied(token, state: &sessionsLoadState)
                applyLoadedSessions(
                    fetchedSessions,
                    refreshProjectContextSelection: false
                )
                noteProjectNavigationSurfaceAttempt(.sessions, generation: navigationGeneration)
                noteProjectNavigationSurfaceSuccess(.sessions, generation: navigationGeneration)
            }
            if let sessionsError = selectionResolution.sessionsError,
               let token = selectionResolution.sessionsLoadToken,
               coordinatedLoadShouldApply(token, state: sessionsLoadState) {
                markCoordinatedLoadApplied(token, state: &sessionsLoadState)
                noteProjectNavigationSurfaceAttempt(.sessions, generation: navigationGeneration)
                noteProjectNavigationSurfaceFailure(.sessions, generation: navigationGeneration)
                self.sessionsError = sessionsError
            }
            if let fetchedTasks = selectionResolution.fetchedTasks,
               let token = selectionResolution.tasksLoadToken,
               coordinatedLoadShouldApply(token, state: tasksLoadState) {
                markCoordinatedLoadApplied(token, state: &tasksLoadState)
                tasks = activeTaskMutationsOverlaying(fetchedTasks)
                tasksError = nil
                tasksLoaded = true
                noteProjectNavigationSurfaceAttempt(.tasks, generation: navigationGeneration)
                noteProjectNavigationSurfaceSuccess(.tasks, generation: navigationGeneration)
                await LiveActivityManager.shared.reconcile(tasks)
                guard !Task.isCancelled, loadNonce == projectContextLoadNonce else { return }
            }
            if let tasksError = selectionResolution.tasksError,
               let token = selectionResolution.tasksLoadToken,
               coordinatedLoadShouldApply(token, state: tasksLoadState) {
                markCoordinatedLoadApplied(token, state: &tasksLoadState)
                noteProjectNavigationSurfaceAttempt(.tasks, generation: navigationGeneration)
                noteProjectNavigationSurfaceFailure(.tasks, generation: navigationGeneration)
                self.tasksError = tasksError
            }
            // Any fallback selection derived from fetched history must come
            // from the freshest coordinated snapshot for this connection
            // generation; a superseded snapshot leaves the current selection in
            // place and lets newer state drive the recompute below.
            let canUseSessionsFallbackSelection = coordinatedSelectionSnapshotIsCurrentFreshest(
                selectionResolution.sessionsLoadToken,
                state: sessionsLoadState
            )
            let canUseTasksFallbackSelection = coordinatedSelectionSnapshotIsCurrentFreshest(
                selectionResolution.tasksLoadToken,
                state: tasksLoadState
            )

            if !preservingSelection,
                selectionResolution.usedHistoryFallback
                && canUseSessionsFallbackSelection
                && canUseTasksFallbackSelection {
                applyProjectContextSelection(
                    selectionResolution.context,
                    source: selectionResolution.source
                )
                if selectionResolution.persistSelection {
                    persistProjectContextSelection(selectionResolution.context)
                }
            } else if !preservingSelection {
                refreshProjectContextSelectionFromCurrentData()
            }
            projectContextError = nil
            _ = resolvePendingProjectNavigationIntent(attemptHydrationIfNeeded: true)
            publishWidgetSnapshot()
        } catch {
            guard !Task.isCancelled, loadNonce == projectContextLoadNonce else { return }
            let message = handleSurfaceError(error)
            noteProjectNavigationSurfaceFailure(.projects, generation: navigationGeneration)
            projectContextError = message
            projectMembershipLoaded = false
            if mirroredSurfaces.contains(.projects) {
                projectsError = message
            }
            if mirroredSurfaces.contains(.familiars) {
                familiarsError = message
            }
            if !hadMembership && !preservingSelection {
                applyProjectContextSelection(nil, source: nil)
                if projects.isEmpty { projectsError = message }
                if familiars.isEmpty { familiarsError = message }
            }
            _ = resolvePendingProjectNavigationIntent()
        }
    }

    private var scopedProjectContextStorageKey: String? {
        Self.projectContextStorageKey(for: connection)
    }

    private func clearLegacyProjectContextSelection() {
        projectContextDefaults.removeObject(forKey: Self.legacyProjectContextStorageKey)
    }

    private func restoredProjectContext(in projects: [ProjectInfo]) -> ProjectContext? {
        clearLegacyProjectContextSelection()
        guard let storageKey = scopedProjectContextStorageKey,
              let rawValue = projectContextDefaults.string(forKey: storageKey)?
                .trimmingCharacters(in: .whitespacesAndNewlines),
              !rawValue.isEmpty else { return nil }
        if rawValue == Self.unassignedProjectContextStorageValue {
            return .unassigned
        }
        let projectPrefix = "project:"
        guard rawValue.hasPrefix(projectPrefix) else { return nil }
        let projectID = String(rawValue.dropFirst(projectPrefix.count))
        guard !projectID.isEmpty,
              let project = projects.first(where: { $0.id == projectID }) else { return nil }
        return .project(project)
    }

    func persistProjectContextSelection(_ context: ProjectContext?) {
        clearLegacyProjectContextSelection()
        guard let storageKey = scopedProjectContextStorageKey else { return }
        switch context {
        case .project(let project):
            projectContextDefaults.set(ProjectContext.project(project).id, forKey: storageKey)
        case .unassigned:
            projectContextDefaults.set(
                Self.unassignedProjectContextStorageValue,
                forKey: storageKey
            )
        case nil:
            projectContextDefaults.removeObject(forKey: storageKey)
        }
    }

}
