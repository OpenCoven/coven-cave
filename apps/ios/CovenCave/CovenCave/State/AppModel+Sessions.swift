import Foundation
import Network
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
    func loadSessions(preservingSelection: Bool = false) async {
        guard let client = sessionLoadingClient else { return }
        await loadSessions(using: client, preservingSelection: preservingSelection)
    }

    func loadSessions(
        using client: any ProjectContextLoadingClient,
        preservingSelection: Bool = false
    ) async {
        let navigationGeneration = currentProjectNavigationConnectionGeneration()
        noteProjectNavigationSurfaceAttempt(.sessions, generation: navigationGeneration)
        let load = await coordinatedSessionsLoad(
            using: client,
            generation: navigationGeneration
        )
        applySessionsLoad(load, generation: navigationGeneration, preservingSelection: preservingSelection)
    }

    func applySessionsLoad(
        _ load: CoordinatedSessionsResult,
        generation navigationGeneration: UInt64?,
        preservingSelection: Bool
    ) {
        guard !Task.isCancelled,
              coordinatedLoadShouldApply(load.token, state: sessionsLoadState) else { return }
        markCoordinatedLoadApplied(load.token, state: &sessionsLoadState)

        switch load.result {
        case .success(let sessions):
            applyLoadedSessions(sessions, refreshProjectContextSelection: !preservingSelection)
            noteProjectNavigationSurfaceSuccess(.sessions, generation: navigationGeneration)
            _ = resolvePendingProjectNavigationIntent(attemptHydrationIfNeeded: true)
        case .failure(let error):
            sessionsError = handleSurfaceError(error)
            noteProjectNavigationSurfaceFailure(.sessions, generation: navigationGeneration)
            sessionsLoaded = true
            lastSessionsLoadedAt = Date()
            _ = resolvePendingProjectNavigationIntent()
        }
    }

    /// When the session list was last fetched. Not observable — it gates a
    /// refetch, it does not drive any view. In an @Observable type stored
    /// properties are observable by default, so the attribute is what makes
    /// that true; the comment alone did not.

    /// How long a freshly-loaded session list is considered good enough to
    /// reuse when a view re-appears (cave-ioswipe.5).
    nonisolated private static let sessionsStaleAfter: TimeInterval = 30

    /// Load sessions unless they were fetched moments ago.
    ///
    /// A view that re-appears often (opening a familiar's threads, backing out,
    /// opening another) was refetching the WHOLE session list every time, while
    /// the equivalent call in ChatsHomeView has always been guarded. A bare
    /// `if !sessionsLoaded` guard would fix the churn but leave the list stale
    /// until a reconnect or a manual pull, so this expires instead: frequent
    /// re-appearances reuse, a genuinely old list refetches.
    ///
    /// Pull-to-refresh deliberately does NOT come through here — an explicit
    /// user refresh must always hit the server.
    func loadSessionsIfStale(maxAge: TimeInterval = AppModel.sessionsStaleAfter) async {
        if sessionsLoaded, let at = lastSessionsLoadedAt, Date().timeIntervalSince(at) < maxAge {
            return
        }
        await loadSessions()
    }

    func normalizedSessionID(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    private func normalizedFamiliarID(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    func authoritativeFamiliarID(
        from row: SessionRow,
        fallback fallbackFamiliarID: String?
    ) -> String? {
        normalizedFamiliarID(row.familiarId) ?? normalizedFamiliarID(fallbackFamiliarID)
    }

    private func repairedFamiliarIDs(
        from current: [String],
        replacing staleFamiliarIDs: Set<String>,
        with authoritativeFamiliarID: String,
        isDirectThread: Bool
    ) -> [String] {
        if isDirectThread {
            return [authoritativeFamiliarID]
        }

        var next: [String] = []
        var inserted = false
        for familiarID in current {
            guard let normalized = normalizedFamiliarID(familiarID) else { continue }
            if staleFamiliarIDs.contains(normalized) || normalized == authoritativeFamiliarID {
                if !inserted {
                    next.append(authoritativeFamiliarID)
                    inserted = true
                }
            } else {
                next.append(normalized)
            }
        }
        if !inserted {
            next.insert(authoritativeFamiliarID, at: 0)
        }

        var seen = Set<String>()
        return next.compactMap { familiarID in
            guard seen.insert(familiarID).inserted else { return nil }
            return familiarID
        }
    }

    @discardableResult
    private func repairThreadSessionBinding(
        _ thread: ChatThread,
        with row: SessionRow,
        fallbackFamiliarID: String?
    ) -> (familiarId: String?, changed: Bool) {
        let resolvedFamiliarID = authoritativeFamiliarID(
            from: row,
            fallback: fallbackFamiliarID
        )
        var changed = false

        if let projectRoot = authoritativeProjectRoot(from: row),
           thread.projectRoot != projectRoot {
            thread.projectRoot = projectRoot
            changed = true
        }

        guard let sessionID = normalizedSessionID(row.id),
              let resolvedFamiliarID else {
            if changed {
                persistThreads()
            }
            return (resolvedFamiliarID, changed)
        }

        let staleFamiliarIDs: Set<String> = Set(
            thread.sessionIds.compactMap { entry in
                guard normalizedSessionID(entry.value) == sessionID else { return nil }
                return normalizedFamiliarID(entry.key) ?? entry.key
            }
        )
        var nextSessionIDs = thread.sessionIds.filter {
            normalizedSessionID($0.value) != sessionID
        }
        nextSessionIDs[resolvedFamiliarID] = sessionID
        if nextSessionIDs != thread.sessionIds {
            thread.sessionIds = nextSessionIDs
            changed = true
        }

        // A thread's direct-vs-group shape comes from its participant roster,
        // not from how many server sessions are currently bound.
        let isDirectThread = !thread.isGroup
        let nextFamiliarIDs = repairedFamiliarIDs(
            from: thread.familiarIds,
            replacing: staleFamiliarIDs,
            with: resolvedFamiliarID,
            isDirectThread: isDirectThread
        )
        if nextFamiliarIDs != thread.familiarIds {
            thread.familiarIds = nextFamiliarIDs
            changed = true
        }

        if changed {
            persistThreads()
        }
        return (resolvedFamiliarID, changed)
    }

    func authoritativeProjectRoot(from row: SessionRow) -> String? {
        guard let trimmed = row.projectRoot?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else { return nil }
        return trimmed
    }

    func authoritativeProjectRoot(
        for thread: ChatThread,
        using sessionsByID: [String: SessionRow]
    ) -> String? {
        for familiarId in thread.familiarIds {
            guard let sessionID = normalizedSessionID(thread.sessionIds[familiarId]),
                  let row = sessionsByID[sessionID],
                  let projectRoot = authoritativeProjectRoot(from: row)
            else { continue }
            return projectRoot
        }
        for rawSessionID in thread.sessionIds.values {
            guard let sessionID = normalizedSessionID(rawSessionID),
                  let row = sessionsByID[sessionID],
                  let projectRoot = authoritativeProjectRoot(from: row)
            else { continue }
            return projectRoot
        }
        return nil
    }

    @discardableResult
    private func backfillThreadProjectRoots(from sessions: [SessionRow]) -> Bool {
        let sessionsByID = Dictionary(
            uniqueKeysWithValues: sessions.map { ($0.id, $0) }
        )
        var changed = false
        for thread in threads {
            guard let projectRoot = authoritativeProjectRoot(
                for: thread,
                using: sessionsByID
            ),
            thread.projectRoot != projectRoot else { continue }
            thread.projectRoot = projectRoot
            changed = true
        }
        if changed {
            persistThreads()
        }
        return changed
    }

    func applyLoadedSessions(
        _ sessions: [SessionRow],
        refreshProjectContextSelection: Bool = true
    ) {
        // Archived rows are fetched so the fold can see them, but every
        // existing consumer of serverSessions expects the active-only view —
        // keep that contract and reconcile flags from the full fetched list
        // (cave-sve2a).
        let partitioned = Self.partitioningLoadedSessions(
            sessions,
            active: serverSessions,
            archived: archivedServerSessions,
            inFlight: Set(serverSessionWrites.keys)
        )
        serverSessions = partitioned.active
        archivedServerSessions = partitioned.archived
        sessionsError = nil
        sessionsLoaded = true
        lastSessionsLoadedAt = Date()
        let flagsReconciled = reconcileServerFlagsOntoThreads(from: sessions)
        let changed = backfillThreadProjectRoots(from: sessions)
        if refreshProjectContextSelection
            && (flagsReconciled || changed || projectContext == nil || projectContext == .unassigned) {
            refreshProjectContextSelectionFromCurrentData()
        }
        _ = resolvePendingProjectNavigationIntent()
    }

    /// Fold server-observed archived/pinned state back onto local threads so
    /// a change made on another client shows up here (cave-sve2a).
    ///
    /// A thread owns N sessions. It is archived when ALL its sessions are
    /// archived (any live session keeps it visible) and pinned when ANY is
    /// pinned. Threads that own no session, or whose owned sessions have no
    /// row in this fetch, have no server opinion and are left alone — a naive
    /// fold over an active-only list would, for example, "unarchive" a thread
    /// whose sessions were simply absent. A thread with a flag PATCH still in
    /// flight keeps its optimistic local value (local-intent-wins); the next
    /// load after the PATCH settles folds server truth.
    @discardableResult
    private func reconcileServerFlagsOntoThreads(from sessions: [SessionRow]) -> Bool {
        let sessionsByID = Dictionary(
            uniqueKeysWithValues: sessions.map { ($0.id, $0) }
        )
        var changed = false
        for thread in threads {
            let flowIDs = Set(serverSessionIds(thread).filter { sessionsByID[$0]?.isFlowRun == true })
            if !flowIDs.isSubset(of: thread.flowSessionIds) {
                thread.flowSessionIds.formUnion(flowIDs)
                changed = true
            }
            // Local intent wins while a PATCH is in flight: the fold must not
            // clobber an optimistic flag the fan-out has not yet settled.
            guard threadFlagWrites[thread.id] == nil else { continue }
            let ownedIDs = serverSessionIds(thread)
            guard !ownedIDs.isEmpty else { continue }
            let rows = ownedIDs.compactMap { sessionsByID[$0] }
            guard !rows.isEmpty else { continue }
            let serverArchived = rows.allSatisfy { $0.archivedAt != nil }
            if thread.archived != serverArchived {
                thread.archived = serverArchived
                changed = true
            }
            let serverPinned = rows.contains { $0.pinned == true }
            if thread.pinned != serverPinned {
                thread.pinned = serverPinned
                changed = true
            }
        }
        if changed {
            persistThreads()
        }
        return changed
    }

    private func shouldRefreshAuthoritativeSessionRow(_ sessionID: String) -> Bool {
        guard sessionsLoaded,
              sessionsError == nil,
              let lastSessionsLoadedAt,
              Date().timeIntervalSince(lastSessionsLoadedAt) < Self.sessionsStaleAfter,
              let cached = serverSessions.first(where: { $0.id == sessionID }),
              authoritativeProjectRoot(from: cached) != nil
        else { return true }
        return false
    }

    private enum AuthoritativeSessionRowLookup {
        case row(SessionRow)
        case missing
        case loadFailed
    }

    private enum TaskLinkedSessionResolution {
        enum ConfirmedMissingReason {
            case rowMissing
            case missingProjectRoot

            var toastText: String {
                switch self {
                case .rowMissing:
                    return "This task’s linked chat could not be verified. Refresh Chats or reopen it on your desktop, then try again."
                case .missingProjectRoot:
                    return "This task’s linked chat is missing project metadata. Refresh Chats or reopen it on your desktop, then try again."
                }
            }

            var systemImage: String {
                switch self {
                case .rowMissing:
                    return "arrow.clockwise"
                case .missingProjectRoot:
                    return "folder.badge.questionmark"
                }
            }
        }

        case resolved(SessionRow)
        case confirmedMissing(ConfirmedMissingReason)
        case transientLoadFailure

        var toastText: String? {
            switch self {
            case .resolved:
                return nil
            case .confirmedMissing(let reason):
                return reason.toastText
            case .transientLoadFailure:
                return "Couldn’t load this task’s linked chat. Refresh Chats or reconnect, then try again."
            }
        }

        var systemImage: String? {
            switch self {
            case .resolved:
                return nil
            case .confirmedMissing(let reason):
                return reason.systemImage
            case .transientLoadFailure:
                return "bubble.left.and.exclamationmark.bubble.right"
            }
        }
    }

    private func authoritativeSessionRowLookup(
        for sessionID: String
    ) async -> AuthoritativeSessionRowLookup {
        guard let sessionID = normalizedSessionID(sessionID) else { return .missing }
        let shouldRefresh = shouldRefreshAuthoritativeSessionRow(sessionID)
        let cached = cachedSessionRow(for: sessionID)

        guard shouldRefresh else {
            return cached.map(AuthoritativeSessionRowLookup.row) ?? .missing
        }
        guard let client = sessionLoadingClient else {
            return cached.map(AuthoritativeSessionRowLookup.row) ?? .loadFailed
        }

        await loadSessions(using: client)
        if let row = cachedSessionRow(for: sessionID) {
            return .row(row)
        }
        if sessionsError != nil {
            return .loadFailed
        }
        return .missing
    }

    private func authoritativeSessionRow(for sessionID: String) async -> SessionRow? {
        switch await authoritativeSessionRowLookup(for: sessionID) {
        case .row(let row):
            return row
        case .missing, .loadFailed:
            return nil
        }
    }

    private func resolveTaskLinkedSession(
        sessionID: String
    ) async -> TaskLinkedSessionResolution {
        switch await authoritativeSessionRowLookup(for: sessionID) {
        case .loadFailed:
            return .transientLoadFailure
        case .missing:
            return .confirmedMissing(.rowMissing)
        case .row(let row):
            guard authoritativeProjectRoot(from: row) != nil else {
                return .confirmedMissing(.missingProjectRoot)
            }
            return .resolved(row)
        }
    }

    private func taskRecoveryThread(
        for card: BoardCard,
        sessionID: String
    ) -> ChatThread? {
        guard let sessionID = normalizedSessionID(sessionID) else { return nil }

        var candidates: [ChatThread] = []
        if let explicit = localLinkedThread(for: card.id) {
            candidates.append(explicit)
        }
        if let matching = thread(matchingSessionID: sessionID),
           !candidates.contains(where: { $0.id == matching.id }) {
            candidates.append(matching)
        }

        for thread in candidates where thread.sessionIds.values.contains(where: {
            normalizedSessionID($0) == sessionID
        }) {
            if thread.projectRoot != nil {
                thread.projectRoot = nil
                persistThreads()
            }
            return thread
        }
        return nil
    }

    /// Every group thread, newest first — shown as its own rows on the Chats
    /// home (a group has no single familiar to file it under).
    var groupThreads: [ChatThread] {
        threads.filter(\.isGroup).sorted { a, b in
            if a.pinned != b.pinned { return a.pinned }
            return a.updatedAt > b.updatedAt
        }
    }

    /// Materialise a server session as a local thread (binding its `sessionId`
    /// and optionally pulling history) and return it, so it opens like any
    /// other thread. Reuses an existing local thread that already carries the
    /// session id.
    func openServerSession(
        _ row: SessionRow,
        familiarId: String,
        loadHistory shouldLoadHistory: Bool = true
    ) -> ChatThread {
        _ = backfillThreadProjectRoots(from: [row])
        if let existing = threads.first(where: { $0.sessionIds.values.contains(row.id) }) {
            if row.isFlowRun && existing.flowSessionIds.insert(row.id).inserted {
                persistThreads()
            }
            _ = repairThreadSessionBinding(
                existing,
                with: row,
                fallbackFamiliarID: familiarId
            )
            let changed = applyServerSessionFlags(from: row, to: existing)
            if changed {
                persistThreads()
            }
            return existing
        }
        let resolvedFamiliarID = authoritativeFamiliarID(from: row, fallback: familiarId) ?? familiarId
        let title = row.title.isEmpty
            ? (familiar(resolvedFamiliarID)?.displayName ?? resolvedFamiliarID)
            : row.title
        let thread = ChatThread(title: title, familiarIds: [resolvedFamiliarID],
                                sessionIds: [resolvedFamiliarID: row.id],
                                projectRoot: row.projectRoot)
        _ = applyServerSessionFlags(from: row, to: thread)
        if row.isFlowRun { thread.flowSessionIds.insert(row.id) }
        threads.insert(thread, at: 0)
        persistThreads()
        if shouldLoadHistory {
            Task { await loadHistory(into: thread, sessionId: row.id) }
        }
        return thread
    }

    // MARK: - Task ↔ chat linking

    /// The thread linked to a card, if any: prefer the explicit local link,
    /// then fall back to matching the card's server `sessionId` to a thread's
    /// per-familiar session (covers links made on another device / the desktop).
    func linkedThread(for card: BoardCard) -> ChatThread? {
        let authoritativeSessionID = normalizedSessionID(card.sessionId)
        let taskAuthoritativeRow = cachedSessionRow(for: authoritativeSessionID)
        if let thread = localLinkedThread(for: card.id) {
            let localLinkMatchesUncachedSession = authoritativeSessionID.map { sessionID in
                taskAuthoritativeRow == nil && thread.sessionIds.values.contains {
                    normalizedSessionID($0) == sessionID
                }
            } ?? false
            if (authoritativeSessionID == nil
                || taskAuthoritativeRow != nil
                || localLinkMatchesUncachedSession),
               taskLinkMatchesProject(
                card,
                thread: thread,
                authoritativeRow: taskAuthoritativeRow
                    ?? cachedSessionRow(for: primarySessionId(of: thread))
               ) {
                return thread
            }
        }
        if let sessionID = authoritativeSessionID,
           let thread = thread(matchingSessionID: sessionID),
           let taskAuthoritativeRow,
           taskLinkMatchesProject(
               card,
               thread: thread,
               authoritativeRow: taskAuthoritativeRow
           ) {
            return thread
        }
        return nil
    }

    /// Cards linked to a thread (local link map ∪ session-id match).
    func linkedTasks(for thread: ChatThread) -> [BoardCard] {
        let sessionIds = Set(thread.sessionIds.values.filter { !$0.isEmpty })
        return tasks.filter { card in
            if cardThreadLinks[card.id] == thread.id { return true }
            if let sid = card.sessionId, !sid.isEmpty { return sessionIds.contains(sid) }
            return false
        }
    }

    /// Linked tasks that still belong to the thread's current project context.
    func projectLinkedTasks(for thread: ChatThread) -> [BoardCard] {
        let context = projectContext(for: thread)
        return linkedTasks(for: thread).filter {
            context.matches(task: $0, registeredProjects: projects)
        }
    }

    /// Tasks the sheet may newly link to this chat: first constrain to the
    /// thread's project context, then apply the familiar/search filters.
    func projectAssignableTasks(for thread: ChatThread, matching query: String) -> [BoardCard] {
        let context = projectContext(for: thread)
        let linkedIds = Set(linkedTasks(for: thread).map(\.id))
        let chatFamiliars = Set(thread.familiarIds)
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        return tasks.filter { card in
            guard context.matches(task: card, registeredProjects: projects) else { return false }
            guard !linkedIds.contains(card.id) else { return false }
            let owner = normalizedFamiliarID(card.familiarId)
            let belongsHere = owner == nil || chatFamiliars.contains(owner!)
            guard belongsHere else { return false }
            return trimmedQuery.isEmpty || card.title.lowercased().contains(trimmedQuery)
        }
    }

    /// True when a card has any linked chat (cheap, for list indicators).
    func hasLinkedChat(_ card: BoardCard) -> Bool {
        linkedThread(for: card) != nil || authoritativeTaskSessionPreview(for: card) != nil
    }

    /// A thread's primary server session (first familiar's), if assigned.
    private func primarySessionId(of thread: ChatThread) -> String? {
        for familiarId in thread.familiarIds {
            if let sid = thread.sessionIds[familiarId], !sid.isEmpty { return sid }
        }
        return thread.sessionIds.values.first { !$0.isEmpty }
    }

    /// Bind a just-established server session onto a local thread. When a
    /// voice-first task chat receives its FIRST bound session, reconcile any
    /// linked card so the board gets the same `sessionId` text-first chat
    /// would patch after streaming finishes.
    func bindThreadSession(_ sessionId: String, to thread: ChatThread, for familiarId: String) {
        let trimmed = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, thread.sessionIds[familiarId] != trimmed else { return }
        let hadAnySession = primarySessionId(of: thread) != nil
        thread.sessionIds[familiarId] = trimmed
        touch(thread)
        if !hadAnySession, cardThreadLinks.values.contains(thread.id) {
            Task { await reconcileCardLinks(for: thread) }
        }
    }

    private func taskLinkedThread(
        titled title: String,
        for card: BoardCard,
        authoritativeRow row: SessionRow,
        fallbackFamiliarID: String?
    ) -> ChatThread? {
        let changed = backfillThreadProjectRoots(from: [row])
        guard let sessionID = normalizedSessionID(row.id) else { return nil }
        if let existing = linkedThread(for: card) {
            let repair = repairThreadSessionBinding(
                existing,
                with: row,
                fallbackFamiliarID: fallbackFamiliarID
            )
            if changed || repair.changed {
                refreshProjectContextSelectionFromCurrentData()
            }
            return existing
        }
        if let existing = thread(matchingSessionID: sessionID) {
            let repair = repairThreadSessionBinding(
                existing,
                with: row,
                fallbackFamiliarID: fallbackFamiliarID
            )
            if changed || repair.changed {
                refreshProjectContextSelectionFromCurrentData()
            }
            return existing
        }
        guard let resolvedFamiliarID = authoritativeFamiliarID(
            from: row,
            fallback: fallbackFamiliarID
        ) else { return nil }
        if changed {
            refreshProjectContextSelectionFromCurrentData()
        }
        let thread = ChatThread(
            title: row.title.isEmpty ? title : row.title,
            familiarIds: [resolvedFamiliarID],
            sessionIds: [resolvedFamiliarID: sessionID],
            projectRoot: authoritativeProjectRoot(from: row)
        )
        threads.insert(thread, at: 0)
        persistThreads()
        Task { await loadHistory(into: thread, sessionId: sessionID) }
        return thread
    }

    private func localLinkedThread(for cardId: String) -> ChatThread? {
        guard let threadID = cardThreadLinks[cardId] else { return nil }
        return threads.first { $0.id == threadID }
    }

    func thread(matchingSessionID sessionID: String) -> ChatThread? {
        threads.first { thread in
            thread.sessionIds.values.contains { normalizedSessionID($0) == sessionID }
        }
    }

    private func cachedSessionRow(for sessionID: String?) -> SessionRow? {
        guard let sessionID = normalizedSessionID(sessionID) else { return nil }
        return serverSessions.first { $0.id == sessionID }
    }

    struct TaskChatSessionPreview: Equatable {
        let row: SessionRow
        let context: ProjectContext
        let taskProject: ProjectInfo?
        let mismatchedProject: Bool

        var suggestedProject: ProjectInfo? {
            guard case .project(let project) = context else { return nil }
            return project
        }

        var title: String {
            row.title.isEmpty ? "Linked chat" : row.title
        }

        var taskProjectName: String {
            taskProject?.name ?? "Unassigned"
        }

        var subtitle: String {
            if let suggestedProject {
                return suggestedProject.name
            }
            return "Recovery-only linked chat"
        }

        var warningText: String {
            if let suggestedProject {
                return "This task is filed in \(taskProjectName), but its linked chat belongs to \(suggestedProject.name). Opening chat follows the linked session."
            }
            return "This task is filed in \(taskProjectName), but its linked chat is recovery-only. Opening chat follows the linked session until you repair or unlink it."
        }

        var toastText: String {
            if let suggestedProject {
                return "This task is filed in \(taskProjectName), but its linked chat belongs to \(suggestedProject.name). Opening the linked chat so you can repair or unlink it."
            }
            return "This task’s linked chat is recovery-only. Opening the linked chat so you can repair or unlink it."
        }

        var repairLabel: String {
            suggestedProject.map { "Move task to \($0.name)" } ?? "Move to project…"
        }
    }

    private func taskProjectInfo(for card: BoardCard) -> ProjectInfo? {
        guard let projectID = card.projectId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !projectID.isEmpty else { return nil }
        return project(projectID)
    }

    private func taskChatSessionPreview(
        for card: BoardCard,
        authoritativeRow row: SessionRow
    ) -> TaskChatSessionPreview? {
        guard authoritativeProjectRoot(from: row) != nil else { return nil }
        let context = projectContext(for: row)
        return TaskChatSessionPreview(
            row: row,
            context: context,
            taskProject: taskProjectInfo(for: card),
            mismatchedProject: !context.matches(task: card, registeredProjects: projects)
        )
    }

    func authoritativeTaskSessionPreview(for card: BoardCard) -> TaskChatSessionPreview? {
        guard let sessionID = normalizedSessionID(card.sessionId),
              let row = cachedSessionRow(for: sessionID) else {
            return nil
        }
        return taskChatSessionPreview(for: card, authoritativeRow: row)
    }

    private func authoritativeSessionRowIfPresent(_ sessionID: String?) async -> SessionRow? {
        guard let sessionID else { return nil }
        return await authoritativeSessionRow(for: sessionID)
    }

    private func taskLinkMatchesProject(
        _ card: BoardCard,
        thread: ChatThread?,
        authoritativeRow: SessionRow?
    ) -> Bool {
        if let authoritativeRow {
            guard authoritativeProjectRoot(from: authoritativeRow) != nil else { return false }
            return projectContext(for: authoritativeRow).matches(
                task: card,
                registeredProjects: projects
            )
        }
        guard let thread else { return false }
        return projectContext(for: thread).matches(task: card, registeredProjects: projects)
    }

    private func setLocalTaskThreadLink(_ threadID: String?, for cardId: String) {
        guard cardThreadLinks[cardId] != threadID else { return }
        cardThreadLinks[cardId] = threadID
        persistCardLinks()
    }

    private func clearLocalTaskThreadLink(for cardId: String) {
        setLocalTaskThreadLink(nil, for: cardId)
    }

    private func validatedLocalTaskLinkedThread(
        for card: BoardCard,
        fallbackFamiliarID: String?
    ) async -> ChatThread? {
        guard let thread = localLinkedThread(for: card.id) else { return nil }
        let authoritativeRow: SessionRow?
        if let taskSessionID = normalizedSessionID(card.sessionId) {
            authoritativeRow = await authoritativeSessionRowIfPresent(taskSessionID)
            guard authoritativeRow != nil else { return nil }
        } else {
            authoritativeRow = await authoritativeSessionRowIfPresent(
                primarySessionId(of: thread)
            )
        }
        guard taskLinkMatchesProject(
            card,
            thread: thread,
            authoritativeRow: authoritativeRow
        ) else {
            return nil
        }
        if let authoritativeRow {
            let repair = repairThreadSessionBinding(
                thread,
                with: authoritativeRow,
                fallbackFamiliarID: fallbackFamiliarID
            )
            if repair.changed {
                refreshProjectContextSelectionFromCurrentData()
            }
        }
        return thread
    }

    func repairTaskChatScopeAfterProjectMove(cardId: String) async -> String? {
        guard let card = tasks.first(where: { $0.id == cardId }) else { return nil }

        let fallbackFamiliarID = normalizedFamiliarID(card.familiarId)
        let localThread = localLinkedThread(for: card.id)
        let localThreadSession = await authoritativeSessionRowIfPresent(
            localThread.flatMap { primarySessionId(of: $0) }
        )
        let localThreadCompatible = taskLinkMatchesProject(
            card,
            thread: localThread,
            authoritativeRow: localThreadSession
        )

        if let localThread,
           let localThreadSession,
           localThreadCompatible {
            let repair = repairThreadSessionBinding(
                localThread,
                with: localThreadSession,
                fallbackFamiliarID: fallbackFamiliarID
            )
            if repair.changed {
                refreshProjectContextSelectionFromCurrentData()
            }
        }

        if let sessionID = normalizedSessionID(card.sessionId) {
            guard let authoritativeSession = await authoritativeSessionRow(for: sessionID),
                  authoritativeProjectRoot(from: authoritativeSession) != nil else {
                return "Couldn’t verify the previous chat link, so it was kept."
            }

            if taskLinkMatchesProject(
                card,
                thread: nil,
                authoritativeRow: authoritativeSession
            ) {
                if localThread != nil, !localThreadCompatible {
                    clearLocalTaskThreadLink(for: card.id)
                }
                return nil
            }

            let preservedThreadID = localThreadCompatible ? localThread?.id : nil
            guard let unlink = requestTaskSession(cardId: card.id, sessionId: nil) else {
                return "Couldn’t unlink the previous chat link, so it was kept."
            }

            await unlink.value
            guard normalizedSessionID(tasks.first(where: { $0.id == card.id })?.sessionId) == nil
            else {
                return "Couldn’t unlink the previous chat link, so it was kept."
            }

            if let preservedThreadID {
                setLocalTaskThreadLink(preservedThreadID, for: card.id)
            } else {
                clearLocalTaskThreadLink(for: card.id)
            }
            return nil
        }

        if localThread != nil, !localThreadCompatible {
            clearLocalTaskThreadLink(for: card.id)
        }
        return nil
    }

    private func taskChatLaunchProject(
        for card: BoardCard,
        familiarId: String
    ) -> ProjectInfo? {
        if projectContext == .unassigned {
            showToast(
                "Unassigned tasks are recovery-only. Switch to a registered project in Tasks to start a chat.",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return nil
        }

        guard projectMembershipLoaded else {
            showToast(
                "Refresh Chats to load project access, then try again.",
                systemImage: "arrow.clockwise",
                style: .warning
            )
            return nil
        }

        guard let projectId = card.projectId?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !projectId.isEmpty,
              let project = project(projectId) else {
            showToast(
                "This task is no longer linked to a registered project. Refresh Tasks or reassign it on your desktop, then try again.",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return nil
        }

        guard projectMembership.contains(familiarId, in: project) else {
            let name = familiar(familiarId)?.displayName ?? "This familiar"
            showToast(
                "\(name) can’t access \(project.name). Pick a familiar from that project or refresh Tasks, then try again.",
                systemImage: "person.crop.circle.badge.exclamationmark",
                style: .warning
            )
            return nil
        }

        return project
    }

    /// Materializing a task chat and publishing its project-aware navigation
    /// have different completion boundaries. An authoritative session can be
    /// safely materialized before the current connection's project catalog has
    /// finished hydrating; in that case the pending navigation is not a failed
    /// open, and callers still need the one canonical thread that was created
    /// or reused. A terminal navigation failure remains a failed open.
    private func taskChatOpenResult(for thread: ChatThread) -> ChatThread? {
        if requestOpen(thread) { return thread }
        guard pendingProjectNavigationIntent?.threadId == thread.id,
              lastProjectNavigationFailure == nil else {
            return nil
        }
        return thread
    }

    /// Open (or create) the chat linked to a card and navigate to it. For an
    /// unlinked card it starts a fresh thread with `familiarId` (the card's
    /// assignee, or a caller-supplied pick) and links it. A thread whose
    /// project-aware navigation is still hydrating is returned immediately;
    /// only an unresolved session or terminal navigation failure returns nil.
    @discardableResult
    func openChat(for card: BoardCard, familiarId: String? = nil) async -> ChatThread? {
        let requestedFamiliarID = normalizedFamiliarID(familiarId ?? card.familiarId)
        let title = "Task: \(card.title)"
        let thread: ChatThread
        if let sessionID = normalizedSessionID(card.sessionId) {
            // The card already points at a server session (e.g. started on the
            // desktop). Re-check local state AFTER the authoritative await so
            // concurrent taps reuse/repair the same thread instead of racing a
            // duplicate insertion.
            let resolution = await resolveTaskLinkedSession(sessionID: sessionID)
            switch resolution {
            case .resolved(let authoritativeRow):
                guard let materialized = taskLinkedThread(
                    titled: title,
                    for: card,
                    authoritativeRow: authoritativeRow,
                    fallbackFamiliarID: requestedFamiliarID
                ) else { return nil }
                if let preview = taskChatSessionPreview(
                    for: card,
                    authoritativeRow: authoritativeRow
                ),
                   preview.mismatchedProject {
                    showToast(
                        preview.toastText,
                        systemImage: "exclamationmark.triangle.fill",
                        style: .warning
                    )
                } else {
                    setLocalTaskThreadLink(materialized.id, for: card.id)
                }
                return taskChatOpenResult(for: materialized)
            case .confirmedMissing:
                if let toastText = resolution.toastText,
                   let systemImage = resolution.systemImage {
                    showToast(toastText, systemImage: systemImage, style: .warning)
                }
                if let recovery = taskRecoveryThread(for: card, sessionID: sessionID) {
                    return taskChatOpenResult(for: recovery)
                }
                return nil
            case .transientLoadFailure:
                if let toastText = resolution.toastText,
                   let systemImage = resolution.systemImage {
                    showToast(toastText, systemImage: systemImage, style: .warning)
                }
                return nil
            }
        }
        if let explicit = await validatedLocalTaskLinkedThread(
            for: card,
            fallbackFamiliarID: requestedFamiliarID
        ) {
            setLocalTaskThreadLink(explicit.id, for: card.id)
            return taskChatOpenResult(for: explicit)
        }

        if let existing = linkedThread(for: card) {
            var canOpenExisting = true
            if let sessionID = normalizedSessionID(card.sessionId),
               let session = await authoritativeSessionRow(for: sessionID) {
                canOpenExisting = taskLinkMatchesProject(
                    card,
                    thread: existing,
                    authoritativeRow: session
                )
                if canOpenExisting {
                    let repair = repairThreadSessionBinding(
                        existing,
                        with: session,
                        fallbackFamiliarID: requestedFamiliarID
                    )
                    if repair.changed {
                        refreshProjectContextSelectionFromCurrentData()
                    }
                }
            }
            if canOpenExisting {
                setLocalTaskThreadLink(existing.id, for: card.id)   // backfill from a sessionId match
                return taskChatOpenResult(for: existing)
            }
        }
        guard let requestedFamiliarID else { return nil }
        guard let taskProject = taskChatLaunchProject(
            for: card,
            familiarId: requestedFamiliarID
        )
        else { return nil }
        thread = ChatThread(
            title: title,
            familiarIds: [requestedFamiliarID],
            projectRoot: taskProject.root
        )
        threads.insert(thread, at: 0)
        setLocalTaskThreadLink(thread.id, for: card.id)
        persistThreads()
        return taskChatOpenResult(for: thread)
    }

    /// Link an existing task to a thread (from the chat side). Best-effort PATCH
    /// of the card's `sessionId` so the desktop board sees the link too.
    @discardableResult
    func linkTask(_ card: BoardCard, to thread: ChatThread) -> Task<Void, Never>? {
        guard projectContext(for: thread).matches(task: card, registeredProjects: projects) else {
            showToast(
                "This task belongs to another project. Switch projects or move the task first.",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return nil
        }
        cardThreadLinks[card.id] = thread.id
        persistCardLinks()
        if let sid = primarySessionId(of: thread),
           normalizedSessionID(card.sessionId) != normalizedSessionID(sid) {
            return requestTaskSession(cardId: card.id, sessionId: sid)
        }
        return nil
    }

    /// Remove a card's chat link (local map + server sessionId).
    @discardableResult
    func unlinkTask(_ card: BoardCard) -> Task<Void, Never>? {
        cardThreadLinks[card.id] = nil
        persistCardLinks()
        if normalizedSessionID(card.sessionId) != nil {
            return requestTaskSession(cardId: card.id, sessionId: nil)
        }
        return nil
    }

    /// After a thread finishes streaming it may have just acquired its server
    /// session; PATCH any locally-linked card that doesn't yet carry it.
    func reconcileCardLinks(for thread: ChatThread) async {
        guard cardThreadLinks.values.contains(thread.id),
              let sid = primarySessionId(of: thread) else { return }
        if !tasksLoaded { await loadTasks() }
        let cardIds = cardThreadLinks.filter { $0.value == thread.id }.map(\.key)
        for cardId in cardIds where (tasks.first { $0.id == cardId })?.sessionId != sid {
            await patchCardSession(cardId: cardId, sessionId: sid)
        }
    }

    private func patchCardSession(cardId: String, sessionId: String?) async {
        if let task = requestTaskSession(cardId: cardId, sessionId: sessionId) {
            await task.value
        }
    }

    /// Pull a session's history into a freshly-bound thread so opening a chat
    /// linked elsewhere isn't blank.
    private func loadHistory(into thread: ChatThread, sessionId: String) async {
        guard let client, thread.messages.isEmpty,
              let convo = try? await client.conversation(sessionId: sessionId) else { return }
        let assignee = thread.familiarIds.first ?? convo.familiarId
        thread.messages = DisplayMessage.restoredTranscript(from: convo.turns, familiarId: assignee,
            toolOutputReference: ToolOutputReference(sessionId: sessionId, connection: client.connection))
        persistThreads()
    }
}

extension Array where Element == SessionRow {
    /// Newest `updatedAt` first, parsing each timestamp once. Sorting with a
    /// parse inside the comparator cost two parses per comparison, and the
    /// familiar session picker and landing lookups re-run this on every
    /// render of a familiar switch.
    func newestFirstByUpdatedAt() -> [SessionRow] {
        map { ($0, caveParseISO($0.updatedAt) ?? .distantPast) }
            .sorted { $0.1 > $1.1 }
            .map(\.0)
    }
}
