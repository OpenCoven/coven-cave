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

    private static func normalized(_ value: String?) -> String? {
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
    @ObservationIgnored private let eventCapabilityLoader: @Sendable (CaveConnection) async -> CaveEventCapability
    @ObservationIgnored private let eventEndpointResolver: @MainActor (CaveConnection) -> CaveEventSocket.Endpoint?
    @ObservationIgnored private var eventSubscription: CaveEventSocket.SubscriptionToken?
    @ObservationIgnored private var eventPlaneGeneration = 0
    @ObservationIgnored private(set) var eventRouter: CaveEventRefreshRouter?
    /// The socket's latest health, for diagnostics and callers that may one
    /// day pause a poll a topic covers.
    private(set) var eventPlaneHealth = CaveEventSocket.Health(mode: .off, state: .disabled, readyTopics: [])
    private(set) var managedPairingBaseURL: URL?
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
    private let connectionMonitor = NWPathMonitor()
    private let connectionMonitorQueue = DispatchQueue(label: "ai.opencoven.cave.connection-monitor")
    private var connectionMonitorStarted = false
    /// One lifecycle-owned recovery worker replaces the old path callback,
    /// foreground retry, RootView heartbeat, and ConnectionView retry ticker.
    /// A separate cancellable sleeper lets a real signal wake the worker from
    /// jittered backoff without spawning a second probe loop.
    @ObservationIgnored private var connectionSupervisorTask: Task<Void, Never>?
    @ObservationIgnored private var connectionSupervisorDelayTask: Task<Bool, Never>?
    @ObservationIgnored private var connectionSupervisorDelayID: UUID?
    @ObservationIgnored private var connectionSupervisorGeneration: UInt64 = 0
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
    @ObservationIgnored private var disconnectRefreshCancellationTask: Task<Void, Never>?
    @ObservationIgnored private var connectionSupervisorActive = false
    @ObservationIgnored private var connectionPathAvailable = true
    @ObservationIgnored private var connectionSupervisorRefreshProfile = false
    /// Single-flight for `refreshConnection`: overlapping reconnect signals
    /// (foreground probe, path monitor, pill tap, retry tickers) collapse
    /// into one discovery sweep instead of stacking probes.
    @ObservationIgnored private let refreshCoordinator = ConnectionRefreshCoordinator()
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
    @ObservationIgnored private var revokedThreadIDs: Set<String> = []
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

    private func advanceProjectNavigationConnectionGeneration() {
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

    private func markProjectNavigationConnectionKnownGood(generation: UInt64?) {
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

    private func invalidateProjectNavigationHydrations() {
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
    private func adopt(_ snapshot: ThemeSnapshot) {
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

    private var sessionLoadingClient: (any ProjectContextLoadingClient)? {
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
    @ObservationIgnored private var previewChatProjects: [ProjectInfo]?
    #endif
    @ObservationIgnored let projectContextDefaults: UserDefaults
    @ObservationIgnored let widgetSnapshotDefaults: UserDefaults?
    @ObservationIgnored private let coreResourceClientFactory: @Sendable (CaveConnection) -> any AppModelCoreResourceClient
    /// Tests inject a `URLProtocol`-backed session to count what `client`
    /// sends. Production leaves it nil, which keeps `CaveClient`'s shared
    /// pooled REST session.
    @ObservationIgnored private let clientSession: URLSession?
    @ObservationIgnored let reminderNotificationScheduler: any ReminderNotificationScheduling
    @ObservationIgnored private let baseURLDiscoverer: @Sendable ([URL]) async -> DiscoveryOutcome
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

    private func familiarViewKey(for familiarId: String, in context: ProjectContext?) -> String {
        guard let context else { return familiarId }
        return "\(context.id)|\(familiarId)"
    }

    private func familiarViewDate(for familiarId: String, in context: ProjectContext?) -> Date? {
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

    #if DEBUG
    private func configureNativeActivityRecoveryPreview(_ fixture: NativeActivityRecoveryPreview.Configuration) {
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

    private func configureEmptyChatPreview() {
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

    private func configureLongChatScrollPreview(id: String, title: String, delayedHistory: Bool) {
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
    private func configureRichChatScrollPreview(id: String, title: String, streamsLatest: Bool, historyCount: Int = 40,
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
    private func configureDesignCloseoutPreview() {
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
                    text: "The iOS design closeout is ready for review."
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
    private func configureToolActivityPreview() {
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
                familiarIds: ["nyx"],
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
    private func timelinePreviewMessage(_ original: DisplayMessage, completed: Bool) -> DisplayMessage {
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

    private func seedPreviewProjectContext() {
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
    #endif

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

    // MARK: - Connection lifecycle

    @discardableResult
    func configure(host: String, token: String? = nil) async -> ConnectionDispatchLease? {
        guard !isPerformanceFixture else { return nil }
        guard !Task.isCancelled else { return nil }
        // Revoke every owner of the previous authority before touching its
        // credential. A refresh can already be past discovery and suspended in
        // bootstrap/token renewal, where cancelling the coordinator alone no
        // longer reaches it; the configuration epoch fences those continuations.
        disconnectRefreshCancellationTask?.cancel()
        disconnectRefreshCancellationTask = nil
        stopConnectionSupervisorWorker()
        cancelQueuedMessageFlush()
        NotificationCenter.default.post(name: .caveImageAuthorityChanged, object: nil)
        connectionConfigurationGeneration &+= 1
        let transitionGeneration = connectionConfigurationGeneration
        invalidateProjectContextLoads()
        await refreshCoordinator.cancelActiveRefresh()
        // A newer configure/disconnect may have taken ownership while actor
        // cancellation suspended this call. The older transition must not save
        // credentials or overwrite the newer endpoint when it resumes.
        guard !Task.isCancelled else { return nil }
        guard connectionConfigurationLeaseIsCurrent(transitionGeneration) else { return nil }

        let conn = CaveConnection(host: host)
        managedPairingBaseURL = nil
        let trimmedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let hostIsExplicitURL = trimmedHost.lowercased().hasPrefix("http://") || trimmedHost.lowercased().hasPrefix("https://")
        let hostHasExplicitPort = !hostIsExplicitURL && trimmedHost.contains(":")
        let isSameEndpoint = (hostIsExplicitURL || hostHasExplicitPort)
            ? (connection?.baseURL == conn.baseURL)
            : (connection?.baseURL?.host?.lowercased() == conn.baseURL?.host?.lowercased())
        if let token, CaveConnection.isManagedDeviceCredential(token) {
            do {
                guard let baseURL = conn.baseURL else { throw CaveError.notConfigured }
                try DeviceAccessStore.activate(credential: token, baseURL: baseURL)
            } catch {
                connectionState = .needsAuth(error.localizedDescription)
                return nil
            }
        } else if let token {
            CaveConnection.saveAccessToken(token, for: conn.baseURL)
        } else if CaveConnection.shouldClearStoredCredential(
            suppliedToken: token,
            isSameEndpoint: isSameEndpoint,
            nextURL: conn.baseURL
        ) {
            // Never retain a credential when an uncredentialed configuration
            // changes authority or downgrades the same authority to remote HTTP.
            CaveConnection.saveAccessToken(nil)
        }
        // Work may have been scheduled while cancellation of the old discovery
        // coordinator was awaiting its owner. Advance once more so anything
        // that captured that transition epoch/old client is also fenced.
        cancelQueuedMessageFlush()
        NotificationCenter.default.post(name: .caveImageAuthorityChanged, object: nil)
        connectionConfigurationGeneration &+= 1
        let configuredGeneration = connectionConfigurationGeneration
        invalidateProjectContextLoads()
        advanceProjectNavigationConnectionGeneration()
        if !isSameEndpoint {
            resetHostScopedStateForNewConnection()
        }

        connection = conn
        conn.save(defaults: projectContextDefaults)
        await refreshConnection()
        guard connectionConfigurationLeaseIsCurrent(configuredGeneration),
              connection != nil else { return nil }
        requestConnectionRecovery(.foreground)
        return captureConnectionDispatchLease()
    }

    private func resetHostScopedStateForNewConnection() {
        invalidateProjectNavigationHydrations()
        invalidateProjectContextLoads()
        familiars = []
        familiarsError = nil
        familiarsLoaded = false
        serverSessions = []
        // The archived store is host-scoped exactly like the active one. Leaving
        // it behind would show the previous Cave's archived conversations under
        // the new host, and leave them there if the first load fails (#5430).
        archivedServerSessions = []
        // These tasks hold a CaveClient for the endpoint being left. Their
        // results are moot now, and the generation fence below stops a late one
        // from writing into the new host's state.
        for write in serverSessionWrites.values { write.task.cancel() }
        serverSessionWrites = [:]
        sessionsError = nil
        sessionsLoaded = false
        lastSessionsLoadedAt = nil
        tasks = []
        tasksError = nil
        tasksLoaded = false
        reminders = []
        remindersError = nil
        remindersLoaded = false
        projects = []
        projectsError = nil
        projectsLoaded = false
        applyProjectContextSelection(nil, source: nil)
        projectContextError = nil
        projectMembership = ProjectMembershipIndex()
        projectMembershipLoaded = false
        chrome = .fallback
        publishedThemeId = nil
        publishedMode = nil
        operatorProfile = nil
    }

    func disconnect() {
        guard !isPerformanceFixture else { return }
        // An in-flight probe's outcome is moot once the endpoint is gone; the
        // post-probe `connection != nil` guard in refreshConnection catches
        // any that already resolved.
        disconnectRefreshCancellationTask?.cancel()
        stopConnectionSupervisorWorker()
        cancelQueuedMessageFlush()
        NotificationCenter.default.post(name: .caveImageAuthorityChanged, object: nil)
        connectionConfigurationGeneration &+= 1
        advanceProjectNavigationConnectionGeneration()
        pendingPairingDestination = nil
        pendingPairingDestinationLease = nil
        invalidateProjectNavigationHydrations()
        invalidateProjectContextLoads()
        CaveConnection.clear(defaults: projectContextDefaults)
        managedPairingBaseURL = nil
        connection = nil
        familiars = []
        familiarsLoaded = false
        applyProjectContextSelection(nil, source: nil)
        projectContextError = nil
        projectMembership = ProjectMembershipIndex()
        projectMembershipLoaded = false
        connectionState = .unconfigured
        let coordinator = refreshCoordinator
        disconnectRefreshCancellationTask = Task {
            await coordinator.cancelActiveRefreshIfCallerCurrent()
        }
    }

    private func invalidateProjectContextLoads() {
        projectContextLoadNonce &+= 1
    }

    func startConnectionSupervisor() {
        guard !isPerformanceFixture else { return }
        guard !connectionMonitorStarted else { return }
        connectionMonitorStarted = true
        connectionMonitor.pathUpdateHandler = { [weak self] path in
            let pathAvailable = ConnectionPathPolicy.allowsAttempt(path.status)
            Task { @MainActor [weak self] in
                await self?.updateConnectionPath(available: pathAvailable)
            }
        }
        connectionMonitor.start(queue: connectionMonitorQueue)
    }

    /// Scene lifecycle is another signal, not another retry loop. The one
    /// supervisor sleeps while the app is backgrounded; BGAppRefreshTask owns
    /// a separate single maintenance ping when iOS grants background time.
    // MARK: - Event plane (#5867)

    /// Read the capability for the current connection and point the socket at
    /// it. iOS follows `rolloutMode.ios` only; anything unusable is `off`.
    func refreshEventPlane() async {
        eventPlaneGeneration += 1
        let generation = eventPlaneGeneration
        guard !isPerformanceFixture, let connection else {
            await eventSocket.configure(endpoint: nil, mode: .off)
            return
        }
        await ensureEventSubscription()
        guard let endpoint = eventEndpointResolver(connection) else {
            await eventSocket.configure(endpoint: nil, mode: .off)
            return
        }
        let capability = await eventCapabilityLoader(connection)
        // The pairing changed, or a newer refresh started, while the
        // capability was in flight.
        guard generation == eventPlaneGeneration, self.connection == connection else { return }
        await eventSocket.configure(endpoint: endpoint, mode: capability.iosMode)
    }

    private func disableEventPlane(ifGeneration generation: Int) async {
        guard generation == eventPlaneGeneration else { return }
        await eventSocket.configure(endpoint: nil, mode: .off)
    }

    private func ensureEventSubscription() async {
        guard eventSubscription == nil else { return }
        let router = CaveEventRefreshRouter(loaders: .init(
            sessions: { [weak self] in await self?.loadSessions(preservingSelection: true) },
            tasks: { [weak self] in await self?.loadTasks() },
            tasksLoaded: { [weak self] in self?.tasksLoaded ?? false },
            familiars: { [weak self] in await self?.loadFamiliars() },
            daemon: { [weak self] in self?.requestConnectionRecovery(.streamFailure) }
        ))
        eventRouter = router
        await eventSocket.setHealthHandler { [weak self] health in
            await MainActor.run { self?.eventPlaneHealth = health }
        }
        eventSubscription = await eventSocket.subscribe(topics: [.sessions, .board, .familiars, .daemon]) { [weak router] event in
            await MainActor.run { router?.receive(event) }
        }
    }

    func setConnectionSupervisorActive(_ active: Bool) async {
        guard !isPerformanceFixture else { return }
        connectionSupervisorActive = active
        await eventSocket.setSceneActive(active)
        if active {
            requestConnectionRecovery(.foreground)
        } else {
            stopConnectionSupervisorWorker()
            // The coordinator owns the actual discovery Task. Cancelling only
            // the supervisor handle would let that probe keep loading state in
            // the background and race the one-shot BGAppRefresh pass.
            await refreshCoordinator.cancelActiveRefresh()
        }
    }

    /// Internal, not private, so tests can drive a path edge without a monitor.
    func updateConnectionPath(available: Bool) async {
        connectionPathAvailable = available
        guard connection != nil else { connectionState = .unconfigured; return }
        if available {
            requestConnectionRecovery(.networkAvailable)
        } else {
            stopConnectionSupervisorWorker()
            if case .needsAuth = connectionState { return }
            connectionState = .unreachable(.diagnosis(for: .offline))
            await refreshCoordinator.cancelActiveRefresh()
        }
    }

    /// Wake (or start) the only automatic recovery worker. If it is currently
    /// backing off, cancelling only its sleeper makes the real signal probe
    /// immediately; an in-flight probe is already the work this trigger wants.
    func requestConnectionRecovery(_ trigger: ConnectionRecoveryTrigger) {
        guard !isPerformanceFixture else { return }
        if case .foreground = trigger {
            connectionSupervisorRefreshProfile = true
        }
        guard connectionSupervisorActive, connectionPathAvailable else { return }
        guard connection != nil else { connectionState = .unconfigured; return }
        switch connectionState {
        case .needsAuth, .projectContextRequired, .unconfigured:
            return
        default:
            break
        }

        connectionSupervisorDelayTask?.cancel()
        guard connectionSupervisorTask == nil else { return }
        connectionSupervisorGeneration &+= 1
        let generation = connectionSupervisorGeneration
        connectionSupervisorTask = Task { @MainActor [weak self] in
            await self?.runConnectionSupervisor(generation: generation)
        }
    }

    private func stopConnectionSupervisorWorker() {
        connectionSupervisorGeneration &+= 1
        connectionSupervisorDelayTask?.cancel()
        connectionSupervisorDelayTask = nil
        connectionSupervisorDelayID = nil
        connectionSupervisorTask?.cancel()
        connectionSupervisorTask = nil
    }

    /// Cancellation alone is not a sufficient fence: a URLSession completion
    /// can resume after a scene/path transition has already minted a newer
    /// worker. Every post-await side effect also proves it still owns the
    /// current supervisor generation.
    private func supervisorLeaseIsCurrent(_ generation: UInt64) -> Bool {
        !Task.isCancelled
            && connectionSupervisorActive
            && connectionPathAvailable
            && connectionSupervisorGeneration == generation
    }

    private func refreshLeaseIsCurrent(_ generation: UInt64?) -> Bool {
        guard !Task.isCancelled else { return false }
        guard let generation else { return true }
        return supervisorLeaseIsCurrent(generation)
    }

    func connectionConfigurationLeaseIsCurrent(_ generation: UInt64) -> Bool {
        !Task.isCancelled && connectionConfigurationGeneration == generation
    }

    func captureConnectionDispatchLease() -> ConnectionDispatchLease {
        ConnectionDispatchLease(
            generation: connectionConfigurationGeneration,
            baseURL: connection?.baseURL
        )
    }

    func connectionDispatchLeaseIsCurrent(_ lease: ConnectionDispatchLease) -> Bool {
        connectionConfigurationLeaseIsCurrent(lease.generation)
            && connection?.baseURL == lease.baseURL
    }

    /// A live-send checkpoint owns network authority only while its captured
    /// endpoint epoch remains current on both sides of the disk suspension.
    /// Rollback persistence deliberately uses `flushThreadsAndWait()` directly
    /// instead, because it must still land after this lease is revoked.
    func persistThreadsBeforeDispatch(for lease: ConnectionDispatchLease) async -> Bool {
        guard connectionDispatchLeaseIsCurrent(lease),
              requireCurrentChatAccess() else { return false }
        let persisted = await flushThreadsAndWait()
        return persisted && connectionDispatchLeaseIsCurrent(lease) && requireCurrentChatAccess()
    }

    private func refreshLeaseIsCurrent(
        _ supervisorGeneration: UInt64?,
        configurationGeneration: UInt64
    ) -> Bool {
        connectionConfigurationLeaseIsCurrent(configurationGeneration)
            && refreshLeaseIsCurrent(supervisorGeneration)
    }

    private func runConnectionSupervisor(generation: UInt64) async {
        defer {
            if connectionSupervisorGeneration == generation {
                connectionSupervisorDelayTask = nil
                connectionSupervisorDelayID = nil
                connectionSupervisorTask = nil
            }
        }

        var failureCount = 0
        var probeImmediately = true
        while supervisorLeaseIsCurrent(generation) {
            guard connectionSupervisorActive, connectionPathAvailable,
                  connection != nil else { return }
            switch connectionState {
            case .needsAuth, .projectContextRequired, .unconfigured:
                return
            default:
                break
            }

            let delaySeconds: Double
            if probeImmediately {
                delaySeconds = 0
                probeImmediately = false
            } else if connectionState == .connected {
                delaySeconds = ConnectionRetryPolicy.heartbeatSeconds
            } else {
                delaySeconds = ConnectionRetryPolicy.delaySeconds(
                    afterFailureCount: max(failureCount, 1),
                    jitter: Double.random(in: 0.8...1.2)
                )
            }

            if delaySeconds > 0 {
                let nanoseconds = UInt64(delaySeconds * 1_000_000_000)
                let sleeper = Task<Bool, Never> {
                    do {
                        try await Task.sleep(nanoseconds: nanoseconds)
                        return true
                    } catch {
                        return false
                    }
                }
                let sleeperID = UUID()
                connectionSupervisorDelayTask = sleeper
                connectionSupervisorDelayID = sleeperID
                _ = await sleeper.value
                // A canceled old continuation may resume after a replacement
                // generation installed its own backoff sleeper. It may clear
                // only the exact slot it created, never the new worker's handle.
                if connectionSupervisorGeneration == generation,
                   connectionSupervisorDelayID == sleeperID {
                    connectionSupervisorDelayTask = nil
                    connectionSupervisorDelayID = nil
                }
                guard supervisorLeaseIsCurrent(generation) else { return }
                guard connectionSupervisorActive, connectionPathAvailable,
                      connection != nil else { return }
            }

            // Healthy foreground heartbeats stay cheap and do not reload any
            // surfaces. A miss becomes degraded first, preserving cached UI,
            // then falls through to the normal discovery/relocation path.
            if connectionState == .connected {
                var heartbeatAnswered = false
                if let client {
                    heartbeatAnswered = await client.ping()
                }
                guard supervisorLeaseIsCurrent(generation) else { return }
                if heartbeatAnswered {
                    if connectionSupervisorRefreshProfile {
                        connectionSupervisorRefreshProfile = false
                        await loadOperatorProfile()
                        guard supervisorLeaseIsCurrent(generation) else { return }
                    }
                    await refreshAccessTokenIfNeeded {
                        self.supervisorLeaseIsCurrent(generation)
                    }
                    guard supervisorLeaseIsCurrent(generation) else { return }
                    flushQueuedMessages()
                    failureCount = 0
                    continue
                }
                guard connectionState == .connected else { continue }
                connectionState = .degraded(.generic)
            }

            await refreshConnection(
                reloadLoadedSurfaces: shouldReloadLoadedSurfaces,
                quiet: true,
                supervisorGeneration: generation
            )
            guard supervisorLeaseIsCurrent(generation) else { return }
            switch connectionState {
            case .connected:
                connectionSupervisorRefreshProfile = false
                failureCount = 0
            case .checking, .degraded, .unreachable:
                failureCount += 1
            case .needsAuth, .projectContextRequired, .unconfigured:
                return
            }
        }
    }

    /// Quiet: the state only changes on an outcome, so a healthy path change
    /// (Wi-Fi ↔ LTE) doesn't blink the UI through `.checking` — which would
    /// flash the reconnect pill over a perfectly good primary destination.
    func recoverConnectionInBackground() async {
        guard !isPerformanceFixture else { return }
        guard connection != nil else { connectionState = .unconfigured; return }
        await refreshConnection(reloadLoadedSurfaces: true, quiet: true)
    }

    /// Restored conversations are readable without a live catalog. This is
    /// shell readiness only; chatAccessIsCurrent separately gates dispatch.
    var hasLoadedSurfaces: Bool {
        !chatThreads.isEmpty || !chatServerSessions.isEmpty
            || familiarsLoaded || sessionsLoaded || projectsLoaded
    }

    private var shouldReloadLoadedSurfaces: Bool { hasLoadedSurfaces }
    private var loadedProjectContextFailureSurfaces: ProjectContextFailureSurfaces {
        var surfaces: ProjectContextFailureSurfaces = []
        if projectsLoaded {
            surfaces.insert(.projects)
        }
        if familiarsLoaded {
            surfaces.insert(.familiars)
        }
        return surfaces
    }
    private func pairingMessage() -> String {
        if CaveConnection.isManagedDeviceCredential(CaveConnection.accessToken) {
            return DeviceAccessStatus.revoked.message
        }
        if managedPairingBaseURL != nil {
            return "This desktop requires approval. Request access below and approve it on the desktop."
        }
        return CaveConnection.accessToken == nil
            ? "This desktop requires pairing. Scan its QR code or paste its invite link."
            : "Your pairing has expired. Open Cave on the desktop → “Open on phone” and scan the QR code (or paste the invite link) to pair again."
    }

    func handleSurfaceError(_ error: Error) -> String {
        if CaveError.isAuthFailure(error) {
            connectionState = .needsAuth(pairingMessage())
        } else {
            switch connectionState {
            case .connected, .degraded:
                connectionState = .degraded(.generic)
                requestConnectionRecovery(.surfaceFailure)
            default:
                break
            }
        }
        return error.localizedDescription
    }

    /// A chat stream exhausted live resume and transcript resync. Surface
    /// failures already reach the reconnect path through `handleSurfaceError`;
    /// this closes the equivalent transport gap for the app's longest-lived
    /// request. Semantic 4xx/project errors and cancellation are deliberately
    /// ignored by the pure classifier, while a real transport loss immediately
    /// enables offline compose and starts the existing single-flight recovery.
    func noteConnectionFailure(_ error: Error) {
        switch ConnectionFailureDisposition.classify(error) {
        case .ignore:
            return
        case .needsAuth:
            connectionState = .needsAuth(pairingMessage())
        case .reconnect(let failure):
            guard connection != nil else { connectionState = .unconfigured; return }
            if case .needsAuth = connectionState { return }
            connectionState = .degraded(.diagnosis(for: failure))
            requestConnectionRecovery(.streamFailure)
        }
    }

    /// One opportunistic BGAppRefreshTask maintenance pass. It intentionally
    /// does not discover, retry, reload surfaces, flush queued writes, or drive
    /// foreground state: iOS grants a short, non-deterministic window, so this
    /// path performs one ping and rolls the token only when the endpoint answers.
    func performBackgroundConnectionMaintenance() async -> Bool {
        guard connection != nil, let client else { return false }
        let configurationGeneration = connectionConfigurationGeneration
        let shouldNotifyReconnect: Bool
        switch connectionState {
        case .degraded, .unreachable:
            shouldNotifyReconnect = true
        default:
            shouldNotifyReconnect = false
        }
        guard await client.ping(),
              connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return false }
        await refreshAccessTokenIfNeeded {
            self.connectionConfigurationLeaseIsCurrent(configurationGeneration)
        }
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return false }
        if shouldNotifyReconnect {
            await ConnectionNotifications.postReconnected()
            guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else {
                return false
            }
        }
        return connectionConfigurationLeaseIsCurrent(configurationGeneration)
    }

    /// Project context (projects + grants + familiars) loads alongside the
    /// theme/profile reads so initial connection and reconnect recover one
    /// coherent scope before the shell relies on it.
    private func loadCoreResources(
        mirroringProjectContextFailuresTo mirroredSurfaces: ProjectContextFailureSurfaces = [],
        configurationGeneration: UInt64
    ) async {
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
        guard let client = coreResourceClient else { return }
        async let theme = Result.capturing { try await client.fetchTheme() }
        async let profile = Result.capturing { try await client.operatorProfile() }
        await loadProjectContext(using: client, mirrorFailuresTo: mirroredSurfaces)
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
        // Theme and profile stay best-effort: on failure the last snapshot
        // stands (no flash back to the fallback chrome / "You").
        if case .success(let snapshot) = await theme,
           connectionConfigurationLeaseIsCurrent(configurationGeneration) {
            adopt(snapshot)
        }
        if case .success(let loadedProfile) = await profile,
           connectionConfigurationLeaseIsCurrent(configurationGeneration),
           operatorProfile != loadedProfile {
            operatorProfile = loadedProfile
        }
    }

    /// Each loader owns disjoint state and applies on the main actor, so they
    /// can overlap their network waits — wall time tracks the slowest surface
    /// rather than the sum of all of them.
    private func refreshLoadedSurfaces(configurationGeneration: UInt64) async {
        guard connectionConfigurationLeaseIsCurrent(configurationGeneration) else { return }
        let mirroredProjectContextFailures = loadedProjectContextFailureSurfaces
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                await self.loadCoreResources(
                    mirroringProjectContextFailuresTo: mirroredProjectContextFailures,
                    configurationGeneration: configurationGeneration
                )
            }
            if sessionsLoaded { group.addTask { await self.loadSessions() } }
        }
    }

    /// `quiet` probes without first flipping the state to `.checking`, so a
    /// background retry (e.g. the unreachable screen's auto-retry ticker)
    /// doesn't bounce the UI through intermediate states — the state only
    /// changes when the probe has an outcome.
    func refreshConnection(
        reloadLoadedSurfaces: Bool = false,
        quiet: Bool = false,
        supervisorGeneration: UInt64? = nil
    ) async {
        guard !isPerformanceFixture else { return }
        guard let connection else { connectionState = .unconfigured; return }
        let configurationGeneration = connectionConfigurationGeneration
        let pathUnavailableAtLaunch = !connectionPathAvailable
        if !quiet { connectionState = .checking }

        // Single-flight the transport decision: concurrent callers join the
        // in-flight probe, and only the launching caller applies the outcome
        // (state + loads must run once, not per caller). A joiner's
        // surface-reload intent is OR-merged onto the probe so the launcher
        // applies it — the joiner returning early must not drop it.
        // Last-good first (cave-ioswipe.3): the ordinary reconnect then costs a
        // single probe instead of walking the candidate list.
        let candidates = connection.prioritizedCandidateBaseURLs(defaults: projectContextDefaults)
        // Identity of the endpoint this probe describes. `configure()` cancels
        // the in-flight probe, but a launcher that already passed its
        // `Task.isCancelled` check races that cancel — without this capture it
        // would compare its stale outcome against the user's just-entered
        // endpoint, "relocate", and persist the old one back.
        let probedBaseURL = connection.baseURL
        let refresh = await refreshCoordinator.refresh(requestSurfaceReload: reloadLoadedSurfaces) {
            // Try the configured endpoint first, then auto-relocate to a
            // working port (e.g. a `.ts.net` host typed without `:8443`).
            let outcome = await self.baseURLDiscoverer(candidates)
            guard !Task.isCancelled else { return .cancelled }
            switch outcome {
            case .found(let url): return .found(url)
            case .unauthorized: return .unauthorized
            case .pairingRequired(let url): return .pairingRequired(url)
            case .credentialFailure(let message): return .credentialFailure(message)
            case .unreachable(let failure): return .unreachable(failure)
            }
        }
        guard refresh.launched else { return }
        guard refreshLeaseIsCurrent(
            supervisorGeneration,
            configurationGeneration: configurationGeneration
        ) else { return }
        // A probe can finish after NWPathMonitor has already declared the
        // route unavailable. Never let that stale outcome overwrite the
        // immediate honest offline state; the next attemptable edge launches
        // fresh. A refresh STARTED while the flag already read unavailable is
        // different: only a user action (the pill's Retry, Settings →
        // Reconnect) launches one then, and a desktop that answered it is
        // stronger evidence than a monitor that may have missed its edge.
        // Vetoing that answer left Retry unable to ever reconnect, so accept
        // it and re-arm the supervisor the unavailable edge stopped.
        let pathRecoveredByProbe: Bool
        if connectionPathAvailable {
            pathRecoveredByProbe = false
        } else {
            guard pathUnavailableAtLaunch, case .found = refresh.result else {
                connectionState = .unreachable(.diagnosis(for: .offline))
                return
            }
            connectionPathAvailable = true
            pathRecoveredByProbe = true
        }
        // The user may have disconnected while the probe ran; its outcome no
        // longer describes anything configured.
        guard self.connection != nil else { connectionState = .unconfigured; return }
        // Superseded mid-flight: the endpoint was reconfigured after this
        // probe slipped past its cancellation check. Its outcome describes the
        // old endpoint — applying it would silently revert the user's new one.
        // The replacing configuration's own refresh owns the state.
        guard self.connection?.baseURL == probedBaseURL else { return }

        switch refresh.result {
        case .cancelled:
            // Superseded (endpoint reconfigured mid-probe): the replacing
            // refresh owns the state.
            return
        case .found(let working):
            _ = currentProjectNavigationConnectionGeneration()
            // Remember what answered, keyed by the host we probed, so the next
            // reconnect starts here (cave-ioswipe.3). Recorded even when the URL
            // is unchanged: a first success is exactly what makes the fast path
            // available on the following launch.
            if let host = self.connection?.host {
                CaveConnection.saveLastGoodBaseURL(
                    working,
                    forHost: host,
                    defaults: projectContextDefaults
                )
            }
            if working != self.connection?.baseURL {
                // Relocate: persist the working endpoint so future launches
                // connect directly. Stored as bare `host:port` when the
                // default scheme derivation reproduces the URL — a bare host
                // keeps future discovery able to probe alternate ports if the
                // desktop moves again, while a full URL is treated as
                // user-explicit and would pin the connection forever.
                invalidateProjectContextLoads()
                advanceProjectNavigationConnectionGeneration()
                let relocated = CaveConnection(host: Self.canonicalHost(for: working))
                if let previousConnection = self.connection {
                    rebasePairingDestinationLease(
                        from: previousConnection,
                        to: relocated
                    )
                }
                self.connection = relocated
                relocated.save(defaults: projectContextDefaults)
                if let port = working.port {
                    showToast("Connected on port \(port)", systemImage: "antenna.radiowaves.left.and.right")
                }
            }
            markProjectNavigationConnectionKnownGood(
                generation: currentProjectNavigationConnectionGeneration()
            )
            let shouldLoadCoreBeforeDispatch = !chatAccessIsCurrent
            if shouldLoadCoreBeforeDispatch {
                if refresh.surfaceReloadRequested {
                    await refreshLoadedSurfaces(
                        configurationGeneration: configurationGeneration
                    )
                } else {
                    await loadCoreResources(
                        configurationGeneration: configurationGeneration
                    )
                }
                guard refreshLeaseIsCurrent(
                    supervisorGeneration,
                    configurationGeneration: configurationGeneration
                ) else { return }
                if case .needsAuth = connectionState {
                    return
                }
            }
            guard refreshLeaseIsCurrent(
                supervisorGeneration,
                configurationGeneration: configurationGeneration
            ) else { return }
            connectionState = .connected
            if pathRecoveredByProbe {
                requestConnectionRecovery(.networkAvailable)
            }
            await refreshAccessTokenIfNeeded {
                self.refreshLeaseIsCurrent(
                    supervisorGeneration,
                    configurationGeneration: configurationGeneration
                )
            }
            guard refreshLeaseIsCurrent(
                supervisorGeneration,
                configurationGeneration: configurationGeneration
            ) else { return }
            flushQueuedMessages()
            // After the token roll, so the socket carries the current credential.
            Task { [weak self] in await self?.refreshEventPlane() }
            if !shouldLoadCoreBeforeDispatch {
                guard refreshLeaseIsCurrent(
                    supervisorGeneration,
                    configurationGeneration: configurationGeneration
                ) else { return }
                // OR of this launcher's own flag and any joiner's merged intent.
                if refresh.surfaceReloadRequested {
                    await refreshLoadedSurfaces(
                        configurationGeneration: configurationGeneration
                    )
                } else {
                    await loadCoreResources(
                        configurationGeneration: configurationGeneration
                    )
                }
                guard refreshLeaseIsCurrent(
                    supervisorGeneration,
                    configurationGeneration: configurationGeneration
                ) else { return }
            }
        case .unauthorized:
            managedPairingBaseURL = nil
            connectionState = .needsAuth(pairingMessage())
        case .pairingRequired(let url):
            managedPairingBaseURL = url
            connectionState = .needsAuth(pairingMessage())
        case .credentialFailure(let message):
            connectionState = .unreachable(.credentialFailure(message))
        case .unreachable(let failure):
            connectionState = .unreachable(.diagnosis(for: failure))
        }
    }

    /// Send every message composed while offline, oldest first per thread,
    /// now that the desktop is reachable again. Fire-and-forget: replies
    /// stream in like any send, and a re-drop mid-flush re-queues cleanly
    /// (the next reconnect picks it back up). Guarded so overlapping
    /// reconnect signals (foreground probe + path monitor) flush once.
    @ObservationIgnored private var flushingQueued = false
    @ObservationIgnored private var queuedMessageFlushTask: Task<Void, Never>?
    @ObservationIgnored private var queuedMessageFlushID: UUID?

    private func cancelQueuedMessageFlush() {
        queuedMessageFlushTask?.cancel()
        queuedMessageFlushTask = nil
        queuedMessageFlushID = nil
        flushingQueued = false
    }

    func flushQueuedMessages() {
        guard connectionState == .connected else { return }
        guard let client, !flushingQueued else { return }
        let pending = threads.filter { thread in thread.messages.contains { $0.isQueued } }
        guard !pending.isEmpty else { return }
        guard requireCurrentChatAccess() else { return }
        let configurationGeneration = connectionConfigurationGeneration
        let dispatchLease = captureConnectionDispatchLease()
        let flushID = UUID()
        flushingQueued = true
        queuedMessageFlushID = flushID
        queuedMessageFlushTask = Task { @MainActor [weak self] in
            guard let self else { return }
            defer {
                if self.queuedMessageFlushID == flushID {
                    self.flushingQueued = false
                    self.queuedMessageFlushTask = nil
                    self.queuedMessageFlushID = nil
                }
            }
            for thread in pending {
                guard self.queuedMessageFlushID == flushID,
                      self.connectionConfigurationLeaseIsCurrent(configurationGeneration),
                      self.connectionDispatchLeaseIsCurrent(dispatchLease),
                      self.requireCurrentChatAccess()
                else { return }
                let binding = ChatDispatchBinding(thread: thread)
                await thread.replayQueued(
                    client: client,
                    onConnectionFailure: { [weak self] error in
                        guard let self,
                              self.queuedMessageFlushID == flushID,
                              self.connectionConfigurationLeaseIsCurrent(configurationGeneration),
                              self.connectionDispatchLeaseIsCurrent(dispatchLease)
                        else { return }
                        self.noteConnectionFailure(error)
                    },
                    dispatchLeaseIsCurrent: { [weak self] in
                        guard let self else { return false }
                        return self.queuedMessageFlushID == flushID
                            && self.connectionDispatchLeaseIsCurrent(dispatchLease)
                            && binding.matches(thread)
                            && self.chatAccessIsCurrent
                    },
                    targetAccessIsCurrent: { [weak self] projectRoot, familiarId in
                        self?.chatAccessIsCurrent(
                            projectRoot: projectRoot,
                            familiarIds: [familiarId]
                        ) ?? false
                    },
                    onAccessRefused: { [weak self] familiarId in
                        self?.showToast(
                            familiarId == nil
                                ? "Queued messages kept: their original chat could not be verified. Copy the message into a new chat to choose a different project or conversation."
                                : "Queued chat access could not be verified. Refresh access before retrying; the original recipients have been kept.",
                            systemImage: "lock.shield",
                            style: .warning
                        )
                    },
                    persistBeforeDispatch: { [weak self] in
                        // Stable queued run identity must reach the atomic
                        // snapshot before its POST, closing the kill/suspend
                        // window that otherwise duplicates an accepted turn.
                        guard let self,
                              self.queuedMessageFlushID == flushID,
                              self.connectionConfigurationLeaseIsCurrent(configurationGeneration),
                              self.connectionDispatchLeaseIsCurrent(dispatchLease),
                              self.requireCurrentChatAccess(),
                              binding.matches(thread)
                        else { return false }
                        let persisted = await self.flushThreadsAndWait()
                        return persisted
                            && self.queuedMessageFlushID == flushID
                            && self.connectionConfigurationLeaseIsCurrent(configurationGeneration)
                            && self.connectionDispatchLeaseIsCurrent(dispatchLease)
                            && self.requireCurrentChatAccess()
                            && binding.matches(thread)
                    },
                    persistAfterRollback: { [weak self] in
                        // Deliberately endpoint-unfenced: replay has already
                        // proved no POST began, and this save only makes its
                        // rollback durable after configure/disconnect cancelled
                        // the old network lease.
                        await self?.flushThreadsAndWait() ?? false
                    }
                ) { [weak self] in
                    guard let self,
                          self.queuedMessageFlushID == flushID,
                          self.connectionConfigurationLeaseIsCurrent(configurationGeneration),
                          self.connectionDispatchLeaseIsCurrent(dispatchLease)
                    else { return }
                    self.touch(thread)
                }
                guard self.queuedMessageFlushID == flushID,
                      self.connectionConfigurationLeaseIsCurrent(configurationGeneration),
                      self.connectionDispatchLeaseIsCurrent(dispatchLease)
                else { return }
            }
        }
    }

    /// Rolling renewal: when the stored signed token is within a week of
    /// expiry, exchange it for a fresh 30-day one. Failures are non-fatal —
    /// the current token keeps working until it actually expires, at which
    /// point refreshConnection lands in `.needsAuth` with re-pair guidance.
    private func refreshAccessTokenIfNeeded(onlyWhile isCurrent: (() -> Bool)? = nil) async {
        guard let client = coreResourceClient, let token = CaveConnection.accessToken else { return }
        guard CaveConnection.shouldRefreshAccessToken(token) else { return }
        guard let expiry = CaveInvite.tokenExpiry(token) else {
            // Legacy raw-secret pairing: no expiry, so the rolling renewal
            // below can never fire and the device stays on a never-expiring
            // credential forever. The refresh route accepts the raw secret as
            // a valid credential precisely to offer this migration path —
            // exchange it once for a signed 30-day token. After the swap the
            // stored token has an expiry, so this branch never runs again; on
            // failure (offline, tokenless server) the raw secret keeps
            // working and the next connect retries.
            if let fresh = await client.refreshAccessToken() {
                guard !Task.isCancelled, isCurrent?() ?? true else { return }
                CaveConnection.saveAccessToken(fresh)
            }
            return
        }
        let renewalWindow: TimeInterval = 7 * 24 * 3600
        let secondsUntilExpiry = expiry.timeIntervalSinceNow
        guard secondsUntilExpiry > 0 && secondsUntilExpiry < renewalWindow else { return }
        if let fresh = await client.refreshAccessToken() {
            guard !Task.isCancelled, isCurrent?() ?? true else { return }
            CaveConnection.saveAccessToken(fresh)
        }
    }

    /// Compatibility entry point for explicit project-gate retries. Automatic
    /// launch/foreground/path/heartbeat recovery belongs exclusively to the
    /// lifecycle supervisor above, including its jittered backoff.
    func connectWithRetry() async {
        guard !isPerformanceFixture else { return }
        guard connection != nil else { connectionState = .unconfigured; return }
        await refreshConnection(reloadLoadedSurfaces: shouldReloadLoadedSurfaces)
    }

    enum DiscoveryOutcome: Equatable {
        case found(URL)
        /// Credential-free preview retains the exact endpoint that asked to pair.
        case pairingRequired(URL)
        /// At least one candidate was a live Cave server that rejected our
        /// credential — pairing is the fix, not another address.
        case unauthorized
        /// The stored credential cannot safely be sent to this endpoint.
        /// This is terminal: never adopt a tokenless sibling origin.
        case credentialFailure(String)
        /// No candidate answered as Cave. Carries the strongest failure class
        /// seen across candidates ("an HTTP server answered but wasn't Cave"
        /// beats "connection refused" beats "DNS failure" beats "timeout") so
        /// the user hears the most actionable story, or nil when nothing was
        /// classified.
        case unreachable(ProbeFailure?)
    }

    /// Probe candidate base URLs and adjudicate strictly in candidate order: the
    /// first `.ok` in order wins, and a 401/403 earlier in the order is
    /// TERMINAL — it's a live Cave token gate talking, and the fix is pairing.
    /// Adopting a later candidate past it could silently connect to a different
    /// instance on a sibling port (e.g. a dev server on :3000) — the user thinks
    /// they're talking to the desktop they paired with, but they aren't.
    ///
    /// When a paired credential exists, probe sequentially so we never spray a
    /// Bearer token at speculative sibling ports after an earlier candidate has
    /// already succeeded or rejected it. Unpaired probes carry no secret, so they
    /// may still run concurrently for the cold-launch wall-clock win.
    static func discoverBaseURL(_ candidates: [URL]) async -> DiscoveryOutcome {
        guard let preferred = candidates.first else { return .unreachable(nil) }

        // Fast path (cave-ioswipe.3): probe the preferred endpoint ALONE first.
        // Callers put the last-good URL at the head, so the ordinary reconnect —
        // same desktop, same port — costs exactly one probe instead of walking
        // up to 16 candidates. This is also what keeps the preferred endpoint
        // authoritative: racing the whole list could relocate to a different
        // working port purely on timing, persisting an endpoint the user never
        // chose.
        var strongest: ProbeFailure?
        switch await Self.probe(preferred) {
        case .ok: return .found(preferred)
        case .unauthorized: return .unauthorized
        case .managedPairingRequired: return .pairingRequired(preferred)
        case .credentialFailure(let message): return .credentialFailure(message)
        case .failed(let failure): strongest = failure
        }

        let rest = Array(candidates.dropFirst())
        guard !rest.isEmpty else { return .unreachable(strongest) }

        // The paired path stays SEQUENTIAL by design: every candidate carries
        // the Bearer token, and fanning it across ports concurrently would widen
        // credential exposure. Only the unpaired sweep races.
        if CaveConnection.accessToken != nil {
            return await discoverBaseURLSequentially(rest, seededWith: strongest)
        }

        let results = await withTaskGroup(of: (Int, ProbeResult).self) { group in
            for (index, base) in rest.enumerated() {
                group.addTask { (index, await Self.probe(base)) }
            }
            var collected = [ProbeResult?](repeating: nil, count: rest.count)
            // Short-circuit WITHOUT breaking ordered adjudication. Candidate
            // order is a preference ranking, so cancelling on the first .ok to
            // *arrive* would let a later port win purely on timing and get
            // persisted over an earlier one that also worked. Instead, stop only
            // once some candidate has succeeded AND every candidate ranked above
            // it has already reported — at which point no earlier winner is
            // still possible and the remaining probes cannot change the answer.
            var earliestSuccess: Int?
            for await (index, result) in group {
                collected[index] = result
                if case .ok = result, index < earliestSuccess ?? Int.max {
                    earliestSuccess = index
                }
                if let winner = earliestSuccess,
                   (0..<winner).allSatisfy({ collected[$0] != nil }) {
                    group.cancelAll()
                    break
                }
            }
            return collected
        }
        return adjudicateDiscoveryResults(results, candidates: rest, seededWith: strongest)
    }

    private static func discoverBaseURLSequentially(
        _ candidates: [URL],
        seededWith seed: ProbeFailure? = nil,
    ) async -> DiscoveryOutcome {
        var strongest: ProbeFailure? = seed
        for base in candidates {
            switch await Self.probe(base) {
            case .ok: return .found(base)
            case .unauthorized: return .unauthorized
            case .managedPairingRequired: return .pairingRequired(base)
            case .credentialFailure(let message): return .credentialFailure(message)
            case .failed(let failure): strongest = max(strongest ?? failure, failure)
            }
        }
        return .unreachable(strongest)
    }

    private static func adjudicateDiscoveryResults(
        _ results: [ProbeResult?],
        candidates: [URL],
        seededWith seed: ProbeFailure? = nil,
    ) -> DiscoveryOutcome {
        // Seeded with the preferred endpoint's failure so the diagnosis the user
        // sees still reflects the endpoint they configured, not only the
        // alternates.
        var strongest: ProbeFailure? = seed
        for (index, result) in results.enumerated() {
            switch result {
            case .ok: return .found(candidates[index])
            case .unauthorized: return .unauthorized
            case .managedPairingRequired: return .pairingRequired(candidates[index])
            case .credentialFailure(let message): return .credentialFailure(message)
            case .failed(let failure): strongest = max(strongest ?? failure, failure)
            default: continue
            }
        }
        return .unreachable(strongest)
    }

    /// Credential-free concurrent sweep for the connect screen's live
    /// as-you-type reachability preview. Never sends the paired token — the
    /// field may point anywhere — so a token-gated desktop reads as
    /// `.unauthorized`, which the preview renders as "desktop found, pairing
    /// required". Kept separate from `discoverBaseURL` so the paired
    /// sequential path keeps its credential-safety semantics untouched.
    static func previewDiscoverBaseURL(_ candidates: [URL]) async -> DiscoveryOutcome {
        guard !Task.isCancelled, !candidates.isEmpty else { return .unreachable(nil) }
        let results = await withTaskGroup(of: (Int, ProbeResult).self) { group in
            for (index, base) in candidates.enumerated() {
                group.addTask { (index, await Self.probe(base, sendCredential: false)) }
            }
            var collected = [ProbeResult?](repeating: nil, count: candidates.count)
            var earliestTerminal: Int?
            for await (index, result) in group {
                collected[index] = result
                switch result {
                case .ok, .unauthorized, .managedPairingRequired, .credentialFailure:
                    earliestTerminal = min(earliestTerminal ?? index, index)
                case .failed:
                    break
                }
                // Keep endpoint preference authoritative, including pairing
                // gates. Once every earlier probe has answered, slower sibling
                // ports cannot change the result and must not delay the preview.
                if let winner = earliestTerminal,
                   (0..<winner).allSatisfy({ collected[$0] != nil }) {
                    group.cancelAll()
                    break
                }
            }
            return collected
        }
        return adjudicateDiscoveryResults(results, candidates: candidates)
    }

    /// Persist a relocated endpoint as `host:port` when the default scheme
    /// derivation reproduces it (see the relocation comment in
    /// `refreshConnection`); otherwise fall back to the explicit URL.
    static func canonicalHost(for url: URL) -> String {
        guard let host = url.host else { return url.absoluteString }
        let compact = url.port.map { "\(host):\($0)" } ?? host
        return CaveConnection(host: compact).baseURL == url ? compact : url.absoluteString
    }

    private enum ProbeResult {
        case ok
        case unauthorized
        case managedPairingRequired
        case credentialFailure(String)
        case failed(ProbeFailure)
    }

    /// Shared session for discovery probes — ephemeral (no cache/cookie
    /// carry-over) and never recreated, so repeated discovery rounds don't
    /// leak URLSessions the way per-probe construction did.
    private static let probeSession: URLSession = {
        #if DEBUG
        if let fixtureSession = NativeActivityRecoveryPreview.sessionIfRequested() {
            return fixtureSession
        }
        #endif
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 10
        config.waitsForConnectivity = false
        return URLSession(configuration: config, delegate: DeviceAccessRedirectGuard.shared, delegateQueue: nil)
    }()

    /// Reachability check that requires a *real* Cave API response — a 2xx whose
    /// body decodes as the familiars payload. A bare status check would accept
    /// the wrong endpoint: another `tailscale serve` target (e.g. `:443`) can
    /// answer `/api/familiars` with a 404 or some other app's 200, and the old
    /// `200..<500` test latched onto it. Decoding the payload guarantees we only
    /// adopt an actual Cave server. Sends the paired credential when one exists
    /// and reports a 401/403 distinctly — that's a Cave token gate talking.
    private static func probe(_ base: URL, sendCredential: Bool = true) async -> ProbeResult {
        var req = URLRequest(url: base.appendingPathComponent("api/familiars"))
        req.timeoutInterval = 6
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if sendCredential {
            do {
                if let token = try CaveConnection.credentialForRequest(to: req.url!) {
                    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                }
            } catch {
                return .credentialFailure(error.localizedDescription)
            }
        }
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await probeSession.data(for: req)
        } catch {
            // Classify the transport failure so adjudication can tell the
            // user WHICH way discovery failed (DNS vs refused vs timeout…).
            return .failed(ProbeFailure(classifying: error))
        }
        guard let http = resp as? HTTPURLResponse else { return .failed(.transport) }
        if (http.statusCode == 401 || http.statusCode == 403),
           DeviceAccessClient.isManagedResponse(http) {
            return .managedPairingRequired
        }
        if http.statusCode == 401 || http.statusCode == 403 { return .unauthorized }
        guard (200..<300).contains(http.statusCode),
              (try? JSONDecoder().decode(FamiliarsResponse.self, from: data)) != nil
        else { return .failed(.wrongServer) }
        return .ok
    }

    /// Overlap independent metadata reads with one session refresh. Both the
    /// selection resolver and chat rows consume the same attempted result.
    func refreshChats() async {
        guard let client = coreResourceClient else { return }
        let generation = currentProjectNavigationConnectionGeneration()
        noteProjectNavigationSurfaceAttempt(.sessions, generation: generation)
        let sessionsRefresh = Task {
            let load = await coordinatedSessionsLoad(using: client, generation: generation)
            applySessionsLoad(load, generation: generation, preservingSelection: false)
            return load
        }
        await withTaskCancellationHandler {
            await loadProjectContext(using: client, mirrorFailuresTo: [.familiars],
                                     preservingSelection: false, sessionsRefresh: sessionsRefresh)
            // Metadata failure must not abandon an otherwise valid session read.
            _ = await sessionsRefresh.value
        } onCancel: {
            sessionsRefresh.cancel()
        }
    }

    func loadFamiliars() async {
        guard let client = coreResourceClient else { return }
        await loadProjectContext(using: client, mirrorFailuresTo: [.familiars])
    }

    func applyFamiliarAvatarMutation(id: String, avatarUrl: String?) {
        guard let index = familiars.firstIndex(where: { $0.id == id }) else { return }
        familiars[index].avatarUrl = avatarUrl
    }

    // MARK: - Unread tracking

    /// True when a familiar has activity newer than the last time its chats were
    /// viewed. New familiars are seeded as "seen now" (see `seedFamiliarViews`),
    /// so only genuinely new activity — e.g. a reply that arrived on the desktop
    /// — flags as unread, not the entire backlog on first launch.
    func hasUnread(_ familiarId: String) -> Bool {
        guard let seen = familiarViewDate(for: familiarId, in: nil),
              let activity = globalLastActivity(for: familiarId) else { return false }
        return activity > seen
    }

    /// A conversation's read acknowledgement, with the old familiar-wide
    /// boundary retained only for history that predates per-chat tracking.
    func seenBoundary(for thread: ChatThread) -> Date? {
        if let seen = threadViews[thread.id]
            ?? (projectContextDefaults.object(forKey: Self.threadViewKey(thread.id)) as? Date) {
            return seen
        }
        let context = projectContext(for: thread)
        return thread.familiarIds.compactMap {
            familiarViewDate(for: $0, in: context)
        }.min()
    }

    static func threadViewKey(_ threadId: String) -> String { "cave.chat.viewed.\(threadId)" }

    func markThreadViewed(_ thread: ChatThread, through activityAt: Date? = nil) {
        let seen = max(Date(), max(thread.updatedAt, activityAt ?? thread.updatedAt))
        threadViews[thread.id] = seen
        projectContextDefaults.set(seen, forKey: Self.threadViewKey(thread.id))
    }

    /// Legacy familiar-wide acknowledgement. Conversation surfaces use
    /// `markThreadViewed` so opening one chat cannot clear a sibling's unread state.
    func markFamiliarViewed(_ ids: [String]) {
        markFamiliarViewed(ids, in: projectContext)
    }

    func markFamiliarViewed(_ ids: [String], in context: ProjectContext?) {
        guard !ids.isEmpty else { return }
        let now = Date()
        for id in ids {
            familiarViews[familiarViewKey(for: id, in: context)] = now
        }
        persistFamiliarViews()
    }

    /// Per-thread UserDefaults key for the composer's unsent draft.
    static func draftKey(_ threadId: String) -> String { "cave.chat.draft.\(threadId)" }

    func persistedThreadDraft(_ threadId: String) -> String? {
        projectContextDefaults.string(forKey: Self.draftKey(threadId))
    }

    /// Per-thread key for the files picked from the `@` menu in that draft
    /// (#6104). They live beside the text so a restored draft still sends the
    /// files its `@path` tokens were picked for, and nothing else.
    static func draftMentionsKey(_ threadId: String) -> String { "cave.chat.draftMentions.\(threadId)" }

    func persistedThreadDraftMentions(_ threadId: String) -> [String] {
        projectContextDefaults.stringArray(forKey: Self.draftMentionsKey(threadId)) ?? []
    }

    func persistThreadDraft(_ threadId: String, text: String?, mentionedFiles: [String] = []) {
        let key = Self.draftKey(threadId)
        let mentionsKey = Self.draftMentionsKey(threadId)
        if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            projectContextDefaults.set(text, forKey: key)
            if mentionedFiles.isEmpty {
                projectContextDefaults.removeObject(forKey: mentionsKey)
            } else {
                projectContextDefaults.set(mentionedFiles, forKey: mentionsKey)
            }
            setThreadDraft(threadId, text: text)
        } else {
            projectContextDefaults.removeObject(forKey: key)
            projectContextDefaults.removeObject(forKey: mentionsKey)
            setThreadDraft(threadId, text: nil)
        }
    }


    /// Keep the observable draft mirror in step with the composer's debounced
    /// UserDefaults persistence; list rows read this to badge drafted threads.
    func setThreadDraft(_ threadId: String, text: String?) {
        guard !revokedThreadIDs.contains(threadId) else {
            threadDrafts.removeValue(forKey: threadId)
            return
        }
        if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if threadDrafts[threadId] != text { threadDrafts[threadId] = text }
        } else if threadDrafts[threadId] != nil {
            threadDrafts.removeValue(forKey: threadId)
        }
    }

    /// Load persisted drafts for restored threads into the observable mirror.
    private func seedThreadDrafts() {
        for thread in threads where threadDrafts[thread.id] == nil {
            if let saved = persistedThreadDraft(thread.id),
               !saved.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                threadDrafts[thread.id] = saved
            }
        }
    }

    /// Baseline any not-yet-tracked familiar as seen "now" so existing history
    /// isn't all flagged unread; only later activity counts.
    func seedFamiliarViews(_ ids: [String], in context: ProjectContext?) {
        let now = Date()
        var changed = false
        for id in ids {
            let key = familiarViewKey(for: id, in: context)
            if familiarViews[key] == nil {
                familiarViews[key] = now
                changed = true
            }
        }
        if changed { persistFamiliarViews() }
    }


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

    private func applySessionsLoad(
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
    @ObservationIgnored private var lastSessionsLoadedAt: Date?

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

    private func authoritativeFamiliarID(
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

    private func thread(matchingSessionID sessionID: String) -> ChatThread? {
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
    private func hydrateThreads() async {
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

    private func persistFamiliarViews() {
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

private extension Array where Element == SessionRow {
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
