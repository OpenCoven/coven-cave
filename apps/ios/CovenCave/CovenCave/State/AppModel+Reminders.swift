import Foundation
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
    // MARK: - Reminders

    private func reconcileReminderNotifications(
        requestAuthorizationIfNeeded: Bool = false
    ) async {
        if requestAuthorizationIfNeeded {
            await reminderNotificationScheduler.requestAuthorizationIfNeeded()
        }
        await reminderNotificationScheduler.sync(reminders)
    }

    private func withReminderNotificationReconciliation(
        requestAuthorizationIfNeeded: Bool = false,
        _ operation: () async -> Void
    ) async {
        await operation()
        await reconcileReminderNotifications(requestAuthorizationIfNeeded: requestAuthorizationIfNeeded)
    }

    func loadReminders() async {
        guard let client = reminderClient else { return }
        let configurationGeneration = connectionConfigurationGeneration
        do {
            let loadedReminders = try await client.reminders()
            guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
            reminders = loadedReminders
            remindersError = nil
        } catch {
            guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
            remindersError = handleSurfaceError(error)
        }
        remindersLoaded = true
        publishWidgetSnapshot()
        // Mirror upcoming reminders as on-device notifications so the phone buzzes
        // when one is due. Asks for permission the first time reminders load.
        await reconcileReminderNotifications(requestAuthorizationIfNeeded: true)
    }

    /// Publish a compact snapshot to the shared App Group so widgets/controls can
    /// render task counts without their own network access. Cheap; called whenever
    /// reminders/tasks load or change.
    func publishWidgetSnapshot() {
        let now = Date()
        let cal = Calendar.current
        let endOfToday = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: now)) ?? now
        let due = tasks.filter { $0.status != .done }.filter { card in
            guard let d = caveParseISO(card.endDate) else { return false }
            return d < endOfToday
        }.count
        let running = tasks.filter { $0.status == .running }.count
        WidgetSnapshotStore.write(WidgetSnapshot(
            dueTaskCount: due,
            runningTaskCount: running,
            projectContextID: projectContext?.id,
            updatedAt: now
        ), defaults: widgetSnapshotDefaults)
        if !isPerformanceFixture { WidgetCenter.shared.reloadAllTimelines() }
    }

    // MARK: - Deep links (home-screen widget)

    /// Surface a widget/control tap targets via the `covencave://` URL scheme.
    /// Task-related entry points deep-link to `.tasks`.
    enum DeepLink: String { case tasks, reminders }


    func handleDeepLink(_ url: URL) {
        guard !isPerformanceFixture else { return }
        guard url.scheme == "covencave" else { return }
        // covencave://connect?host=…&token=… — the desktop's pairing invite.
        // Queue it for the app-level lock/approval processor rather than
        // mutating credentials beneath a lock or authentication prompt.
        if url.host == "connect" {
            guard let invite = CaveInvite.parse(url.absoluteString) else { return }
            let intent = PairingIntent(invite: invite)
            pendingPairingIntent = intent
            stagePairingDestination(intent)
            return
        }
        guard let intent = ProjectNavigationIntent(url: url) else { return }
        if url.host == DeepLink.reminders.rawValue {
            deepLink = .reminders
        } else if intent.resolvedDestination == .tasks {
            deepLink = .tasks
        } else {
            deepLink = nil
        }
        beginProjectNavigation(intent)
    }

    @discardableResult
    func consumePendingPairingIntent(matching id: UUID) -> Bool {
        takePendingPairingIntent(matching: id) != nil
    }

    func takePendingPairingIntent(matching id: UUID) -> PairingIntent? {
        guard let intent = pendingPairingIntent, intent.id == id else { return nil }
        pendingPairingIntent = nil
        return intent
    }

    func stagePairingDestination(_ intent: PairingIntent) {
        guard intent.threadId != nil else {
            pendingPairingDestination = nil
            pendingPairingDestinationLease = nil
            return
        }
        pendingProjectNavigationIntent = nil
        lastProjectNavigationFailure = nil
        pendingPairingDestination = intent
        pendingPairingDestinationLease = nil
    }

    func cancelPairingDestination(matching id: UUID) {
        guard pendingPairingDestination?.id == id else { return }
        pendingPairingDestination = nil
        pendingPairingDestinationLease = nil
    }

    func armPairingDestination(_ intent: PairingIntent, lease: ConnectionDispatchLease) {
        guard pendingPairingDestination?.id == intent.id,
              connectionDispatchLeaseIsCurrent(lease),
              intent.matches(connection) else {
            return
        }
        pendingPairingDestinationLease = lease
        resumePairingDestination(intent)
    }

    func rebasePairingDestinationLease(
        from previousConnection: CaveConnection,
        to relocatedConnection: CaveConnection
    ) {
        guard let intent = pendingPairingDestination,
              let lease = pendingPairingDestinationLease,
              connectionDispatchLeaseIsCurrent(lease),
              lease.baseURL == previousConnection.baseURL,
              intent.matches(previousConnection),
              intent.matches(relocatedConnection) else {
            return
        }
        pendingPairingDestinationLease = ConnectionDispatchLease(
            generation: lease.generation,
            baseURL: relocatedConnection.baseURL
        )
    }

    func resumePairingDestination(_ intent: PairingIntent) {
        guard pendingPairingDestination?.id == intent.id,
              let lease = pendingPairingDestinationLease,
              connectionDispatchLeaseIsCurrent(lease),
              let threadId = intent.threadId,
              connectionState == .connected,
              intent.matches(connection) else {
            return
        }
        pendingPairingDestination = nil
        pendingPairingDestinationLease = nil
        beginProjectNavigation(ProjectNavigationIntent(
            entity: .thread(id: threadId),
            destination: .chats
        ))
    }

    func resumePendingPairingDestination() {
        guard let intent = pendingPairingDestination else { return }
        resumePairingDestination(intent)
    }


    /// Optimistically remove reminders, then delete them in ONE round trip
    /// (cave-ioswipe.2). Previously this was N sequential DELETEs that reverted
    /// the whole batch on any failure — so item 20 failing silently undid the
    /// optimistic removal of items 1-19 whose server-side deletes had already
    /// succeeded, leaving the UI disagreeing with the server. Now only the ids
    /// the server did NOT confirm come back.
    func deleteReminders(_ ids: Set<String>) async {
        guard let client = reminderClient, !ids.isEmpty else { return }
        await withReminderNotificationReconciliation {
            let previous = reminders
            reminders.removeAll { ids.contains($0.id) }
            do {
                let outcome = try await client.bulkInboxAction("delete", ids: Array(ids))
                let deleted = Set(outcome.deletedIds)
                let missed = ids.subtracting(deleted)
                guard !missed.isEmpty else { Haptics.success(); return }
                // Restore only what did not take effect, preserving list order.
                reminders = previous.filter { !deleted.contains($0.id) }
                reportPartial(missed.count, of: ids.count, verb: "delete")
            } catch {
                reminders = previous
                remindersError = error.localizedDescription
                reportRevert(ids.count == 1 ? "delete the reminder" : "delete the reminders")
            }
        }
    }

    func markReminderDone(_ reminder: Reminder) async {
        await reminderAction(reminder, optimistic: "done") { try await $0.markReminderDone(id: reminder.id) }
    }
    func dismissReminder(_ reminder: Reminder) async {
        await reminderAction(reminder, optimistic: "dismissed") { try await $0.dismissReminder(id: reminder.id) }
    }
    func snoozeReminder(_ reminder: Reminder, minutes: Int) async {
        await reminderAction(reminder, optimistic: "snoozed") { try await $0.snoozeReminder(id: reminder.id, minutes: minutes) }
    }

    /// Optimistically set a reminder's status, run the server action, reconcile
    /// with the echoed item, and revert on failure.
    private func reminderAction(_ reminder: Reminder, optimistic: String,
                                _ call: (any ReminderManagingClient) async throws -> Reminder?) async {
        guard let client = reminderClient else { return }
        await withReminderNotificationReconciliation {
            let previous = reminders
            applyReminder(id: reminder.id) { $0.status = optimistic }
            do {
                if let updated = try await call(client) {
                    applyReminder(id: reminder.id) { $0 = updated }
                }
                Haptics.success()
            } catch {
                reminders = previous
                remindersError = error.localizedDescription
                reportRevert("update the reminder")
            }
        }
    }

    // MARK: - Bulk reminder actions

    func markRemindersDone(_ ids: Set<String>) async {
        await bulkServerAction(ids, optimistic: "done", action: "done", verb: "mark done")
    }
    func dismissReminders(_ ids: Set<String>) async {
        await bulkServerAction(ids, optimistic: "dismissed", action: "dismiss", verb: "dismiss")
    }

    /// Snooze is the one bulk action WITHOUT a server counterpart: the bulk
    /// endpoint has no `snooze` action and no slot for its `minutes` argument.
    /// The bead's acceptance criteria allow "one round trip OR bounded
    /// concurrency", so this fans out with a small in-flight cap rather than
    /// extending a request-guarded API surface as a side effect of a client fix.
    func snoozeReminders(_ ids: Set<String>, minutes: Int) async {
        await boundedReminderFanOut(ids, optimistic: "snoozed", verb: "snooze") {
            try await $0.snoozeReminder(id: $1, minutes: minutes)
        }
    }

    /// One round trip for the actions the bulk endpoint supports. Items echoed
    /// in `updated` succeeded; ids absent from it did not take effect and are
    /// the only ones reverted — the old all-or-nothing revert made the UI
    /// disagree with a server that had already applied most of the batch.
    /// `verb` is what the user is told, and it is passed rather than derived
    /// from `action` because the two are not the same vocabulary: the wire
    /// action is "done", the sentence needs "mark done".
    private func bulkServerAction(_ ids: Set<String>, optimistic: String, action: String, verb: String) async {
        guard let client = reminderClient, !ids.isEmpty else { return }
        await withReminderNotificationReconciliation {
            let previous = reminders
            for id in ids { applyReminder(id: id) { $0.status = optimistic } }
            do {
                let outcome = try await client.bulkInboxAction(action, ids: Array(ids))
                var confirmed = Set<String>()
                for item in outcome.updated {
                    applyReminder(id: item.id) { $0 = item }
                    confirmed.insert(item.id)
                }
                for id in outcome.deletedIds { confirmed.insert(id) }
                let missed = ids.subtracting(confirmed)
                guard !missed.isEmpty else { Haptics.success(); return }
                revert(missed, to: previous)
                reportPartial(missed.count, of: ids.count, verb: verb)
            } catch {
                reminders = previous
                remindersError = error.localizedDescription
                reportRevert("update the reminders")
            }
        }
    }

    /// Bounded concurrent fan-out for actions with no bulk endpoint. Caps
    /// in-flight requests so a large selection cannot open one socket per item,
    /// and reverts only the items that actually failed.
    private static let reminderFanOutWidth = 4

    private func boundedReminderFanOut(
        _ ids: Set<String>,
        optimistic: String,
        verb: String,
        _ call: @escaping @Sendable (any ReminderManagingClient, String) async throws -> Reminder?,
    ) async {
        guard let client = reminderClient, !ids.isEmpty else { return }
        await withReminderNotificationReconciliation {
            let previous = reminders
            for id in ids { applyReminder(id: id) { $0.status = optimistic } }

            let ordered = Array(ids)
            let width = min(Self.reminderFanOutWidth, ordered.count)
            let results = await withTaskGroup(of: (String, Reminder?, Bool).self) { group -> [(String, Reminder?, Bool)] in
                var next = 0
                func addTask() {
                    guard next < ordered.count else { return }
                    let id = ordered[next]
                    next += 1
                    group.addTask {
                        do { return (id, try await call(client, id), true) }
                        catch { return (id, nil, false) }
                    }
                }
                for _ in 0..<width { addTask() }
                var out: [(String, Reminder?, Bool)] = []
                while let finished = await group.next() {
                    out.append(finished)
                    addTask()   // keep exactly `width` in flight
                }
                return out
            }

            var failed = Set<String>()
            for (id, updated, ok) in results {
                if ok {
                    if let updated { applyReminder(id: id) { $0 = updated } }
                } else {
                    failed.insert(id)
                }
            }
            guard !failed.isEmpty else { Haptics.success(); return }
            revert(failed, to: previous)
            reportPartial(failed.count, of: ids.count, verb: verb)
        }
    }

    /// Put back only the named ids, leaving successful siblings applied.
    private func revert(_ ids: Set<String>, to previous: [Reminder]) {
        for id in ids {
            guard let old = previous.first(where: { $0.id == id }) else { continue }
            if let idx = reminders.firstIndex(where: { $0.id == id }) {
                reminders[idx] = old
            } else {
                reminders.append(old)
            }
        }
    }

    private func applyReminder(id: String, _ mutate: (inout Reminder) -> Void) {
        guard let idx = reminders.firstIndex(where: { $0.id == id }) else { return }
        var r = reminders[idx]; mutate(&r); reminders[idx] = r
    }


}
