import Foundation
import Network
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

/// Tasks remains decodable for legacy links, but is not a native destination.
enum AppTab: String, CaseIterable, Sendable { case chats, tasks, settings }

extension AppTab {
    static let drawerDestinations: [AppTab] = [.chats, .settings]
    static let shortcutOrder: [AppTab] = [.chats, .settings]

    /// Retained for legacy search callers; project navigation is rejected below.
    var projectSearchReturnDestination: AppTab {
        .chats
    }
}

/// One pending project-aware navigation request. Entity metadata always wins
/// over the advisory `projectId`, which mainly carries project-scoped deep
/// links until the catalog hydrates.
struct ProjectNavigationIntent: Equatable, Hashable, Sendable {
    enum Entity: Equatable, Hashable, Sendable {
        case thread(id: String)
        case task(id: String)
    }

    let entity: Entity?
    let destination: AppTab
    let projectId: String?

    init(entity: Entity? = nil, destination: AppTab, projectId: String? = nil) {
        self.entity = entity
        self.destination = destination
        self.projectId = Self.normalized(projectId)
    }

    var resolvedDestination: AppTab {
        switch entity {
        case .thread?: return .chats
        case .task?: return .tasks
        case nil: return destination
        }
    }

    var threadId: String? {
        guard case .thread(let id)? = entity else { return nil }
        return id
    }

    var taskId: String? {
        guard case .task(let id)? = entity else { return nil }
        return id
    }

    var targetDescription: String {
        if let threadId {
            return "chat \(threadId)"
        }
        if let taskId {
            return "task \(taskId)"
        }
        if let projectId {
            return "project \(projectId)"
        }
        return resolvedDestination.rawValue
    }

    var url: URL? {
        var components = URLComponents()
        components.scheme = "covencave"
        switch entity {
        case .thread(let id)?:
            components.host = "thread"
            components.path = "/" + id
        case .task(let id)?:
            components.host = "task"
            components.path = "/" + id
        case nil:
            if let projectId {
                guard resolvedDestination == .chats || resolvedDestination == .tasks else {
                    return nil
                }
                components.host = "project"
                components.path = "/\(projectId)/\(resolvedDestination.rawValue)"
            } else {
                guard resolvedDestination == .chats || resolvedDestination == .tasks else {
                    return nil
                }
                components.host = resolvedDestination.rawValue
            }
        }
        return components.url
    }

    init?(url: URL) {
        guard url.scheme == "covencave" else { return nil }
        let path = url.path
            .split(separator: "/", omittingEmptySubsequences: true)
            .map(String.init)

        switch url.host {
        case "thread":
            guard path.count == 1, let threadId = Self.normalized(path[0]) else { return nil }
            self = ProjectNavigationIntent(entity: .thread(id: threadId), destination: .chats)
        case "task":
            guard path.count == 1, let taskId = Self.normalized(path[0]) else { return nil }
            self = ProjectNavigationIntent(entity: .task(id: taskId), destination: .tasks)
        case "tasks":
            guard path.isEmpty else { return nil }
            self = ProjectNavigationIntent(destination: .tasks)
        case "chats":
            guard path.isEmpty else { return nil }
            self = ProjectNavigationIntent(destination: .chats)
        case "reminders":
            guard path.isEmpty else { return nil }
            self = ProjectNavigationIntent(destination: .tasks)
        case "project":
            guard path.count == 2,
                  let projectId = Self.normalized(path[0]),
                  let destination = AppTab(rawValue: path[1]),
                  destination == .chats || destination == .tasks else {
                return nil
            }
            self = ProjectNavigationIntent(destination: destination, projectId: projectId)
        default:
            return nil
        }
    }

    static func normalized(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }
}

struct PairingIntent: Equatable {
    let id: UUID
    let host: String
    let token: String?
    let threadId: String?

    init(
        id: UUID = UUID(),
        host: String,
        token: String?,
        threadId: String? = nil
    ) {
        self.id = id
        self.host = host
        self.token = token
        self.threadId = threadId
    }

    init(invite: CaveInvite) {
        self.init(host: invite.host, token: invite.token, threadId: invite.threadId)
    }

    func matches(_ connection: CaveConnection?) -> Bool {
        guard let currentURL = connection?.baseURL,
              let requestedURL = CaveConnection(host: host).baseURL else { return false }
        return currentURL.host?.lowercased() == requestedURL.host?.lowercased()
    }
}

enum PairingApprovalPolicy {
    /// True for a different computer and for pairing the same one again.
    static let reason = "Confirm it's you to change how this device is paired"

    static func requiresApproval(hasExistingPairing: Bool) -> Bool {
        hasExistingPairing
    }
}

enum PendingPairingProcessorPolicy {
    static func mayBegin(
        isLocked: Bool,
        isAuthenticating: Bool,
        isProcessing: Bool,
        isActive: Bool
    ) -> Bool {
        !isLocked && !isAuthenticating && !isProcessing && isActive
    }
}

/// The load-bearing project-context inputs AppModel needs from the desktop.
/// `CaveClient` already supplies these APIs; the protocol only gives tests a
/// small seam so they can pin fail-closed and cached-refresh behaviour without
/// a live desktop or a process-global URLProtocol shim.
protocol ProjectContextLoadingClient: Sendable {
    func projects() async throws -> [ProjectInfo]
    func projectGrants() async throws -> ProjectGrantsResponse
    func familiars() async throws -> [Familiar]
    /// includeArchived: true fetches rows with archived_at set, so the
    /// read-side can fold server archive state back onto local threads
    /// (cave-sve2a); an active-only list would hide exactly the rows the
    /// fold needs to see.
    func sessions(includeArchived: Bool) async throws -> [SessionRow]
    func tasks() async throws -> [BoardCard]
}

extension ProjectContextLoadingClient {
    func sessions(includeArchived: Bool = false) async throws -> [SessionRow] { [] }
    func tasks() async throws -> [BoardCard] { [] }
}

protocol AccessTokenRefreshingClient: Sendable {
    func refreshAccessToken() async -> String?
}

/// Lets task↔chat reconciliation patch a card's canonical `sessionId`
/// without forcing tests through a live desktop HTTP client.
/// Lets server-only conversation archive/pin/delete exercise their optimistic
/// rollback and Retry paths in tests without a process-global URLProtocol shim.
/// #5430 requires a refused mutation to restore the row and report; that
/// contract is only real if a failing client can be driven through it.
protocol ServerSessionMutatingClient: Sendable {
    func setSessionFlags(sessionId: String, archived: Bool?, pinned: Bool?) async throws
    func deleteSession(sessionId: String) async throws
}

protocol TaskSessionUpdatingClient: Sendable {
    func updateTaskSession(cardId: String, sessionId: String?) async throws -> BoardCard
}

/// Lets task detail/status mutations exercise their optimistic concurrency
/// paths in tests without a process-global URLProtocol shim.
protocol TaskFieldsUpdatingClient: Sendable {
    func updateTask(
        cardId: String,
        status: CardStatus?,
        priority: CardPriority?,
        steps: [CardStep]?,
        notes: String?
    ) async throws -> BoardCard
    func updateTaskTitle(cardId: String, title: String) async throws -> BoardCard
    func updateTaskDates(cardId: String, startDate: String?, endDate: String?) async throws -> BoardCard
}

/// Lets recovery flows reassign a task onto a registered project without
/// reaching for a process-global URLProtocol shim in tests.
protocol TaskProjectUpdatingClient: Sendable {
    func updateTaskProject(cardId: String, projectId: String) async throws -> BoardCard
}

protocol ReminderManagingClient: Sendable {
    func reminders() async throws -> [Reminder]
    func bulkInboxAction(_ action: String, ids: [String]) async throws -> CaveClient.BulkInboxOutcome
    func markReminderDone(id: String) async throws -> Reminder?
    func dismissReminder(id: String) async throws -> Reminder?
    func snoozeReminder(id: String, minutes: Int) async throws -> Reminder?
}

protocol ReminderNotificationScheduling: Sendable {
    func requestAuthorizationIfNeeded() async
    func sync(_ reminders: [Reminder]) async
}

private struct SystemReminderNotificationScheduler: ReminderNotificationScheduling {
    func requestAuthorizationIfNeeded() async {
        await ReminderNotifications.requestAuthorizationIfNeeded()
    }

    func sync(_ reminders: [Reminder]) async {
        await ReminderNotifications.sync(reminders)
    }
}

typealias AppModelCoreResourceClient =
    ProjectContextLoadingClient & CaveBootstrapClient & AccessTokenRefreshingClient

extension CaveClient: ProjectContextLoadingClient, AccessTokenRefreshingClient, @unchecked Sendable {}
extension CaveClient: ServerSessionMutatingClient {}
extension CaveClient: TaskSessionUpdatingClient {}
extension CaveClient: TaskFieldsUpdatingClient {}
extension CaveClient: TaskProjectUpdatingClient {}
extension CaveClient: ReminderManagingClient {}

/// A transient confirmation banner shown over the chat after a command runs.
struct ToastMessage: Identifiable {
    enum Style { case success, info, warning, error }
    let id = UUID()
    var text: String
    var systemImage: String
    var style: Style = .info
    /// Optional primary action (e.g. "Retry") rendered as a button inside the
    /// toast, so a failed mutation offers a way forward instead of only
    /// reverting (cave-ioswipe.1).
    var actionTitle: String?
    var action: (@MainActor () -> Void)?
}

extension ToastMessage: Equatable {
    /// A toast's identity is its id, not its payload: the action closure is not
    /// comparable, and the toast overlay only needs to know when the current
    /// message has been replaced by a different one.
    static func == (lhs: ToastMessage, rhs: ToastMessage) -> Bool { lhs.id == rhs.id }
}

@Observable
@MainActor
final class AppModel {
    private struct ProjectNavigationHydrationToken: Equatable {
        let generation: UInt64?
        let requestId: UInt64
    }

    private struct ProjectNavigationHydrationState {
        var nextRequestId: UInt64 = 0
        var inFlight: ProjectNavigationHydrationToken?
    }

    struct CoordinatedLoadToken: Equatable {
        enum Scope: Hashable {
            case standalone
            case projectContext
        }

        let generation: UInt64?
        let requestId: UInt64
        let scope: Scope
    }

    struct CoordinatedLoadOutput<Value>: @unchecked Sendable {
        let result: Result<Value, any Error>
    }

    struct CoordinatedLoadState<Value> {
        var nextRequestId: UInt64 = 0
        var freshest: CoordinatedLoadToken?
        var lastApplied: CoordinatedLoadToken?
        var inFlightByScope: [CoordinatedLoadToken.Scope: (
            token: CoordinatedLoadToken,
            task: Task<CoordinatedLoadOutput<Value>, Never>
        )] = [:]
    }

    nonisolated static let projectContextStorageKeyPrefix = "cave.project-context.v2"
    nonisolated static let legacyProjectContextStorageKey = "cave.project-context.v1"
    nonisolated static let unassignedProjectContextStorageValue = "unassigned"

    enum ProjectContextSelectionSource: Sendable {
        case restored
        case automatic
        case user
    }

    nonisolated static func projectContextStorageKey(for connection: CaveConnection?) -> String? {
        guard let identity = projectContextStorageIdentity(for: connection) else { return nil }
        return "\(projectContextStorageKeyPrefix).\(identity)"
    }

    nonisolated private static func projectContextStorageIdentity(
        for connection: CaveConnection?
    ) -> String? {
        guard let connection else { return nil }
        if let baseURL = connection.baseURL,
           let origin = CaveConnection.credentialOrigin(for: baseURL),
           !origin.isEmpty {
            return origin
        }
        let normalizedHost = connection.host
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        return normalizedHost.isEmpty ? nil : normalizedHost
    }

    enum ConnectionState: Equatable {
        case unconfigured
        case checking
        case connected
        /// The desktop answered, but the initial project-context bootstrap
        /// failed, so the shell stays gated behind an actionable retry state
        /// rather than reading as auth or transport failure.
        case projectContextRequired
        /// The endpoint is configured and the last transport was reachable,
        /// but a foreground surface/stream failed. Cached data remains mounted
        /// while the single supervisor verifies whether this is a transient
        /// API failure or a real disconnect.
        case degraded(ConnectionDiagnosis)
        /// Discovery failed everywhere. Carries the classified diagnosis so
        /// the connect screen can say WHICH way it failed (DNS vs refused vs
        /// timeout…) instead of one generic shrug.
        case unreachable(ConnectionDiagnosis)
        /// The desktop answered but rejected our credential (401/403) — the
        /// device needs pairing, not a different address. Distinct from
        /// `unreachable` so onboarding can say what to actually do.
        case needsAuth(String)
    }

    var connection: CaveConnection? {
        didSet {
            // Another host or pairing: the socket's endpoint, credential and
            // cursor belong to the old one (#5867). Turn it off now; the next
            // connected probe reads the new capability. A refresh that starts
            // after this change supersedes it.
            guard connection != oldValue else { return }
            eventPlaneGeneration += 1
            let generation = eventPlaneGeneration
            Task { [weak self] in await self?.disableEventPlane(ifGeneration: generation) }
        }
    }
    /// The event-plane socket (#5867). Off until a connected probe reads the
    /// capability; it follows the scene and never pauses a poll.
    @ObservationIgnored let eventSocket: CaveEventSocket
    @ObservationIgnored let eventCapabilityLoader: @Sendable (CaveConnection) async -> CaveEventCapability
    @ObservationIgnored let eventEndpointResolver: @MainActor (CaveConnection) -> CaveEventSocket.Endpoint?
    @ObservationIgnored var eventSubscription: CaveEventSocket.SubscriptionToken?
    @ObservationIgnored var eventPlaneGeneration = 0
    @ObservationIgnored var eventRouter: CaveEventRefreshRouter?
    /// The socket's latest health, for diagnostics and callers that may one
    /// day pause a poll a topic covers.
    var eventPlaneHealth = CaveEventSocket.Health(mode: .off, state: .disabled, readyTopics: [])
    var managedPairingBaseURL: URL?
    /// Per-Familiar hub dashboards (`cave-9rwd.2`). Owned here rather than by
    /// the hub view so flipping between two Familiars in the roster does not
    /// re-fetch what was read seconds ago. In-memory only, bounded by its own
    /// LRU, and it drops everything when the endpoint changes — it reads that
    /// endpoint from `connection.host`, which is why it needs no teardown wired
    /// into `disconnect()`.
    let familiarDashboards = FamiliarDashboardStore()
    /// Skills and prompt templates for the composer's argument pickers (#5876).
    let composerSuggestions = ComposerSuggestionStore()
    /// Recent model-state answers, so reopening a chat reuses one instead of
    /// refetching it (#5748). Host-keyed like `familiarDashboards`.
    let chatModelStates = ChatModelStateCache()
    /// Stamped the moment the state LEAVES `.connected` — the last instant the
    /// desktop was known reachable — so the reconnect pill can say
    /// "last seen 2 min ago" honestly during a drop.
    private(set) var lastConnectedAt: Date?
    var connectionState: ConnectionState = .unconfigured {
        didSet {
            if oldValue == .connected, connectionState != .connected {
                lastConnectedAt = Date()
            }
            if oldValue != .connected, connectionState == .connected {
                // The fixture installs `.connected` directly; its "Connected"
                // overlay would put 1.4 s of unrelated animation into every
                // measured cold launch.
                if !isPerformanceFixture { connectedAt = Date() }
                if lastConnectedAt != nil, hasLoadedSurfaces {
                    showToast(
                        "Reconnected to Cave",
                        systemImage: "antenna.radiowaves.left.and.right"
                    )
                }
                resumePendingPairingDestination()
            }
        }
    }
    /// Stamped each time the state ENTERS `.connected`. RootView uses it to
    /// show a brief "Connected" confirmation over the freshly mounted shell
    /// when pairing just succeeded, so the connect screen's success isn't an
    /// abrupt teleport.
    private(set) var connectedAt: Date?
    let connectionMonitor = NWPathMonitor()
    let connectionMonitorQueue = DispatchQueue(label: "ai.opencoven.cave.connection-monitor")
    var connectionMonitorStarted = false
    /// One lifecycle-owned recovery worker replaces the old path callback,
    /// foreground retry, RootView heartbeat, and ConnectionView retry ticker.
    /// A separate cancellable sleeper lets a real signal wake the worker from
    /// jittered backoff without spawning a second probe loop.
    @ObservationIgnored var connectionSupervisorTask: Task<Void, Never>?
    @ObservationIgnored var connectionSupervisorDelayTask: Task<Bool, Never>?
    @ObservationIgnored var connectionSupervisorDelayID: UUID?
    @ObservationIgnored var connectionSupervisorGeneration: UInt64 = 0
    /// Epoch for the configured authority/credential. Unlike the supervisor
    /// generation this also fences manual refreshes, BG maintenance, and queued
    /// replay that were launched against a previous endpoint.
    @ObservationIgnored var connectionConfigurationGeneration: UInt64 = 0
    /// Opaque authority snapshot captured synchronously with a live-send
    /// CaveClient. ChatView can carry it through the durability checkpoint
    /// without learning or mutating the underlying generation counter.
    struct ConnectionDispatchLease: Equatable {
        let generation: UInt64
        let baseURL: URL?
    }
    /// `disconnect()` is synchronous for the authenticated Settings action, but
    /// coordinator cancellation is actor-isolated. Retain that bridge so a new
    /// configure can cancel it before launching a probe for the replacement
    /// endpoint; the coordinator re-checks caller cancellation on entry.
    @ObservationIgnored var disconnectRefreshCancellationTask: Task<Void, Never>?
    @ObservationIgnored var connectionSupervisorActive = false
    @ObservationIgnored var connectionPathAvailable = true
    @ObservationIgnored var connectionSupervisorRefreshProfile = false
    /// Single-flight for `refreshConnection`: overlapping reconnect signals
    /// (foreground probe, path monitor, pill tap, retry tickers) collapse
    /// into one discovery sweep instead of stacking probes.
    @ObservationIgnored let refreshCoordinator = ConnectionRefreshCoordinator()
    @ObservationIgnored let performanceRecorder: CavePerformanceRecorder
    @ObservationIgnored let performanceSpans: CavePerformanceSpanLifecycle
    @ObservationIgnored let isPerformanceFixture: Bool
    /// The Chats home's list projection cache. It lives here, created once,
    /// rather than as a class-valued `@State` in `ChatsHomeView`: that initial
    /// value was allocated on every parent pass, so the view never compared
    /// equal ("@self changed") and every destination switch re-rendered the
    /// whole Chats list, twice (#5651).
    @ObservationIgnored let chatListSnapshotCache = ChatListSnapshotCache()

    var familiars: [Familiar] = [] {
        didSet {
            // Preserve first-match semantics if a malformed roster duplicates
            // an ID. Rebuild on replacement, reordering and avatar edits.
            familiarIndex = Dictionary(familiars.enumerated().map { ($0.element.id, $0.offset) },
                                       uniquingKeysWith: { first, _ in first })
        }
    }
    @ObservationIgnored private var familiarIndex: [String: Int] = [:]
    var familiarsError: String?
    var familiarsLoaded = false
    /// User's preferred familiar order (ids), applied over the server's order
    /// and persisted locally. Unknown/new familiars fall to the end.

    var threads: [ChatThread] = [] {
        didSet { removeAccessRevokedThreads() }
    }
    @ObservationIgnored private var revokedConversationIDs: Set<String> = []
    @ObservationIgnored var revokedThreadIDs: Set<String> = []
    /// Default Chats destination: the newest active conversation. Pinning only
    /// affects list order and never makes an older thread the launch default.
    var mostRecentThread: ChatThread? {
        threads
            .filter { !$0.archived }
            .max { $0.updatedAt < $1.updatedAt }
    }
    /// One pending project-aware open. Cold deep links keep this alive until
    /// their threads/tasks and any required project catalog data hydrate; it
    /// clears only after the resolver has published the final open request.
    var pendingProjectNavigationIntent: ProjectNavigationIntent?
    @ObservationIgnored var lastProjectNavigationFailure: ProjectNavigationFailureState?
    @ObservationIgnored private var projectNavigationProjectsHydration = ProjectNavigationHydrationState()
    @ObservationIgnored private var projectNavigationSessionsHydration = ProjectNavigationHydrationState()
    @ObservationIgnored private var projectNavigationTasksHydration = ProjectNavigationHydrationState()

    /// Messages whose agent-activity trail the reader has opened, and the
    /// `<id>:run-metadata` keys of the Run details disclosures they opened
    /// (#6045).
    ///
    /// Deliberately not view-local `@State`: a transcript rebuild re-creates
    /// the row, and state that lives on the row goes with it — silently
    /// collapsing a trail the reader had just opened (cave-m5tao). Holding the
    /// choice here means a re-created row re-reads it and stays open. In-memory
    /// only; expansion is a reading position, not something to persist.
    var expandedActivityMessages: Set<String> = []
    var reasoningDisclosureState = ChatReasoningDisclosureState()

    #if DEBUG
    /// Process-lifetime marker for the deterministic cold-connection preview.
    /// The app lifecycle uses it to skip only live connection work.
    var isConnectingPreview = false
    #endif

    // MARK: - Cross-view command routing

    /// The selected application destination. Mounted by `MainShellView`; set by
    /// drawer actions, deep links, and `/board` / `/chats`.
    private var selectedTabValue: AppTab = {
        #if DEBUG
        // Snapshot hook: `simctl launch … --ui-tab settings` boots straight
        // into a destination for screenshot automation.
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "--ui-tab"), i + 1 < args.count,
           let tab = AppTab(rawValue: args[i + 1]) {
            return tab
        }
        #endif
        return .chats
    }()

    var selectedTab: AppTab {
        get { selectedTabValue }
        set {
            guard newValue != selectedTabValue else { return }
            guard performanceRecorder.isEnabled else { selectedTabValue = newValue; return }
            performanceSpans.begin(.destinationStableFrame)
            let span = performanceSpans.span(for: .destinationStableFrame)
            destinationCommittedSpan = nil
            destinationFrameTick?.cancel()
            destinationFrameTick = nil
            var transaction = Transaction()
            transaction.addAnimationCompletion(criteria: .removed) { [weak self] in
                CavePerformanceFrameTick.onMain { [weak self] in
                    guard let self, let span,
                          self.performanceSpans.span(for: .destinationStableFrame) === span else { return }
                    self.destinationCommittedSpan = span
                    self.confirmDestinationFrame()
                }
            }
            withTransaction(transaction) { selectedTabValue = newValue }
        }
    }
    /// The destination visit whose transaction has completed, waiting for the
    /// drawer to finish closing before its frame is confirmed.
    @ObservationIgnored private var destinationCommittedSpan: CavePerformanceSpan?
    @ObservationIgnored private var destinationFrameTick: CavePerformanceFrameTick?
    /// The drawer revision whose close animation has completed.
    @ObservationIgnored private var drawerClosedRevision: UInt64 = 0

    /// `destination.stable-frame` ends at the first display tick after the
    /// destination's transaction has completed with the drawer closed and
    /// settled. It is called from both completions; whichever lands last
    /// schedules the tick, and a newer visit supersedes it.
    private func confirmDestinationFrame() {
        guard let span = destinationCommittedSpan,
              performanceSpans.span(for: .destinationStableFrame) === span,
              !navigationDrawerOpenValue,
              drawerClosedRevision == drawerPresentationRevision
        else { return }
        destinationCommittedSpan = nil
        destinationFrameTick?.cancel()
        destinationFrameTick = CavePerformanceFrameTick { [weak self] in
            guard let self else { return }
            self.destinationFrameTick = nil
            guard self.performanceSpans.span(for: .destinationStableFrame) === span else { return }
            // The drawer reopened before this tick: keep the visit pending so
            // the next completed close confirms it instead.
            guard !self.navigationDrawerOpenValue,
                  self.drawerClosedRevision == self.drawerPresentationRevision
            else {
                self.destinationCommittedSpan = span
                return
            }
            self.performanceSpans.finish(.destinationStableFrame, matching: span)
        }
    }

    /// A thread the central resolver asked Chats to open. `ChatsHomeView`
    /// observes this, pushes the thread, and clears it back to nil.
    var threadToOpen: ChatThread?

    /// The conversation Chats is showing, for the drawer's highlight. Chats
    /// owns the selection. Only the drawer reads this: a parent view that did
    /// would redraw while a conversation is being pushed and cancel the push.
    var visibleThreadId: String?

    /// A task the central resolver asked Tasks to open. `TasksView` observes
    /// this, pushes the card, and clears it (mirrors `threadToOpen`).
    var cardToOpen: BoardCard?

    /// Global Claude Design navigation. Any top-level surface can open the
    /// shared drawer; one-shot requests let its Search/Chat actions hand off to
    /// the Chats split view without coupling the drawer to local view state.
    private var navigationDrawerOpenValue: Bool = {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("--ui-open-drawer")
        #else
        return false
        #endif
    }()
    var drawerPresentationReady = true
    @ObservationIgnored private var drawerPresentationRevision: UInt64 = 0
    var navigationDrawerOpen: Bool {
        get { navigationDrawerOpenValue }
        set {
            guard newValue != navigationDrawerOpenValue else { return }
            guard performanceRecorder.isEnabled else { navigationDrawerOpenValue = newValue; return }
            drawerPresentationRevision &+= 1
            let revision = drawerPresentationRevision
            drawerPresentationReady = false
            if newValue { performanceSpans.begin(.drawerOpen) }
            else { performanceSpans.cancel(.drawerOpen) }
            var transaction = Transaction()
            transaction.addAnimationCompletion(criteria: .removed) { [weak self] in
                if !newValue {
                    CavePerformanceFrameTick.onMain { [weak self] in
                        guard let self, self.drawerPresentationRevision == revision else { return }
                        self.drawerClosedRevision = revision
                        self.confirmDestinationFrame()
                    }
                }
                Task { @MainActor [weak self] in
                    guard let self, self.drawerPresentationRevision == revision else { return }
                    self.drawerPresentationReady = true
                }
            }
            withTransaction(transaction) { navigationDrawerOpenValue = newValue }
        }
    }

    var newChatRequested = false
    var chatSearchRequested = false

    /// The active confirmation toast, auto-dismissed by the overlay.
    var toast: ToastMessage?

    /// Show a confirmation toast (replaces any in-flight one). A toast can
    /// carry one optional action — e.g. "Retry" after a failed mutation
    /// (cave-ioswipe.1) — rendered as a button inside the banner.
    func showToast(
        _ text: String,
        systemImage: String = "checkmark.circle.fill",
        style: ToastMessage.Style = .success,
        actionTitle: String? = nil,
        action: (@MainActor () -> Void)? = nil
    ) {
        toast = ToastMessage(
            text: text,
            systemImage: systemImage,
            style: style,
            actionTitle: actionTitle,
            action: action
        )
    }

    /// An optimistic edit failed and was reverted: surface a single error toast
    /// + error haptic so the change doesn't silently snap back. Callers still set
    /// their `*Error` string for any inline display.
    ///
    /// When a `retry` closure is supplied the toast offers a "Retry" button that
    /// re-runs the failed mutation instead of only reverting (cave-ioswipe.1).
    /// The transport layer has already retried transient blips inside
    /// CaveClient, so reaching this point means the write really did not land —
    /// an explicit retry gives the user a way forward.
    func reportRevert(_ what: String, retry: (@MainActor () -> Void)? = nil) {
        showToast(
            "Couldn’t \(what) — reverted",
            systemImage: "exclamationmark.triangle.fill",
            style: .error,
            actionTitle: retry == nil ? nil : "Retry",
            action: retry
        )
        Haptics.error()
    }

    /// A batch that partly landed (cave-ioswipe.2). Says how many of how many
    /// failed, because the old wholesale "reverted" message was actively
    /// misleading here: most of the batch DID take effect server-side, and only
    /// the named few came back.
    func reportPartial(
        _ failed: Int,
        of total: Int,
        verb: String,
        retry: (@MainActor () -> Void)? = nil
    ) {
        showToast(
            "Couldn’t \(verb) \(failed) of \(total) — those were restored",
            systemImage: "exclamationmark.triangle.fill",
            style: .error,
            actionTitle: retry == nil ? nil : "Retry",
            action: retry
        )
        Haptics.error()
    }

    func reportDeletePartial(
        restoredThreads: Int,
        failedSessions: Int,
        totalSessions: Int,
        retry: (@MainActor () -> Void)? = nil
    ) {
        let chats = "\(restoredThreads) chat\(restoredThreads == 1 ? "" : "s")"
        let sessions = "\(failedSessions) of \(totalSessions) server session\(totalSessions == 1 ? "" : "s")"
        showToast(
            "Restored \(chats) — couldn’t delete \(sessions)",
            systemImage: "exclamationmark.triangle.fill",
            style: .error,
            actionTitle: retry == nil ? nil : "Retry",
            action: retry
        )
        Haptics.error()
    }

    enum ThreadOpenFailure: Error, Equatable {
        case projectCatalogUnavailable
        case invalidProjectMetadata

        var toastText: String {
            switch self {
            case .projectCatalogUnavailable:
                return "Refresh Chats to load project context, then try again."
            case .invalidProjectMetadata:
                return "This chat’s project metadata could not be resolved. Refresh Chats or reopen it on your desktop, then try again."
            }
        }

        var systemImage: String {
            switch self {
            case .projectCatalogUnavailable:
                return "arrow.clockwise"
            case .invalidProjectMetadata:
                return "folder.badge.questionmark"
            }
        }
    }

    enum TaskOpenFailure: Error, Equatable {
        case projectCatalogUnavailable
        case invalidProjectMetadata

        var toastText: String {
            switch self {
            case .projectCatalogUnavailable:
                return "Refresh Chats to load project context, then try again."
            case .invalidProjectMetadata:
                return "This task is no longer linked to a registered project. Refresh Tasks or reassign it on your desktop, then try again."
            }
        }

        var systemImage: String {
            switch self {
            case .projectCatalogUnavailable:
                return "arrow.clockwise"
            case .invalidProjectMetadata:
                return "folder.badge.questionmark"
            }
        }
    }

    enum ProjectDestinationFailure: Error, Equatable {
        case projectCatalogUnavailable
        case unknownProject

        var toastText: String {
            switch self {
            case .projectCatalogUnavailable:
                return "Refresh Chats to load project context, then try again."
            case .unknownProject:
                return "This project is no longer registered on this device. Refresh Chats or choose another project, then try again."
            }
        }

        var systemImage: String {
            switch self {
            case .projectCatalogUnavailable:
                return "arrow.clockwise"
            case .unknownProject:
                return "folder.badge.questionmark"
            }
        }
    }

    struct ProjectNavigationFailure: Equatable {
        let toastText: String
        let systemImage: String

        static let threadUnavailable = ProjectNavigationFailure(
            toastText: "This chat is not available on this device yet. Refresh Chats and try again.",
            systemImage: "bubble.left.and.exclamationmark.bubble.right"
        )
        static let taskUnavailable = ProjectNavigationFailure(
            toastText: "This task is not available on this device yet. Refresh Tasks and try again.",
            systemImage: "checklist"
        )
    }

    struct ProjectNavigationFailureState: Equatable {
        let intent: ProjectNavigationIntent
        let failure: ProjectNavigationFailure
    }

    private enum ProjectNavigationResolution {
        case resolved
        case pending
        case failed(ProjectNavigationFailure)
    }

    enum ProjectNavigationSurface: Sendable {
        case projects
        case sessions
        case tasks

        var retryInstruction: String {
            switch self {
            case .projects, .sessions:
                return "Refresh Chats or reconnect, then try again."
            case .tasks:
                return "Refresh Tasks or reconnect, then try again."
            }
        }

        var loadDescription: String {
            switch self {
            case .projects:
                return "project context"
            case .sessions:
                return "Chats"
            case .tasks:
                return "Tasks"
            }
        }

        var failureSystemImage: String {
            switch self {
            case .projects:
                return "folder.badge.questionmark"
            case .sessions:
                return "bubble.left.and.exclamationmark.bubble.right"
            case .tasks:
                return "checklist"
            }
        }
    }

    func currentProjectNavigationConnectionGeneration() -> UInt64? {
        guard connection != nil else { return nil }
        if projectNavigationConnectionGeneration == 0 {
            projectNavigationConnectionGeneration = 1
        }
        return projectNavigationConnectionGeneration
    }

    func advanceProjectNavigationConnectionGeneration() {
        projectNavigationConnectionGeneration = projectNavigationConnectionGeneration == 0
            ? 1
            : projectNavigationConnectionGeneration &+ 1
        projectNavigationKnownGoodConnectionGeneration = nil
        invalidateProjectNavigationHydrations()
    }

    /// Configured project roots used by chat creation and project browsing.
    var projects: [ProjectInfo] = []
    var projectsError: String?
    var projectsLoaded = false

    func markProjectNavigationConnectionKnownGood(generation: UInt64?) {
        guard let generation else { return }
        projectNavigationKnownGoodConnectionGeneration = generation
    }

    func noteProjectNavigationSurfaceAttempt(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) {
        guard let generation else { return }
        clearProjectNavigationFailureToast(matching: lastProjectNavigationFailure)
        lastProjectNavigationFailure = nil
        clearProjectNavigationSurfaceFailure(surface, generation: generation)
        switch surface {
        case .projects:
            projectNavigationProjectsAttemptGeneration = generation
        case .sessions:
            projectNavigationSessionsAttemptGeneration = generation
        case .tasks:
            projectNavigationTasksAttemptGeneration = generation
        }
    }

    func noteProjectNavigationSurfaceSuccess(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) {
        guard let generation else { return }
        markProjectNavigationConnectionKnownGood(generation: generation)
        clearProjectNavigationSurfaceFailure(surface, generation: generation)
        switch surface {
        case .projects:
            projectNavigationProjectsSuccessGeneration = generation
        case .sessions:
            projectNavigationSessionsSuccessGeneration = generation
        case .tasks:
            projectNavigationTasksSuccessGeneration = generation
        }
    }

    func noteProjectNavigationSurfaceFailure(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) {
        guard let generation else { return }
        switch surface {
        case .projects:
            if projectNavigationProjectsAttemptGeneration == generation {
                projectNavigationProjectsAttemptGeneration = nil
            }
            if projectNavigationProjectsSuccessGeneration == generation {
                projectNavigationProjectsSuccessGeneration = nil
            }
            projectNavigationProjectsFailureGeneration = generation
        case .sessions:
            if projectNavigationSessionsAttemptGeneration == generation {
                projectNavigationSessionsAttemptGeneration = nil
            }
            if projectNavigationSessionsSuccessGeneration == generation {
                projectNavigationSessionsSuccessGeneration = nil
            }
            projectNavigationSessionsFailureGeneration = generation
        case .tasks:
            if projectNavigationTasksAttemptGeneration == generation {
                projectNavigationTasksAttemptGeneration = nil
            }
            if projectNavigationTasksSuccessGeneration == generation {
                projectNavigationTasksSuccessGeneration = nil
            }
            projectNavigationTasksFailureGeneration = generation
        }
    }

    private func clearProjectNavigationSurfaceFailure(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) {
        guard let generation else { return }
        switch surface {
        case .projects:
            if projectNavigationProjectsFailureGeneration == generation {
                projectNavigationProjectsFailureGeneration = nil
            }
        case .sessions:
            if projectNavigationSessionsFailureGeneration == generation {
                projectNavigationSessionsFailureGeneration = nil
            }
        case .tasks:
            if projectNavigationTasksFailureGeneration == generation {
                projectNavigationTasksFailureGeneration = nil
            }
        }
    }

    func invalidateProjectNavigationHydrations() {
        projectNavigationProjectsHydration.inFlight = nil
        projectNavigationSessionsHydration.inFlight = nil
        projectNavigationTasksHydration.inFlight = nil
    }

    private func beginProjectNavigationHydration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) -> ProjectNavigationHydrationToken {
        switch surface {
        case .projects:
            return beginProjectNavigationHydration(
                &projectNavigationProjectsHydration,
                generation: generation
            )
        case .sessions:
            return beginProjectNavigationHydration(
                &projectNavigationSessionsHydration,
                generation: generation
            )
        case .tasks:
            return beginProjectNavigationHydration(
                &projectNavigationTasksHydration,
                generation: generation
            )
        }
    }

    private func beginProjectNavigationHydration(
        _ state: inout ProjectNavigationHydrationState,
        generation: UInt64?
    ) -> ProjectNavigationHydrationToken {
        state.nextRequestId &+= 1
        let token = ProjectNavigationHydrationToken(
            generation: generation,
            requestId: state.nextRequestId
        )
        state.inFlight = token
        return token
    }

    @discardableResult
    private func finishProjectNavigationHydration(
        _ surface: ProjectNavigationSurface,
        token: ProjectNavigationHydrationToken
    ) -> Bool {
        switch surface {
        case .projects:
            return finishProjectNavigationHydration(
                token,
                state: &projectNavigationProjectsHydration
            )
        case .sessions:
            return finishProjectNavigationHydration(
                token,
                state: &projectNavigationSessionsHydration
            )
        case .tasks:
            return finishProjectNavigationHydration(
                token,
                state: &projectNavigationTasksHydration
            )
        }
    }

    @discardableResult
    private func finishProjectNavigationHydration(
        _ token: ProjectNavigationHydrationToken,
        state: inout ProjectNavigationHydrationState
    ) -> Bool {
        guard state.inFlight == token else { return true }
        state.inFlight = nil
        return false
    }

    private func projectNavigationSurfaceAttemptedCurrentGeneration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) -> Bool {
        guard let generation else { return false }
        switch surface {
        case .projects:
            return projectNavigationProjectsAttemptGeneration == generation
        case .sessions:
            return projectNavigationSessionsAttemptGeneration == generation
        case .tasks:
            return projectNavigationTasksAttemptGeneration == generation
        }
    }

    private func projectNavigationSurfaceSucceededCurrentGeneration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) -> Bool {
        guard let generation else { return false }
        switch surface {
        case .projects:
            return projectNavigationProjectsSuccessGeneration == generation
        case .sessions:
            return projectNavigationSessionsSuccessGeneration == generation
        case .tasks:
            return projectNavigationTasksSuccessGeneration == generation
        }
    }

    private func projectNavigationSurfaceFailedCurrentGeneration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) -> Bool {
        guard let generation else { return false }
        switch surface {
        case .projects:
            return projectNavigationProjectsFailureGeneration == generation
        case .sessions:
            return projectNavigationSessionsFailureGeneration == generation
        case .tasks:
            return projectNavigationTasksFailureGeneration == generation
        }
    }

    private func projectNavigationSurfaceHydratingCurrentGeneration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?
    ) -> Bool {
        guard let generation else { return false }
        switch surface {
        case .projects:
            return projectNavigationProjectsHydration.inFlight?.generation == generation
        case .sessions:
            return projectNavigationSessionsHydration.inFlight?.generation == generation
        case .tasks:
            return projectNavigationTasksHydration.inFlight?.generation == generation
        }
    }

    private func isProjectNavigationConnectionKnownGood(generation: UInt64?) -> Bool {
        guard let generation else { return false }
        return projectNavigationKnownGoodConnectionGeneration == generation
    }

    private func projectNavigationLoadStillCurrent(generation: UInt64?) -> Bool {
        guard let generation else { return true }
        return currentProjectNavigationConnectionGeneration() == generation
    }

    private func beginCoordinatedLoad<Value>(
        _ state: inout CoordinatedLoadState<Value>,
        generation: UInt64?,
        scope: CoordinatedLoadToken.Scope,
        operation: @escaping @Sendable () async throws -> Value
    ) -> (
        token: CoordinatedLoadToken,
        task: Task<CoordinatedLoadOutput<Value>, Never>
    ) {
        if let inFlight = state.inFlightByScope[scope],
           inFlight.token.generation == generation {
            return inFlight
        }

        state.nextRequestId &+= 1
        let token = CoordinatedLoadToken(
            generation: generation,
            requestId: state.nextRequestId,
            scope: scope
        )
        state.freshest = token
        let task = Task {
            CoordinatedLoadOutput(
                result: await Result.capturing { try await operation() }
            )
        }
        let handle = (token: token, task: task)
        state.inFlightByScope[scope] = handle
        return handle
    }

    private func finishCoordinatedLoad<Value>(
        _ handle: (
            token: CoordinatedLoadToken,
            task: Task<CoordinatedLoadOutput<Value>, Never>
        ),
        state: inout CoordinatedLoadState<Value>
    ) {
        let scope = handle.token.scope
        guard state.inFlightByScope[scope]?.token == handle.token else { return }
        state.inFlightByScope.removeValue(forKey: scope)
    }

    func coordinatedLoadShouldApply<Value>(
        _ token: CoordinatedLoadToken,
        state: CoordinatedLoadState<Value>
    ) -> Bool {
        coordinatedLoadIsCurrentFreshest(token, state: state)
            && state.lastApplied != token
    }

    private func coordinatedLoadIsCurrentFreshest<Value>(
        _ token: CoordinatedLoadToken,
        state: CoordinatedLoadState<Value>
    ) -> Bool {
        projectNavigationLoadStillCurrent(generation: token.generation)
            && state.freshest == token
    }

    func coordinatedSelectionSnapshotIsCurrentFreshest<Value>(
        _ token: CoordinatedLoadToken?,
        state: CoordinatedLoadState<Value>
    ) -> Bool {
        guard let token else { return true }
        return coordinatedLoadIsCurrentFreshest(token, state: state)
    }

    func markCoordinatedLoadApplied<Value>(
        _ token: CoordinatedLoadToken,
        state: inout CoordinatedLoadState<Value>
    ) {
        state.lastApplied = token
    }

    typealias CoordinatedSessionsResult = (
        token: CoordinatedLoadToken,
        result: Result<[SessionRow], any Error>
    )

    func coordinatedSessionsLoad(
        using client: any ProjectContextLoadingClient,
        generation: UInt64?,
        scope: CoordinatedLoadToken.Scope = .standalone
    ) async -> (
        token: CoordinatedLoadToken,
        result: Result<[SessionRow], any Error>
    ) {
        let handle = beginCoordinatedLoad(
            &sessionsLoadState,
            generation: generation,
            scope: scope
        ) {
            // Archived rows are fetched too: the read-side fold needs them to
            // reconcile a thread archived on another client (cave-sve2a).
            try await client.sessions(includeArchived: true)
        }
        let output = await handle.task.value
        finishCoordinatedLoad(handle, state: &sessionsLoadState)
        return (handle.token, output.result)
    }

    private func coordinatedTasksLoad(
        using client: any ProjectContextLoadingClient,
        generation: UInt64?,
        scope: CoordinatedLoadToken.Scope = .standalone
    ) async -> (
        token: CoordinatedLoadToken,
        result: Result<[BoardCard], any Error>
    ) {
        let handle = beginCoordinatedLoad(
            &tasksLoadState,
            generation: generation,
            scope: scope
        ) {
            try await client.tasks()
        }
        let output = await handle.task.value
        finishCoordinatedLoad(handle, state: &tasksLoadState)
        return (handle.token, output.result)
    }

    private func projectNavigationThread(
        for navigationID: String,
        generation: UInt64?
    ) -> ChatThread? {
        let trimmedNavigationID = navigationID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedNavigationID.isEmpty else { return nil }
        if let thread = threads.first(where: { $0.id == trimmedNavigationID }) {
            return thread
        }

        if connection != nil {
            guard projectNavigationSurfaceSucceededCurrentGeneration(.sessions, generation: generation)
            else { return nil }
        } else if !sessionsLoaded {
            return nil
        }

        guard let row = serverSessions.first(where: {
            normalizedSessionID($0.id) == trimmedNavigationID
        }),
        let familiarId = authoritativeFamiliarID(from: row, fallback: nil) else {
            return nil
        }
        return openServerSession(row, familiarId: familiarId)
    }

    private func projectNavigationIntentNeedsHydration(
        _ surface: ProjectNavigationSurface,
        for intent: ProjectNavigationIntent
    ) -> Bool {
        switch surface {
        case .projects, .tasks:
            return false
        case .sessions:
            guard let id = intent.threadId else { return false }
            return !threads.contains { $0.id == id }
        }
    }

    private func revisitPendingProjectNavigation(
        afterStaleHydration surface: ProjectNavigationSurface
    ) {
        guard let intent = pendingProjectNavigationIntent,
              projectNavigationIntentNeedsHydration(surface, for: intent),
              let generation = currentProjectNavigationConnectionGeneration() else { return }
        let shouldHydrate = isProjectNavigationConnectionKnownGood(generation: generation)
            && !projectNavigationSurfaceAttemptedCurrentGeneration(
                surface,
                generation: generation
            )
            && !projectNavigationSurfaceSucceededCurrentGeneration(
                surface,
                generation: generation
            )
            && !projectNavigationSurfaceFailedCurrentGeneration(
                surface,
                generation: generation
            )
            && !projectNavigationSurfaceHydratingCurrentGeneration(
                surface,
                generation: generation
            )
        _ = resolvePendingProjectNavigationIntent(
            attemptHydrationIfNeeded: shouldHydrate
        )
    }

    private func launchProjectNavigationHydration(
        _ surface: ProjectNavigationSurface,
        generation: UInt64?,
        operation: @escaping @MainActor (AppModel) async -> Void
    ) {
        let token = beginProjectNavigationHydration(surface, generation: generation)
        Task { @MainActor [weak self] in
            guard let self else { return }
            await operation(self)
            let stoodDownStale = finishProjectNavigationHydration(
                surface,
                token: token
            )
            if stoodDownStale {
                revisitPendingProjectNavigation(afterStaleHydration: surface)
            }
        }
    }

    func requestOpenContext(for thread: ChatThread) -> Result<ProjectContext, ThreadOpenFailure> {
        guard let projectRoot = thread.projectRoot?
            .trimmingCharacters(in: .whitespacesAndNewlines),
            !projectRoot.isEmpty else {
            return .success(.unassigned)
        }
        guard ProjectContext.openContext(for: projectRoot, in: []) != nil else {
            return .failure(.invalidProjectMetadata)
        }
        guard projectsLoaded || !projects.isEmpty else {
            return .failure(.projectCatalogUnavailable)
        }
        guard let context = ProjectContext.openContext(for: projectRoot, in: projects) else {
            return .failure(.invalidProjectMetadata)
        }
        return .success(context)
    }

    func requestOpenContext(for card: BoardCard) -> Result<ProjectContext, TaskOpenFailure> {
        guard let rawProjectId = card.projectId else {
            return .success(.unassigned)
        }
        let projectId = rawProjectId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !projectId.isEmpty else { return .success(.unassigned) }
        guard projectId == rawProjectId else {
            return .failure(.invalidProjectMetadata)
        }
        guard projectsLoaded || !projects.isEmpty else {
            return .failure(.projectCatalogUnavailable)
        }
        guard let project = project(projectId) else {
            return .success(.unassigned)
        }
        return .success(.project(project))
    }

    func requestOpenContext(
        forProjectID projectId: String?
    ) -> Result<ProjectContext?, ProjectDestinationFailure> {
        guard let projectId = projectId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !projectId.isEmpty else {
            return .success(nil)
        }
        guard projectsLoaded || !projects.isEmpty else {
            return .failure(.projectCatalogUnavailable)
        }
        guard let project = project(projectId) else {
            return .failure(.unknownProject)
        }
        return .success(.project(project))
    }

    func validatedOpenContext(for thread: ChatThread) -> ProjectContext? {
        switch requestOpenContext(for: thread) {
        case .success(let context):
            return context
        case .failure:
            return nil
        }
    }

    func canOpen(_ thread: ChatThread) -> Bool {
        threadOpenFailure(for: thread) == nil
    }

    func threadOpenFailure(for thread: ChatThread) -> ThreadOpenFailure? {
        switch requestOpenContext(for: thread) {
        case .success:
            return nil
        case .failure(.projectCatalogUnavailable):
            // Cached history stays readable; dispatch has a separate access gate.
            return nil
        case .failure(let failure):
            return failure
        }
    }

    private func reportProjectNavigationFailure(
        _ failure: ProjectNavigationFailure,
        for intent: ProjectNavigationIntent
    ) {
        let state = ProjectNavigationFailureState(intent: intent, failure: failure)
        guard lastProjectNavigationFailure != state else { return }
        lastProjectNavigationFailure = state
        showToast(
            failure.toastText,
            systemImage: failure.systemImage,
            style: .warning
        )
    }

    private func clearProjectNavigationFailureToast(
        matching state: ProjectNavigationFailureState?
    ) {
        guard let state, state.intent == pendingProjectNavigationIntent, let toast else { return }
        guard toast.style == .warning,
              toast.text == state.failure.toastText,
              toast.systemImage == state.failure.systemImage else { return }
        self.toast = nil
    }

    private func hydrateProjectNavigationIfNeeded(for intent: ProjectNavigationIntent) {
        guard intent.resolvedDestination != .tasks else { return }
        let generation = currentProjectNavigationConnectionGeneration()
        let canHydrateRemotely = isProjectNavigationConnectionKnownGood(generation: generation)

        if canHydrateRemotely,
           projectNavigationIntentNeedsHydration(.sessions, for: intent),
           !projectNavigationSurfaceAttemptedCurrentGeneration(.sessions, generation: generation),
           !projectNavigationSurfaceHydratingCurrentGeneration(.sessions, generation: generation),
           sessionLoadingClient != nil {
            launchProjectNavigationHydration(.sessions, generation: generation) { app in
                await app.loadSessions(preservingSelection: true)
            }
        }
    }

    @discardableResult
    func beginProjectNavigation(_ intent: ProjectNavigationIntent) -> Bool {
        pendingPairingDestination = nil
        pendingPairingDestinationLease = nil
        pendingProjectNavigationIntent = intent
        lastProjectNavigationFailure = nil
        return resolvePendingProjectNavigationIntent(attemptHydrationIfNeeded: true)
    }

    @discardableResult
    func resolvePendingProjectNavigationIntent(
        attemptHydrationIfNeeded: Bool = false
    ) -> Bool {
        guard let intent = pendingProjectNavigationIntent else { return false }
        guard intent.resolvedDestination != .tasks else {
            pendingProjectNavigationIntent = nil
            cardToOpen = nil
            showDesktopOnlyDestination()
            return false
        }
        if intent.entity == nil, intent.projectId != nil {
            pendingProjectNavigationIntent = nil
            showDesktopOnlyDestination("Project navigation")
            return false
        }
        if attemptHydrationIfNeeded {
            hydrateProjectNavigationIfNeeded(for: intent)
        }
        switch resolveProjectNavigation(intent) {
        case .resolved:
            clearProjectNavigationFailureToast(matching: lastProjectNavigationFailure)
            pendingProjectNavigationIntent = nil
            lastProjectNavigationFailure = nil
            return true
        case .pending:
            return false
        case .failed(let failure):
            reportProjectNavigationFailure(failure, for: intent)
            return false
        }
    }

    private func projectNavigationHydrationFailure(
        _ surface: ProjectNavigationSurface,
        for intent: ProjectNavigationIntent
    ) -> ProjectNavigationFailure {
        ProjectNavigationFailure(
            toastText: "Couldn’t load \(surface.loadDescription) while opening \(intent.targetDescription). \(surface.retryInstruction)",
            systemImage: surface.failureSystemImage
        )
    }

    private func resolveProjectNavigation(_ intent: ProjectNavigationIntent) -> ProjectNavigationResolution {
        let navigationGeneration = currentProjectNavigationConnectionGeneration()

        switch intent.entity {
        case .thread(let threadId)?:
            guard let thread = projectNavigationThread(
                for: threadId,
                generation: navigationGeneration
            ) else {
                if navigationGeneration != nil {
                    if projectNavigationSurfaceFailedCurrentGeneration(
                        .sessions,
                        generation: navigationGeneration
                    ) {
                        return .failed(projectNavigationHydrationFailure(.sessions, for: intent))
                    }
                    return (threadsHydrated
                        && projectNavigationSurfaceSucceededCurrentGeneration(
                            .sessions,
                            generation: navigationGeneration
                        ))
                        ? .failed(.threadUnavailable)
                        : .pending
                }
                return threadsHydrated ? .failed(.threadUnavailable) : .pending
            }
            switch requestOpenContext(for: thread) {
            case .success(let context):
                completeProjectNavigation(intent, context: context, thread: thread)
                return .resolved
            case .failure(.projectCatalogUnavailable):
                // Reading a cached transcript is not send authorization.
                completeProjectNavigation(intent, context: nil, thread: thread)
                return .resolved
            case .failure(let failure):
                return .failed(ProjectNavigationFailure(
                    toastText: failure.toastText,
                    systemImage: failure.systemImage
                ))
            }

        case .task(let taskId)?:
            if navigationGeneration != nil,
               projectNavigationSurfaceFailedCurrentGeneration(
                .tasks,
                generation: navigationGeneration
               ) {
                return .failed(projectNavigationHydrationFailure(.tasks, for: intent))
            }
            if navigationGeneration != nil,
               !projectNavigationSurfaceSucceededCurrentGeneration(
                .tasks,
                generation: navigationGeneration
               ) {
                return .pending
            }
            guard let card = tasks.first(where: { $0.id == taskId }) else {
                if navigationGeneration != nil {
                    return projectNavigationSurfaceSucceededCurrentGeneration(
                        .tasks,
                        generation: navigationGeneration
                    ) ? .failed(.taskUnavailable) : .pending
                }
                return tasksLoaded ? .failed(.taskUnavailable) : .pending
            }
            if navigationGeneration != nil,
               card.projectId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false,
               projectNavigationSurfaceFailedCurrentGeneration(
                .projects,
                generation: navigationGeneration
               ) {
                return .failed(projectNavigationHydrationFailure(.projects, for: intent))
            }
            if navigationGeneration != nil,
               card.projectId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false,
               !projectNavigationSurfaceSucceededCurrentGeneration(
                .projects,
                generation: navigationGeneration
               ) {
                return .pending
            }
            switch requestOpenContext(for: card) {
            case .success(let context):
                completeProjectNavigation(intent, context: context, card: card)
                return .resolved
            case .failure(.projectCatalogUnavailable):
                return .pending
            case .failure(let failure):
                return .failed(ProjectNavigationFailure(
                    toastText: failure.toastText,
                    systemImage: failure.systemImage
                ))
            }

        case nil:
            completeProjectNavigation(intent, context: nil)
            return .resolved
        }
    }

    func completeProjectNavigation(
        _ intent: ProjectNavigationIntent,
        context: ProjectContext?,
        thread: ChatThread? = nil,
        card: BoardCard? = nil
    ) {
        selectedTab = intent.resolvedDestination
        if let thread {
            threadToOpen = thread
        }
        if let card {
            cardToOpen = card
        }
    }

    private func announceProjectNavigationSwitch(
        to context: ProjectContext,
        for intent: ProjectNavigationIntent
    ) {
        let announcement: String
        switch intent.entity {
        case .thread?:
            announcement = "Opened chat in \(context.displayName)"
        case .task?:
            announcement = "Opened task in \(context.displayName)"
        case nil:
            announcement = "Switched to \(context.displayName)"
        }
#if canImport(UIKit)
        UIAccessibility.post(notification: .announcement, argument: announcement)
#endif
    }

    /// Open the bound object without changing the ambient legacy project filter.
    @discardableResult
    func requestOpen(_ thread: ChatThread) -> Bool {
        beginProjectNavigation(ProjectNavigationIntent(
            entity: .thread(id: thread.id),
            destination: .chats,
            projectId: projectContext(for: thread).projectId
        ))
    }
    /// Switch the visible conversation to one chosen in the session picker.
    ///
    /// Re-choosing the conversation already open is a no-op: routing it through
    /// `requestOpen` would tear down and rebuild the very chat being looked at,
    /// losing scroll position for no gain. Returns whether a switch was
    /// actually requested, so the caller can skip its haptic when nothing moved.
    @discardableResult
    func switchConversation(to chosen: ChatThread, currentThreadId: String?) -> Bool {
        guard chosen.id != currentThreadId else { return false }
        return requestOpen(chosen)
    }

    /// Ask the Tasks destination to open a card's detail (selects Tasks first).
    @discardableResult
    func requestOpenTask(_ card: BoardCard) -> Bool {
        requestOpenTask(id: card.id, projectId: card.projectId)
    }

    /// Open a task projected by a bounded dashboard response. The dashboard
    /// intentionally does not duplicate the complete BoardCard shape; Tasks
    /// owns the authoritative detail load after this navigation handoff.
    @discardableResult
    func requestOpenTask(id: String, projectId: String?) -> Bool {
        beginProjectNavigation(ProjectNavigationIntent(
            entity: .task(id: id),
            destination: .tasks,
            projectId: projectId
        ))
    }

    @discardableResult
    func requestOpenDestination(_ destination: AppTab, projectId: String? = nil) -> Bool {
        beginProjectNavigation(ProjectNavigationIntent(
            destination: destination,
            projectId: projectId
        ))
    }

    func showDesktopOnlyDestination(_ destination: String = "Tasks") {
        showToast(
            "\(destination) is desktop-only. Open Coven Cave on your desktop; iOS supports Chats and Settings.",
            systemImage: "desktopcomputer",
            style: .warning
        )
    }

    @discardableResult
    func requestOpenProjectSearchResult(_ project: ProjectInfo) -> Bool {
        requestOpenDestination(selectedTab.projectSearchReturnDestination, projectId: project.id)
    }

    @discardableResult
    func requestOpenServerSession(
        _ row: SessionRow,
        fallbackFamiliarId: String? = nil,
        loadHistory shouldLoadHistory: Bool = true
    ) -> Bool {
        guard let familiarId = authoritativeFamiliarID(from: row, fallback: fallbackFamiliarId)
            ?? fallbackFamiliarId
            ?? row.familiarId
        else {
            showToast(
                "Refresh Chats to load this chat, then try again.",
                systemImage: "arrow.clockwise",
                style: .warning
            )
            return false
        }

        let thread = openServerSession(row, familiarId: familiarId, loadHistory: shouldLoadHistory)
        return requestOpen(thread)
    }

    /// Resolve a free-text familiar reference (id or display name, fuzzy) to a
    /// familiar — used by `/familiar <name>`.
    func resolveFamiliar(_ query: String) -> Familiar? {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return nil }
        if let exact = familiars.first(where: { $0.id.lowercased() == q
            || $0.displayName.lowercased() == q }) { return exact }
        return familiars.first { $0.displayName.lowercased().contains(q)
            || $0.id.lowercased().contains(q) }
    }

    var tasks: [BoardCard] = []
    var tasksError: String?
    var tasksLoaded = false

    // MARK: - Task ↔ chat links

    /// cardId → local thread id. The iOS-immediate source of truth for the
    /// task↔chat relationship: it works before a server `sessionId` exists
    /// (a brand-new chat), and for group threads. When a thread does have a
    /// server session, `card.sessionId` is PATCHed too so the link is visible
    /// on the desktop/web board. Persisted to `cave-card-links.json`.
    var cardThreadLinks: [String: String] = [:]

    // MARK: - Reminders

    var reminders: [Reminder] = []
    var remindersError: String?
    var remindersLoaded = false

    // MARK: - Projects

    var projectContext: ProjectContext?
    var projectContextError: String?
    var projectMembership = ProjectMembershipIndex()
    var projectMembershipLoaded = false
    @ObservationIgnored var projectContextSelectionSource: ProjectContextSelectionSource?

    var chatAccessIsCurrent: Bool {
        projectsLoaded && projectMembershipLoaded && projectContextError == nil
    }

    func chatAccessIsCurrent(projectRoot: String?, familiarIds: [String]) -> Bool {
        let targets = Set(familiarIds)
        guard chatAccessIsCurrent,
              let projectRoot,
              projectRoot == projectRoot.trimmingCharacters(in: .whitespacesAndNewlines),
              !targets.isEmpty,
              targets.allSatisfy({ !$0.isEmpty && $0 == $0.trimmingCharacters(in: .whitespacesAndNewlines) }),
              case .project(let project)? = ProjectContext.openContext(for: projectRoot, in: projects),
              project.root == projectRoot
        else { return false }
        return targets.allSatisfy { projectMembership.contains($0, in: project) }
    }

    @discardableResult
    func requireCurrentChatAccess() -> Bool {
        guard chatAccessIsCurrent else {
            showToast(
                "Chat access is unavailable. Refresh Chats to verify project access, then try again.",
                systemImage: "arrow.clockwise",
                style: .warning
            )
            return false
        }
        return true
    }

    @discardableResult
    func requireCurrentChatAccess(projectRoot: String?, familiarIds: [String]) -> Bool {
        guard requireCurrentChatAccess() else { return false }
        guard chatAccessIsCurrent(projectRoot: projectRoot, familiarIds: familiarIds) else {
            showToast(
                "This chat's project access could not be verified for every participant. Refresh access or open New chat to choose a project.",
                systemImage: "lock.shield",
                style: .warning
            )
            return false
        }
        return true
    }

    var activeProject: ProjectInfo? {
        guard case .project(let selected)? = projectContext else { return nil }
        return projects.first { $0.id == selected.id } ?? selected
    }

    var activeProjectRoot: String? {
        activeProject?.root
    }

    var canStartProjectChats: Bool {
        // Presentation is always available; New Chat verifies its own access.
        true
    }

    func projectContext(for thread: ChatThread) -> ProjectContext {
        ProjectContext.openContext(for: thread.projectRoot, in: projects) ?? .unassigned
    }

    func projectContext(for session: SessionRow) -> ProjectContext {
        ProjectContext.context(for: session.projectRoot, in: projects)
    }

    func isRecoveryOnlyThread(_ thread: ChatThread) -> Bool {
        projectContext(for: thread) == .unassigned && !thread.canChangeProject
    }

    enum ForwardingRouteDisposition: Equatable {
        case allowed
        case recoveryOnly
        case needsProjectSelection
    }

    func forwardingRouteDisposition(
        from source: ChatThread,
        to destination: ChatThread
    ) -> ForwardingRouteDisposition {
        if isRecoveryOnlyThread(source) || isRecoveryOnlyThread(destination) {
            return .recoveryOnly
        }
        if !destination.canSendMessages {
            return .needsProjectSelection
        }
        return .allowed
    }

    var chatThreads: [ChatThread] {
        let executionIDs = Set(serverSessions.filter(\.isFlowRun).map(\.id))
        return threads.filter {
            !$0.isFlowRun && executionIDs.isDisjoint(with: $0.sessionIds.values)
        }
    }

    var chatServerSessions: [SessionRow] {
        serverSessions.filter { !$0.isGeneratedRun }
    }

    /// Archived counterpart of `chatServerSessions`. The chat list feeds both
    /// into `ChatListSnapshot`, which owns the archived filter, so the
    /// "Show archived" count stays honest about server-only rows (#5429).
    var chatArchivedServerSessions: [SessionRow] {
        archivedServerSessions.filter { !$0.isGeneratedRun }
    }

    /// Thread-reflection review runs, which `chatServerSessions` drops with
    /// every other generated run. Only the chat list's collapsed Reflections
    /// section reads these. Archived rows ride along so a local thread hydrated
    /// from an archived reflection is still recognized and kept out of the
    /// live list; the snapshot shows active reflections only.
    var threadReflectionSessions: [SessionRow] {
        (serverSessions + archivedServerSessions).filter(\.isThreadReflection)
    }

    var projectThreads: [ChatThread] {
        guard let projectContext else { return [] }
        return chatThreads.filter { projectContext.matches(thread: $0, registeredProjects: projects) }
    }

    var projectServerSessions: [SessionRow] {
        guard let projectContext else { return [] }
        return chatServerSessions.filter { projectContext.matches(session: $0, registeredProjects: projects) }
    }

    var projectTasks: [BoardCard] {
        guard let projectContext else { return [] }
        return tasks.filter { projectContext.matches(task: $0, registeredProjects: projects) }
    }

    var projectFamiliars: [Familiar] {
        guard let projectContext else { return [] }
        switch projectContext {
        case .project(let selected):
            let projectId = activeProject?.id ?? selected.id
            let allowed = projectMembership.familiarIDs(forProjectID: projectId)
            guard !allowed.isEmpty else { return [] }
            return familiars.filter { allowed.contains($0.id) }
        case .unassigned:
            let byID = Dictionary(
                familiars.map { ($0.id, $0) },
                uniquingKeysWith: { first, _ in first }
            )
            let ids = ProjectContext.unassignedFamiliarIDs(
                threads: chatThreads,
                sessions: chatServerSessions,
                tasks: tasks,
                registeredProjects: projects
            )
            return ids.compactMap { byID[$0] }
        }
    }

    var projectMostRecentThread: ChatThread? {
        projectThreads
            .filter { !$0.archived }
            .max { $0.updatedAt < $1.updatedAt }
    }

    func projectRecentThreads(limit: Int = 5) -> [ChatThread] {
        Array(
            projectThreads
                .filter { !$0.archived }
                .sorted {
                    if $0.pinned != $1.pinned { return $0.pinned }
                    return $0.updatedAt > $1.updatedAt
                }
                .prefix(limit)
        )
    }

    func directThreads(for familiarId: String, in context: ProjectContext) -> [ChatThread] {
        chatThreads
            .filter { context.matches(thread: $0, registeredProjects: projects) }
            .filter { !$0.isGroup && $0.familiarIds == [familiarId] }
            .sorted { a, b in
                if a.pinned != b.pinned { return a.pinned }
                return a.updatedAt > b.updatedAt
            }
    }

    func landingDirectThread(for familiarId: String, in context: ProjectContext) -> ChatThread? {
        directThreads(for: familiarId, in: context).first { !$0.archived }
    }

    func serverOnlySessions(for familiarId: String, in context: ProjectContext) -> [SessionRow] {
        let bound = Set(
            threads
                .filter { context.matches(thread: $0, registeredProjects: projects) }
                .flatMap { $0.sessionIds.values }
                .filter { !$0.isEmpty }
        )
        return serverSessions
            .filter {
                context.matches(session: $0, registeredProjects: projects)
                    && $0.familiarId == familiarId
                    && $0.archivedAt == nil
                    && !bound.contains($0.id)
                    && !$0.isGeneratedRun
            }
            .newestFirstByUpdatedAt()
    }

    func threadCount(for familiarId: String, in context: ProjectContext) -> Int {
        directThreads(for: familiarId, in: context).count
            + serverOnlySessions(for: familiarId, in: context).count
    }

    func lastActivity(for familiarId: String, in context: ProjectContext) -> Date? {
        let local = directThreads(for: familiarId, in: context).map(\.updatedAt)
        let server = serverOnlySessions(for: familiarId, in: context).compactMap {
            caveParseISO($0.updatedAt)
        }
        return (local + server).max()
    }

    func globalDirectThreads(for familiarId: String) -> [ChatThread] {
        chatThreads
            .filter { !$0.isGroup && $0.familiarIds == [familiarId] }
            .sorted { a, b in
                if a.pinned != b.pinned { return a.pinned }
                return a.updatedAt > b.updatedAt
            }
    }

    private func globalDirectThreadContexts(for familiarId: String) -> [ProjectContext] {
        Array(
            Set(
                globalDirectThreads(for: familiarId)
                    .filter { !$0.archived }
                    .map(projectContext(for:))
            )
        )
        .sorted { lhs, rhs in
            switch (lhs, rhs) {
            case (.project(let left), .project(let right)):
                return ProjectInfo.precedesInNameOrder(left, right)
            case (.project, .unassigned):
                return true
            case (.unassigned, .project):
                return false
            case (.unassigned, .unassigned):
                return false
            }
        }
    }

    func globalLandingDirectThread(for familiarId: String) -> ChatThread? {
        globalDirectThreadContexts(for: familiarId)
            .compactMap { landingDirectThread(for: familiarId, in: $0) }
            .max { lhs, rhs in
                if lhs.updatedAt == rhs.updatedAt { return lhs.id < rhs.id }
                return lhs.updatedAt < rhs.updatedAt
            }
    }

    func globalServerOnlySessions(for familiarId: String) -> [SessionRow] {
        let bound = Set(threads.flatMap { $0.sessionIds.values }.filter { !$0.isEmpty })
        return serverSessions
            .filter {
                $0.familiarId == familiarId
                    && $0.archivedAt == nil
                    && !bound.contains($0.id)
                    && !$0.isGeneratedRun
            }
            .newestFirstByUpdatedAt()
    }

    func globalThreadCount(for familiarId: String) -> Int {
        globalDirectThreads(for: familiarId).count
            + globalServerOnlySessions(for: familiarId).count
    }

    func globalLastActivity(for familiarId: String) -> Date? {
        let local = globalDirectThreads(for: familiarId).map(\.updatedAt)
        let server = globalServerOnlySessions(for: familiarId).compactMap {
            caveParseISO($0.updatedAt)
        }
        return (local + server).max()
    }

    func projectDirectThreads(for familiarId: String) -> [ChatThread] {
        guard let projectContext else { return [] }
        return directThreads(for: familiarId, in: projectContext)
    }

    func projectLandingDirectThread(for familiarId: String) -> ChatThread? {
        guard let projectContext else { return nil }
        return landingDirectThread(for: familiarId, in: projectContext)
    }

    func projectServerOnlySessions(for familiarId: String) -> [SessionRow] {
        guard let projectContext else { return [] }
        return serverOnlySessions(for: familiarId, in: projectContext)
    }

    func projectThreadCount(for familiarId: String) -> Int {
        guard let projectContext else { return 0 }
        return threadCount(for: familiarId, in: projectContext)
    }

    func projectLastActivity(for familiarId: String) -> Date? {
        guard let projectContext else { return nil }
        return lastActivity(for: familiarId, in: projectContext)
    }

    func projectHasUnread(_ familiarId: String) -> Bool {
        guard let projectContext,
              let seen = familiarViewDate(for: familiarId, in: projectContext),
              let activity = projectLastActivity(for: familiarId) else { return false }
        return activity > seen
    }

    /// Recently used chat roots, newest first and de-duplicated. Project
    /// pickers filter this list against the current familiar-scoped response.
    var recentProjectRoots: [String] {
        var seen = Set<String>()
        return threads
            .sorted { $0.updatedAt > $1.updatedAt }
            .compactMap(\.projectRoot)
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    // MARK: - Appearance (desktop theme)

    /// App-chrome palette mirrored from the desktop's published theme
    /// (`GET /api/theme`). Starts at the built-in look and is replaced once the
    /// desktop theme loads.
    var chrome: ChromePalette = .fallback

    /// The desktop's currently-published theme id + light/dark mode, mirrored
    /// from the last `GET /api/theme`. Drives the Settings theme picker's
    /// selected state so the active card is highlighted. `nil` until a theme
    /// loads (disconnected / pre-poll).
    var publishedThemeId: String?
    var publishedMode: String?

    /// True while a phone-initiated theme override is in flight, so the picker
    /// can show progress and ignore double-taps.
    var publishingTheme = false

    /// Fetch the desktop theme and adopt its palette. Best-effort: on any
    /// failure the current palette stands, so there's no flash back to the
    /// fallback when a poll briefly can't reach the desktop.
    func loadTheme() async {
        guard let client else { return }
        let configurationGeneration = connectionConfigurationGeneration
        if let snapshot = try? await client.fetchTheme() {
            guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
            adopt(snapshot)
        }
    }

    // MARK: - Operator profile

    /// The human operator's profile (`GET /api/profile`), mirrored from the
    /// desktop so the operator's own chat turns show their name/avatar instead
    /// of a generic "You". `nil` until it loads (disconnected / pre-fetch).
    var operatorProfile: OperatorProfile?

    /// Name to show for the operator's messages — the profile name, or "You".
    var operatorDisplayName: String { operatorProfile?.displayName ?? "You" }

    /// Server avatar image source for the operator, or `nil` when none is set (the
    /// UI falls back to name initials). Cache-busted by the profile's mtime.
    var operatorAvatarSource: CaveImageSource? {
        guard let client, operatorProfile?.avatarPresent == true else { return nil }
        return client.operatorAvatarSource(updatedAt: operatorProfile?.avatarUpdatedAt)
    }

    /// Fetch the operator profile. Best-effort: on failure the last snapshot
    /// stands (chat keeps showing the current name rather than flashing to
    /// "You" on a transient poll miss), mirroring `loadTheme`.
    func loadOperatorProfile() async {
        guard let client else { return }
        let configurationGeneration = connectionConfigurationGeneration
        if let profile = try? await client.operatorProfile() {
            guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
            if operatorProfile != profile { operatorProfile = profile }
        }
    }

    /// Apply a fetched/published snapshot: refresh the chrome palette and record
    /// the active theme id + mode for the picker. Only assigns on change so an
    /// unchanged poll stays a cheap no-op (no needless view invalidation).
    func adopt(_ snapshot: ThemeSnapshot) {
        let next = ChromePalette(snapshot: snapshot)
        if next != chrome { chrome = next }
        if publishedThemeId != snapshot.themeId { publishedThemeId = snapshot.themeId }
        if publishedMode != snapshot.mode { publishedMode = snapshot.mode }
    }

    /// Override the desktop's active theme from the phone (`PUT /api/theme`).
    /// The desktop adopts the preset and re-publishes resolved tokens; we adopt
    /// the returned snapshot immediately so the phone re-themes without waiting
    /// for the next 20s poll. Best-effort — a failed write leaves the current
    /// theme untouched and surfaces `false` so the caller can flag it.
    @discardableResult
    func setDesktopTheme(themeId: String, mode: String) async -> Bool {
        guard let client else { return false }
        let configurationGeneration = connectionConfigurationGeneration
        publishingTheme = true
        defer { publishingTheme = false }
        guard let snapshot = try? await client.publishTheme(themeId: themeId, mode: mode) else {
            return false
        }
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return false }
        adopt(snapshot)
        // The desktop resolves the real hex tokens asynchronously after it
        // adopts; re-poll shortly so the phone upgrades from the preset's
        // bundled swatch to the desktop's exact palette.
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            await self?.loadTheme()
        }
        return true
    }

    var client: CaveClient? {
        guard let connection else { return nil }
        let generation = connectionConfigurationGeneration
        return CaveClient(connection: connection, session: clientSession,
                          onConversationAccessDenied: { [weak self] sessionId in
            guard let self else { return }
            try await self.purgeDeniedConversation(sessionId, connection: connection, generation: generation)
        })
    }

    private func purgeDeniedConversation(_ sessionId: String, connection: CaveConnection,
                                         generation: UInt64) async throws {
        // A delayed response from a replaced host cannot invalidate its successor.
        // Cancellation alone does not undo an access denial already received.
        guard connectionConfigurationGeneration == generation, self.connection == connection else { return }
        revokedConversationIDs.insert(sessionId)
        removeAccessRevokedThreads()
        let removed = try await threadStore.purgeConversation(sessionId: sessionId,
                                                              snapshotIDs: revokedThreadIDs)
        guard connectionConfigurationGeneration == generation, self.connection == connection else { return }
        revokedThreadIDs.formUnion(removed)
        removeAccessRevokedThreads()
    }

    private func removeAccessRevokedThreads() {
        let affected = threads.filter {
            $0.isAccessRevoked || revokedThreadIDs.contains($0.id) || revokedConversationIDs.contains($0.id)
                || $0.sessionIds.values.contains(where: { revokedConversationIDs.contains($0) })
                || !$0.flowSessionIds.isDisjoint(with: revokedConversationIDs)
        }
        guard !affected.isEmpty else { return }
        for thread in affected {
            revokedThreadIDs.insert(thread.id)
            threadDrafts.removeValue(forKey: thread.id)
            thread.revokeAccess()
        }
        // Also runs on late hydration/rollback assignments, so a new instance
        // created from an old snapshot cannot bypass the held-object fence.
        threads.removeAll { $0.isAccessRevoked }
    }

    /// Drop cached model state for a familiar on the current host. Every model
    /// change calls this before its request and again once it settles. Before,
    /// so a reopen during the request cannot reuse or join the old state. After,
    /// so a read that raced the request cannot keep the pre-change answer.
    func invalidateChatModelStates(familiarId: String) {
        guard let host = connection?.host else { return }
        chatModelStates.invalidate(host: host, familiarId: familiarId)
    }

    /// The model-state cache key for the current host, or nil when there is no
    /// connection to read from.
    func chatModelStateKey(familiarId: String, sessionId: String?) -> ChatModelStateCache.Key? {
        guard let host = connection?.host else { return nil }
        return ChatModelStateCache.Key(host: host, familiarId: familiarId, sessionId: sessionId)
    }

    var coreResourceClient: (any AppModelCoreResourceClient)? {
        guard let connection else { return nil }
        return coreResourceClientFactory(connection)
    }

    var sessionLoadingClient: (any ProjectContextLoadingClient)? {
        if let coreResourceClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    private var taskLoadingClient: (any ProjectContextLoadingClient)? {
        if let coreResourceClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    var serverSessionMutatingClient: (any ServerSessionMutatingClient)? {
        if let coreResourceClient = coreResourceClient as? any ServerSessionMutatingClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    var taskSessionUpdatingClient: (any TaskSessionUpdatingClient)? {
        if let coreResourceClient = coreResourceClient as? any TaskSessionUpdatingClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    var taskFieldsUpdatingClient: (any TaskFieldsUpdatingClient)? {
        if let coreResourceClient = coreResourceClient as? any TaskFieldsUpdatingClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    var taskProjectUpdatingClient: (any TaskProjectUpdatingClient)? {
        if let coreResourceClient = coreResourceClient as? any TaskProjectUpdatingClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    var reminderClient: (any ReminderManagingClient)? {
        if let coreResourceClient = coreResourceClient as? any ReminderManagingClient {
            return coreResourceClient
        }
        if let client {
            return client
        }
        return nil
    }

    #if DEBUG
    @ObservationIgnored var previewChatProjects: [ProjectInfo]?
    #endif
    @ObservationIgnored let projectContextDefaults: UserDefaults
    @ObservationIgnored let widgetSnapshotDefaults: UserDefaults?
    @ObservationIgnored private let coreResourceClientFactory: @Sendable (CaveConnection) -> any AppModelCoreResourceClient
    /// Tests inject a `URLProtocol`-backed session to count what `client`
    /// sends. Production leaves it nil, which keeps `CaveClient`'s shared
    /// pooled REST session.
    @ObservationIgnored private let clientSession: URLSession?
    @ObservationIgnored let reminderNotificationScheduler: any ReminderNotificationScheduling
    @ObservationIgnored let baseURLDiscoverer: @Sendable ([URL]) async -> DiscoveryOutcome
    @ObservationIgnored private let threadStore: ThreadSnapshotStore
    @ObservationIgnored private let threadSnapshotLoader: @Sendable () async -> [ThreadSnapshot]
    /// Incremented for every context load (and on host reset/disconnect) so a
    /// stale completion can never overwrite newer project membership/selection.
    @ObservationIgnored var projectContextLoadNonce: UInt64 = 0
    @ObservationIgnored var sessionsLoadState = CoordinatedLoadState<[SessionRow]>()
    @ObservationIgnored var tasksLoadState = CoordinatedLoadState<[BoardCard]>()
    @ObservationIgnored private var projectNavigationConnectionGeneration: UInt64 = 0
    @ObservationIgnored private var projectNavigationKnownGoodConnectionGeneration: UInt64?
    @ObservationIgnored private var projectNavigationProjectsAttemptGeneration: UInt64?
    @ObservationIgnored private var projectNavigationProjectsSuccessGeneration: UInt64?
    @ObservationIgnored private var projectNavigationProjectsFailureGeneration: UInt64?
    @ObservationIgnored private var projectNavigationSessionsAttemptGeneration: UInt64?
    @ObservationIgnored private var projectNavigationSessionsSuccessGeneration: UInt64?
    @ObservationIgnored private var projectNavigationSessionsFailureGeneration: UInt64?
    @ObservationIgnored private var projectNavigationTasksAttemptGeneration: UInt64?
    @ObservationIgnored private var projectNavigationTasksSuccessGeneration: UInt64?
    @ObservationIgnored private var projectNavigationTasksFailureGeneration: UInt64?

    var canLoadChatProjects: Bool {
        #if DEBUG
        if previewChatProjects != nil { return true }
        #endif
        return client != nil
    }

    var canRecoverChatProjectConnection: Bool {
        #if DEBUG
        if previewChatProjects != nil { return false }
        #endif
        return connection != nil
    }

    func loadChatProjects(familiarIds: [String]) async throws -> [ProjectInfo] {
        #if DEBUG
        if let previewChatProjects {
            return previewChatProjects
        }
        #endif

        guard let client else { throw CaveError.notConfigured }
        return try await client.projects(familiarIds: familiarIds)
    }

    /// familiarId → when its chats were last viewed. A familiar reads as
    /// "unread" when its latest activity is newer than this. Persisted.
    var familiarViews: [String: Date] = [:]
    var threadViews: [String: Date] = [:]

    func familiarViewKey(for familiarId: String, in context: ProjectContext?) -> String {
        guard let context else { return familiarId }
        return "\(context.id)|\(familiarId)"
    }

    func familiarViewDate(for familiarId: String, in context: ProjectContext?) -> Date? {
        familiarViews[familiarViewKey(for: familiarId, in: context)]
    }

    /// threadId → the operator's unsent composer draft, mirrored from the
    /// per-thread UserDefaults keys so list rows can badge drafted threads
    /// without hitting UserDefaults on every row render. Seeded on hydrate,
    /// kept current by the composer's debounced persistence.
    var threadDrafts: [String: String] = [:]

    init(
        defaults: UserDefaults = .standard,
        restoreLocalState: Bool = true,
        loadPersistedConnection: Bool = true,
        isPerformanceFixture: Bool = false,
        performanceRecorder: CavePerformanceRecorder? = nil,
        threadStoreURL: URL? = nil,
        widgetSnapshotDefaults: UserDefaults? = nil,
        threadSnapshotLoader: (@Sendable () async -> [ThreadSnapshot])? = nil,
        coreResourceClientFactory: @escaping @Sendable (CaveConnection) -> any AppModelCoreResourceClient = {
            CaveClient(connection: $0)
        },
        clientSession: URLSession? = nil,
        reminderNotificationScheduler: any ReminderNotificationScheduling = SystemReminderNotificationScheduler(),
        baseURLDiscoverer: @escaping @Sendable ([URL]) async -> DiscoveryOutcome = { candidates in
            await AppModel.discoverBaseURL(candidates)
        },
        eventSocket: CaveEventSocket? = nil,
        eventCapabilityLoader: (@Sendable (CaveConnection) async -> CaveEventCapability)? = nil,
        eventEndpointResolver: (@MainActor (CaveConnection) -> CaveEventSocket.Endpoint?)? = nil
    ) {
        self.eventEndpointResolver = eventEndpointResolver ?? { CaveEventPlaneEndpoint.make(connection: $0) }
        self.eventSocket = eventSocket ?? CaveEventSocket()
        self.eventCapabilityLoader = eventCapabilityLoader ?? { connection in
            // Discovery or decoding failure is off: polling carries on.
            (try? await CaveClient(connection: connection).eventCapability()) ?? .off
        }
        let performanceRecorder = performanceRecorder ?? .shared
        let threadStore = ThreadSnapshotStore(url: threadStoreURL ?? AppModel.threadsFileURL)
        self.performanceRecorder = performanceRecorder
        self.performanceSpans = CavePerformanceSpanLifecycle(recorder: performanceRecorder)
        self.isPerformanceFixture = isPerformanceFixture
        self.projectContextDefaults = defaults
        self.widgetSnapshotDefaults = widgetSnapshotDefaults
        self.threadStore = threadStore
        self.threadSnapshotLoader = threadSnapshotLoader ?? {
            (try? await threadStore.load()) ?? []
        }
        self.coreResourceClientFactory = coreResourceClientFactory
        #if DEBUG
        self.clientSession = clientSession ?? NativeActivityRecoveryPreview.sessionIfRequested()
            ?? ToolOutputPreview.sessionIfRequested() ?? ChatSendPreview.sessionIfRequested()
        #else
        self.clientSession = clientSession
        #endif
        self.reminderNotificationScheduler = reminderNotificationScheduler
        self.baseURLDiscoverer = baseURLDiscoverer
        connection = loadPersistedConnection && !isPerformanceFixture ? CaveConnection.load(defaults: defaults) : nil
        if connection != nil {
            projectNavigationConnectionGeneration = 1
        }
        pendingProjectNavigationIntent = (isPerformanceFixture ? nil : ProcessInfo.processInfo.environment["CAVE_OPEN_THREAD"])
            .map { ProjectNavigationIntent(entity: .thread(id: $0), destination: .chats) }
        if !restoreLocalState {
            threadsHydrated = true
        }
        #if DEBUG
        if let fixture = NativeActivityRecoveryPreview.configuration {
            configureNativeActivityRecoveryPreview(fixture)
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-connecting") {
            connection = CaveConnection(host: "cave-desktop.example")
            connectionState = .checking
            isConnectingPreview = true
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-project-context-gate") {
            connection = CaveConnection(host: "cave-desktop.example")
            connectionState = .projectContextRequired
            projectContextError = "Choose a project in Cave before opening it on this device."
            isConnectingPreview = true
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-design-closeout") {
            isConnectingPreview = true
            configureDesignCloseoutPreview()
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-long-chat-scroll-jump") {
            isConnectingPreview = true
            configureLongChatScrollPreview(
                id: "ui-preview-long-chat-scroll-jump",
                title: "Long Scroll Jump Chat",
                delayedHistory: false
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-long-chat-scroll") {
            isConnectingPreview = true
            configureLongChatScrollPreview(
                id: "ui-preview-long-chat-scroll",
                title: "Long Scroll Chat",
                delayedHistory: false
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-large-rich-chat-scroll") {
            isConnectingPreview = true
            configureRichChatScrollPreview(
                id: "ui-preview-large-rich-chat-scroll", title: "Large Rich Scroll Chat",
                streamsLatest: false, historyCount: 1_000
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-rich-chat-scroll") {
            isConnectingPreview = true
            configureRichChatScrollPreview(
                id: "ui-preview-rich-chat-scroll",
                title: "Rich Scroll Chat",
                streamsLatest: false
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-rich-completing-chat-scroll") {
            isConnectingPreview = true
            configureRichChatScrollPreview(
                id: "ui-preview-rich-completing-chat-scroll", title: "Completing Rich Chat",
                streamsLatest: true, streamTicks: 4, completionMarker: "Completion marker n8v2"
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-rich-streaming-chat-scroll") {
            isConnectingPreview = true
            configureRichChatScrollPreview(
                id: "ui-preview-rich-streaming-chat-scroll",
                title: "Rich Streaming Chat",
                streamsLatest: true
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        if ProcessInfo.processInfo.arguments.contains("--ui-preview-delayed-long-chat-scroll") {
            isConnectingPreview = true
            configureLongChatScrollPreview(
                id: "ui-preview-delayed-long-chat-scroll",
                title: "Delayed Scroll Chat",
                delayedHistory: true
            )
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        // Deterministic native screenshot fixture for the canonical empty-chat
        // surface. Launch with `--ui-preview-empty-chat` and
        // `CAVE_OPEN_THREAD=ui-preview-empty-chat`; release builds never carry
        // fixture state and the preview never touches the saved thread store.
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-empty-chat") {
            isConnectingPreview = true
            configureEmptyChatPreview()
            if ProcessInfo.processInfo.arguments.contains("--ui-preview-second-thread") {
                // A second conversation with the same familiar, so the session
                // switcher has somewhere to switch *to*. Without it the picker
                // lists one row and a UI test cannot tell a working switch
                // apart from the dead-end it replaced.
                threads.append(
                    ChatThread(
                        id: "ui-preview-second-chat",
                        title: "Chat with Nyx on Jul 27",
                        familiarIds: ["nyx"],
                        projectRoot: threads.first?.projectRoot
                    )
                )
            }
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }

        // Sibling fixture for the agent-activity trail — a settled turn whose
        // steps cover every status a tool row can carry. Launch with
        // `--ui-preview-tool-activity` and
        // `CAVE_OPEN_THREAD=ui-preview-tool-activity`.
        if ProcessInfo.processInfo.arguments.contains("--ui-preview-tool-activity") {
            isConnectingPreview = true
            configureToolActivityPreview()
            _ = resolvePendingProjectNavigationIntent()
            ChatTurnNotifier.shared.app = self
            return
        }
        #endif
        if restoreLocalState {
            // Threads hydrate off-main via the store — no file I/O in init.
            hydrateThreadsTask = Task { await self.hydrateThreads() }
            loadCardLinks()
            loadFamiliarViews()
        }
        if connection != nil { connectionState = .checking }
        ChatTurnNotifier.shared.app = self
    }


    func familiar(_ id: String) -> Familiar? {
        // Read the observed roster even for a miss: arrival/removal must still
        // invalidate rows that previously had no familiar to display.
        let roster = familiars
        guard let index = familiarIndex[id] else { return nil }
        return roster[index]
    }

    func project(_ id: String) -> ProjectInfo? {
        projects.first { $0.id == id }
    }

    /// Switch the canonical application context without disturbing the current
    /// destination. Later tasks will route surfaces through this state; for now
    /// it persists the chosen context and clears any pending cross-surface handoff.
    func switchProject(to context: ProjectContext) {
        let preservedTab = selectedTab
        switch context {
        case .project(let selected):
            if let current = projects.first(where: { $0.id == selected.id }) {
                applyProjectContextSelection(.project(current), source: .user)
            } else {
                applyProjectContextSelection(.project(selected), source: .user)
            }
        case .unassigned:
            applyProjectContextSelection(.unassigned, source: .user)
        }
        persistProjectContextSelection(projectContext)
        threadToOpen = nil
        cardToOpen = nil
        newChatRequested = false
        chatSearchRequested = false
        selectedTab = preservedTab
        // applyProjectContextSelection already seeded this context's familiars.
        // Seeding again re-derived projectFamiliars — for Unassigned a scan of
        // every thread, session and task — a second time on each tap.
        publishWidgetSnapshot()
    }

    func loadTasks() async {
        guard let client = taskLoadingClient else { return }
        await loadTasks(using: client)
    }

    func loadTasks(using client: any ProjectContextLoadingClient) async {
        let configurationGeneration = connectionConfigurationGeneration
        let navigationGeneration = currentProjectNavigationConnectionGeneration()
        noteProjectNavigationSurfaceAttempt(.tasks, generation: navigationGeneration)
        let load = await coordinatedTasksLoad(
            using: client,
            generation: navigationGeneration
        )
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration),
              coordinatedLoadShouldApply(load.token, state: tasksLoadState) else { return }
        markCoordinatedLoadApplied(load.token, state: &tasksLoadState)

        switch load.result {
        case .success(let loadedTasks):
            tasks = activeTaskMutationsOverlaying(loadedTasks)
            tasksError = nil
            noteProjectNavigationSurfaceSuccess(.tasks, generation: navigationGeneration)
        case .failure(let error):
            tasksError = handleSurfaceError(error)
            noteProjectNavigationSurfaceFailure(.tasks, generation: navigationGeneration)
        }
        tasksLoaded = true
        // A task that finished on the desktop should drop its Lock Screen activity.
        await LiveActivityManager.shared.reconcile(tasks)
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
        _ = resolvePendingProjectNavigationIntent(
            attemptHydrationIfNeeded: tasksError == nil
        )
        publishWidgetSnapshot()
    }

    // MARK: - Task & Enhance state (methods in AppModel+Tasks.swift)

    /// Live tally of the Enhance run in flight; nil when none is running.
    var enhanceTasksTally: EnhanceTasksTally?
    var enhancingTasks: Bool { enhanceTasksTally != nil }
    var enhanceTasksRun: Task<Void, Never>?

    /// Per-card+field single-flight coordination for task mutations.
    @ObservationIgnored let taskMutationCoordinator = TaskMutationCoordinator()
    @ObservationIgnored var taskFieldGenerations: [String: [TaskMutationField: Int]] = [:]
    @ObservationIgnored var nextTaskMutationGeneration = 0

    // MARK: - Deep links & pairing intent state (methods in AppModel+Reminders.swift)

    var deepLink: DeepLink?
    var pendingPairingIntent: PairingIntent?
    var pendingPairingDestination: PairingIntent?
    var pendingPairingDestinationLease: ConnectionDispatchLease?

    // MARK: - Connection & queued-flush state (methods in AppModel+Connection.swift)

    @ObservationIgnored var flushingQueued = false
    @ObservationIgnored var queuedMessageFlushTask: Task<Void, Never>?
    @ObservationIgnored var queuedMessageFlushID: UUID?

    // MARK: - Sessions (server-side, for per-familiar thread lists)

    /// Chat sessions known to the server (`GET /api/sessions/list`) — including
    /// conversations started on the desktop/web that have no local thread yet.
    /// Merged with on-device threads to build each familiar's thread list.
    var serverSessions: [SessionRow] = []
    /// Archived server rows, kept apart from `serverSessions` because every
    /// existing consumer of that property expects the active-only view. The
    /// chat list still needs them: an archived server-only conversation that
    /// lived nowhere would vanish from the phone the moment it was archived,
    /// with no way back (#5429).
    var archivedServerSessions: [SessionRow] = []
    var sessionsError: String?
    var sessionsLoaded = false

    @ObservationIgnored var lastSessionsLoadedAt: Date?
    // Session loading & task-chat linking methods live in AppModel+Sessions.swift

    // MARK: - Thread & server-session write state (methods in AppModel+Threads.swift)

    struct ServerSessionWrite {
        let token: UInt64
        let task: Task<Void, Never>
    }

    @ObservationIgnored var serverSessionWrites: [String: ServerSessionWrite] = [:]
    @ObservationIgnored var nextServerSessionWriteToken: UInt64 = 0
    @ObservationIgnored var threadFlagWrites: [String: Task<Void, Never>] = [:]

    // MARK: - Persistence

    private static var threadsFileURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("cave-threads.json")
    }

    /// Pending debounced thread-persist flush. Not observable state.
    @ObservationIgnored private var persistThreadsTask: Task<Void, Never>?

    /// The in-flight snapshot write, kept separate from the debounce timer
    /// above (cave-2cpo). Two things need it: a newer flush must be able to
    /// supersede a stale write rather than race it, and a lifecycle caller must
    /// be able to await durability. `ThreadSnapshotStore` is an actor, so two
    /// saves can never interleave — but actors make no FIFO promise, so without
    /// this the OLDER snapshot could still resume last and overwrite newer
    /// state on disk.
    @ObservationIgnored private var threadWriteTask: Task<Bool, Never>?

    /// Guards against saving before the async `hydrateThreads()` restore has
    /// settled. Without it, a background/flush that fires before hydration
    /// publishes would snapshot the not-yet-hydrated (possibly empty) `threads`
    /// array and overwrite the user's snapshot file with nothing. Set true once
    /// the load settles — including the load-failure/empty path, where later
    /// saves are legitimate.
    @ObservationIgnored var threadsHydrated = false
    @ObservationIgnored var hydrateThreadsTask: Task<Void, Never>?

    func persistThreads() {
        // Debounce: many call sites (message send/receive, edits, archive,
        // reorder) fire in quick bursts. Encoding every thread + message to
        // JSON and writing to disk on each call — on the main thread — was a
        // needless hitch. Coalesce bursts into one write shortly after the last
        // change, and do the encode + write off the main thread.
        persistThreadsTask?.cancel()
        persistThreadsTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            self?.flushThreads()
        }
    }

    /// Snapshot on the main actor (cheap value-type map), then hand the encode
    /// + atomic write to the store actor. Call directly when an immediate flush
    /// is required (e.g. app moving to the background).
    func flushThreads() {
        // Never persist before hydration settles — see `threadsHydrated`.
        guard threadsHydrated else { return }
        persistThreadsTask?.cancel()
        persistThreadsTask = nil
        let snapshots = threads.map(\.snapshot)
        // Supersede, then chain (cave-2cpo). Cancelling lets `save`'s entry
        // `checkCancellation` drop a write that has not started, and awaiting
        // the superseded task before saving means writes land in CALL order —
        // the actor alone only guarantees they do not overlap, not which one
        // wins. Without both, a burst could leave the older snapshot on disk.
        let previous = threadWriteTask
        previous?.cancel()
        threadWriteTask = Task.detached(priority: .utility) { [threadStore] in
            _ = await previous?.value
            do {
                try await threadStore.save(snapshots)
                return true
            } catch {
                return false
            }
        }
    }

    /// Flush and await the write. The scene-phase handler uses this when the
    /// app leaves the foreground: `flushThreads()` alone returns the instant
    /// the task is spawned, so the process could be suspended before the bytes
    /// reach disk — which is exactly the durability the caller believed it had.
    @discardableResult
    func flushThreadsAndWait() async -> Bool {
        flushThreads()
        return await threadWriteTask?.value ?? false
    }

    /// One-shot restore at launch: load off-main via the store and publish the
    /// decoded threads in a single assignment. Threads created before the load
    /// lands (unlikely, launch-fast) are kept — restored ones merge in by id.
    func hydrateThreads() async {
        let snapshots = await threadSnapshotLoader()
        // The load has settled: from here on saves can no longer clobber an
        // unread snapshot file, so flushes are safe even if we restored nothing.
        defer {
            threadsHydrated = true
            _ = resolvePendingProjectNavigationIntent()
        }
        guard !snapshots.isEmpty else { return }
        let existing = Set(threads.map(\.id))
        let restored = snapshots
            .filter { !existing.contains($0.id) }
            .map { ChatThread(snapshot: $0) }
        guard !restored.isEmpty else { return }
        threads = (threads + restored).sorted { $0.updatedAt > $1.updatedAt }
        seedThreadDrafts()
    }

    private var cardLinksFileURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("cave-card-links.json")
    }

    func persistCardLinks() {
        do {
            let data = try JSONEncoder().encode(cardThreadLinks)
            try data.write(to: cardLinksFileURL, options: .atomic)
        } catch {
            // Non-fatal: best-effort persistence.
        }
    }

    private func loadCardLinks() {
        guard let data = try? Data(contentsOf: cardLinksFileURL),
              let map = try? JSONDecoder().decode([String: String].self, from: data) else {
            return
        }
        cardThreadLinks = map
    }

    private var familiarViewsFileURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("cave-familiar-views.json")
    }

    func persistFamiliarViews() {
        do {
            let data = try JSONEncoder().encode(familiarViews)
            try data.write(to: familiarViewsFileURL, options: .atomic)
        } catch {
            // Non-fatal: best-effort persistence.
        }
    }

    private func loadFamiliarViews() {
        guard let data = try? Data(contentsOf: familiarViewsFileURL),
              let views = try? JSONDecoder().decode([String: Date].self, from: data) else {
            return
        }
        familiarViews = views
    }
}

