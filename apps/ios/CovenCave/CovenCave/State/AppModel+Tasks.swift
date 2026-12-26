import Foundation
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
    // MARK: - Enhance tasks (#5652)

    /// Have every open task's assigned familiar review it, then update or
    /// close it — the same sweep as the web app's Enhance action. Progress is
    /// published on `enhanceTasksTally`; the run ends with a toast that
    /// accounts for every task, and the task list reloads.
    func enhanceAllTasks() {
        guard enhanceTasksRun == nil, let client else { return }
        enhanceTasksTally = EnhanceTasksTally()
        enhanceTasksRun = Task { @MainActor [weak self] in
            var tally = EnhanceTasksTally()
            var failure: Error?
            do {
                for try await event in client.enhanceTasks() {
                    tally.apply(event)
                    self?.enhanceTasksTally = tally
                }
            } catch {
                failure = error
            }
            guard let self else { return }
            enhanceTasksRun = nil
            enhanceTasksTally = nil
            if tally.total > 0 || tally.completed { await loadTasks() }
            if let failure, !tally.completed {
                if failure is CancellationError { return }
                showToast(
                    tally.total > 0
                        ? "Enhance stopped early. \(tally.summary)"
                        : "Enhance tasks failed — check the connection and try again.",
                    systemImage: "exclamationmark.triangle.fill",
                    style: .error,
                    actionTitle: "Retry",
                    action: { [weak self] in self?.enhanceAllTasks() }
                )
                Haptics.error()
                return
            }
            showToast(tally.summary, systemImage: "sparkles")
            Haptics.success()
        }
    }


    // MARK: - Task actions

    enum TaskMutationField: Hashable, Sendable {
        case status
        case priority
        case steps
        case notes
        case title
        case dates
        case projectId
        case sessionId
    }

    @MainActor
    final class TaskMutationCoordinator {
        private struct LaneKey: Hashable {
            let cardId: String
            let field: TaskMutationField
        }

        private struct LaneState {
            var sequence = 0
            var task: Task<Void, Never>?
        }

        private var lanes: [LaneKey: LaneState] = [:]

        @discardableResult
        func schedule(
            cardId: String,
            field: TaskMutationField,
            operation: @escaping @Sendable @MainActor () async -> Void
        ) -> Task<Void, Never> {
            let key = LaneKey(cardId: cardId, field: field)
            var lane = lanes[key] ?? LaneState()
            let previousTask = lane.task
            previousTask?.cancel()
            lane.sequence &+= 1
            let sequence = lane.sequence
            let task = Task { [weak self] in
                _ = await previousTask?.result
                guard !Task.isCancelled else {
                    await MainActor.run { self?.finish(key: key, sequence: sequence) }
                    return
                }
                await operation()
                await MainActor.run { self?.finish(key: key, sequence: sequence) }
            }
            lane.task = task
            lanes[key] = lane
            return task
        }

        private func finish(key: LaneKey, sequence: Int) {
            guard let lane = lanes[key], lane.sequence == sequence else { return }
            lanes.removeValue(forKey: key)
        }
    }

    private struct TaskMutationToken {
        let cardId: String
        let generation: Int
        let previous: BoardCard
        let field: TaskMutationField
    }

    @discardableResult
    private func scheduleTaskMutationRequest(
        _ token: TaskMutationToken,
        operation: @escaping @Sendable @MainActor () async -> Void
    ) -> Task<Void, Never> {
        taskMutationCoordinator.schedule(
            cardId: token.cardId,
            field: token.field,
            operation: operation
        )
    }

    /// Entry point for every status mutation. Views must call this rather than
    /// wrapping `setTaskStatus` in their own `Task { }`: a detached task cannot
    /// be cancelled, so a rapid done/reopen swipe sequence would leave two
    /// writes racing and let the *older* server response land last, snapping the
    /// row back to a status the user already moved off of.
    @discardableResult
    func requestTaskStatus(_ card: BoardCard, _ status: CardStatus) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient,
              status != card.status,
              let mutation = beginTaskMutation(id: card.id, field: .status) else { return nil }
        applyTask(id: card.id) { $0.statusRaw = status.rawValue }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskStatusMutation(
                using: client,
                cardId: card.id,
                status: status,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskPriority(_ card: BoardCard, _ priority: CardPriority) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient,
              priority != card.priority,
              let mutation = beginTaskMutation(id: card.id, field: .priority) else { return nil }
        applyTask(id: card.id) { $0.priorityRaw = priority.rawValue }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskPriorityMutation(
                using: client,
                cardId: card.id,
                priority: priority,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestToggleTaskStep(_ card: BoardCard, stepId: String) -> Task<Void, Never>? {
        guard var steps = card.steps,
              let idx = steps.firstIndex(where: { $0.id == stepId }) else { return nil }
        steps[idx].done.toggle()
        return requestTaskSteps(card, steps)
    }

    @discardableResult
    func requestAddTaskStep(_ card: BoardCard, text: String) -> Task<Void, Never>? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        var steps = card.steps ?? []
        steps.append(CardStep(id: UUID().uuidString, text: trimmed, done: false, doneAt: nil))
        return requestTaskSteps(card, steps)
    }

    @discardableResult
    func requestDeleteTaskStep(_ card: BoardCard, stepId: String) -> Task<Void, Never>? {
        guard var steps = card.steps else { return nil }
        steps.removeAll { $0.id == stepId }
        return requestTaskSteps(card, steps)
    }

    @discardableResult
    func requestMoveTaskStep(_ card: BoardCard, stepId: String, by delta: Int) -> Task<Void, Never>? {
        guard var steps = card.steps,
              let index = steps.firstIndex(where: { $0.id == stepId }) else { return nil }
        let destination = index + delta
        guard destination >= 0, destination < steps.count else { return nil }
        steps.swapAt(index, destination)
        return requestTaskSteps(card, steps)
    }

    @discardableResult
    private func requestTaskSteps(_ card: BoardCard, _ steps: [CardStep]) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient,
              let mutation = beginTaskMutation(id: card.id, field: .steps) else { return nil }
        applyTask(id: card.id) { $0.steps = steps }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskStepsMutation(
                using: client,
                cardId: card.id,
                steps: steps,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskNotes(_ card: BoardCard, _ notes: String) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient else { return nil }
        let trimmed = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed != (card.notes ?? ""),
              let mutation = beginTaskMutation(id: card.id, field: .notes) else { return nil }
        applyTask(id: card.id) { $0.notes = trimmed }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskNotesMutation(
                using: client,
                cardId: card.id,
                notes: trimmed,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskTitle(_ card: BoardCard, _ title: String) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient else { return nil }
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed != card.title,
              let mutation = beginTaskMutation(id: card.id, field: .title) else { return nil }
        applyTask(id: card.id) { $0.title = trimmed }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskTitleMutation(
                using: client,
                cardId: card.id,
                title: trimmed,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskDates(
        _ card: BoardCard,
        start: String?,
        end: String?
    ) -> Task<Void, Never>? {
        guard let client = taskFieldsUpdatingClient,
              start != card.startDate || end != card.endDate,
              let mutation = beginTaskMutation(id: card.id, field: .dates) else { return nil }
        applyTask(id: card.id) {
            $0.startDate = start
            $0.endDate = end
        }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskDatesMutation(
                using: client,
                cardId: card.id,
                start: start,
                end: end,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskProjectMove(
        _ card: BoardCard,
        project: ProjectInfo
    ) -> Task<Void, Never>? {
        guard let client = taskProjectUpdatingClient else { return nil }
        let projectId = project.id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !projectId.isEmpty else { return nil }
        let currentProjectId = card.projectId?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard currentProjectId != projectId,
              let mutation = beginTaskMutation(id: card.id, field: .projectId) else { return nil }
        applyTask(id: card.id) { $0.projectId = projectId }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskProjectMutation(
                using: client,
                cardId: card.id,
                projectId: projectId,
                projectName: project.name,
                mutation: mutation
            )
        }
    }

    @discardableResult
    func requestTaskSession(cardId: String, sessionId: String?) -> Task<Void, Never>? {
        guard let client = taskSessionUpdatingClient,
              let card = tasks.first(where: { $0.id == cardId }) else { return nil }
        let normalizedSessionId = normalizedSessionID(sessionId)
        guard normalizedSessionID(card.sessionId) != normalizedSessionId,
              let mutation = beginTaskMutation(id: cardId, field: .sessionId) else { return nil }
        applyTask(id: cardId) { $0.sessionId = normalizedSessionId }
        return scheduleTaskMutationRequest(mutation) { [weak self] in
            await self?.performTaskSessionMutation(
                using: client,
                cardId: cardId,
                sessionId: normalizedSessionId,
                mutation: mutation
            )
        }
    }

    private func beginTaskMutation(
        id: String,
        field: TaskMutationField
    ) -> TaskMutationToken? {
        guard let previous = tasks.first(where: { $0.id == id }) else { return nil }
        nextTaskMutationGeneration &+= 1
        let generation = nextTaskMutationGeneration
        var generations = taskFieldGenerations[id] ?? [:]
        generations[field] = generation
        taskFieldGenerations[id] = generations
        return TaskMutationToken(
            cardId: id,
            generation: generation,
            previous: previous,
            field: field
        )
    }

    private func taskMutationIsCurrent(_ token: TaskMutationToken) -> Bool {
        taskFieldGenerations[token.cardId]?[token.field] == token.generation
    }

    private func finishTaskMutation(_ token: TaskMutationToken) {
        guard taskMutationIsCurrent(token) else { return }
        taskFieldGenerations[token.cardId]?[token.field] = nil
        if taskFieldGenerations[token.cardId]?.isEmpty == true {
            taskFieldGenerations[token.cardId] = nil
        }
    }

    private func applyTaskServerUpdate(
        _ updated: BoardCard,
        for token: TaskMutationToken
    ) -> Bool {
        var applied = false
        applyTask(id: token.cardId) { card in
            guard taskMutationIsCurrent(token) else { return }
            switch token.field {
            case .status:
                card.statusRaw = updated.statusRaw
                applied = true
            case .priority:
                card.priorityRaw = updated.priorityRaw
                applied = true
            case .steps:
                card.steps = updated.steps
                applied = true
            case .notes:
                card.notes = updated.notes
                applied = true
            case .title:
                card.title = updated.title
                applied = true
            case .dates:
                card.startDate = updated.startDate
                card.endDate = updated.endDate
                applied = true
            case .projectId:
                card.projectId = updated.projectId
                applied = true
            case .sessionId:
                card.sessionId = updated.sessionId
                applied = true
            }
            if applied {
                card.updatedAt = mergedTaskUpdatedAt(
                    current: card.updatedAt,
                    incoming: updated.updatedAt
                )
            }
        }
        return applied
    }

    private func revertTaskMutation(_ token: TaskMutationToken) -> Bool {
        var reverted = false
        applyTask(id: token.cardId) { card in
            guard taskMutationIsCurrent(token) else { return }
            switch token.field {
            case .status:
                card.statusRaw = token.previous.statusRaw
                reverted = true
            case .priority:
                card.priorityRaw = token.previous.priorityRaw
                reverted = true
            case .steps:
                card.steps = token.previous.steps
                reverted = true
            case .notes:
                card.notes = token.previous.notes
                reverted = true
            case .title:
                card.title = token.previous.title
                reverted = true
            case .dates:
                card.startDate = token.previous.startDate
                card.endDate = token.previous.endDate
                reverted = true
            case .projectId:
                card.projectId = token.previous.projectId
                reverted = true
            case .sessionId:
                card.sessionId = token.previous.sessionId
                reverted = true
            }
        }
        return reverted
    }

    private func mergedTaskUpdatedAt(current: String?, incoming: String?) -> String? {
        guard let incoming = incoming?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !incoming.isEmpty else {
            return current
        }
        guard let current = current?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !current.isEmpty else {
            return incoming
        }
        let currentDate = caveParseISO(current)
        let incomingDate = caveParseISO(incoming)
        switch (currentDate, incomingDate) {
        case let (.some(currentDate), .some(incomingDate)):
            return incomingDate >= currentDate ? incoming : current
        case (nil, .some):
            return incoming
        case (.some, nil):
            return current
        case (nil, nil):
            return incoming
        }
    }

    func activeTaskMutationsOverlaying(_ loadedTasks: [BoardCard]) -> [BoardCard] {
        guard !taskFieldGenerations.isEmpty else { return loadedTasks }

        let currentTasksByID = Dictionary(
            uniqueKeysWithValues: tasks.map { ($0.id, $0) }
        )
        var overlaidTasks = loadedTasks
        var loadedTaskIDs = Set<String>()

        for index in overlaidTasks.indices {
            let cardID = overlaidTasks[index].id
            loadedTaskIDs.insert(cardID)
            guard let activeFields = taskFieldGenerations[cardID]?.keys,
                  !activeFields.isEmpty,
                  let current = currentTasksByID[cardID] else { continue }

            for field in activeFields {
                switch field {
                case .status:
                    overlaidTasks[index].statusRaw = current.statusRaw
                case .priority:
                    overlaidTasks[index].priorityRaw = current.priorityRaw
                case .steps:
                    overlaidTasks[index].steps = current.steps
                case .notes:
                    overlaidTasks[index].notes = current.notes
                case .title:
                    overlaidTasks[index].title = current.title
                case .dates:
                    overlaidTasks[index].startDate = current.startDate
                    overlaidTasks[index].endDate = current.endDate
                case .projectId:
                    overlaidTasks[index].projectId = current.projectId
                case .sessionId:
                    overlaidTasks[index].sessionId = current.sessionId
                }
            }

            overlaidTasks[index].updatedAt = mergedTaskUpdatedAt(
                current: overlaidTasks[index].updatedAt,
                incoming: current.updatedAt
            )
        }

        let preservedMutatingCards = tasks.filter { card in
            !loadedTaskIDs.contains(card.id)
                && !(taskFieldGenerations[card.id]?.isEmpty ?? true)
        }
        return overlaidTasks + preservedMutatingCards
    }

    func setTaskStatus(_ card: BoardCard, _ status: CardStatus) async {
        if let task = requestTaskStatus(card, status) {
            await task.value
        }
    }

    private func performTaskStatusMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        status: CardStatus,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTask(
                cardId: cardId,
                status: status,
                priority: nil,
                steps: nil,
                notes: nil
            )
            // A newer write for this card already applied its own optimistic
            // state; landing this stale response would undo it.
            guard !Task.isCancelled else { return }
            guard applyTaskServerUpdate(updated, for: mutation) else { return }
            Haptics.tap()
            await LiveActivityManager.shared.reconcile(tasks)
            publishWidgetSnapshot()
        } catch {
            // Cancellation surfaces here as a thrown CancellationError. Reverting
            // on it would clobber the newer intent that did the cancelling.
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
            // A single transient blip never reaches this catch: CaveClient
            // retried it idempotently first. Once we ARE here the write really
            // did not land, so offer a Retry that re-runs the same status write
            // (cave-ioswipe.1) instead of only reverting.
            reportRevert("update the task") { [weak self] in
                guard let card = self?.tasks.first(where: { $0.id == cardId }) else { return }
                _ = self?.requestTaskStatus(card, status)
            }
        }
    }

    /// Optimistically set a task's priority; reconcile/revert like status.
    func setTaskPriority(_ card: BoardCard, _ priority: CardPriority) async {
        if let task = requestTaskPriority(card, priority) {
            await task.value
        }
    }

    private func performTaskPriorityMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        priority: CardPriority,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTask(
                cardId: cardId,
                status: nil,
                priority: priority,
                steps: nil,
                notes: nil
            )
            guard !Task.isCancelled else { return }
            guard applyTaskServerUpdate(updated, for: mutation) else { return }
            Haptics.tap()
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
            reportRevert("update the task")
        }
    }

    /// Toggle a checklist step's done flag, persisting the whole step list.
    func toggleStep(_ card: BoardCard, stepId: String) async {
        if let task = requestToggleTaskStep(card, stepId: stepId) {
            await task.value
        }
    }

    /// Append a new checklist step.
    func addStep(_ card: BoardCard, text: String) async {
        if let task = requestAddTaskStep(card, text: text) {
            await task.value
        }
    }

    /// Remove a checklist step.
    func deleteStep(_ card: BoardCard, stepId: String) async {
        if let task = requestDeleteTaskStep(card, stepId: stepId) {
            await task.value
        }
    }

    /// Move a step up (delta -1) or down (delta +1) in the list.
    func moveStep(_ card: BoardCard, stepId: String, by delta: Int) async {
        if let task = requestMoveTaskStep(card, stepId: stepId, by: delta) {
            await task.value
        }
    }

    /// Optimistically persist a new step list, reconciling with the server's
    /// echoed card (reverts on failure) — shared by add/delete/move.
    private func commitSteps(_ card: BoardCard, _ steps: [CardStep]) async {
        if let task = requestTaskSteps(card, steps) {
            await task.value
        }
    }

    private func performTaskStepsMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        steps: [CardStep],
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTask(
                cardId: cardId,
                status: nil,
                priority: nil,
                steps: steps,
                notes: nil
            )
            guard !Task.isCancelled else { return }
            _ = applyTaskServerUpdate(updated, for: mutation)
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
        }
    }

    /// Optimistically set a task's notes (pass "" to clear); reconcile/revert.
    func setTaskNotes(_ card: BoardCard, _ notes: String) async {
        if let task = requestTaskNotes(card, notes) {
            await task.value
        }
    }

    private func performTaskNotesMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        notes: String,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTask(
                cardId: cardId,
                status: nil,
                priority: nil,
                steps: nil,
                notes: notes
            )
            guard !Task.isCancelled else { return }
            _ = applyTaskServerUpdate(updated, for: mutation)
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
        }
    }

    /// Optimistically rename a task; reconcile/revert like notes.
    func setTaskTitle(_ card: BoardCard, _ title: String) async {
        if let task = requestTaskTitle(card, title) {
            await task.value
        }
    }

    private func performTaskTitleMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        title: String,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTaskTitle(cardId: cardId, title: title)
            guard !Task.isCancelled else { return }
            _ = applyTaskServerUpdate(updated, for: mutation)
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
        }
    }

    /// Optimistically set a task's start/due dates (date-only strings, nil to
    /// clear); reconcile/revert.
    func setTaskDates(_ card: BoardCard, start: String?, end: String?) async {
        if let task = requestTaskDates(card, start: start, end: end) {
            await task.value
        }
    }

    private func performTaskDatesMutation(
        using client: any TaskFieldsUpdatingClient,
        cardId: String,
        start: String?,
        end: String?,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTaskDates(cardId: cardId, startDate: start, endDate: end)
            guard !Task.isCancelled else { return }
            guard applyTaskServerUpdate(updated, for: mutation) else { return }
            Haptics.tap()
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            tasksError = error.localizedDescription
            reportRevert("reschedule the task")
        }
    }

    /// Optimistically attach a projectless/unregistered task to a registered
    /// project, then reconcile with the server's echoed card. Reverts on
    /// failure and keeps the explicit server error visible in `tasksError`.
    func moveTaskToProject(_ card: BoardCard, project: ProjectInfo) async {
        if let task = requestTaskProjectMove(card, project: project) {
            await task.value
        }
    }

    private func performTaskProjectMutation(
        using client: any TaskProjectUpdatingClient,
        cardId: String,
        projectId: String,
        projectName: String,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        let originalProjectContext = projectContext
        let originalProjectContextSelectionSource = projectContextSelectionSource
        do {
            let updated = try await client.updateTaskProject(cardId: cardId, projectId: projectId)
            guard !Task.isCancelled else { return }
            guard applyTaskServerUpdate(updated, for: mutation) else { return }
            if let repairIssue = await repairTaskChatScopeAfterProjectMove(cardId: cardId) {
                restoreProjectContextAfterTaskMoveFailure(
                    originalProjectContext,
                    source: originalProjectContextSelectionSource
                )
                tasksError = repairIssue
                reportTaskMoveRepairIssue(projectName: projectName, detail: repairIssue)
            } else {
                tasksError = nil
                reopenMovedTaskAfterProjectMoveIfNeeded(
                    cardId: cardId,
                    destinationProjectId: projectId,
                    previousCard: mutation.previous
                )
                showToast("Moved to \(projectName)", systemImage: "folder.badge.plus")
                Haptics.success()
            }
            publishWidgetSnapshot()
        } catch {
            guard !Task.isCancelled else { return }
            guard revertTaskMutation(mutation) else { return }
            restoreProjectContextAfterTaskMoveFailure(
                originalProjectContext,
                source: originalProjectContextSelectionSource
            )
            let message = error.localizedDescription
            tasksError = message
            reportTaskMoveRevert(message)
            publishWidgetSnapshot()
        }
    }

    private func reopenMovedTaskAfterProjectMoveIfNeeded(
        cardId: String,
        destinationProjectId: String,
        previousCard: BoardCard
    ) {
        let sourceWasRecovery = taskMoveRequiresExplicitTaskReopen(previousCard)
        let destinationContextDiffers = projectContext?.projectId != destinationProjectId
        guard sourceWasRecovery || destinationContextDiffers,
              let moved = tasks.first(where: { $0.id == cardId }),
              let destination = project(destinationProjectId) else {
            return
        }
        completeProjectNavigation(
            ProjectNavigationIntent(
                entity: .task(id: cardId),
                destination: .tasks,
                projectId: destinationProjectId
            ),
            context: .project(destination),
            card: moved
        )
    }

    private func taskMoveRequiresExplicitTaskReopen(_ previousCard: BoardCard) -> Bool {
        switch requestOpenContext(for: previousCard) {
        case .success(.unassigned):
            return true
        case .success(.project), .failure:
            return false
        }
    }

    private func restoreProjectContextAfterTaskMoveFailure(
        _ context: ProjectContext?,
        source: ProjectContextSelectionSource?
    ) {
        guard projectContext != context || projectContextSelectionSource != source else {
            return
        }
        applyProjectContextSelection(context, source: source)
        persistProjectContextSelection(context)
    }

    private func performTaskSessionMutation(
        using client: any TaskSessionUpdatingClient,
        cardId: String,
        sessionId: String?,
        mutation: TaskMutationToken
    ) async {
        defer { finishTaskMutation(mutation) }
        do {
            let updated = try await client.updateTaskSession(cardId: cardId, sessionId: sessionId)
            guard !Task.isCancelled else { return }
            _ = applyTaskServerUpdate(updated, for: mutation)
        } catch {
            guard !Task.isCancelled else { return }
            // Non-fatal: the local link still drives in-app navigation.
            _ = revertTaskMutation(mutation)
        }
    }

    private func reportTaskMoveRevert(_ message: String) {
        let detail = message.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = detail.isEmpty
            ? "Couldn’t move the task — reverted"
            : "Couldn’t move the task — reverted. \(detail)"
        showToast(text, systemImage: "exclamationmark.triangle.fill", style: .error)
        Haptics.error()
    }

    private func reportTaskMoveRepairIssue(projectName: String, detail: String) {
        let trimmedDetail = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = trimmedDetail.isEmpty
            ? "Moved to \(projectName). Couldn’t repair the previous chat link."
            : "Moved to \(projectName). \(trimmedDetail)"
        showToast(text, systemImage: "exclamationmark.triangle.fill", style: .warning)
        Haptics.error()
    }

    /// Optimistically remove a task, then DELETE it. Reinserts on failure.
    func deleteTask(_ card: BoardCard) async {
        guard let client, let index = tasks.firstIndex(where: { $0.id == card.id }) else { return }
        let removed = tasks[index]
        tasks.remove(at: index)
        do {
            try await client.deleteTask(cardId: card.id)
            Haptics.success()
        } catch {
            // `revertTask` edits a card that is still in the array, so it cannot
            // restore one that was removed: `applyTask` finds no index and
            // no-ops, silently dropping the task the delete failed to remove.
            reinsertTask(removed, at: index)
            tasksError = error.localizedDescription
            // CaveClient already retried the transient failure idempotently, so
            // reaching here means the delete did not land: offer a Retry that
            // re-runs it (cave-ioswipe.1) instead of only reverting. The retry
            // closure is synchronous, so the async delete runs in its own task
            // (same pattern as the thread-delete fan-out).
            reportRevert("delete the task") { [weak self] in
                guard let self else { return }
                _ = Task { await self.deleteTask(removed) }
            }
        }
    }

    /// Put an optimistically-removed card back at the position it held rather
    /// than at the end of the list. No-ops if it is already back.
    private func reinsertTask(_ card: BoardCard, at index: Int) {
        guard !tasks.contains(where: { $0.id == card.id }) else { return }
        tasks.insert(card, at: min(index, tasks.count))
    }

    private func applyTask(id: String, _ mutate: (inout BoardCard) -> Void) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        var card = tasks[idx]
        mutate(&card)
        tasks[idx] = card
    }

}
