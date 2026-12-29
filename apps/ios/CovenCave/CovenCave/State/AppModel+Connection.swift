import Foundation
import Network
import Observation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif
import WidgetKit

extension AppModel {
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

    func resetHostScopedStateForNewConnection() {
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

    func invalidateProjectContextLoads() {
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

    func disableEventPlane(ifGeneration generation: Int) async {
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

    func stopConnectionSupervisorWorker() {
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

    func refreshLeaseIsCurrent(_ generation: UInt64?) -> Bool {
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

    func refreshLeaseIsCurrent(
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

    func cancelQueuedMessageFlush() {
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
    func seedThreadDrafts() {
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

}
