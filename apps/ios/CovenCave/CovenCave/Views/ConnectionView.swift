import AVFoundation
import SwiftUI
import UIKit

/// The pairing front door: where to find the code, one prominent "Scan the code"
/// action, and the link or address folded behind one line (#7362). A camera that
/// is off, or a device without a scanner, says so and offers the way round. All the existing plumbing (invite
/// parsing, debounced live reachability preview, recovery callouts, quiet
/// re-probe) is preserved; only the hierarchy changed.
struct ConnectionView: View {
    @Environment(AppModel.self) private var app
    @Environment(AppLock.self) private var appLock
    @Environment(\.chrome) private var chrome
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.openURL) private var openURL
    @State private var host: String = ""
    /// The window's full height, safe areas included. Keeps the centred
    /// composition on tall phones without fighting small ones — the
    /// ScrollView still wins when content overflows.
    @State private var viewportHeight: CGFloat = 0
    @State private var pendingManualInvite: CaveInvite?
    @State private var busy = false
    /// Whether the clipboard holds text — drives the "Paste" affordance. We only
    /// READ the clipboard when the user taps Paste, so there's no surprise
    /// "pasted from" banner just for showing the button.
    @State private var canPaste = false
    @State private var showScanner = false
    @State private var scanAccess = QRScannerSheet.Access.current
    /// Manual entry starts folded behind the "Enter address manually" link —
    /// the QR from the desktop is the one-tap path. Auto-expands when an
    /// address already exists (returning user) or no camera is available.
    @State private var manualEntry = false
    /// Live as-you-edit reachability preview under the address field. Purely
    /// advisory: never auto-connects, never persists — Connect stays the
    /// explicit action.
    @State private var liveCheck: LiveCheckState = .idle
    @State private var approvalFailed = false
    @State private var approvalUnavailable = false
    @State private var devicePairing = DevicePairingModel()
    @State private var pairingBaseURL: URL?
    @State private var handoffBaseURL: URL?
    @State private var accessOperation: AccessOperation?
    @State private var restoredDevicePairing = false
    @FocusState private var focused: Bool

    private struct AccessOperation: Equatable {
        let id = UUID()
        let origin: String
        let create: Bool
    }

    enum LiveCheckState: Equatable {
        case idle
        case checking
        case found(port: Int?)
        /// Desktop answered but is token-gated — it IS the desktop; pair it.
        case pairingRequired
        /// Something answered, but the stored credential cannot safely be sent
        /// to it. Distinct from `failed`: the address is reachable, so saying
        /// "couldn't reach" would be untrue and would send the user hunting a
        /// network problem that does not exist.
        case credentialBlocked(String)
        case failed(ProbeFailure?)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    Spacer(minLength: dynamicTypeSize.isAccessibilitySize ? 8 : 36)
                    hero
                    Spacer(minLength: dynamicTypeSize.isAccessibilitySize ? 16 : 28)

                    VStack(spacing: 14) {
                        switch scanAccess {
                        case .ready: scanHeroButton
                        case .cameraOff: cameraOffNote
                        case .cameraRestricted: linkNote("The camera is restricted on this device. Copy the link shown with the code, then paste it here.")
                        case .unsupported: linkNote("This device can’t scan codes. Copy the link shown with the code, then paste it here.")
                        }

                        if manualEntry || scanAccess.needsLink {
                            manualSection
                                .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top)))
                        } else {
                            manualEntryLink
                        }

                        if case .unreachable(let diagnosis) = app.connectionState {
                            connectionRecoveryCallout(
                                title: diagnosis.title,
                                message: diagnosis.message,
                                guidance: diagnosis.guidance,
                                systemImage: diagnosis.systemImage
                            )
                        } else if case .needsAuth(let message) = app.connectionState {
                            if devicePairing.legacyDesktop || !canRequestAccess {
                                connectionRecoveryCallout(
                                    title: "Pairing needed",
                                    message: message,
                                    guidance: "In Cave on your computer, choose “Open on phone” and scan the code it shows now.",
                                    systemImage: "qrcode.viewfinder"
                                )
                            } else {
                                connectionRecoveryCallout(
                                    title: "Pairing needed",
                                    message: message,
                                    guidance: "Request access below, then allow this device on your computer.",
                                    systemImage: "desktopcomputer"
                                )
                            }
                        }
                    }

                    Spacer(minLength: 40)
                    trustFooter
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity, minHeight: max(0, viewportHeight - 120))
                .readableWidth(520)
                .animation(reduceMotion ? nil : .spring(duration: 0.32), value: liveCheck)
                .animation(reduceMotion ? nil : .spring(duration: 0.32), value: manualEntry)
                .animation(reduceMotion ? nil : .spring(duration: 0.32), value: app.connectionState)
            }
            // Size the centred composition from this window, never the
            // main screen: iPhone Duo has two, and the window moves between
            // them as the device opens and closes.
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
            } action: { viewportHeight = $0 }
            // The pairing form moves as one unit off a folded hinge.
            .foldAvoiding()
            .background(connectBackground.ignoresSafeArea())
            .toolbarVisibility(.hidden, for: .navigationBar)
            .onAppear {
                host = app.connection?.host ?? ""
                if !restoredDevicePairing {
                    restoredDevicePairing = true
                    if let origin = devicePairing.restore(),
                       host.isEmpty || CaveConnection.accessToken == nil
                        || CaveConnection(host: host).baseURL.flatMap(CaveConnection.credentialOrigin) == origin {
                        host = origin
                        pairingBaseURL = URL(string: origin)
                        if devicePairing.pending?.device.status == .pending || devicePairing.pending?.device.status == .allowed {
                            accessOperation = AccessOperation(origin: origin, create: false)
                        }
                    }
                }
                canPaste = UIPasteboard.general.hasStrings
                if !host.isEmpty { manualEntry = true }
            }
            // The user may copy the address from the desktop, then return — keep
            // the Paste affordance in step with the clipboard.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    canPaste = UIPasteboard.general.hasStrings
                    scanAccess = .current
                }
            }
            .onChange(of: host) { _, updatedHost in
                let origin = CaveConnection(host: updatedHost).baseURL.flatMap(CaveConnection.credentialOrigin)
                if handoffBaseURL.flatMap(CaveConnection.credentialOrigin) != origin {
                    handoffBaseURL = nil
                }
                if accessOperation?.origin != origin { accessOperation = nil }
                if devicePairing.pending?.origin != origin && accessOperation?.origin != origin && handoffBaseURL == nil {
                    devicePairing.resetPresentation()
                    pairingBaseURL = nil
                }
                if pendingManualInvite?.host != updatedHost {
                    pendingManualInvite = nil
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet(onScan: { payload in
                    showScanner = false
                    apply(payload)
                }, onUnavailable: {
                    showScanner = false
                    manualEntry = true
                    app.showToast("The camera isn’t available. Paste the link instead.",
                                  systemImage: "camera", style: .warning)
                })
                .ignoresSafeArea()
            }
            // Debounced live reachability preview: every edit re-keys this
            // task, cancelling the in-flight one (single-flight by
            // construction); leaving the screen cancels it too.
            .task(id: host) {
                await runLiveCheck()
            }
            .task(id: accessOperation) {
                guard let operation = accessOperation else { return }
                await runDevicePairing(operation)
            }
            .onChange(of: scenePhase) { _, phase in
                // Local authentication can make the scene inactive while confirming re-pairing.
                // Backgrounding the app or leaving this view still cancels the operation.
                if phase == .background { accessOperation = nil }
            }
            .onDisappear { accessOperation = nil }
            .onChange(of: devicePairing.message) { _, message in
                if let message {
                    UIAccessibility.post(notification: .announcement, argument: message)
                }
            }
            .alert("Couldn't confirm it's you", isPresented: $approvalFailed) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("That failed or was cancelled, so nothing was changed.")
            }
            .alert("Passcode needed", isPresented: $approvalUnavailable) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Turn on a passcode for this device before you change how it’s paired.")
            }
        }
    }

    /// A quiet violet wash behind the hero so the glyph's glow reads as part
    /// of the page, not a sticker.
    private var connectBackground: some View {
        ZStack {
            chrome.bgBase
            RadialGradient(
                colors: [chrome.accent.opacity(0.14), .clear],
                center: .init(x: 0.5, y: 0.22),
                startRadius: 10,
                endRadius: 340
            )
        }
    }

    // MARK: - Hero

    private var hero: some View {
        VStack(spacing: 20) {
            // At the largest sizes the words and the button need the room.
            if !dynamicTypeSize.isAccessibilitySize { glyph }
            VStack(spacing: 8) {
                Text("Connect to Cave")
                    .font((dynamicTypeSize.isAccessibilitySize ? Font.headline : .title).weight(.bold))
                    .foregroundStyle(chrome.textPrimary)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                // The computer shows a phone icon there, not these words.
                Text(dynamicTypeSize.isAccessibilitySize
                     ? "In Cave on your computer, choose the phone icon at the top."
                     : "In Cave on your computer, choose the phone icon at the top (Open on phone). It shows a code.")
                    .font(dynamicTypeSize.isAccessibilitySize ? .footnote : .callout)
                    .foregroundStyle(chrome.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity)
    }

    /// Glowing Cave glyph — the app icon's hooded-nib mark stands in via the
    /// bundled icon asset when present, over a soft accent bloom.
    private var glyph: some View {
        ZStack {
            Circle()
                .fill(chrome.accent.opacity(0.22))
                .frame(width: 96, height: 96)
                .blur(radius: 26)
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(chrome.bgElevated)
                .frame(width: 84, height: 84)
                .overlay {
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .strokeBorder(chrome.accent.opacity(0.45), lineWidth: 1)
                }
                .shadow(color: chrome.accent.opacity(0.35), radius: 22, y: 6)
            appMark
        }
        .accessibilityHidden(true)
    }

    /// Prefer the real app icon; fall back to a themed SF Symbol so the hero
    /// never renders empty (e.g. alternate-icon edge cases).
    @ViewBuilder
    private var appMark: some View {
        if let icon = UIImage(named: "AppIcon") ?? Bundle.main.primaryAppIcon {
            Image(uiImage: icon)
                .resizable()
                .scaledToFill()
                .frame(width: 84, height: 84)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        } else {
            Image(systemName: "moon.stars.fill")
                .font(.system(size: 38, weight: .semibold))
                .foregroundStyle(chrome.accent)
        }
    }

    // MARK: - Actions

    private var scanIsOff: Bool { busy || devicePairing.isRunning || appLock.isAuthenticating }

    /// The one-tap path: the desktop's QR carries host and credential.
    private var scanHeroButton: some View {
        Button {
            Task {
                // Ask here, where the reason is on screen. A "no" shows how to
                // change it instead of an empty camera sheet.
                let allowed = await AVCaptureDevice.requestAccess(for: .video)
                scanAccess = allowed ? .ready : .current
                if allowed { showScanner = true }
            }
        } label: {
            Label("Scan the code", systemImage: "qrcode.viewfinder")
                .font(.body.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .tint(chrome.textPrimary)
        // Off, the button turns pale grey, so its words need to be dark again.
        .foregroundStyle(scanIsOff ? chrome.textSecondary : chrome.bgBase)
        .disabled(scanIsOff)
        .accessibilityHint("Opens the camera to scan the code on your computer")
    }

    private var cameraOffNote: some View {
        VStack(spacing: 12) {
            Text("Cave can’t use the camera, so it can’t scan the code.")
                .font(.footnote)
                .foregroundStyle(chrome.textSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
            } label: {
                Label("Allow the camera in Settings", systemImage: "camera")
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .tint(chrome.textPrimary)
            .foregroundStyle(chrome.bgBase)
        }
    }

    private func linkNote(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(chrome.textSecondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var manualEntryLink: some View {
        Button {
            manualEntry = true
            focused = true
        } label: {
            Text("Paste a link or type an address")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(chrome.textPrimary)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows a field for your computer’s address")
    }

    /// Manual path: address field + advisory live check + explicit Connect.
    private var manualSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            let heading = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(alignment: .center))
            heading {
                Text("Link or computer address")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(chrome.textPrimary)
                if !dynamicTypeSize.isAccessibilitySize { Spacer() }
                if canPaste {
                    Button(action: pasteHost) {
                        Label("Paste", systemImage: "doc.on.clipboard")
                            .font(.subheadline.weight(.semibold))
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .accessibilityHint("Pastes the link or address you copied")
                }
            }
            HStack(spacing: 10) {
                if !dynamicTypeSize.isAccessibilitySize {
                    Image(systemName: "desktopcomputer")
                        .foregroundStyle(chrome.textMuted)
                        .accessibilityHidden(true)
                }
                TextField("my-mac.example.ts.net", text: $host)
                    .accessibilityLabel("Link or computer address")
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .focused($focused)
                    .font(.body.monospaced())
                if hostPresent {
                    Button {
                        host = ""
                        liveCheck = .idle
                        focused = true
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(chrome.textMuted)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear address")
                }
            }
            .frame(minHeight: 50)
            .padding(.leading, 14)
            .padding(.trailing, hostPresent ? 4 : 14)
            .glass(.control, cornerRadius: 16)
            .accentGlow(active: focused)

            if let hostHint {
                addressNote(hostHint, symbol: "exclamationmark.circle", tint: .orange)
            } else if liveCheck != .idle && hostPresent && !busy {
                liveCheckRow
            } else {
                Text("Both are in Cave on your computer, under “Open on phone”.")
                    .font(.footnote)
                    .foregroundStyle(chrome.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let message = devicePairing.message {
                VStack(alignment: .leading, spacing: 8) {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(chrome.textSecondary)
                    if let pending = devicePairing.pending {
                        Text("Verification code: \(pending.device.verificationCode)")
                            .font(.callout.monospaced())
                            .foregroundStyle(chrome.textPrimary)
                            .textSelection(.enabled)
                        Text("Check that your computer shows the same code before you allow it.")
                            .font(.footnote)
                            .foregroundStyle(chrome.textSecondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }

            if devicePairing.isRunning {
                HStack {
                    ProgressView()
                    Text("Waiting for your computer…")
                        .font(.callout)
                    Spacer()
                    Button("Cancel", role: .cancel) { accessOperation = nil }
                        .frame(minHeight: 44)
                }
            } else if canRequestAccess && !devicePairing.legacyDesktop {
                Button(canResumeRequest ? "Resume request" : "Request access") {
                    beginDevicePairing(create: !canResumeRequest)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .frame(maxWidth: .infinity, minHeight: 44)
                .disabled(appLock.isAuthenticating)
            }

            if !canRequestAccess || devicePairing.legacyDesktop {
                Button(action: connect) {
                    Label(
                        busy ? "Connecting…" : "Connect",
                        systemImage: busy ? "arrow.triangle.2.circlepath" : "bolt.horizontal.circle.fill"
                    )
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(!hostPresent || busy || appLock.isAuthenticating)
                .disabled(devicePairing.isRunning)
                .shadow(color: chrome.accent.opacity(hostPresent && !busy ? 0.4 : 0), radius: 14, y: 5)
            }
        }
        .padding(16)
        .glass(.raised, cornerRadius: 20)
    }

    /// Compact status line for the as-you-edit reachability preview.
    @ViewBuilder
    private var liveCheckRow: some View {
        switch liveCheck {
        case .idle:
            EmptyView()
        case .checking:
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.mini)
                Text("Checking the address…")
                    .font(.footnote)
                    .foregroundStyle(chrome.textSecondary)
            }
        case .found(let port):
            addressNote(port.map { "Found your computer (port \($0))." } ?? "Found your computer.",
                        symbol: "checkmark.circle.fill", tint: .green)
        case .pairingRequired:
            addressNote(canRequestAccess
                ? "Found your computer. Request access, then allow this device there."
                : "Found your computer. It needs to be paired: scan its code or paste its link.",
                symbol: "qrcode.viewfinder", tint: chrome.accent)
        case .credentialBlocked(let message):
            addressNote(message, symbol: "lock.trianglebadge.exclamationmark", tint: .orange)
        case .failed(let failure):
            addressNote((failure ?? .transport).previewLine, symbol: "exclamationmark.circle", tint: .orange)
        }
    }

    /// The symbol carries the colour; the words stay readable in light mode.
    private func addressNote(_ text: String, symbol: String, tint: Color) -> some View {
        Label {
            Text(text)
                .foregroundStyle(chrome.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: symbol).foregroundStyle(tint)
        }
        .font(.footnote)
    }

    /// Debounced, single-flight, credential-free preview probe of the field
    /// value. Never connects, never persists — advisory only. `.task(id:
    /// host)` cancels the previous run on every edit and on view exit.
    private func runLiveCheck() async {
        liveCheck = .idle
        guard !busy, scenePhase == .active, hostPresent, hostAdvice == nil else { return }
        // A credential-carrying invite auto-connects via apply() — no preview.
        guard let invite = CaveInvite.parse(cleanHost(host)), invite.token == nil else { return }
        try? await Task.sleep(for: .milliseconds(800))
        guard !Task.isCancelled, !busy, scenePhase == .active else { return }
        liveCheck = .checking
        let candidates = CaveConnection(host: invite.host).candidateBaseURLs
        let outcome = await AppModel.previewDiscoverBaseURL(candidates)
        guard !Task.isCancelled, !busy else { return }
        switch outcome {
        case .found(let url):
            pairingBaseURL = nil
            liveCheck = .found(port: url.port)
        case .unauthorized:
            pairingBaseURL = nil
            liveCheck = .pairingRequired
        case .pairingRequired(let url):
            pairingBaseURL = url
            liveCheck = .pairingRequired
        case .credentialFailure(let message):
            liveCheck = .credentialBlocked(message)
        case .unreachable(let failure):
            liveCheck = .failed(failure)
        }
    }

    private var hostPresent: Bool {
        !host.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private var canRequestAccess: Bool {
        if devicePairing.pending != nil { return true }
        return selectedManagedBaseURL != nil
    }

    private var selectedManagedBaseURL: URL? {
        pairingBaseURL ?? handoffBaseURL
            ?? (app.connection?.host == host ? app.managedPairingBaseURL : nil)
    }

    private var canResumeRequest: Bool {
        devicePairing.pending?.device.status == .pending || devicePairing.pending?.device.status == .allowed
    }

    private func beginDevicePairing(create: Bool) {
        focused = false
        guard let url = selectedManagedBaseURL ?? CaveConnection(host: cleanHost(host)).baseURL else { return }
        host = url.absoluteString
        accessOperation = AccessOperation(origin: url.absoluteString, create: create)
    }

    private func runDevicePairing(_ operation: AccessOperation) async {
        guard let url = URL(string: operation.origin) else { return }
        guard let allowed = await devicePairing.run(
            client: DeviceAccessClient(baseURL: url),
            create: operation.create,
            label: UIDevice.current.model
        ), !Task.isCancelled, accessOperation == operation else { return }
        let intent = PairingIntent(invite: CaveInvite(host: allowed.origin, token: allowed.credential))
        let result = await configurePairing(intent)
        guard !Task.isCancelled, accessOperation == operation else { return }
        handleApprovalOutcome(result.outcome)
        if app.connectionState == .connected, result.lease != nil {
            Haptics.success()
            UIAccessibility.post(notification: .announcement, argument: DeviceAccessStatus.allowed.message)
        }
    }

    private func connectionRecoveryCallout(
        title: String,
        message: String,
        guidance: String,
        systemImage: String
    ) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: systemImage)
                .font(.title3.weight(.semibold))
                .foregroundStyle(.orange)
                .frame(minWidth: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(chrome.textPrimary)
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(chrome.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(guidance)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(chrome.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .glass(.raised, cornerRadius: 16)
    }

    /// Quiet one-line trust note anchored at the bottom, per the mock.
    private var trustFooter: some View {
        Label("Private & encrypted", systemImage: "lock.fill")
            .font(.footnote.weight(.medium))
            .foregroundStyle(chrome.textMuted)
            .padding(.bottom, 6)
            .accessibilityLabel("Private and encrypted. Traffic stays on your Tailscale network between this device and your computer.")
    }

    private func connect() {
        // A bare address at an approval gate must not configure an unapproved
        // credential. Keep the existing button as a retry/discovery path.
        if canRequestAccess && !devicePairing.legacyDesktop {
            beginDevicePairing(create: !canResumeRequest)
            return
        }
        focused = false
        guard let parsedInvite = CaveInvite.parse(cleanHost(host)) else { return }
        let invite = CaveInvite(
            host: parsedInvite.host,
            token: parsedInvite.token,
            threadId: pendingManualInvite?.host == parsedInvite.host
                ? pendingManualInvite?.threadId
                : parsedInvite.threadId
        )
        pendingManualInvite = nil
        // Avoid redundant work before spawning the Task. The outcome switch
        // remains authoritative if a same-runloop tap still races this guard.
        guard appLock.canBeginAuthentication else { return }
        host = invite.host
        authenticateInvite(invite)
    }

    /// Fill the field from the clipboard (only read on this explicit tap).
    private func pasteHost() {
        guard let pasted = UIPasteboard.general.string else { return }
        apply(pasted)
        Haptics.tap()
    }

    /// Route any input — typed, pasted, or scanned — through the invite
    /// parser. A credential-carrying invite connects immediately (the
    /// seamless path); a bare host just fills the field for review.
    private func apply(_ input: String) {
        if let baseURL = DeviceAccessClient.handoffOrigin(cleanHost(input)) {
            accessOperation = nil
            if devicePairing.pending?.origin != CaveConnection.credentialOrigin(for: baseURL) {
                devicePairing.resetPresentation()
            }
            handoffBaseURL = baseURL
            pairingBaseURL = baseURL
            host = baseURL.absoluteString
            pendingManualInvite = nil
            manualEntry = true
            focused = false
            liveCheck = .pairingRequired
            return
        }
        handoffBaseURL = nil
        guard let invite = CaveInvite.parse(cleanHost(input)) else { return }
        host = invite.host
        if invite.token != nil {
            pendingManualInvite = nil
            // Same synchronous fast-path as `connect()`; QR scans route here too.
            guard appLock.canBeginAuthentication else { return }
            authenticateInvite(invite)
        } else {
            pendingManualInvite = invite
            manualEntry = true
            focused = true
        }
    }

    private func authenticateInvite(_ invite: CaveInvite) {
        busy = true
        liveCheck = .idle
        Task {
            let pairingIntent = PairingIntent(invite: invite)
            app.stagePairingDestination(pairingIntent)
            let result = await configurePairing(pairingIntent)
            busy = false
            handleApprovalOutcome(result.outcome)
            if result.outcome == .authorized, let lease = result.lease {
                app.armPairingDestination(pairingIntent, lease: lease)
            } else {
                app.cancelPairingDestination(matching: pairingIntent.id)
            }
            if result.outcome == .authorized,
               result.lease != nil,
               app.connectionState == .connected {
                Haptics.success()
            }
        }
    }

    private func configurePairing(
        _ intent: PairingIntent
    ) async -> (outcome: AuthenticationOutcome, lease: AppModel.ConnectionDispatchLease?) {
        guard !Task.isCancelled else { return (.denied, nil) }
        guard PairingApprovalPolicy.requiresApproval(hasExistingPairing: app.connection != nil) else {
            let lease = await app.configure(host: intent.host, token: intent.token)
            return (.authorized, lease)
        }
        let outcome = await appLock.requestApproval(
            reason: PairingApprovalPolicy.reason
        )
        guard outcome == .authorized, !Task.isCancelled else { return (outcome, nil) }
        let lease = await app.configure(host: intent.host, token: intent.token)
        return (.authorized, lease)
    }

    private func handleApprovalOutcome(_ outcome: AuthenticationOutcome) {
        switch outcome {
        case .authorized, .busy:
            break
        case .denied:
            approvalFailed = true
        case .unavailable:
            approvalUnavailable = true
        }
    }

    /// Tidy a pasted/typed address: trim whitespace, drop wrapping quotes/brackets
    /// a copy sometimes carries, and strip a trailing slash. The scheme is left
    /// intact — a full `http(s)://` URL is trusted verbatim by the connection.
    private func cleanHost(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        s = s.trimmingCharacters(in: CharacterSet(charactersIn: "\"'<>"))
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// Advisory address advice — never gates the Connect button; the connect
    /// flow's real probing is the truth. Classifies dead ends (loopback, LAN,
    /// `.local`, stray spaces) via CaveHostAdvice before a doomed probe.
    private var hostAdvice: CaveHostAdvice? {
        let advice = CaveHostAdvice.evaluate(host)
        #if targetEnvironment(simulator)
        // Loopback IS the dev desktop on the simulator — don't warn there.
        if advice == .loopback { return nil }
        #endif
        return advice
    }

    private var hostHint: String? { hostAdvice?.message }
}

private extension Bundle {
    /// The largest primary app-icon image the bundle carries, for in-app hero
    /// use (icons aren't automatically available as image assets).
    var primaryAppIcon: UIImage? {
        guard
            let icons = infoDictionary?["CFBundleIcons"] as? [String: Any],
            let primary = icons["CFBundlePrimaryIcon"] as? [String: Any],
            let files = primary["CFBundleIconFiles"] as? [String],
            let name = files.last
        else { return nil }
        return UIImage(named: name)
    }
}
