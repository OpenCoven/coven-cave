import Foundation
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
    // MARK: - Threads

    /// Find an existing direct thread for a familiar in the requested context,
    /// or create a new project-scoped thread when launch is allowed there.
    /// Recovery-only scopes (for example Unassigned) never create new threads.
    func directThread(for familiarId: String, in context: ProjectContext?) -> ChatThread? {
        guard let context else { return nil }
        if let existing = landingDirectThread(for: familiarId, in: context) {
            return existing
        }

        switch context {
        case .project(let project):
            let allowed = projectMembership.familiarIDs(forProjectID: project.id)
            guard projectMembershipLoaded, projectContextError == nil,
                  projects.contains(where: { $0.id == project.id && $0.root == project.root }),
                  allowed.contains(familiarId) else {
                showToast(
                    "Could not verify this chat's project access. Refresh access in New chat and try again.",
                    systemImage: "folder.badge.questionmark",
                    style: .warning
                )
                return nil
            }
            let name = familiar(familiarId)?.displayName ?? familiarId
            let thread = ChatThread(
                title: name,
                familiarIds: [familiarId],
                projectRoot: project.root
            )
            threads.insert(thread, at: 0)
            persistThreads()
            return thread
        case .unassigned:
            return nil
        }
    }

    /// Open a familiar's landing direct chat inside one project context:
    /// reuse the local landing thread first, otherwise materialize the newest
    /// project-scoped server session, otherwise create a fresh local direct
    /// thread. Recovery-only scopes never materialize or create. Immediate-send
    /// paths may skip the background history import so the returned thread is
    /// safe to mutate synchronously.
    func openFamiliarLandingThread(
        for familiarId: String,
        in context: ProjectContext?,
        loadHistory shouldLoadHistory: Bool = true
    ) -> ChatThread? {
        guard let context else { return nil }
        if let existing = landingDirectThread(for: familiarId, in: context) {
            return existing
        }
        if case .project = context,
           let serverOnly = serverOnlySessions(for: familiarId, in: context).first {
            return openServerSession(
                serverOnly,
                familiarId: familiarId,
                loadHistory: shouldLoadHistory
            )
        }
        return directThread(for: familiarId, in: context)
    }

    private func globalOpenProjects(for familiarId: String) -> [ProjectInfo] {
        projectMembership.projectIDs(forFamiliarID: familiarId)
            .compactMap(project)
            .sorted(by: ProjectInfo.precedesInNameOrder)
    }

    private func reportGlobalFamiliarOpenFailure(for familiarId: String) {
        let name = familiar(familiarId)?.displayName ?? "This familiar"

        guard projectMembershipLoaded else {
            showToast(
                "Refresh Chats to load project access, then try again.",
                systemImage: "arrow.clockwise",
                style: .warning
            )
            return
        }

        let candidateProjects = globalOpenProjects(for: familiarId)
        if let activeProject {
            if let targetProject = candidateProjects.first(where: { $0.id != activeProject.id }) {
                showToast(
                    "\(name) has no chats in \(activeProject.name). Switch to \(targetProject.name) in Chats to start one.",
                    systemImage: "folder.badge.questionmark",
                    style: .warning
                )
                return
            }

            showToast(
                "\(name) isn't available in \(activeProject.name). Refresh Chats or switch projects, then try again.",
                systemImage: "person.crop.circle.badge.exclamationmark",
                style: .warning
            )
            return
        }

        if let targetProject = candidateProjects.first {
            showToast(
                "Switch to \(targetProject.name) in Chats to start a new chat with \(name).",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return
        }

        showToast(
            "Switch to a registered project to start a new chat with \(name).",
            systemImage: "folder.badge.questionmark",
            style: .warning
        )
    }

    /// Global familiar opens reuse history; fresh chats require local configuration.
    @discardableResult
    func requestOpenGlobalFamiliarLandingThread(for familiarId: String) -> Bool {
        if let existing = globalLandingDirectThread(for: familiarId) {
            return requestOpen(existing)
        }

        if let serverOnly = globalServerOnlySessions(for: familiarId).first {
            let thread = openServerSession(serverOnly, familiarId: familiarId)
            return requestOpen(thread)
        }

        showToast(
            "Open New chat to choose this familiar and its project access.",
            systemImage: "bubble.left.and.bubble.right",
            style: .warning
        )
        return false
    }

    func startFreshThreadInActiveProject(
        familiarIds: [String],
        title: String? = nil
    ) -> ChatThread? {
        startFreshThread(in: projectContext, familiarIds: familiarIds, title: title)
    }

    func startFreshThread(
        in context: ProjectContext?,
        familiarIds: [String],
        title: String? = nil
    ) -> ChatThread? {
        guard case .project(let boundProject)? = context,
              let boundProject = projects.first(where: {
                  $0.id == boundProject.id && $0.root == boundProject.root
              }) else {
            showToast(
                "Choose a registered project in New chat to start a replacement chat.",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return nil
        }
        guard projectMembershipLoaded, projectContextError == nil else {
            showToast(
                "Refresh Chats to load project access, then try again.",
                systemImage: "arrow.clockwise",
                style: .warning
            )
            return nil
        }
        guard !familiarIds.isEmpty else {
            showToast("Choose a familiar in New chat.", style: .warning)
            return nil
        }
        let invalidFamiliarIDs = familiarIds.filter {
            !projectMembership.contains($0, in: boundProject)
        }
        guard invalidFamiliarIDs.isEmpty else {
            let invalidNames = invalidFamiliarIDs.map {
                familiar($0)?.displayName ?? $0
            }
            let subject = invalidNames.count == 1
                ? invalidNames[0]
                : "Some participants"
            showToast(
                "\(subject) can’t access \(boundProject.name). Open New chat to choose a project and valid roster, then try again.",
                systemImage: "person.crop.circle.badge.exclamationmark",
                style: .warning
            )
            return nil
        }
        return startFreshThread(
            familiarIds: familiarIds,
            title: title,
            projectRoot: boundProject.root
        )
    }

    func createGroup(
        familiarIds: [String],
        title: String?,
        projectRoot: String
    ) -> ChatThread {
        let names = familiarIds.compactMap { familiar($0)?.displayName ?? $0 }
        let derived = title?.isEmpty == false ? title! : names.joined(separator: ", ")
        let thread = ChatThread(
            title: derived,
            familiarIds: familiarIds,
            projectRoot: projectRoot
        )
        threads.insert(thread, at: 0)
        persistThreads()
        return thread
    }

    /// Always create a brand-new thread (no reuse) — backs `/new`. Works for a
    /// single familiar (direct) or several (group).
    func startFreshThread(
        familiarIds: [String],
        title: String? = nil,
        projectRoot: String
    ) -> ChatThread {
        let names = familiarIds.compactMap { familiar($0)?.displayName ?? $0 }
        let date = Date.now.formatted(.dateTime.month(.abbreviated).day())
        let derived = (title?.isEmpty == false)
            ? title!
            : "Chat with \(names.joined(separator: ", ")) on \(date)"
        let thread = ChatThread(
            title: derived,
            familiarIds: familiarIds,
            projectRoot: projectRoot
        )
        threads.insert(thread, at: 0)
        persistThreads()
        return thread
    }

    func deleteThread(_ thread: ChatThread) {
        guard let index = threads.firstIndex(where: { $0.id == thread.id }) else { return }
        let removed = threads[index]
        threads.remove(at: index)
        persistThreads()
        Haptics.success()
        showToast("Chat deleted", systemImage: "trash.fill")
        fanOutThreadDelete([(index, removed)])
    }

    /// Delete several threads at once (bulk select); persists once.
    func deleteThreads(_ ids: Set<String>) {
        guard !ids.isEmpty else { return }
        // Capture positions before removing so a rejected delete can put each
        // chat back where it was rather than at the end of the list.
        let removed = threads.enumerated()
            .filter { ids.contains($0.element.id) }
            .map { ($0.offset, $0.element) }
        // Count what was actually matched, not what was selected: a stale
        // selection can name ids no longer in the list, and reporting those
        // would claim deletions that never happened.
        guard !removed.isEmpty else { return }
        let n = removed.count
        threads.removeAll { ids.contains($0.id) }
        persistThreads()
        Haptics.success()
        showToast("\(n) chat\(n == 1 ? "" : "s") deleted", systemImage: "trash.fill")
        fanOutThreadDelete(removed)
    }

    /// Sacrifice every session behind the removed threads.
    ///
    /// Deletion is already applied locally, so this restores any thread whose
    /// sessions the server refused — a delete that did not happen must not keep
    /// looking like it did. Threads that own no session (never sent) are dropped
    /// locally and need no server call. Successful earlier deletions shift the
    /// failed rows' insertion points left, preserving the surviving original
    /// order instead of blindly reusing stale absolute indexes.
    private func fanOutThreadDelete(_ removed: [(Int, ChatThread)]) {
        guard let client, !removed.isEmpty else { return }
        let targets = removed.filter { !serverSessionIds($0.1).isEmpty }
        guard !targets.isEmpty else { return }
        let targetSessionIDs = Set(targets.flatMap { serverSessionIds($0.1) })
        let suppressedSessions = Self.suppressServerSessions(
            serverSessions,
            withIDs: targetSessionIDs
        )
        self.serverSessions = suppressedSessions.remaining
        Task { [weak self] in
            var restoreIDs: Set<String> = []
            var failedSessionIDs: Set<String> = []
            var successfulSessionIDs: Set<String> = []
            var failedSessions = 0
            var totalSessions = 0
            for (_, thread) in targets {
                guard let sessionIds = self?.serverSessionIds(thread) else { continue }
                totalSessions += sessionIds.count
                var threadFailed = 0
                await withTaskGroup(of: (String, Bool).self) { group in
                    for sessionId in sessionIds {
                        group.addTask {
                            do {
                                try await client.deleteSession(sessionId: sessionId)
                                return (sessionId, true)
                            } catch {
                                return (sessionId, false)
                            }
                        }
                    }
                    for await (sessionId, ok) in group {
                        if ok {
                            successfulSessionIDs.insert(sessionId)
                        } else {
                            threadFailed += 1
                            failedSessionIDs.insert(sessionId)
                        }
                    }
                }
                if threadFailed > 0 {
                    failedSessions += threadFailed
                    restoreIDs.insert(thread.id)
                }
            }
            guard let self else { return }
            self.serverSessions.removeAll { successfulSessionIDs.contains($0.id) }
            for row in suppressedSessions.suppressed.filter({ failedSessionIDs.contains($0.id) })
            where !self.serverSessions.contains(where: { $0.id == row.id }) {
                self.serverSessions.append(row)
            }
            guard !restoreIDs.isEmpty else { return }
            self.threads = Self.restoringDeletedThreads(
                current: self.threads,
                removed: removed,
                restoring: restoreIDs
            )
            self.persistThreads()
            // The transport retried each DELETE idempotently before giving up,
            // so a restored thread means the delete really did not land: offer
            // a Retry that re-runs the whole deletion (cave-ioswipe.1) instead
            // of leaving the restore as the only word.
            self.reportDeletePartial(
                restoredThreads: restoreIDs.count,
                failedSessions: failedSessions,
                totalSessions: totalSessions,
                retry: { [weak self] in self?.deleteThreads(restoreIDs) }
            )
        }
    }

    static func suppressServerSessions(
        _ sessions: [SessionRow],
        withIDs ids: Set<String>
    ) -> (remaining: [SessionRow], suppressed: [SessionRow]) {
        (
            sessions.filter { !ids.contains($0.id) },
            sessions.filter { ids.contains($0.id) }
        )
    }

    static func restoringDeletedThreads(
        current: [ChatThread],
        removed: [(index: Int, thread: ChatThread)],
        restoring restoreIDs: Set<String>
    ) -> [ChatThread] {
        var restored = current
        let successfulIndexes = removed
            .filter { !restoreIDs.contains($0.thread.id) }
            .map(\.index)

        for item in removed.filter({ restoreIDs.contains($0.thread.id) }).sorted(by: { $0.index < $1.index }) {
            guard !restored.contains(where: { $0.id == item.thread.id }) else { continue }
            let successfulBefore = successfulIndexes.count { $0 < item.index }
            let shiftedIndex = item.index - successfulBefore
            restored.insert(item.thread, at: min(max(shiftedIndex, 0), restored.count))
        }
        return restored
    }

    // MARK: - Server-only conversation rows (#5429)
    //
    // A server row is a conversation the desktop owns that this device has no
    // local thread for. Local threads carry archive/pin/delete through
    // `setThreadArchived`, `setThreadPinned` and `deleteThread`, which fan out
    // over the sessions a thread owns. A server row owns exactly one session
    // and has no thread to fan out from, so it gets its own path with the same
    // optimistic-write, roll-back-on-refusal, offer-a-Retry contract.

    /// Archive or unarchive a server-only conversation.
    func setServerSessionArchived(_ session: SessionRow, _ archived: Bool) {
        let stamp = archived ? Self.serverSessionArchiveStamp() : nil
        mutateServerSession(session, verb: archived ? "archive" : "unarchive") { row in
            var next = row
            next.archivedAt = stamp
            return next
        } call: { client, sessionId in
            try await client.setSessionFlags(sessionId: sessionId, archived: archived, pinned: nil)
        } retry: { [weak self] in
            self?.setServerSessionArchived(session, archived)
        }
    }

    /// Pin or unpin a server-only conversation.
    func setServerSessionPinned(_ session: SessionRow, _ pinned: Bool) {
        mutateServerSession(session, verb: pinned ? "pin" : "unpin") { row in
            var next = row
            next.pinned = pinned
            return next
        } call: { client, sessionId in
            try await client.setSessionFlags(sessionId: sessionId, archived: nil, pinned: pinned)
        } retry: { [weak self] in
            self?.setServerSessionPinned(session, pinned)
        }
    }

    /// Delete a server-only conversation, sacrificing its session.
    ///
    /// Applied locally first, like `deleteThread`. A refusal puts the row back
    /// rather than leaving a delete that did not happen looking like it did.
    func deleteServerSession(_ session: SessionRow) {
        guard let client = serverSessionMutatingClient else { return }
        let id = session.id
        let removal = Self.removingServerSession(
            active: serverSessions,
            archived: archivedServerSessions,
            id: id
        )
        guard let removed = removal.removed else { return }
        serverSessions = removal.active
        archivedServerSessions = removal.archived
        Haptics.success()
        showToast("Chat deleted", systemImage: "trash.fill")
        serverSessionWrites[id]?.task.cancel()
        // Bound this write to the endpoint that issued it. `disconnect()` and a
        // new configuration both bump this counter before resetting host state,
        // so a mismatch means the row and the list this result refers to are
        // gone (#5430).
        let writeGeneration = connectionConfigurationGeneration
        let writeToken = nextServerSessionWriteToken &+ 1
        nextServerSessionWriteToken = writeToken
        let task = Task { @MainActor [weak self] in
            do {
                try await client.deleteSession(sessionId: id)
                guard let self, !Task.isCancelled,
                      self.serverSessionWriteIsCurrent(id: id, token: writeToken),
                      self.connectionConfigurationGeneration == writeGeneration else { return }
                // A refresh can have landed while the DELETE was in flight and
                // put the row back. The delete did land, so drop it again.
                self.serverSessions.removeAll { $0.id == id }
                self.archivedServerSessions.removeAll { $0.id == id }
            } catch {
                guard let self, !Task.isCancelled,
                      self.serverSessionWriteIsCurrent(id: id, token: writeToken),
                      self.connectionConfigurationGeneration == writeGeneration else { return }
                let restored = Self.placingServerSession(
                    active: self.serverSessions,
                    archived: self.archivedServerSessions,
                    removed
                )
                self.serverSessions = restored.active
                self.archivedServerSessions = restored.archived
                // The transport already retried idempotently, so this failure
                // is real: offer a Retry rather than leaving the restore as the
                // only word (same contract as cave-ioswipe.1).
                self.reportServerSessionFailure(verb: "delete") { [weak self] in
                    self?.deleteServerSession(removed)
                }
            }
            self?.finishServerSessionWrite(id: id, token: writeToken, generation: writeGeneration)
        }
        serverSessionWrites[id] = ServerSessionWrite(token: writeToken, task: task)
    }

    /// Shared optimistic tail for a server-row flag change.
    private func mutateServerSession(
        _ session: SessionRow,
        verb: String,
        transform: (SessionRow) -> SessionRow,
        call: @escaping @Sendable (any ServerSessionMutatingClient, String) async throws -> Void,
        retry: (@MainActor () -> Void)? = nil
    ) {
        guard let client = serverSessionMutatingClient else { return }
        let id = session.id
        // Read the cached row rather than trusting the one the view handed
        // over: a list rendered before the last refresh can carry stale flags,
        // and rolling back to those would undo someone else's change.
        guard let previous = serverSessions.first(where: { $0.id == id })
            ?? archivedServerSessions.first(where: { $0.id == id })
        else { return }
        let next = transform(previous)
        guard next != previous else { return }
        let applied = Self.placingServerSession(
            active: serverSessions,
            archived: archivedServerSessions,
            next
        )
        serverSessions = applied.active
        archivedServerSessions = applied.archived
        serverSessionWrites[id]?.task.cancel()
        // Same endpoint fence as deleteServerSession: host A refusing a flag
        // says nothing about host B's list, and rolling back into it would
        // resurrect an unrelated row behind an unrelated toast (#5430).
        let writeGeneration = connectionConfigurationGeneration
        let writeToken = nextServerSessionWriteToken &+ 1
        nextServerSessionWriteToken = writeToken
        let task = Task { @MainActor [weak self] in
            do {
                try await call(client, id)
            } catch {
                guard let self, !Task.isCancelled,
                      self.serverSessionWriteIsCurrent(id: id, token: writeToken),
                      self.connectionConfigurationGeneration == writeGeneration else { return }
                // Rolling back is the same move as applying: put the row the
                // server never accepted back where it came from.
                let rolledBack = Self.placingServerSession(
                    active: self.serverSessions,
                    archived: self.archivedServerSessions,
                    previous
                )
                self.serverSessions = rolledBack.active
                self.archivedServerSessions = rolledBack.archived
                self.reportServerSessionFailure(verb: verb, retry: retry)
            }
            self?.finishServerSessionWrite(id: id, token: writeToken, generation: writeGeneration)
        }
        serverSessionWrites[id] = ServerSessionWrite(token: writeToken, task: task)
    }

    private func reportServerSessionFailure(
        verb: String,
        retry: (@MainActor () -> Void)? = nil
    ) {
        showToast(
            "Couldn’t \(verb) that chat — it was restored",
            systemImage: "exclamationmark.triangle.fill",
            style: .error,
            actionTitle: retry == nil ? nil : "Retry",
            action: retry
        )
        Haptics.error()
    }

    /// Optimistic `archived_at` for a row the server has not answered for yet.
    /// Only its presence is read, but keep it a real instant so a value that
    /// does reach a parser is not garbage.
    @MainActor private static let serverSessionArchiveFormatter = ISO8601DateFormatter()

    @MainActor static func serverSessionArchiveStamp(_ now: Date = Date()) -> String {
        serverSessionArchiveFormatter.string(from: now)
    }

    func applyServerSessionFlags(from row: SessionRow, to thread: ChatThread) -> Bool {
        let archived = row.archivedAt != nil
        let pinned = row.pinned == true
        var changed = false
        if thread.archived != archived {
            thread.archived = archived
            changed = true
        }
        if thread.pinned != pinned {
            thread.pinned = pinned
            changed = true
        }
        return changed
    }

    private func serverSessionWriteIsCurrent(id: String, token: UInt64) -> Bool {
        serverSessionWrites[id]?.token == token
    }

    private func finishServerSessionWrite(id: String, token: UInt64, generation: UInt64) {
        guard connectionConfigurationGeneration == generation,
              serverSessionWriteIsCurrent(id: id, token: token) else { return }
        serverSessionWrites[id] = nil
    }

    /// Put a server row in whichever list its `archivedAt` says it belongs to,
    /// replacing any existing copy.
    ///
    /// The optimistic apply, the rollback after a refusal, and the restore
    /// after a refused delete are all this same move, so they share one
    /// implementation instead of three that can drift apart.
    static func placingServerSession(
        active: [SessionRow],
        archived: [SessionRow],
        _ row: SessionRow
    ) -> (active: [SessionRow], archived: [SessionRow]) {
        var nextActive = active.filter { $0.id != row.id }
        var nextArchived = archived.filter { $0.id != row.id }
        if row.archivedAt == nil {
            nextActive.append(row)
        } else {
            nextArchived.append(row)
        }
        return (nextActive, nextArchived)
    }

    /// Drop a server row from whichever list holds it, returning it so a
    /// refused delete can put it back.
    static func removingServerSession(
        active: [SessionRow],
        archived: [SessionRow],
        id: String
    ) -> (active: [SessionRow], archived: [SessionRow], removed: SessionRow?) {
        let removed = active.first { $0.id == id } ?? archived.first { $0.id == id }
        return (
            active.filter { $0.id != id },
            archived.filter { $0.id != id },
            removed
        )
    }

    /// Split a fetched session list into the active/archived pair.
    ///
    /// Local intent wins while a mutation is in flight, exactly as the thread
    /// fold does: a fetch that predates the write must not restore the value
    /// the user just changed. A row that is in flight and no longer held
    /// locally is an optimistic delete, so it is dropped rather than revived.
    static func partitioningLoadedSessions(
        _ sessions: [SessionRow],
        active: [SessionRow],
        archived: [SessionRow],
        inFlight: Set<String>
    ) -> (active: [SessionRow], archived: [SessionRow]) {
        var localByID: [String: SessionRow] = [:]
        for row in active { localByID[row.id] = row }
        for row in archived { localByID[row.id] = row }
        var nextActive: [SessionRow] = []
        var nextArchived: [SessionRow] = []
        for fetched in sessions {
            var row = fetched
            if inFlight.contains(fetched.id) {
                guard let local = localByID[fetched.id] else { continue }
                row = local
            }
            if row.archivedAt == nil {
                nextActive.append(row)
            } else {
                nextArchived.append(row)
            }
        }
        return (nextActive, nextArchived)
    }

    /// Rename a thread (local title only); no-ops on a blank or unchanged name.
    func renameThread(_ thread: ChatThread, to title: String) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != thread.title,
              let target = threads.first(where: { $0.id == thread.id }) else { return }
        target.title = trimmed
        persistThreads()
    }

    /// Archive or restore a thread; archived threads are hidden from the default
    /// lists but kept on disk.
    func setThreadArchived(_ thread: ChatThread, _ archived: Bool) {
        guard let target = threads.first(where: { $0.id == thread.id }),
              target.archived != archived else { return }
        target.archived = archived
        persistThreads()
        fanOutThreadFlag(target, verb: archived ? "archive" : "unarchive") { client, sessionId in
            try await client.setSessionFlags(sessionId: sessionId, archived: archived)
        } rollback: { $0.archived = !archived }
        retry: { [weak self] in self?.setThreadArchived(thread, archived) }
    }

    /// Pin or unpin a thread; pinned threads sort to the top of their list.
    func setThreadPinned(_ thread: ChatThread, _ pinned: Bool) {
        guard let target = threads.first(where: { $0.id == thread.id }),
              target.pinned != pinned else { return }
        target.pinned = pinned
        persistThreads()
        fanOutThreadFlag(target, verb: pinned ? "pin" : "unpin") { client, sessionId in
            try await client.setSessionFlags(sessionId: sessionId, pinned: pinned)
        } rollback: { $0.pinned = !pinned }
        retry: { [weak self] in self?.setThreadPinned(thread, pinned) }
    }

    /// Session ids a thread owns on the server. A thread that has never been
    /// sent owns none — there is nothing to persist remotely and its flags stay
    /// device-local until the first send creates a session.
    func serverSessionIds(_ thread: ChatThread) -> [String] {
        thread.sessionIds.values.filter { !$0.isEmpty }
    }


    /// Push a thread-level flag to every session the thread owns.
    ///
    /// The caller has already applied the change locally, so this is the
    /// optimistic tail: on failure it rolls the flag back and says so, rather
    /// than leaving the list showing a state the server never accepted. A
    /// thread owns at most one session per familiar, so the fan-out is small
    /// and runs unbounded — unlike the reminder fan-out, which is over an
    /// arbitrary selection and is width-limited.
    private func fanOutThreadFlag(
        _ thread: ChatThread,
        verb: String,
        _ call: @escaping @Sendable (CaveClient, String) async throws -> Void,
        rollback: @escaping (ChatThread) -> Void,
        retry: (@MainActor () -> Void)? = nil,
    ) {
        guard let client else { return }
        let ids = serverSessionIds(thread)
        guard !ids.isEmpty else { return }
        let threadId = thread.id
        threadFlagWrites[threadId]?.cancel()
        threadFlagWrites[threadId] = Task { [weak self] in
            var failed = 0
            await withTaskGroup(of: Bool.self) { group in
                for sessionId in ids {
                    group.addTask {
                        do { try await call(client, sessionId); return true } catch { return false }
                    }
                }
                for await ok in group where !ok { failed += 1 }
            }
            guard let self, !Task.isCancelled else { return }
            if failed > 0 {
                rollback(thread)
                self.persistThreads()
                // The transport already retried transient blips inside
                // CaveClient, so a failure here is real: surface a Retry that
                // re-applies the same flag (cave-ioswipe.1) rather than leaving
                // the rollback as the only word.
                self.reportPartial(failed, of: ids.count, verb: verb, retry: retry)
            }
            self.threadFlagWrites[threadId] = nil
        }
    }

    /// Mute or unmute a thread's notifications (persisted; honoured by the
    /// turn-completion notification path).
    func setThreadMuted(_ thread: ChatThread, _ muted: Bool) {
        guard let target = threads.first(where: { $0.id == thread.id }),
              target.muted != muted else { return }
        target.muted = muted
        persistThreads()
    }

    /// Turn a connector on or off for one chat (#5845) and persist the
    /// choice. Only the chat's own record changes: the desktop keeps every
    /// credential, and turns already written keep the connectors they had.
    func setThreadConnector(_ thread: ChatThread, _ connectorId: String, enabled: Bool) {
        guard let target = threads.first(where: { $0.id == thread.id }),
              target.connectorIds.contains(connectorId) != enabled else { return }
        target.setConnector(connectorId, enabled: enabled)
        persistThreads()
    }

    /// Render a thread's conversation to Markdown for the share/export action.
    /// Skips empty/streaming-placeholder turns; attributes each to "You", the
    /// familiar's display name, or "System".
    func exportMarkdown(_ thread: ChatThread) -> String {
        var lines: [String] = ["# \(thread.title)", ""]
        let names = thread.familiarIds.map { familiar($0)?.displayName ?? $0 }
        if !names.isEmpty {
            lines.append("_Chat with \(names.joined(separator: ", "))_")
            lines.append("")
        }
        for message in thread.messages {
            let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            let who: String
            switch message.role {
            case .user: who = "You"
            case .assistant: who = message.familiarId.flatMap { familiar($0)?.displayName } ?? "Assistant"
            case .system: who = "System"
            }
            lines.append("**\(who)**")
            lines.append("")
            lines.append(text)
            lines.append("")
        }
        return lines.joined(separator: "\n")
    }

    /// Build a new thread from a Markdown transcript (inverse of
    /// `exportMarkdown`). "You"/"System" map to user/system turns; other authors
    /// become assistant turns, resolved to a familiar by display name when
    /// possible. Inserts at the top and persists.
    @discardableResult
    func importMarkdown(
        _ text: String,
        fallbackTitle: String = "Imported chat",
        familiarIds preferredFamiliarIds: [String] = [],
        projectRoot: String
    ) -> ChatThread {
        let parsed = parseThreadMarkdown(text)
        func resolve(_ name: String) -> String? {
            familiars.first { $0.displayName.caseInsensitiveCompare(name) == .orderedSame }?.id
        }
        var discoveredFamiliarIds: [String] = []
        var messages: [DisplayMessage] = []
        for turn in parsed.turns {
            switch turn.who.lowercased() {
            case "you":
                messages.append(DisplayMessage(role: .user, familiarId: nil, text: turn.text))
            case "system":
                messages.append(DisplayMessage(role: .system, familiarId: nil, text: turn.text))
            default:
                let fid = resolve(turn.who)
                if let fid { discoveredFamiliarIds.append(fid) }
                messages.append(DisplayMessage(role: .assistant, familiarId: fid, text: turn.text))
            }
        }
        for name in parsed.participants {
            if let fid = resolve(name) { discoveredFamiliarIds.append(fid) }
        }
        let familiarIds = ChatProjectSelection.importedFamiliarIDs(
            preferred: preferredFamiliarIds,
            discovered: discoveredFamiliarIds
        )
        let title = parsed.title.isEmpty ? fallbackTitle : parsed.title
        let thread = ChatThread(
            title: title,
            familiarIds: familiarIds,
            projectRoot: projectRoot,
            messages: messages
        )
        threads.insert(thread, at: 0)
        persistThreads()
        return thread
    }

    /// Copy a thread into a new, independent local thread — fresh message ids,
    /// no server session (so sending in the copy starts clean), and reset
    /// pin/archive/mute. Inserts at the top and persists.
    @discardableResult
    func duplicateThread(_ thread: ChatThread) -> ChatThread {
        let copiedMessages = thread.messages.map { message in
            DisplayMessage.duplicate(of: message)
        }
        let copy = ChatThread(title: "\(thread.title) (copy)",
                              familiarIds: thread.familiarIds,
                              projectRoot: thread.projectRoot,
                              messages: copiedMessages)
        threads.insert(copy, at: 0)
        persistThreads()
        return copy
    }

    /// Bundle every thread's Markdown into a single `.zip` and return its URL.
    /// Filenames come from titles (de-duplicated); zipping uses NSFileCoordinator's
    /// `.forUploading`, so there's no third-party dependency.
    func exportAllThreadsZip() throws -> URL { try exportThreadsZip(threads) }

    /// Bundle the given threads' Markdown into a single `.zip` and return its URL.
    func exportThreadsZip(_ threads: [ChatThread]) throws -> URL {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory
            .appendingPathComponent("CovenCave Chats-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }

        let invalid = CharacterSet(charactersIn: "/\\:?%*|\"<>")
        var used = Set<String>()
        for thread in threads {
            let trimmed = thread.title.trimmingCharacters(in: .whitespacesAndNewlines)
            var base = ""
            for scalar in (trimmed.isEmpty ? "chat" : trimmed).unicodeScalars {
                base.append(invalid.contains(scalar) ? "-" : Character(scalar))
            }
            var name = base
            var n = 2
            while used.contains(name.lowercased()) { name = "\(base) \(n)"; n += 1 }
            used.insert(name.lowercased())
            try exportMarkdown(thread)
                .write(to: staging.appendingPathComponent("\(name).md"), atomically: true, encoding: .utf8)
        }

        var zipURL: URL?
        var coordError: NSError?
        NSFileCoordinator().coordinate(readingItemAt: staging, options: .forUploading, error: &coordError) { tmp in
            let dest = fm.temporaryDirectory.appendingPathComponent("CovenCave Chats.zip")
            try? fm.removeItem(at: dest)
            if (try? fm.copyItem(at: tmp, to: dest)) != nil { zipURL = dest }
        }
        if let coordError { throw coordError }
        guard let zipURL else { throw CocoaError(.fileWriteUnknown) }
        return zipURL
    }

    func touch(_ thread: ChatThread) {
        // Move the most recently active thread to the top, then persist.
        if let idx = threads.firstIndex(where: { $0.id == thread.id }), idx != 0 {
            threads.remove(at: idx)
            threads.insert(thread, at: 0)
        }
        persistThreads()
    }

}
