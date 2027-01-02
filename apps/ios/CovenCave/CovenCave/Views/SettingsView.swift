import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.caveNavigationHasRail) private var hasNavigationRail
    @Environment(AppLock.self) private var appLock
    @Environment(\.chrome) private var chrome
    @Environment(\.dismiss) private var dismiss
    @AppStorage(AppearanceMode.storageKey) private var appearanceRaw = AppearanceMode.desktop.rawValue
    @AppStorage(ChatNotifications.enabledKey) private var chatNotificationsEnabled = true
    @State private var exportArchive: ExportArchive?
    @State private var exportFailed = false
    @State private var themeError = false
    @State private var securityAuthFailed = false
    @State private var securityAuthUnavailable = false
    /// Light/Dark used both to preview the theme swatches and as the mode pushed
    /// to the desktop. Seeded from the desktop's published mode on appear.
    @State private var pushMode: ColorScheme = .dark
    @State private var showsThemes = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let presentedModally: Bool

    init(presentedModally: Bool = false) {
        self.presentedModally = presentedModally
    }

    /// Marketing version + build, e.g. "1.2.0 (34)", read from the bundle.
    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "—"
        let build = info?["CFBundleVersion"] as? String ?? "—"
        return "\(version) (\(build))"
    }

    /// Profile hero, then one short group for each thing a person comes to
    /// change: Chats, Appearance, Access, Security, Legal (#7362). Every row says
    /// what it is and its value; one plain line under a group says the rest. Connection plumbing (address, re-check, disconnect)
    /// lives one level down behind the hero.
    var body: some View {
        NavigationStack {
            Form {
                heroSection
                chatsSection
                appearanceSection
                wardsSection
                securitySection
                legalSection
            }
            .themedListBackground()
            .readableListWidth(680)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            // The shell keeps Settings mounted after a visit. Its native bar
            // must leave the accessibility tree when Chats takes over.
            .toolbar(presentedModally || app.selectedTab == .settings ? .automatic : .hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if presentedModally {
                        Button("Close") { dismiss() }
                            .accessibilityLabel("Close")
                    } else if !hasNavigationRail {
                        // On wide displays the persistent rail owns the drawer.
                        Button { app.navigationDrawerOpen = true } label: {
                            Image(systemName: "line.3.horizontal")
                        }
                        .accessibilityLabel("Open navigation")
                    }
                }
                ToolbarItem(placement: .principal) {
                    EditorialSurfaceTitle(title: "Settings")
                }
            }
            .onAppear {
                pushMode = (app.publishedMode ?? (chrome.colorScheme == .light ? "light" : "dark")) == "light" ? .light : .dark
            }
            .onChange(of: app.publishedMode) { _, mode in
                // Keep the preview/push mode in step when the desktop flips mode
                // from elsewhere, so the swatches and selection stay truthful.
                guard let mode else { return }
                pushMode = mode == "light" ? .light : .dark
            }
            .sheet(item: $exportArchive) { archive in
                ActivityView(items: [archive.url])
            }
            .alert("Couldn't export chats", isPresented: $exportFailed) {
                Button("OK", role: .cancel) {}
            }
            .alert("Couldn't change the theme", isPresented: $themeError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Your computer didn’t confirm the change. Check the connection and try again.")
            }
            .alert("Couldn't confirm it's you", isPresented: $securityAuthFailed) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Authentication failed or was cancelled, so this setting wasn't changed.")
            }
            .alert("Device authentication unavailable", isPresented: $securityAuthUnavailable) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Turn on a device passcode before changing this security setting.")
            }
        }
    }

    // MARK: - Profile hero (per the design: sigil avatar, name, mono host + status dot)

    /// The most important state — who am I and am I connected? — reads at once:
    /// a gradient sigil avatar, the cave's name, and the desktop host in mono
    /// behind a live status dot. Tapping through opens the Connection page
    /// (address, re-check, disconnect), keeping the top level uncluttered.
    private var heroSection: some View {
        Section {
            NavigationLink {
                ConnectionSettingsView()
            } label: {
                HStack(spacing: 14) {
                    Circle()
                        .fill(chrome.accentGradient)
                        .frame(width: 54, height: 54)
                        .overlay {
                            Image(systemName: "moon.stars.fill")
                                .font(.system(size: 22, weight: .medium))
                                .foregroundStyle(chrome.accentForeground)
                        }

                    VStack(alignment: .leading, spacing: 4) {
                        Text(app.operatorDisplayName)
                            .font(.headline)
                        HStack(spacing: 6) {
                            Circle().fill(statusTint).frame(width: 7, height: 7)
                            Text(statusLine)
                                .font(.footnote)
                                .foregroundStyle(chrome.textSecondary)
                                .lineLimit(2)
                                .truncationMode(.middle)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 6)
            }
            .listRowBackground(chrome.bgRaised.opacity(0.6))
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(app.operatorDisplayName), \(statusAccessibilityLabel)")
            .accessibilityHint("Opens connection settings.")
        }
    }

    private var statusTint: Color {
        switch app.connectionState {
        case .connected: return .green
        case .degraded, .unreachable, .needsAuth, .projectContextRequired: return .orange
        case .checking, .unconfigured: return .secondary
        }
    }

    private var statusLine: String {
        switch app.connectionState {
        case .connected: return app.connection?.host ?? "Connected"
        case .checking: return "Checking…"
        case .degraded: return "Reconnecting…"
        case .projectContextRequired: return "Project access needed"
        case .unreachable: return "Can’t reach your computer"
        case .needsAuth: return "Needs pairing"
        case .unconfigured: return "Not set up"
        }
    }

    private var statusAccessibilityLabel: String {
        switch app.connectionState {
        case .connected: return "connected to \(app.connection?.host ?? "your desktop")"
        case .checking: return "checking connection"
        case .degraded: return "connection degraded, reconnecting"
        case .projectContextRequired: return "project access needed"
        case .unreachable: return "desktop unreachable"
        case .needsAuth: return "needs pairing"
        case .unconfigured: return "not set up"
        }
    }

    // MARK: - Appearance (theme pushed to the desktop + this phone's override)

    /// The headline feature: pick any of the desktop's named themes from the
    /// phone. Selecting one publishes it to the desktop (`PUT /api/theme`), which
    /// adopts it and re-publishes the resolved palette — so both the Mac and this
    /// phone re-theme together within a couple of seconds. The grid stays folded
    /// under the current theme's name; the first row is this phone's own choice.
    private var appearanceSection: some View {
        Section {
            Picker(selection: $appearanceRaw) {
                ForEach(AppearanceMode.allCases) { mode in
                    Label(mode.label, systemImage: mode.icon).tag(mode.rawValue)
                }
            } label: {
                Label("On this \(UIDevice.current.model)", systemImage: UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone")
            }
            Button {
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { showsThemes.toggle() }
            } label: {
                HStack(spacing: 8) {
                    // Side by side, a long name breaks mid-word at large text.
                    let row = dynamicTypeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                        : AnyLayout(HStackLayout(spacing: 8))
                    row {
                        Label("Theme", systemImage: "paintpalette")
                            .foregroundStyle(chrome.textPrimary)
                        if !dynamicTypeSize.isAccessibilitySize { Spacer(minLength: 8) }
                        if app.publishingTheme {
                            ProgressView().controlSize(.small)
                        } else {
                            Text(currentThemeName).foregroundStyle(chrome.textSecondary)
                        }
                    }
                    if dynamicTypeSize.isAccessibilitySize { Spacer(minLength: 8) }
                    Image(systemName: "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(chrome.textSecondary)
                        .rotationEffect(.degrees(showsThemes ? 180 : 0))
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Theme")
            .accessibilityValue("\(currentThemeName), \(showsThemes ? "Expanded" : "Collapsed")")

            if showsThemes {
                Text("On your computer")
                    .font(.subheadline)
                    .foregroundStyle(chrome.textSecondary)
                    .listRowSeparator(.hidden, edges: .bottom)
                Picker("Light or dark theme", selection: $pushMode) {
                    Label("Light", systemImage: "sun.max.fill").tag(ColorScheme.light)
                    Label("Dark", systemImage: "moon.fill").tag(ColorScheme.dark)
                }
                .pickerStyle(.segmented)
                .onChange(of: pushMode) { _, scheme in
                    let mode = scheme == .light ? "light" : "dark"
                    // Only push when this is a genuine flip away from the desktop's
                    // current mode (not the initial sync from `publishedMode`), and
                    // only if a theme is already active to carry into the new mode.
                    guard mode != app.publishedMode, let id = app.publishedThemeId else { return }
                    Haptics.tap()
                    push(themeId: id, mode: mode)
                }

                ThemeGrid(
                    mode: pushMode,
                    selectedId: app.publishedThemeId,
                    isBusy: app.publishingTheme
                ) { id in
                    let mode = pushMode == .light ? "light" : "dark"
                    guard id != app.publishedThemeId || mode != app.publishedMode else { return }
                    Haptics.tap()
                    push(themeId: id, mode: mode)
                }
                .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
            }
        } header: {
            Text("Appearance")
        } footer: {
            // Only "Match desktop" takes on the computer's theme; the other
            // choices keep this device's own light or dark look.
            Text(AppearanceMode(rawValue: appearanceRaw) ?? .desktop == .desktop
                ? "This \(UIDevice.current.model) follows your computer’s theme."
                : "Themes change your computer. This \(UIDevice.current.model) keeps its own look.")
        }
    }

    /// A theme made on the computer has no card here, so it is only named.
    private var currentThemeName: String {
        guard let id = app.publishedThemeId else { return "Not available" }
        return ThemeRoster.all.first { $0.id == id }?.name ?? "Custom"
    }

    private func push(themeId: String, mode: String) {
        Task {
            let ok = await app.setDesktopTheme(themeId: themeId, mode: mode)
            if ok { Haptics.success() } else { Haptics.error(); themeError = true }
        }
    }

    // MARK: - Wards (familiar project access)

    private var wardsSection: some View {
        Section {
            NavigationLink {
                PermissionsView()
            } label: {
                Label("Familiar permissions", systemImage: "key.fill")
                    .foregroundStyle(.primary)
            }
            NavigationLink {
                ConnectorsSettingsView()
            } label: {
                Label("Connectors", systemImage: "link")
                    .foregroundStyle(.primary)
            }
        } header: {
            Text("Access")
        } footer: {
            Text("What each familiar can open, and the accounts your computer is signed in to.")
        }
    }

    // MARK: - Security (biometric app lock + approvals)

    /// Two persisted toggles gated behind `AppLock`: unlocking the app itself
    /// and approving credential-affecting actions (desktop host changes,
    /// disconnect). Both bind straight to `appLock`'s published state rather
    /// than a locally mirrored `@State`, so a toggle only visibly moves once
    /// the authentication it requires actually succeeds — a failed/cancelled
    /// prompt just leaves the row where it was.
    private var securitySection: some View {
        Section {
            Toggle(isOn: Binding(
                get: { appLock.lockEnabled },
                set: { newValue in
                    // Avoid redundant work before spawning the Task. The
                    // outcome switch still handles any same-runloop race.
                    guard appLock.canBeginAuthentication else { return }
                    Task {
                        handleSecurityOutcome(await appLock.setLockEnabled(newValue))
                    }
                }
            )) {
                Label("Require \(appLock.biometricLabel) to unlock", systemImage: appLock.biometricSystemImage)
                    .foregroundStyle(.primary)
            }
            .disabled(!appLock.canUseDeviceAuthentication || appLock.isAuthenticating)

            Toggle(isOn: Binding(
                get: { appLock.approvalEnabled },
                set: { newValue in
                    guard appLock.canBeginAuthentication else { return }
                    Task {
                        handleSecurityOutcome(await appLock.setApprovalEnabled(newValue))
                    }
                }
            )) {
                Label("Require \(appLock.biometricLabel) for approvals", systemImage: "checkmark.shield")
                    .foregroundStyle(.primary)
            }
            .disabled(!appLock.canUseDeviceAuthentication || appLock.isAuthenticating)
        } header: {
            Text("Security")
        } footer: {
            if appLock.canUseDeviceAuthentication {
                Text("Unlock asks when Cave opens or you’ve been away a minute. Approvals ask before you change or disconnect your computer. Your passcode always works too.")
            } else if appLock.approvalEnabled {
                Text("Approvals are still on, but this phone has no passcode. Turn one on to change or disconnect your computer.")
            } else {
                Text("Set a passcode in the iPhone or iPad Settings app to use these.")
            }
        }
    }

    private func handleSecurityOutcome(_ outcome: AuthenticationOutcome) {
        switch outcome {
        case .authorized, .busy:
            break
        case .denied:
            securityAuthFailed = true
        case .unavailable:
            securityAuthUnavailable = true
        }
    }

    // MARK: - Chats

    private var chatsSection: some View {
        Section {
            Toggle(isOn: $chatNotificationsEnabled) {
                Label("Reply notifications", systemImage: "bell.badge")
                    .foregroundStyle(.primary)
            }
            .onChange(of: chatNotificationsEnabled) { _, enabled in
                guard enabled else { return }
                Task { await ChatNotifications.requestAuthorizationIfNeeded() }
            }
            Button {
                do {
                    exportArchive = ExportArchive(url: try app.exportAllThreadsZip())
                } catch {
                    exportFailed = true
                }
            } label: {
                Label("Export all chats", systemImage: "square.and.arrow.up.on.square")
                    .foregroundStyle(.primary)
            }
            .disabled(app.threads.isEmpty)
        } header: {
            Text("Chats")
        } footer: {
            Text("Notifications tell you when a reply finishes while you’re away. Export saves every chat as Markdown in one .zip.")
        }
    }

    // MARK: - Legal

    private var legalSection: some View {
        Section {
            legalLink("Terms of Service", systemImage: "doc.text", url: "https://opencoven.ai/terms")
            legalLink("Privacy", systemImage: "hand.raised", url: "https://opencoven.ai/privacy")
        } header: {
            Text("Legal")
        } footer: {
            // Design's mono brand footer, centered under the last group.
            Text("Coven Cave · \(appVersion)")
                .font(.caption.monospaced())
                .frame(maxWidth: .infinity)
                .padding(.top, 10)
        }
    }

    @ViewBuilder
    private func legalLink(_ label: String, systemImage: String, url: String) -> some View {
        if let destination = URL(string: url) {
            Link(destination: destination) {
                HStack {
                    Label(label, systemImage: systemImage)
                        .foregroundStyle(chrome.textPrimary)
                    Spacer(minLength: 8)
                    Image(systemName: "arrow.up.forward")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(chrome.textSecondary)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(label)
            .accessibilityHint("Opens in your browser")
        }
    }
}

// MARK: - Connection detail (pushed from the hero)

/// Everything about the desktop link that used to sprawl across the settings
/// top level: live status, re-check, changing the Tailscale address, and the
/// destructive disconnect.
private struct ConnectionSettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(AppLock.self) private var appLock
    @State private var editingHost: String = ""
    @State private var showDisconnectConfirm = false
    @State private var approvalFailed = false
    @State private var approvalUnavailable = false

    var body: some View {
        Form {
            Section {
                LabeledContent("Status") {
                    HStack(spacing: 10) {
                        statusBadge
                        Button {
                            Task { await app.refreshConnection() }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .frame(width: 44, height: 44)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Re-check connection")
                    }
                }
            } footer: {
                Text("Cave reaches your computer over your private Tailscale network.")
            }

            Section {
                TextField("my-mac.tailnet.ts.net", text: $editingHost)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(.callout.monospaced())
                Button("Save and reconnect") {
                    // Avoid redundant work before spawning the Task; `.busy`
                    // remains a no-op if a same-runloop tap races this guard.
                    guard appLock.canBeginAuthentication else { return }
                    Task {
                        let outcome = await appLock.performApprovedAction(
                            reason: "Confirm it's you to change your desktop connection"
                        ) {
                            await app.configure(host: editingHost)
                        }
                        handleApprovalOutcome(outcome)
                    }
                }
                .disabled(editingHost.trimmingCharacters(in: .whitespaces).isEmpty
                          || editingHost == app.connection?.host
                          || appLock.isAuthenticating)
            } header: {
                Text("Computer address")
            } footer: {
                Text("Change this only if your computer’s Tailscale name changes.")
            }

            Section {
                Button("Disconnect", role: .destructive) {
                    showDisconnectConfirm = true
                }
            }
        }
        .themedListBackground()
        .readableListWidth(680)
        .caveNavigationExitBlocked(appLock.isAuthenticating)
        .navigationTitle("Connection")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { editingHost = app.connection?.host ?? "" }
        .confirmationDialog("Disconnect from your desktop?",
                            isPresented: $showDisconnectConfirm,
                            titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                // Same synchronous fast-path as above; `.busy` remains a no-op.
                guard appLock.canBeginAuthentication else { return }
                Task {
                    let outcome = await appLock.performApprovedAction(
                        reason: "Confirm it's you to disconnect from your desktop"
                    ) {
                        app.disconnect()
                    }
                    handleApprovalOutcome(outcome)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("You'll need to re-enter your desktop address to reconnect.")
        }
        .alert("Couldn't confirm it's you", isPresented: $approvalFailed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Authentication failed or was cancelled, so nothing changed.")
        }
        .alert("Device authentication unavailable", isPresented: $approvalUnavailable) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Turn on a device passcode before changing your desktop connection.")
        }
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

    private var statusBadge: some View {
        Group {
            switch app.connectionState {
            case .connected:
                Label("Connected", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
            case .checking:
                Label("Checking…", systemImage: "clock").foregroundStyle(.secondary)
            case .degraded:
                Label("Reconnecting…", systemImage: "arrow.trianglehead.2.clockwise.rotate.90").foregroundStyle(.orange)
            case .projectContextRequired:
                Label("Project access", systemImage: "folder.badge.questionmark").foregroundStyle(.orange)
            case .unreachable:
                Label("Can’t reach it", systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            case .needsAuth:
                Label("Needs pairing", systemImage: "qrcode.viewfinder").foregroundStyle(.orange)
            case .unconfigured:
                Label("Not set up", systemImage: "circle").foregroundStyle(.secondary)
            }
        }
        .font(.subheadline)
    }
}

// MARK: - Theme picker grid

/// A responsive grid of theme swatch cards. Each card paints the theme's true
/// canvas colour with an accent sample, so the roster reads like a row of real
/// palettes rather than a list of names. The selected card is ringed in its own
/// accent and badged with a check.
private struct ThemeGrid: View {
    let mode: ColorScheme
    let selectedId: String?
    let isBusy: Bool
    let onSelect: (String) -> Void

    private let columns = [GridItem(.adaptive(minimum: 104), spacing: 12)]

    var body: some View {
        LazyVGrid(columns: columns, spacing: 12) {
            ForEach(ThemeRoster.all) { theme in
                ThemeSwatchCard(
                    theme: theme,
                    mode: mode,
                    isSelected: theme.id == selectedId
                ) { onSelect(theme.id) }
                .disabled(isBusy)
            }
        }
    }
}

private struct ThemeSwatchCard: View {
    @Environment(\.chrome) private var chrome
    let theme: ThemeOption
    let mode: ColorScheme
    let isSelected: Bool
    let action: () -> Void

    private var accent: Color { theme.accent(mode) }
    private var background: Color { theme.background(mode) }

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                ZStack(alignment: .topTrailing) {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(background)
                        .frame(height: 62)
                        .overlay(alignment: .bottomLeading) {
                            HStack(spacing: 6) {
                                Circle().fill(accent).frame(width: 16, height: 16)
                                Text("Aa")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(accent)
                            }
                            .padding(10)
                        }
                        .overlay {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(isSelected ? accent : Color.primary.opacity(0.12),
                                              lineWidth: isSelected ? 2.5 : 1)
                        }

                    if isSelected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.body)
                            .foregroundStyle(accent)
                            .background(Circle().fill(background).padding(1))
                            .padding(6)
                            .transition(.opacity)
                    }
                }

                Text(theme.name)
                    .font(.caption.weight(isSelected ? .semibold : .regular))
                    .foregroundStyle(isSelected ? chrome.textPrimary : chrome.textSecondary)
                    .multilineTextAlignment(.leading)
                    .padding(.top, 6)
            }
        }
        .buttonStyle(.plain)
        .animation(.easeOut(duration: 0.18), value: isSelected)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(theme.name)
        .accessibilityHint(theme.blurb)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }
}
