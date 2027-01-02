import SwiftUI
import PhotosUI
import UIKit

/// An image chosen in the composer, pending send.
struct PendingImage: Identifiable {
    let id = UUID()
    let image: UIImage
    let dataUrl: String
    let mimeType: String
    let name: String
}

struct ResponseReaderItem: Identifiable {
    let id = UUID()
    let title: String
    let markdown: String
}

private struct EmptyChatSuggestion: Identifiable {
    var id: String { label }
    let icon: String
    let label: String
    let hint: String
}

struct ChatView: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.chrome) private var chrome
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Bindable var thread: ChatThread
    @State private var draft: String = ""
    /// Files picked from the `@` menu for this draft (#6104). Only these are
    /// sent, and only while their `@path` is still in the text.
    @State private var pickedFileMentions: [String] = []
    /// The suggestion row a hardware keyboard has highlighted (#5879).
    @State private var suggestionIndex = 0
    /// The draft Escape dismissed the suggestion menu for; editing reopens it.
    @State private var suggestionsDismissedFor: String?
    /// The message being quoted in the next send, if any (swipe-to-reply).
    @State private var replyingTo: DisplayMessage?
    @FocusState private var composerFocused: Bool
    private struct ScheduledReplyLaunch: Identifiable {
        let id = UUID()
        let client: CaveClient
        let sessionId: String
        let message: CaveClient.SendBody?
        let draft: String
        let imageIds: [UUID]
        let replyId: String?
        let lease: AppModel.ConnectionDispatchLease
    }
    @State private var scheduledReplyLaunch: ScheduledReplyLaunch?

    @State private var showCommands = false
    /// The composer's + → Connectors sheet for this chat (#5845).
    @State private var showConnectors = false
    @State private var showNewChat = false
    @State private var showFamiliarPicker = false
    @State private var forwardingMessage: DisplayMessage?
    @State private var showModelPicker = false
    @State private var modelPickerOptions: [ChatModelOption] = []
    @State private var modelPickerCurrent = ""
    @State private var modelPickerAllowsRuntimeDefault = false
    @State private var modelPickerProvenance: String?
    @State private var sessionModelState: ChatModelState?
    @State private var modelControlCapabilities: [ChatModelControlCapability] = []
    @State private var modelControlValues: [String: String] = [:]
    @State private var modelBindingScope: String?
    @State private var modelPresentationScope = ChatModelPresentationScope()
    @State private var modelRequests = ChatModelRequestCoordinator()
    @State private var modelMutationQueue = ChatModelMutationQueue()
    @State private var permissionsFamiliar: Familiar?
    @State private var showPermissionFamiliarPicker = false
    @State private var showSessionDetails = false
    @AppStorage("cave.chat.showReasoningSummaries") private var showReasoningSummaries = true
    @State private var showSessionPicker = false
    @State private var voiceCall: LiveVoiceCallModel?
    /// Inert navigation path handed to the session picker to satisfy its
    /// binding. The picker runs in `onSelect` mode, so it never pushes — a
    /// chosen session is switched to via `switchToSession` instead. Pushing
    /// here would strand the selection: this sheet's `NavigationStack` is not
    /// bound to it.
    @State private var pickerPath: [ChatRoute] = []
    @Namespace private var pickerZoomNamespace
    @State private var scrollState = ChatScrollState()
    @State private var viewportRecovery = ChatViewportRecovery()
    @State private var scrollAnchor = ChatScrollAnchorCoordinator()
    /// Coalesces streaming auto-scroll: several text flushes can land inside
    /// one display frame (group fan-out, resume replay) — issue one scrollTo.
    @State private var streamScroll = ScrollCoalescer()
    @State private var dictation = SpeechDictation()
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var pendingImages: [PendingImage] = []
    @State private var composerContentHeight: CGFloat = ChatChrome.composerDraftHeight + 44 + 8 + 24 + 16
    #if DEBUG
    @State private var stagedPreviewImage = false
    #endif
    @State private var draftPersistenceTask: Task<Void, Never>?
    /// "New messages" divider: computed once per visit, *before*
    /// `markThreadViewed` moves the seen boundary, then left in place for
    /// the whole visit (re-appears from pushes must not dissolve it).
    @State private var unreadDividerId: String?
    @State private var unreadComputed = false
    /// Day dates whose separators have scrolled above the viewport top —
    /// max() names the day the reader is currently inside.
    @State private var daysAboveTop: Set<Date> = []
    /// Floating day chip shows only while the transcript is actively
    /// scrolling (Telegram behaviour), fading shortly after it settles.
    @State private var dayChipActive = false
    @State private var dayChipIdleTask: Task<Void, Never>?
    /// How many images one message can carry.
    private let maxAttachments = 4
    private let draftPersistenceDelay: UInt64 = 250_000_000
    // Composer "+" menu and the attach destinations it fans out to.
    @State private var showActionMenu = false
    @State private var showPhotosPicker = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var responseReader: ResponseReaderItem?
    @State private var toolOutputTarget: ToolOutputTarget?

    private var toolOutputScope: ToolOutputScope {
        ToolOutputScope(threadId: thread.id, familiarIds: thread.familiarIds,
                        sessionIds: thread.sessionIds, connection: app.connection)
    }
    @State private var projectResolved = false
    // Tap-to-enlarge target (image attachment, or a table/diagram/image lifted
    // from the markdown WebView). Driven by the `.caveZoomContent` notification.
    @State private var zoomTarget: ZoomTarget?

    /// Per-thread key for the persisted unsent draft.

    // The suggestion menus are driven purely off the in-progress draft — one
    // surface at a time: command list → argument picker → mention picker
    // (see `ComposerIntent`).
    private var composerIntent: ComposerIntent {
        ComposerIntent.detect(draft, allowsMentions: thread.isGroup || fileMentionRoot != nil)
    }
    private var slashMatches: [SlashCommand] {
        guard case .commands(let prefix) = composerIntent else { return [] }
        return SlashCatalog.matches(prefix)
    }

    // Second-level completion for `/model …` and `/familiar …`. Model rows come
    // from the options `loadSessionModelState` already fetched on open, so no
    // request fires while typing; familiars are the on-device roster.
    private var argumentCommand: SlashCommand? {
        guard case .argument(let command, _) = composerIntent else { return nil }
        return command
    }
    private var argumentRows: [ComposerArgumentRow] {
        guard case .argument(let command, let partial) = composerIntent else { return [] }
        return ComposerArgumentRows.rows(
            for: command, partial: partial,
            familiars: app.familiars, models: thread.isGroup ? [] : modelPickerOptions,
            skills: app.composerSuggestions.skills, prompts: app.composerSuggestions.prompts)
    }
    /// Which suggestion list the open picker needs from the desktop (#5876).
    private var suggestionKindToLoad: ComposerSuggestionStore.Kind? {
        switch argumentCommand?.argCompletion {
        case .skill: return .skills
        case .prompt: return .prompts
        default: return nil
        }
    }

    // @-mention autocomplete (group chats only): the trailing `@token` matches
    // the group's familiars by name.
    private var mentionMatches: [Familiar] {
        guard thread.isGroup, let partial = MentionInput.partial(draft) else { return [] }
        let members = thread.familiarIds.compactMap(app.familiar)
        guard !partial.isEmpty else { return members }
        let q = partial.lowercased()
        return members.filter { $0.displayName.lowercased().contains(q) || $0.id.lowercased().contains(q) }
    }
    private var showingMentionMenu: Bool { !mentionMatches.isEmpty && argumentCommand == nil }

    // @-file mentions (one-to-one chats with a project, #6104): the trailing
    // `@token` filters the project's files the way the desktop picker does.
    /// The root a one-to-one chat's `@` lists files from, or nil in a group
    /// chat (whose `@` names familiars) or a chat without a project.
    private var fileMentionRoot: String? {
        guard !thread.isGroup, !thread.isFlowRun,
              let root = thread.projectRoot?.trimmingCharacters(in: .whitespacesAndNewlines),
              !root.isEmpty else { return nil }
        return root
    }
    /// The root whose file index the open `@` picker needs, so it loads the
    /// first time the picker opens rather than with the chat.
    private var fileIndexToLoad: String? {
        guard case .mention = composerIntent else { return nil }
        return fileMentionRoot
    }
    private var fileMentionMatches: [String] {
        guard let root = fileMentionRoot, case .mention(let partial) = composerIntent else { return [] }
        return FileMention.filter(app.composerSuggestions.files(for: root), query: partial)
    }

    /// The one suggestion menu for the draft (#5879): commands, a command's
    /// argument picker, or mentions, unless Escape dismissed it for this draft.
    private var suggestionList: ComposerSuggestionList? {
        guard suggestionsDismissedFor != draft else { return nil }
        return ComposerSuggestionList.make(
            intent: composerIntent, commands: slashMatches,
            argumentRows: argumentRows, mentions: showingMentionMenu ? mentionMatches : [],
            files: fileMentionMatches)
    }
    private var suggestionIds: [String] { suggestionList?.items.map(\.id) ?? [] }

    /// The composer placeholder says how to reach the menus, and mentions
    /// `@` only where it opens one.
    private var composerPlaceholder: String {
        // Large text leaves room for one word before the hint is cut (#7362).
        if dynamicTypeSize.isAccessibilitySize { return "Message…" }
        if thread.isGroup { return "Message the group…" }
        // A long name would be cut, and the header already shows it in full.
        return headerIdentity.count > 20 ? "Message…" : "Message \(headerIdentity)…"
    }

    /// What `/` and `@` open, kept out of the placeholder so it never has to be
    /// cut. The Commands row in the attach menu is the same choice by touch.
    private var composerHint: String {
        if thread.isGroup { return "Type / for commands or @ to mention someone" }
        return fileMentionRoot == nil ? "Type / for commands" : "Type / for commands or @ for files"
    }

    // A voice call targets a single familiar, so the call button only appears
    // on one-to-one threads whose familiar is known. Group threads have no
    // single callee.
    private var voiceCallFamiliar: Familiar? {
        guard !thread.isGroup, let id = thread.familiarIds.first else { return nil }
        return app.familiar(id)
    }

    // The server session for the callee, when the thread already has one.
    // Empty for a brand-new chat; the call engine treats that as a fresh
    // session for the familiar.
    private var voiceCallSessionId: String? {
        guard let id = thread.familiarIds.first,
              let sessionId = thread.sessionIds[id]?
                .trimmingCharacters(in: .whitespacesAndNewlines),
              !sessionId.isEmpty
        else { return nil }
        return sessionId
    }

    private struct VoiceCallLaunch {
        let familiar: Familiar
        let sessionId: String?
        let projectRoot: String
    }

    private var voiceCallLaunch: VoiceCallLaunch? {
        guard !thread.isFlowRun else { return nil }
        guard let familiar = voiceCallFamiliar else { return nil }
        guard !isRecoveryOnlyThread else { return nil }
        guard chatAccessLoaded else { return nil }
        guard app.threadOpenFailure(for: thread) == nil else { return nil }
        guard visibleThreadContext != .unassigned else { return nil }
        guard let projectRoot = thread.projectRoot?
            .trimmingCharacters(in: .whitespacesAndNewlines),
            !projectRoot.isEmpty
        else { return nil }
        return VoiceCallLaunch(
            familiar: familiar,
            sessionId: voiceCallSessionId,
            projectRoot: projectRoot
        )
    }

    private var isRecoveryOnlyThread: Bool {
        app.isRecoveryOnlyThread(thread)
    }

    /// True when UIKit's navigation stack has a screen under this one: a
    /// conversation pushed in the detail stack, or the detail column pushed
    /// over the Chats list on a collapsed (iPhone) split view. An iPad detail
    /// root has nothing to go back to. Reported by `groupedBackNavigation`.
    @State private var canGoBack = false

    /// On iOS 26 the header draws its own back button so it can share one
    /// Liquid Glass capsule with Open navigation, as native toolbars group
    /// related leading controls (#5695). The system back button cannot join a
    /// toolbar group, so it is hidden and the edge-swipe gesture is restored.
    private var drawsGroupedBackButton: Bool {
        NativeToolbar.usesLiquidGlass && canGoBack
    }

    private func voiceCallButton(_ launch: VoiceCallLaunch) -> some View {
        Button {
            Haptics.tap()
            beginVoiceCall()
        } label: {
            Image(systemName: "phone.fill")
        }
        .accessibilityLabel("Call \(launch.familiar.displayName)")
    }

    private var visibleThreadContext: ProjectContext {
        app.projectContext(for: thread)
    }

    private var chatAccessLoaded: Bool {
        app.chatAccessIsCurrent(projectRoot: thread.projectRoot, familiarIds: thread.familiarIds)
    }

    private func requireChatAccess() -> Bool {
        app.requireCurrentChatAccess(projectRoot: thread.projectRoot, familiarIds: thread.familiarIds)
    }

    private func dispatchIsCurrent(
        _ binding: ChatDispatchBinding,
        in target: ChatThread,
        lease: AppModel.ConnectionDispatchLease
    ) -> Bool {
        app.connectionDispatchLeaseIsCurrent(lease)
            && binding.matches(target)
            && app.chatAccessIsCurrent(projectRoot: binding.projectRoot, familiarIds: binding.familiarIds)
    }

    private func writeDraftPersistence(_ value: String, threadId: String) {
        app.persistThreadDraft(threadId, text: value,
                               mentionedFiles: FileMention.picked(pickedFileMentions, in: value))
    }

    private func scheduleDraftPersistence(_ value: String) {
        draftPersistenceTask?.cancel()
        draftPersistenceTask = Task { [threadId = thread.id] in
            try? await Task.sleep(nanoseconds: draftPersistenceDelay)
            guard !Task.isCancelled else { return }
            writeDraftPersistence(value, threadId: threadId)
        }
    }

    private func flushDraftPersistence() {
        draftPersistenceTask?.cancel()
        draftPersistenceTask = nil
        writeDraftPersistence(draft, threadId: thread.id)
    }

    /// Compute the divider once per visit against the pre-visit seen boundary.
    /// Idempotent: both the scroll reader's onAppear and the view's onAppear
    /// call it before the visit moves the seen boundary.
    private func computeUnreadDividerIfNeeded() {
        guard !unreadComputed else { return }
        unreadComputed = true
        unreadDividerId = UnreadMarker.firstUnseenId(messages: thread.messages,
                                                     seenBoundary: app.seenBoundary(for: thread))
    }

    private func scrollToLatest(_ proxy: ScrollViewProxy, animation: Animation? = nil) {
        guard scrollState.isFollowingLatest, !scrollState.isUserScrolling else { return }
        #if DEBUG
        ChatScrollTrace.shared.note("scrollToLatest animated=\(animation != nil)")
        #endif
        let target = thread.messages.last?.id ?? "bottom"
        if let animation, !reduceMotion {
            withAnimation(animation) { proxy.scrollTo(target, anchor: .bottom) }
        } else {
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { proxy.scrollTo(target, anchor: .bottom) }
        }
    }

    private var transcriptTail: ChatTranscriptTail {
        ChatTranscriptTail(threadId: thread.id, count: thread.messages.count,
                           lastMessageId: thread.messages.last?.id)
    }

    private var showsDayChip: Bool {
        ChatDayChipPolicy.showsChip(active: dayChipActive, followingLatest: scrollState.isFollowingLatest)
    }

    private func requestFollowLatest(_ proxy: ScrollViewProxy, animation: Animation? = nil) {
        scrollState.followLatest()
        streamScroll.request { scrollToLatest(proxy, animation: animation) }
    }

    private func resetScrollVisitState() {
        streamScroll.cancel()
        scrollState = ChatScrollState()
        viewportRecovery = ChatViewportRecovery()
        scrollAnchor.reset()
        // A fresh scroll state follows latest, and the follow observer only
        // fires on a change, so the fresh recovery is told directly.
        viewportRecovery.noteFollowingLatest(scrollState.isFollowingLatest && !scrollState.isUserScrolling)
        unreadDividerId = nil
        unreadComputed = false
        daysAboveTop.removeAll()
        dayChipActive = false
        dayChipIdleTask?.cancel()
        dayChipIdleTask = nil
    }

    private var headerIdentity: String {
        if thread.isGroup { return "\(thread.familiarIds.count) familiars" }
        guard let id = thread.familiarIds.first else { return "Conversation" }
        return app.familiar(id)?.displayName ?? id
    }

    private func toggleSessionDetails() {
        Haptics.tap()
        showSessionDetails.toggle()
    }

    var body: some View {
        VStack(spacing: 0) {
            messageScroll
                // The session details menu covers the top of the transcript.
                // While it is open, keep the covered rows out of VoiceOver and
                // the accessibility audit; the menu owns that region.
                .accessibilityHidden(showSessionDetails)
                // While the "+" menu is up, the transcript becomes its scrim:
                // a light dim signals the mode and any outside tap dismisses.
                .overlay {
                    if showActionMenu {
                        Color.black.opacity(0.15)
                            .ignoresSafeArea(edges: .top)
                            .onTapGesture { showActionMenu = false }
                            .accessibilityLabel("Close attach menu")
                            .accessibilityAddTraits(.isButton)
                    }
                }
            projectContext
            // The conversation pill and compact composer model control share
            // the existing session details owner.
            if thread.isFlowRun {
                flowReadOnlyComposer
            } else if isRecoveryOnlyThread {
                recoveryOnlyComposer
            } else {
                composer
            }
        }
        // Keep the conversation in a centred reading column on iPad.
        .readableWidth(740)
        // Let the desktop theme's base colour show behind the transcript instead
        // of the opaque system background the navigation stack paints; the
        // bubbles and composer float on the themed floor (full-width, so the
        // themed floor fills the iPad side margins too).
        .background(chrome.bgBase.ignoresSafeArea())
        .navigationTitle(thread.title)
        .navigationBarTitleDisplayMode(.inline)
        .groupedBackNavigation(canGoBack: $canGoBack)
        // The split detail's native bar lives outside the content hidden by
        // MainShellView. Hide the bar itself without unmounting the draft.
        .toolbar(app.selectedTab == .settings ? .hidden : .automatic, for: .navigationBar)
        .toolbar {
            if CaveTimelinePerformanceFixture.isEnabled {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Capture metrics") {
                        CaveTimelinePerformanceFixture.capture(threadID: thread.id,
                            expandedCount: app.expandedActivityMessages.count, recorder: app.performanceRecorder,
                            messageCount: thread.messages.count,
                            activityCount: thread.messages.reduce(0) { $0 + $1.activitySteps.count })
                    }
                    .accessibilityIdentifier("Capture timeline metrics")
                }
            }
            if app.isPerformanceFixture && CavePerformanceFixture.isTranscriptRecoveryFixture
                && thread.id == "performance-fixture-chat-0000" {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Shrink fixture") {
                        CavePerformanceFixture.setRecoveryFixtureText(in: thread, shrunk: true)
                    }
                    .accessibilityIdentifier("Shrink transcript fixture")
                }
            }
            // One group, so iOS 26 draws Back and Open navigation in a single
            // shared glass capsule instead of two loose circles (#5695).
            ToolbarItemGroup(placement: .topBarLeading) {
                if drawsGroupedBackButton {
                    Button { dismiss() } label: {
                        Image(systemName: "chevron.backward")
                    }
                    .accessibilityLabel("Back")
                }
                Button { app.navigationDrawerOpen = true } label: {
                    Image(systemName: "line.3.horizontal")
                }
                .accessibilityLabel("Open navigation")
            }
            ToolbarItem(placement: .principal) {
                PillSelector(label: thread.title, sublabel: headerIdentity,
                             active: showSessionDetails, action: toggleSessionDetails) {
                    Circle()
                        .fill(chatPresence.color)
                        .frame(width: 7, height: 7)
                        .accessibilityHidden(true)
                }
                .accessibilityIdentifier("Session controls")
                .accessibilityLabel("\(thread.title), \(chatPresence.label)")
                .accessibilityValue(showSessionDetails ? "Expanded" : "Collapsed")
                .accessibilityHint("\(headerIdentity). Opens model and conversation controls")
            }
            // iOS 18–25 keep the original order: Call, then Session controls.
            if !NativeToolbar.usesLiquidGlass, let voiceCallLaunch, app.client != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    voiceCallButton(voiceCallLaunch)
                }
            }
            // On iOS 26, calling the familiar is the screen's primary action:
            // native toolbars put it last, filled and tinted, in its own
            // capsule apart from the secondary controls (#5695).
            // Compiled only with the iOS 26 SDK; an Xcode 16 build keeps Call in
            // the iOS 18–25 slot above (NativeToolbar.usesLiquidGlass is false).
#if compiler(>=6.2)
            if #available(iOS 26, *), let voiceCallLaunch, app.client != nil {
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) {
                    voiceCallButton(voiceCallLaunch)
                        .prominentToolbarAction(tint: chrome.accent)
                }
            }
#endif
            // The header stays lean (sim review, cave feedback): Commands lives
            // in the composer's + menu (same sheet), and Markdown export stays
            // on the thread list's flows — neither earns a toolbar slot here.
        }
        .overlay(alignment: .top) {
            if showSessionDetails {
                sessionDetailsCard
                    .padding(.horizontal, 24)
                    .padding(.top, 6)
                    .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                    .zIndex(20)
            }
        }
        .caveSheet(isPresented: $showCommands) {
            CommandsSheet { command in prefill(command) }
        }
        .caveSheet(isPresented: $showConnectors) {
            ChatConnectorsSheet(thread: thread)
        }
        .caveSheet(isPresented: $showNewChat) {
            NewChatView(initialFamiliarIds: thread.familiarIds) { fresh in
                showNewChat = false
                flushDraftPersistence()
                _ = app.requestOpen(fresh)
            }
        }
        .caveSheet(isPresented: $showModelPicker) {
            ModelPickerSheet(
                options: presentedModelPickerOptions,
                current: modelPresentationIsCurrent ? modelPickerCurrent : "",
                allowsRuntimeDefault: presentedModelPickerAllowsRuntimeDefault,
                provenance: presentedModelPickerProvenance,
                onSelect: { id in
                guard !thread.isGroup, let familiarId = thread.familiarIds.first else { return }
                _ = selectModel(id, familiarId: familiarId, sessionId: modelSessionId(familiarId))
            }, onSwitchFamiliar: { showFamiliarPicker = true })
        }
        .caveSheet(isPresented: $showFamiliarPicker) {
            FamiliarPickerSheet { familiar in
                showFamiliarPicker = false
                switchTo(familiar)
            }
        }
        .caveSheet(item: $forwardingMessage) { message in
            FamiliarPickerSheet(title: "Forward to familiar") { familiar in
                forwardingMessage = nil
                forward(message, to: familiar)
            }
        }
        .caveSheet(item: $permissionsFamiliar) { familiar in
            FamiliarPermissionsSheet(familiar: familiar)
        }
        .caveSheet(isPresented: $showPermissionFamiliarPicker) {
            FamiliarPickerSheet(
                title: "Choose a familiar",
                familiarIds: thread.familiarIds
            ) { familiar in
                showPermissionFamiliarPicker = false
                permissionsFamiliar = familiar
            }
        }
        .caveSheet(item: $responseReader) { item in
            ResponseReaderView(item: item)
                .presentationDetents([.large])
        }
        .caveSheet(item: $toolOutputTarget) { target in
            if target.scope == toolOutputScope {
                ToolOutputDetailView(target: target)
                    .id(target.id)
            }
        }
        .onChange(of: toolOutputScope) { _, _ in toolOutputTarget = nil }
        .onChange(of: thread.messages.map(\.id)) { _, ids in
            if let target = toolOutputTarget, !ids.contains(target.messageId) {
                toolOutputTarget = nil
            }
        }
        .caveFullScreenCover(item: $voiceCall) { model in
            LiveVoiceCallView(model: model,
                              avatarSource: app.client?.familiarAvatarSource(for: model.familiar))
        }
        .onChange(of: thread.isStreaming) { _, streaming in
            if !streaming {
                // A reply just finished streaming — a subtle "done" haptic so you
                // know it landed without watching. Only for a real assistant
                // message (not a user cancel or an error placeholder).
                if let last = thread.messages.last, last.role == .assistant, !last.isError,
                   !last.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Haptics.success()
                }
                Task {
                    _ = await loadSessionModelState()
                }
            }
        }
        .onChange(of: thread.id) { _, _ in
            resetScrollVisitState()
        }
        // Restore an unsent draft for this thread (typed earlier, then the view
        // was dismissed or the app backgrounded). Only when the live draft is
        // empty, so a draft already in hand isn't clobbered.
        .onAppear {
            if draft.isEmpty, let saved = app.persistedThreadDraft(thread.id) {
                draft = saved
                pickedFileMentions = app.persistedThreadDraftMentions(thread.id)
            }
            // Place the "New messages" divider from the seen boundary BEFORE
            // marking viewed moves it.
            computeUnreadDividerIfNeeded()
            // Opening the chat clears only this thread's unread state and
            // delivered reply banners, not other chats with these participants.
            app.markThreadViewed(thread)
            ChatNotifications.removeDelivered(threadId: thread.id)
        }
        .task(id: modelStateLoadKey) {
            // Opening (or reopening) the chat may reuse a model state read in
            // the last 30 s instead of repeating the request (#5748). Every
            // other caller fetches fresh.
            await loadSessionModelState(reusingRecent: true)
        }
        // Persist every edit per-thread; send() clears the draft, which removes
        // the stored copy here so a sent message leaves nothing behind. Debounce
        // the UserDefaults write: doing synchronous persistence for every
        // character makes the iOS composer visibly hitch on long chats.
        .onChange(of: draft) { _, value in
            scheduleDraftPersistence(value)
        }
        .onDisappear {
            flushDraftPersistence()
            streamScroll.cancel()
        }
        // Tap-to-enlarge: any chat subview posts a ZoomTarget; present it full
        // screen here (one cover for native images and lifted table/diagram HTML).
        .onReceive(NotificationCenter.default.publisher(for: .caveZoomContent)) { note in
            if let target = note.object as? ZoomTarget { zoomTarget = target }
        }
        .caveFullScreenCover(item: $zoomTarget, onDismiss: CavePerformanceFixture.zoomDismissed) { target in
            ZoomableContentView(target: target)
                .onAppear { CavePerformanceFixture.recordZoomFootprint(.presented) }
        }
        .caveSheet(isPresented: $showSessionPicker) {
            if let familiarId = thread.familiarIds.first,
               let familiar = app.familiar(familiarId) {
                NavigationStack {
                    FamiliarThreadsView(familiar: familiar,
                                        projectContext: visibleThreadContext,
                                        path: $pickerPath,
                                        zoomNamespace: pickerZoomNamespace,
                                        onSelect: { chosen in switchToSession(chosen) },
                                        currentThreadId: thread.id)
                }
            } else {
                // Groups never open this picker, so the familiar is gone. Say so
                // rather than presenting an empty sheet.
                ChatStateView.empty("No other chats to pick", symbol: "bubble.left.and.bubble.right",
                                    detail: "This familiar is no longer available. Choose another chat from Chats.",
                                    actionTitle: "Done") { showSessionPicker = false }
            }
        }
    }

    /// Switch the chat to a session chosen in the picker: close the picker,
    /// then hand the thread to the chat list, which makes it the detail
    /// column's conversation and clears any pushed navigation. The chosen
    /// session then stays put until something asks for another one.
    ///
    /// Re-picking the session already open only closes the sheet — routing it
    /// through `requestOpen` would rebuild the very chat being looked at.
    private func switchToSession(_ chosen: ChatThread) {
        showSessionPicker = false
        guard chosen.id != thread.id else { return }
        // Persist the composer draft before the detail column swaps away.
        flushDraftPersistence()
        Haptics.tap()
        app.switchConversation(to: chosen, currentThreadId: thread.id)
    }

    private var sessionDetailsCard: some View {
        let rows = VStack(spacing: 0) {
            sessionControlRow(systemImage: "brain") {
                Toggle("Show reasoning summaries", isOn: Binding(
                    get: { showReasoningSummaries },
                    set: { value in
                        app.reasoningDisclosureState.reset()
                        showReasoningSummaries = value
                        UIAccessibility.post(notification: .announcement,
                                             argument: value ? "Reasoning summaries shown." : "Reasoning summaries hidden.")
                    }
                ))
            }
            Divider()
            sessionDetailRow(
                "Harness",
                value: sessionHarnessLabel,
                systemImage: "terminal"
            )
            Divider()
            sessionDetailRow(
                "Runtime",
                value: sessionRuntimeLabel,
                systemImage: "desktopcomputer"
            )
            Divider()
            Button {
                showSessionDetails = false
                Task { await switchModel("") }
            } label: {
                sessionDetailRow("Model", value: sessionModelLabel, systemImage: "cpu", showsChevron: true)
            }
            .buttonStyle(.plain)
            .disabled(thread.isGroup)

            Divider()
            sessionDetailRow(
                "Project",
                value: sessionProjectLabel,
                systemImage: "folder"
            )
            Divider()
            Button {
                showSessionDetails = false
                showSessionPicker = true
            } label: {
                // The header pill and this row's accessibility value carry the
                // full title. Cap the stacked value so a long title at
                // accessibility sizes can't grow the row past the menu viewport.
                sessionDetailRow(
                    "Conversation",
                    value: thread.title,
                    systemImage: "bubble.left.and.bubble.right",
                    showsChevron: true,
                    stackedValueLineLimit: 2
                )
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("Switch session")
            .accessibilityLabel("Conversation")
            .accessibilityValue(thread.title)
            .disabled(thread.isGroup)
            ForEach(presentedModelControlCapabilities) { capability in
                Divider()
                sessionControlRow(systemImage: capability.family == "reasoning" ? "brain" : "slider.horizontal.3") {
                    Picker(capability.delivery == "prompt-only" ? "\(capability.label) (Prompt guidance)" : "\(capability.label) (Native)",
                           selection: Binding(
                            get: { modelControlValues[capability.family] ?? "" },
                            set: { modelControlValues[capability.family] = $0 }
                           )) {
                        ForEach(capability.values) { option in
                            Text(option.label).tag(option.value)
                        }
                    }
                }
            }
            Divider()
            Button {
                Haptics.tap()
                showSessionDetails = false
                app.setThreadArchived(thread, !thread.archived)
            } label: {
                sessionDetailRow(
                    thread.archived ? "Unarchive chat" : "Archive chat",
                    value: thread.archived ? "Return to Chats" : "Hide from Chats",
                    systemImage: thread.archived ? "tray.and.arrow.up" : "archivebox"
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel(thread.archived ? "Unarchive chat" : "Archive chat")
        }
        .disabled(thread.isFlowRun)
        .padding(.vertical, 4)
        .fixedSize(horizontal: false, vertical: true)

        // Keep each row's full Dynamic Type height. In a short window or at
        // accessibility sizes, scroll the menu instead of compressing its
        // rows and letting their text paint over neighboring actions.
        return ViewThatFits(in: .vertical) {
            rows
            ScrollView(.vertical) {
                rows
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .frame(maxWidth: 420)
        .chatSurface(.elevated, cornerRadius: ChatChrome.menuRadius)
        .clipShape(RoundedRectangle(cornerRadius: ChatChrome.menuRadius, style: .continuous))
    }

    @ViewBuilder
    private var projectContext: some View {
        if thread.canChangeProject && (thread.needsProjectSelection || !thread.canSendMessages) {
            ChatProjectPicker(
                familiarIds: thread.familiarIds,
                recentRoots: app.recentProjectRoots,
                selectedRoot: $thread.projectRoot,
                isResolved: $projectResolved,
                refreshToken: 0,
                requiresExplicitSelection: thread.needsProjectSelection,
                onResolved: {
                    thread.needsProjectSelection = false
                    app.touch(thread)
                }
            )
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(chrome.bgRaised)
        }
    }

    private var flowReadOnlyComposer: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Flow execution · Read-only", systemImage: "lock")
                .font(.headline)
            Text("To continue the conversation, use Discuss in Chat from this Flow on desktop.")
                .font(.footnote)
                .foregroundStyle(chrome.textSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(chrome.bgRaised)
    }

    private var recoveryOnlyComposer: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(
                "This chat is recovery-only.",
                systemImage: "folder.badge.questionmark"
            )
            .font(.headline)
            Text(recoveryOnlyCopy)
                .font(.footnote)
                .foregroundStyle(chrome.textSecondary)

            Button("Start replacement chat", action: startReplacementChat)
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(chrome.bgRaised)
    }

    private var recoveryOnlyCopy: String {
        "This conversation has no registered project access. Inspect, export, or delete it here, or choose access for a replacement chat in New chat."
    }

    private func sessionControlRow<Control: View>(
        systemImage: String,
        @ViewBuilder control: () -> Control
    ) -> some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 18))
                .foregroundStyle(chrome.accent)
                .frame(width: 22)
                .accessibilityHidden(true)
            control()
                .pickerStyle(.segmented)
        }
        .font(.callout)
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(minHeight: 52)
    }

    private var sessionModelLabel: String {
        if let pendingModelOverride = thread.pendingModelOverride {
            if pendingModelOverride.isEmpty { return "Runtime default (not reported yet)" }
            return pendingModelOverride
        }
        guard let state = presentedSessionModelState else {
            if thread.isGroup { return "Per familiar" }
            // A read that failed says so instead of loading for ever (#7362).
            return presentedModelPickerProvenance == "unavailable" ? "Model not loaded" : "Loading…"
        }
        if state.effectiveModel.isEmpty { return "Runtime default (not reported yet)" }
        return state.effectiveModel
    }

    /// The message box names the model alone; the provider in front of it is in
    /// the details card and in what VoiceOver reads.
    private var composerModelLabel: String {
        let label = sessionModelLabel
        if label.hasPrefix("Runtime default") { return "Default model" }
        return label.split(separator: "/").last.map(String.init) ?? label
    }

    private var chatPresence: (color: Color, label: String) {
        if thread.isStreaming { return (Color.orange, "responding") }
        switch app.connectionState {
        case .connected: return (Color.green, "ready")
        case .checking, .degraded: return (Color.orange, "reconnecting")
        case .projectContextRequired: return (Color.orange, "setup required")
        case .unreachable: return (chrome.textSecondary, "offline")
        case .unconfigured, .needsAuth: return (chrome.textSecondary, "offline")
        }
    }

    private var sessionRuntimeLabel: String {
        if thread.isGroup { return "Per familiar" }
        return ChatRuntimePresentation.runtimeLabel(presentedSessionModelState?.runtime)
    }

    private var sessionHarnessLabel: String {
        if thread.isGroup { return "Per familiar" }
        return ChatRuntimePresentation.harnessLabel(presentedSessionModelState?.harness)
    }

    private var sessionProjectLabel: String {
        app.projectContext(for: thread).displayName
    }

    private var modelStateLoadKey: ChatModelRequestTarget? { currentModelLoadTarget }

    private var currentModelLoadTarget: ChatModelRequestTarget? {
        guard !thread.isGroup, let familiarId = thread.familiarIds.first else { return nil }
        return makeModelRequestTarget(
            familiarId: familiarId,
            sessionId: modelSessionId(familiarId)
        )
    }

    private var currentModelRequestTarget: ChatModelRequestTarget? {
        currentModelLoadTarget?.withBindingScope(modelBindingScope)
    }

    private func makeModelRequestTarget(
        familiarId: String,
        sessionId: String?
    ) -> ChatModelRequestTarget {
        let session = sessionId.flatMap { id in
            app.serverSessions.first(where: { $0.id == id })
        }
        let harness = (session?.harness ?? app.familiar(familiarId)?.harness)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let runtime = session?.runtime?.trimmingCharacters(in: .whitespacesAndNewlines)
        var identity: [String] = []
        if let harness, !harness.isEmpty { identity.append("harness:\(harness)") }
        if let runtime, !runtime.isEmpty { identity.append("runtime:\(runtime)") }
        return ChatModelRequestTarget(
            familiarId: familiarId,
            sessionId: sessionId,
            runtimeIdentity: identity.isEmpty ? nil : identity.joined(separator: "|")
        )
    }

    private var modelPresentationIsCurrent: Bool {
        modelPresentationScope.isCurrent(for: currentModelRequestTarget)
    }

    private var presentedModelPickerOptions: [ChatModelOption] {
        modelPresentationIsCurrent ? modelPickerOptions : []
    }

    private var presentedModelPickerAllowsRuntimeDefault: Bool {
        // A Cave-owned default still needs an explicit clear action after a
        // session model has been selected; runtime ownership only controls
        // whether the unselected state is the normal initial default.
        modelPresentationIsCurrent && (modelPickerAllowsRuntimeDefault || sessionModelState != nil)
    }

    private var presentedModelPickerProvenance: String? {
        modelPresentationIsCurrent ? modelPickerProvenance : nil
    }

    private var presentedModelControlCapabilities: [ChatModelControlCapability] {
        modelPresentationIsCurrent ? modelControlCapabilities : []
    }

    private var presentedSessionModelState: ChatModelState? {
        modelPresentationIsCurrent ? sessionModelState : nil
    }

    private func prepareModelStateLoad(for target: ChatModelRequestTarget?) {
        guard modelPresentationScope.beginLoading(for: target) else { return }
        sessionModelState = nil
        modelPickerOptions = []
        modelPickerCurrent = ""
        modelPickerAllowsRuntimeDefault = false
        modelPickerProvenance = nil
        modelControlCapabilities = []
        modelControlValues = [:]
    }

    private func rekeyModelPresentation(
        for target: ChatModelRequestTarget,
        response: ChatModelStateResponse
    ) -> Bool {
        guard let responseTarget = modelPresentationScope.rekeyForResponse(
            for: target,
            currentTarget: currentModelRequestTarget,
            bindingScope: response.presentationBindingScope
        ) else { return false }
        modelBindingScope = response.presentationBindingScope
        return currentModelRequestTarget == responseTarget
    }

    private var turnModelBinding: ChatModelTurnBinding {
        guard !thread.isGroup, let familiarId = thread.familiarIds.first else {
            return ChatModelTurnBinding(modelOverride: nil, scope: nil)
        }
        return ChatModelTurnBinding.resolve(
            pendingModel: thread.pendingModelOverride,
            confirmedState: presentedSessionModelState,
            hasSession: modelSessionId(familiarId) != nil
        )
    }

    private func sessionDetailRow(
        _ label: String, value: String, systemImage: String, showsChevron: Bool = false,
        stackedValueLineLimit: Int? = nil
    ) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                sessionDetailIcon(systemImage)
                Text(label).foregroundStyle(.primary)
                Spacer(minLength: 12)
                Text(value)
                    .foregroundStyle(chrome.textPrimary)
                    .lineLimit(1)
                sessionDetailChevron(showsChevron)
            }

            HStack(alignment: .top, spacing: 10) {
                sessionDetailIcon(systemImage)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).foregroundStyle(.primary)
                    Text(value)
                        .font(.footnote)
                        .foregroundStyle(chrome.textPrimary)
                        .lineLimit(stackedValueLineLimit)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                sessionDetailChevron(showsChevron)
            }
        }
        .font(.callout)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func sessionDetailIcon(_ systemImage: String) -> some View {
        Image(systemName: systemImage)
            .font(.system(size: 18))
            .foregroundStyle(chrome.accent)
            .frame(width: 22)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func sessionDetailChevron(_ visible: Bool) -> some View {
        if visible {
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
    }

    /// While following, the follow path owns the offset; anchoring both would
    /// move it twice. Read when a layout pass settles, not when a row reports.
    private func scrollAnchorRow(_ id: String) -> ChatScrollAnchorRowModifier {
        ChatScrollAnchorRowModifier(id: id, coordinator: scrollAnchor) { !scrollState.isFollowingLatest }
    }

    private func recoverTranscriptViewportIfNeeded(_ proxy: ScrollViewProxy) {
        guard viewportRecovery.hasPendingRecovery, !scrollState.isUserScrolling else { return }
        // Re-check after one runloop turn: a settling layout frame that brings
        // the offset back in range cancels the correction instead of racing it.
        DispatchQueue.main.async {
            guard viewportRecovery.takeRecovery(isUserScrolling: scrollState.isUserScrolling) else { return }
            streamScroll.cancel()
            #if DEBUG
            ChatScrollTrace.shared.note("viewportRecovery")
            #endif
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                // Clamp to the valid extent. The sentinel sits outside the
                // lazy stack, so it always resolves.
                proxy.scrollTo("bottom", anchor: .bottom)
            }
        }
    }

    private var messageScroll: some View {
        ScrollViewReader { proxy in
            ScrollView {
                let rows = thread.transcriptRows
                VStack(spacing: 10) {
                    // Keep row geometry and identity stable. A nested lazy
                    // history estimates its height independently of the eager
                    // latest turn, rebasing the viewport as rows realize.
                    // Virtualize historical WebKit content inside the retained
                    // rows instead; the latest renderer remains mounted (#5613).
                    ForEach(rows) { row in
                        VStack(spacing: 10) {
                            transcriptRow(row, proxy: proxy)
                        }
                        .accessibilityElement(children: .contain)
                        .id(row.id)
                        .modifier(scrollAnchorRow(row.id))
                            .onGeometryChange(for: ChatScrollGeometry?.self) { geometry in
                                guard row.id == rows.last?.id else { return nil }
                                guard let viewport = geometry.bounds(of: .scrollView) else { return nil }
                                return ChatScrollGeometry(
                                    contentHeight: geometry.size.height,
                                    visibleBottom: viewport.maxY
                                )
                            } action: { previous, geometry in
                                guard row.id == rows.last?.id, let geometry else { return }
                                scrollAnchor.noteLatestGeometry(row.id, geometry)
                                if previous?.contentHeight != geometry.contentHeight {
                                    // Only the latest reply's own shrink may arm
                                    // offset recovery (#5613), never a lazy
                                    // history row re-estimating its height.
                                    viewportRecovery.noteLatestRow(id: row.id, height: geometry.contentHeight)
                                    recoverTranscriptViewportIfNeeded(proxy)
                                }
                                let movedAway = previous.map { geometry.visibleBottom < $0.visibleBottom } ?? false
                                if scrollState.isAtBottom != geometry.isAtBottom
                                    || (scrollState.isUserScrolling && movedAway) {
                                    scrollState.updateGeometry(atBottom: geometry.isAtBottom, movedAway: movedAway)
                                }
                                if scrollState.isFollowingLatest, !geometry.isAtBottom {
                                    streamScroll.request { scrollToLatest(proxy) }
                                }
                            }
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .scrollTargetLayout()
                .padding(.horizontal, 12)
                .padding(.vertical, 14)
                .chatScrollAnchorContent(scrollAnchor)
                .animation(reduceMotion ? nil : .spring(duration: 0.3), value: thread.messages.count)
            }
            .accessibilityIdentifier("Chat transcript")
            .chatScrollTrace(following: scrollState.isFollowingLatest,
                             userScrolling: scrollState.isUserScrolling,
                             atBottom: scrollState.isAtBottom)
            .onScrollGeometryChange(for: ChatViewportGeometry.self) { geometry in
                ChatViewportGeometry(
                    contentHeight: geometry.contentSize.height,
                    viewportHeight: geometry.containerSize.height,
                    contentOffset: geometry.contentOffset.y,
                    topInset: geometry.contentInsets.top,
                    bottomInset: geometry.contentInsets.bottom
                )
            } action: { _, geometry in
                viewportRecovery.update(geometry)
                recoverTranscriptViewportIfNeeded(proxy)
            }
            .scrollDismissesKeyboard(.interactively)
            // Open at the latest message without the post-layout jump a
            // proxy.scrollTo onAppear causes (the onAppear call stays as a
            // backstop for restored offsets).
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(scrollState.isFollowingLatest ? .bottom : nil, for: .sizeChanges)
            // Pull to re-sync a direct chat that may have advanced on another
            // device (no-op for groups / unsent threads, see ChatThread.reload).
            .refreshable {
                guard let client = app.client else { return }
                do {
                    try await thread.reload(client: client)
                    app.persistThreads()
                } catch {
                    app.showToast("Couldn't refresh this chat",
                                  systemImage: "exclamationmark.triangle.fill", style: .error)
                }
            }
            // A fresh thread with no messages shouldn't read as a blank void.
            .overlay(alignment: .bottom) {
                if thread.messages.isEmpty && !composerFocused {
                    emptyState
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if !scrollState.isAtBottom {
                    Button {
                        scrollState.followLatest()
                        streamScroll.cancel()
                        scrollToLatest(proxy, animation: .easeOut(duration: 0.2))
                    } label: {
                        Image(systemName: "chevron.down")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.primary)
                            .frame(width: 36, height: 36)
                            .glassFill(.control, in: Circle())
                            .overlay(Circle().strokeBorder(Color(.separator).opacity(0.4), lineWidth: 1))
                            .shadow(color: .black.opacity(0.15), radius: 6, y: 2)
                    }
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .buttonStyle(.glassPress)
                    .padding(.trailing, 14)
                    .padding(.bottom, 10)
                    .transition(ChatMotion.swap(reduceMotion: reduceMotion))
                    .accessibilityLabel("Scroll to latest")
                }
            }
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: scrollState.isAtBottom)
            // Floating day chip (Telegram-style): while scrolling, name the
            // day the reader is inside — the newest day whose separator has
            // passed the top edge. Fades out shortly after scrolling settles.
            .overlay(alignment: .top) {
                if showsDayChip, let day = daysAboveTop.max() {
                    DayChip(date: day)
                        .padding(.top, 8)
                        .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top)))
                }
            }
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: showsDayChip)
            .onScrollPhaseChange { _, newPhase in
                switch newPhase {
                case .tracking, .interacting, .decelerating:
                    scrollState.beginUserScroll()
                    streamScroll.cancel()
                case .idle:
                    let latestID = thread.transcriptRows.last?.id
                    let currentGeometry = latestID.flatMap { scrollAnchor.geometry(for: $0) }
                    let previousGeometry = latestID.flatMap { scrollAnchor.reportedGeometry(for: $0) }
                    #if DEBUG
                    if scrollState.isUserScrolling, let currentGeometry {
                        ChatScrollTrace.shared.note("idleGeometry height=\(currentGeometry.contentHeight) "
                            + "visibleBottom=\(currentGeometry.visibleBottom) "
                            + "previousBottom=\(previousGeometry?.visibleBottom ?? .nan)")
                    }
                    #endif
                    scrollState.endUserScroll(currentGeometry: currentGeometry, previousGeometry: previousGeometry)
                    recoverTranscriptViewportIfNeeded(proxy)
                default: break
                }
                dayChipIdleTask?.cancel()
                if ChatDayChipPolicy.revealsChip(on: newPhase) {
                    if !dayChipActive { dayChipActive = true }
                } else if dayChipActive {
                    dayChipIdleTask = Task {
                        try? await Task.sleep(nanoseconds: 900_000_000)
                        guard !Task.isCancelled else { return }
                        dayChipActive = false
                    }
                }
            }
            // Following latest wants the end of the transcript, so an offset
            // beyond that end is never a place the reader chose (#5933).
            .onChange(of: scrollState.isFollowingLatest && !scrollState.isUserScrolling,
                      initial: true) { _, following in
                if following { scrollAnchor.cancelPendingCorrection() }
                viewportRecovery.noteFollowingLatest(following)
                recoverTranscriptViewportIfNeeded(proxy)
            }
            // Follow the stream only while the reader is parked at the bottom.
            // Scrolling up to reread must never be yanked back down by each
            // arriving token — the native Messages contract; returning to the
            // bottom re-engages following through the geometry policy.
            // Coalesced to display cadence: the trailing-edge fire means the
            // final flush of a completed stream still lands its scroll.
            .onChange(of: thread.messages.last?.text) { _, _ in
                guard scrollState.isFollowingLatest else { return }
                // Streaming also changes the target's height asynchronously.
                // An animation keeps chasing an obsolete target while WebKit
                // measures the next render. Coalesce immediate follow requests;
                // explicit jumps and sends keep their separate motion policy.
                streamScroll.request { scrollToLatest(proxy) }
            }
            // A new message reveals itself when it's the user's own send (you
            // always watch your message leave) or when already at the bottom —
            // otherwise the unread stays put behind the jump-to-latest button.
            // A removed message shortens the transcript under a new last-row
            // id, which the latest row's same-id height check cannot see.
            // Keyed by thread so switching to a shorter thread is not removal.
            .onChange(of: transcriptTail) { old, new in
                if old.threadId == new.threadId, new.count < old.count {
                    viewportRecovery.noteRowsRemoved()
                    recoverTranscriptViewportIfNeeded(proxy)
                }
                guard old.count != new.count else { return }
                let ownSend = ChatOwnSend.isOwnSend(from: old, to: new, messages: thread.messages)
                guard scrollState.isFollowingLatest || ownSend else { return }
                // A send or a reply eases in; a batch of loaded history jumps,
                // for the same stale-target reason as above (#6205).
                let batch = new.count - old.count > 2
                requestFollowLatest(proxy, animation: batch ? nil : .snappy(duration: 0.25))
            }
            .onAppear {
                computeUnreadDividerIfNeeded()
                requestFollowLatest(proxy)
            }
        }
    }

    /// Render one transcript row — a day divider or a message bubble. Extracted
    /// from the scroll view builder so the compiler type-checks one row at a
    /// time: the whole expression previously exceeded the type-checker budget
    /// (cave-7nrp9).
    @ViewBuilder
    private func transcriptRow(_ row: TranscriptRow, proxy: ScrollViewProxy) -> some View {
        switch row {
        case .day(_, let date):
            DaySeparator(date: date)
                // Track which day sections have scrolled past
                // the top edge: the transform runs per frame
                // but the action (a state write) only fires on
                // the Bool transition, keeping the hot scroll
                // path allocation-free.
                .onGeometryChange(for: Bool.self) { proxy in
                    proxy.frame(in: .scrollView).maxY < 0
                } action: { above in
                    if above { daysAboveTop.insert(date) }
                    else { daysAboveTop.remove(date) }
                }
        case .message(let message):
            if message.id == unreadDividerId {
                UnreadDividerView()
                    .id("unread-divider")
            }
            // Hoisted into named bindings so the compiler can type-check
            // the bubble call in steps instead of one oversized expression
            // (cave-7nrp9: it previously exceeded the type-checker budget).
            let bubbleFamiliar = message.familiarId.flatMap(app.familiar)
            let bubbleOpenReader: ((String) -> Void)? = {
                openReader(text: $0, familiar: bubbleFamiliar)
            }
            let outputScope = toolOutputScope
            let outputReference = message.toolOutputReference
            let outputClient = app.client
            let bubbleRetry: (() -> Void)? = canRetry(message)
                ? { retryAssistant(message) }
                : nil
            let bubbleRetryDelete: (() -> Void)? =
                thread.canRetryPartialDelete(noteId: message.id) && !thread.isFlowRun
                    ? { retryPartialDelete(noteId: message.id) }
                    : nil
            let bubbleDelete: (() -> Void)? = thread.isFlowRun ? nil : { deleteMessage(message) }
            let bubbleReply: ((DisplayMessage) -> Void)? = thread.isFlowRun ? nil : { beginReply($0) }
            let bubbleSuggestion: ((String) -> Void)? = thread.isFlowRun ? nil : { sendSuggestion($0) }
            // Only group bubbles draw the speaking familiar's avatar, so a
            // one-to-one transcript never resolves a source it cannot show.
            let bubbleAvatarSource: CaveImageSource? = thread.isGroup
                ? bubbleFamiliar.flatMap { app.client?.familiarAvatarSource(for: $0) }
                : nil
            MessageBubble(message: message,
                          isGroup: thread.isGroup,
                          colorScheme: colorScheme,
                          chrome: chrome,
                          familiar: bubbleFamiliar,
                          isLast: message.id == thread.messages.last?.id,
                          onDelete: bubbleDelete,
                          onSuggestion: bubbleSuggestion,
                          onOpenReader: bubbleOpenReader,
                          onForward: { beginForward($0) },
                          onRetry: bubbleRetry,
                          onReply: bubbleReply,
                          onRetryDelete: bubbleRetryDelete,
                          operatorName: app.operatorDisplayName,
                          operatorAvatarSource: app.operatorAvatarSource,
                          familiarAvatarSource: bubbleAvatarSource,
                          onContentHeightChange: {
                              #if DEBUG
                              ChatScrollTrace.shared.note("heightChange \(message.id) following=\(scrollState.isFollowingLatest)")
                              #endif
                              guard scrollState.isFollowingLatest else { return }
                              streamScroll.request { scrollToLatest(proxy) }
                          },
                          toolOutputScope: outputScope,
                          attributionClient: outputClient,
                          onShowToolOutput: { step in
                              toolOutputTarget = ToolOutputTarget(
                                  messageId: message.id, reference: outputReference,
                                  step: step, scope: outputScope, client: outputClient
                              )
                          })
                .equatable()
                // New bubbles settle in with a soft rise-and-fade
                // (native Messages behaviour) instead of popping;
                // queued-offline sends enter subdued (opacity
                // only) so they read as parked, not sent;
                // deletions fade out. Driven by the count-keyed
                // animation below; Reduce Motion turns it off.
                .transition(.asymmetric(
                    insertion: message.isQueued
                        ? .opacity
                        : .opacity.combined(with: .scale(scale: 0.97, anchor: .bottom)),
                    removal: .opacity))
        }
    }

    // MARK: - Empty state

    /// Quiet, bounded suggestions above the composer. Filling a starter keeps
    /// the existing conversation and draft owner; it never dispatches a send.
    private var emptyState: some View {
        ScrollView {
            VStack(spacing: 18) {
                // Decoration goes first when the words need the room (#7362).
                if !dynamicTypeSize.isAccessibilitySize {
                    Image(systemName: "bubble.left.and.bubble.right")
                        .font(.title2)
                        .foregroundStyle(chrome.textMuted)
                        .accessibilityHidden(true)
                }
                VStack(spacing: 8) {
                    Text(canWriteHere ? "Start a chat" : "No messages yet")
                        .font(.system(.title, design: .serif).weight(.medium))
                        .italic()
                        .foregroundStyle(.primary)
                        .accessibilityAddTraits(.isHeader)
                    if canWriteHere {
                        Text("Write a message or choose a suggestion below.")
                            .font(.footnote)
                            .foregroundStyle(chrome.textSecondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(canWriteHere ? emptySuggestions : []) { suggestion in
                        EmptyChatSuggestionRow(systemImage: suggestion.icon,
                                               label: suggestion.label,
                                               hint: suggestion.hint) {
                            guard draft.isEmpty else { return }
                            draft = suggestion.label
                            composerFocused = true
                        }
                        .disabled(!draft.isEmpty)
                    }
                }
                if canInspectWard { accessBoundary }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, dynamicTypeSize.isAccessibilitySize ? 3 : 12)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.bottom, for: .alignment)
    }

    /// Where the familiar runs and what it may open, after the choices a person
    /// came for. The words are the button: they open that familiar's permissions.
    private var accessBoundary: some View {
        Button {
            if thread.isGroup {
                showPermissionFamiliarPicker = true
                return
            }
            guard let familiar = permissionsTarget else { return }
            permissionsFamiliar = familiar
        } label: {
            HStack(spacing: 6) {
                Text(accessBoundaryText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: "chevron.forward")
                    .imageScale(.small)
                    .accessibilityHidden(true)
            }
            .font(.footnote)
            .foregroundStyle(chrome.textSecondary)
            .padding(.horizontal, 10)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.glassPress)
        .accessibilityIdentifier("Chat access")
        .accessibilityHint("Opens project and tool permissions")
    }

    private var accessBoundaryText: String {
        // A chat that cannot send says only what can be looked up.
        guard canWriteHere else { return thread.isGroup ? "See what each familiar can open" : "See what \(headerIdentity) can open" }
        return thread.isGroup
            ? "Your familiars work through your computer, each with its own access"
            : "\(headerIdentity) works through your computer, with the access you gave it"
    }

    /// Recovered and automated chats show their history but take no message.
    private var canWriteHere: Bool { !thread.isFlowRun && !isRecoveryOnlyThread }

    private var emptySuggestions: [EmptyChatSuggestion] {
        [
            EmptyChatSuggestion(
                icon: "lightbulb",
                label: "Help me explore an idea",
                hint: "Think it through together"),
            EmptyChatSuggestion(
                icon: "text.bubble",
                label: "Explain something to me",
                hint: "Bring a question or some context"),
            EmptyChatSuggestion(
                icon: "pencil",
                label: "Help me draft a message",
                hint: "Find the words you need"),
        ]
    }

    private var permissionsTarget: Familiar? {
        guard !thread.isGroup else { return nil }
        return thread.familiarIds.first.flatMap { app.familiar($0) }
    }

    private var canInspectWard: Bool {
        if thread.isGroup {
            return thread.familiarIds.contains { app.familiar($0) != nil }
        }
        return permissionsTarget != nil
    }

    // MARK: - Composer

    private var composer: some View {
        // The native parent supplies the available height after keyboard and
        // safe areas. Normal chat uses the natural height; short windows can
        // scroll the same live controls instead of clipping staged images.
        ScrollView(.vertical) {
            VStack(spacing: 8) {
                if !chatAccessLoaded {
                    HStack(spacing: 12) {
                        Label("Chat access unavailable", systemImage: "lock.shield")
                            .font(.footnote)
                        Spacer(minLength: 8)
                        Button("Refresh access") {
                            Task { await app.refreshChatAccess() }
                        }
                        .font(.footnote.weight(.semibold))
                        .frame(minHeight: 44)
                    }
                    .foregroundStyle(chrome.textSecondary)
                    .padding(.horizontal, 16)
                    .background(chrome.bgRaised)
                }
                if showActionMenu {
                    FloatingActionMenu(actions: composerActions) { showActionMenu = false }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12)
                        .transition(reduceMotion ? .opacity
                            : .scale(scale: 0.94, anchor: .bottomLeading).combined(with: .opacity))
                }
                if let suggestionList {
                    SuggestionMenu(list: suggestionList,
                                   selection: SuggestionSelection.clamp(suggestionIndex, count: suggestionList.items.count),
                                   avatarSource: { app.client?.familiarAvatarSource(for: $0) }) { item in
                        pickSuggestion(item)
                    }
                    .padding(.horizontal, 12)
                    .transition(ChatMotion.arrival(from: .bottom, reduceMotion: reduceMotion))
                }
                composerBar
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { composerContentHeight = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.bottom)
        .frame(idealHeight: composerContentHeight, maxHeight: composerContentHeight)
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: showActionMenu)
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: suggestionList == nil)
        // A different list starts from its first row.
        .onChange(of: suggestionIds) { _, _ in suggestionIndex = 0 }
        // Skill and prompt rows load the first time their picker opens (#5876).
        .task(id: suggestionKindToLoad) {
            guard let kind = suggestionKindToLoad else { return }
            await loadSuggestions(kind)
        }
        // The project's files load when `@` first opens their picker (#6104).
        .task(id: fileIndexToLoad) {
            guard let root = fileIndexToLoad else { return }
            await loadProjectFiles(root: root)
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: pendingImages.count)
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: replyingTo?.id)
        .background(chrome.bgBase)
        // Live dictation streams its running transcript into the draft.
        .onAppear {
            dictation.onUpdate = { draft = $0 }
            #if DEBUG
            if app.isConnectingPreview, !stagedPreviewImage,
               ProcessInfo.processInfo.arguments.contains("--ui-preview-staged-image") {
                stagedPreviewImage = true
                // Synthetic geometry fixture through the same staging path as
                // Photos/Files/Camera; no library access or private image data.
                let image = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).image { context in
                    UIColor.systemTeal.setFill()
                    context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
                }
                stage(image)
            }
            #endif
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            let picked = items
            photoItems = []
            // Load in order so the thumbnails (and sent attachments) keep the
            // user's selection order.
            Task { for item in picked { await loadPickedImage(item) } }
        }
        // The "+" menu's attach destinations. The pickers hang off the composer
        // (not the menu rows) so the menu can dismiss before they present.
        .caveSheet(item: $scheduledReplyLaunch) { launch in
            ScheduledChatSheet(client: launch.client, sessionId: launch.sessionId, message: launch.message,
                canSchedule: { requireChatAccess() && app.connectionDispatchLeaseIsCurrent(launch.lease) },
                onScheduled: {
                    if draft == launch.draft && pendingImages.map(\.id) == launch.imageIds && replyingTo?.id == launch.replyId {
                        draft = ""; pickedFileMentions = []; pendingImages = []; replyingTo = nil
                    }
                    app.showToast("Reply scheduled", systemImage: "clock")
                })
        }
        .photosPicker(isPresented: $showPhotosPicker,
                      selection: $photoItems,
                      maxSelectionCount: maxAttachments,
                      matching: .images,
                      photoLibrary: .shared())
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { image in stage(image) }
                .ignoresSafeArea()
        }
        .fileImporter(isPresented: $showFileImporter,
                      allowedContentTypes: [.image],
                      allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            for url in urls { loadFileImage(url) }
        }
    }

    /// The composer's "+" fan-out. Camera/Photos/Files all land in the same
    /// staged-attachment path; Commands is the tool entry (same sheet as the
    /// header's ⌘ affordance on desktop).
    private var composerActions: [FloatingAction] {
        [
            FloatingAction(id: "camera", systemImage: "camera", label: "Camera") { showCamera = true },
            FloatingAction(id: "photos", systemImage: "photo.on.rectangle", label: "Photos") { showPhotosPicker = true },
            FloatingAction(id: "files", systemImage: "folder", label: "Files") { showFileImporter = true },
            FloatingAction(id: "dictation", systemImage: "mic.fill", label: "Dictate") { startDictation() },
            FloatingAction(id: "commands", systemImage: "command", label: "Commands") { showCommands = true },
        ] + mentionAction + [
            FloatingAction(id: "connectors", systemImage: "link", label: "Connectors") { showConnectors = true },
            FloatingAction(id: "send-later", systemImage: "clock", label: "Send later") { openSendLater() },
        ]
    }

    /// `@` by touch, where it opens something: it types the mark, which opens
    /// the same menu a keyboard would.
    private var mentionAction: [FloatingAction] {
        guard thread.isGroup || fileMentionRoot != nil else { return [] }
        return [FloatingAction(id: "mention", systemImage: "at",
                               label: thread.isGroup ? "Mention someone" : "Project file") {
            draft += draft.isEmpty || draft.last?.isWhitespace == true ? "@" : " @"
            composerFocused = true
        }]
    }

    /// The connectors on for this chat (#5845), as chips above the composer.
    /// A chip opens the Connectors sheet; its x turns that connector off for
    /// the chat's next messages.
    private var connectorChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(thread.connectorIds, id: \.self) { id in
                    let name = ConnectorStatus.displayName(for: id)
                    HStack(spacing: 2) {
                        Button { showConnectors = true } label: {
                            Label(name, systemImage: "link")
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(chrome.textPrimary)
                                .padding(.leading, 12)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .accessibilityLabel("\(name) on for this chat")
                        .accessibilityHint("Opens connectors")
                        Button { app.setThreadConnector(thread, id, enabled: false) } label: {
                            Image(systemName: "xmark")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(chrome.textSecondary)
                                .frame(width: 32, height: 44)
                                .contentShape(Rectangle())
                        }
                        .accessibilityLabel("Turn off \(name)")
                    }
                    .buttonStyle(.plain)
                    .glass(.control, in: Capsule())
                }
            }
            .padding(.horizontal, 14)
        }
    }

    /// A scrollable row of attached-image thumbnails above the composer, each
    /// with its own remove button.
    private var attachmentPreviews: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(pendingImages) { pending in
                    ZStack(alignment: .topTrailing) {
                        Image(uiImage: pending.image)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 64, height: 64)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(Color(.separator).opacity(0.5), lineWidth: 1))
                        Button {
                            pendingImages.removeAll { $0.id == pending.id }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 18))
                                .foregroundStyle(.white, .black.opacity(0.55))
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .offset(x: 6, y: -6)
                        .accessibilityLabel("Remove image")
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
        }
    }

    private func openSendLater() {
        guard !thread.isGroup, !thread.isFlowRun, !isRecoveryOnlyThread,
              let familiarId = thread.familiarIds.first,
              let sessionId = thread.sessionIds[familiarId], !sessionId.isEmpty else {
            app.showToast("Open an existing single-familiar chat to schedule a reply", systemImage: "clock", style: .warning)
            return
        }
        guard let client = app.client, app.connectionState == .connected, requireChatAccess() else { return }
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.hasPrefix("/") else {
            app.showToast("Send commands directly. Only replies can be scheduled.", systemImage: "clock", style: .warning)
            return
        }
        let attachments = pendingImages.map { CaveClient.ChatAttachment(name: $0.name, mimeType: $0.mimeType, dataUrl: $0.dataUrl) }
        let binding = turnModelBinding
        var message = thread.makeSendBody(familiarId: familiarId,
            prompt: replyingTo.map { replyQuote($0) + text } ?? text,
            attachments: attachments, runId: UUID().uuidString,
            modelControls: modelControlValues, modelOverride: binding.modelOverride, modelOverrideScope: binding.scope,
            mentionedFiles: FileMention.picked(pickedFileMentions, in: text))
        message?.runId = nil
        scheduledReplyLaunch = ScheduledReplyLaunch(client: client, sessionId: sessionId,
            message: text.isEmpty && attachments.isEmpty ? nil : message,
            draft: draft, imageIds: pendingImages.map(\.id), replyId: replyingTo?.id,
            lease: app.captureConnectionDispatchLease())
        composerFocused = false
    }

    private func startDictation() {
        composerFocused = false
        Haptics.tap()
        dictation.start()
    }

    /// Decode the picked photo, downscale it to keep the payload under the
    /// server's image cap, and stage it as a `data:` URL.
    private func loadPickedImage(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self),
              let image = UIImage(data: data) else { return }
        await MainActor.run { stage(image) }
    }

    /// Load an image picked from the Files app (security-scoped) and stage it
    /// through the same resize path as camera/photo attachments.
    private func loadFileImage(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url),
              let image = UIImage(data: data) else { return }
        stage(image)
    }

    /// One staging path for every attach source (photos, camera, files):
    /// downscale for the upload cap, encode a `data:` URL, respect the
    /// per-message attachment limit.
    private func stage(_ image: UIImage) {
        guard pendingImages.count < maxAttachments else { return }
        let resized = image.resizedForUpload()
        guard let jpeg = resized.jpegData(compressionQuality: 0.8) else { return }
        let dataUrl = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
        // Unique per-image name so several attachments on one message don't
        // collide server-side.
        let name = "photo-\(UUID().uuidString.prefix(8)).jpg"
        pendingImages.append(PendingImage(image: resized, dataUrl: dataUrl,
                                          mimeType: "image/jpeg", name: name))
        Haptics.tap()
    }

    private var composerModelButton: some View {
        Button(action: toggleSessionDetails) {
            HStack(spacing: 5) {
                Image(systemName: "slider.horizontal.3")
                Text(composerModelLabel)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Image(systemName: "chevron.down")
                    .font(.caption2)
            }
            .font(.caption.weight(.medium))
            // A secondary line: it grows, but leaves the message the most room.
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .foregroundStyle(chrome.textSecondary)
            .padding(.horizontal, 8)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(.glassPress)
        .accessibilityIdentifier("Composer session controls")
        .accessibilityLabel("Model and session controls")
        .accessibilityValue(sessionModelLabel)
    }

    private var composerBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !pendingImages.isEmpty {
                attachmentPreviews
            }
            if !thread.connectorIds.isEmpty {
                connectorChips
            }
            if let replyingTo {
                replyBanner(replyingTo)
            }
            TextField(composerPlaceholder, text: $draft, axis: .vertical)
                .accessibilityLabel("Message")
                .accessibilityHint(composerHint)
                .font(.body)
                .lineLimit(1...6)
                .padding(.vertical, 8)
                .frame(minHeight: ChatChrome.composerDraftHeight, alignment: .topLeading)
                .focused($composerFocused)
                // Hardware-keyboard ergonomics (iPad / Mac over Tailscale):
                // plain Return sends, Shift+Return inserts a newline. The
                // software keyboard's return still inserts a newline as usual
                // (a vertical-axis field doesn't fire onSubmit), so multi-line
                // composing on-device is untouched.
                // With the suggestion menu open, Return picks the highlighted
                // row instead of sending (#5879).
                .onKeyPress(keys: [.return]) { press in
                    guard !press.modifiers.contains(.shift) else { return .ignored }
                    if pickHighlightedSuggestion() { return .handled }
                    guard canSend else { return .ignored }
                    send()
                    return .handled
                }
                // Tab completes the highlighted suggestion; ↑/↓ move it.
                .onKeyPress(keys: [.tab]) { _ in
                    pickHighlightedSuggestion() ? .handled : .ignored
                }
                .onKeyPress(keys: [.upArrow, .downArrow]) { press in
                    guard let count = suggestionList?.items.count, count > 0 else { return .ignored }
                    suggestionIndex = SuggestionSelection.move(suggestionIndex, by: press.key == .upArrow ? -1 : 1,
                                                               count: count)
                    return .handled
                }
                // Hardware Escape closes the suggestion menu for this draft,
                // then the "+" menu (outside tap and row selection are the
                // touch paths).
                .onKeyPress(keys: [.escape]) { _ in
                    if suggestionList != nil {
                        suggestionsDismissedFor = draft
                        return .handled
                    }
                    guard showActionMenu else { return .ignored }
                    showActionMenu = false
                    return .handled
                }

            // One row while the words fit. At accessibility sizes the model gets
            // its own line, so its name is read instead of squeezed out.
            if dynamicTypeSize.isAccessibilitySize {
                composerModelButton
            }
            HStack(spacing: 8) {
                CircularIconButton(systemImage: showActionMenu ? "xmark" : "plus",
                                   active: showActionMenu,
                                   label: showActionMenu ? "Close attach menu" : "Attach or run a tool") {
                    composerFocused = false
                    showActionMenu.toggle()
                }

                if !dynamicTypeSize.isAccessibilitySize {
                    composerModelButton
                }

                Spacer(minLength: 0)

                if dictation.isRecording {
                    Button { dictation.stop() } label: {
                        CircularIcon(systemImage: "stop.fill", weight: .bold)
                            .foregroundStyle(chrome.textPrimary)
                            .background(chrome.dangerSoft, in: Circle())
                            .symbolEffect(.pulse, isActive: !reduceMotion)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.glassPress)
                    .transition(ChatMotion.swap(reduceMotion: reduceMotion))
                    .accessibilityLabel("Stop dictation")
                } else {
                    CircularIconButton(systemImage: "mic", label: "Dictate") {
                        startDictation()
                    }
                    Button(action: send) {
                        CircularIcon(systemImage: "arrow.up", weight: .bold)
                            .foregroundStyle(canSend ? chrome.accentForeground : chrome.textMuted.opacity(0.5))
                            .background(canSend ? chrome.accent : chrome.bgRaised, in: Circle())
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.glassPress)
                    .disabled(!canSend)
                    .accessibilityLabel(isCommand ? "Run command" : "Send")
                }
            }
        }
        .padding(12)
        .chatSurface(.elevated, cornerRadius: ChatChrome.composerRadius,
                     active: composerFocused || dictation.isRecording)
        .overlay {
            if dictation.isRecording {
                RoundedRectangle(cornerRadius: ChatChrome.composerRadius, style: .continuous)
                    .strokeBorder(chrome.danger, lineWidth: 1)
                    .allowsHitTesting(false)
            }
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: canSend)
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: isCommand)
        .animation(reduceMotion ? nil : .snappy(duration: 0.18), value: dictation.isRecording)
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, 8)
    }

    private var canSend: Bool {
        let hasContent = !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !pendingImages.isEmpty
        guard !thread.isFlowRun, !isRecoveryOnlyThread, hasContent else { return false }
        if case .command(let command, _) = SlashInput.parse(draft), !command.sendsChatMessage {
            return true
        }
        return chatAccessLoaded && thread.canSendMessages
    }

    /// The action label distinguishes a recognised command from a chat send.
    private var isCommand: Bool {
        if case .command = SlashInput.parse(draft) { return true }
        return false
    }

    // MARK: - Send / dispatch

    private func send() {
        guard !thread.isFlowRun else { return }
        guard !isRecoveryOnlyThread else {
            showRecoveryOnlyChatGuidance()
            return
        }
        dictation.stop()
        let raw = draft
        switch SlashInput.parse(raw) {
        case .command(let command, let args):
            if command.sendsChatMessage {
                guard requireChatAccess() else { return }
                guard thread.canSendMessages else {
                    thread.needsProjectSelection = true
                    return
                }
            }
            draft = ""
            pickedFileMentions = []
            dispatch(command, args: args)
        case .unknown(let token):
            draft = ""
            pickedFileMentions = []
            thread.appendSystem("Unknown command \(token). Tap ⌘ or type /help for the full list.",
                                isError: true)
            app.touch(thread)
        case .prose(let text):
            guard let client = app.client else { return }
            guard requireChatAccess() else { return }
            guard thread.canSendMessages else {
                thread.needsProjectSelection = true
                return
            }
            let attachments = pendingImages.map {
                CaveClient.ChatAttachment(name: $0.name, mimeType: $0.mimeType, dataUrl: $0.dataUrl)
            }
            guard !text.isEmpty || !attachments.isEmpty else { return }
            // Prepend the quoted message when replying, so the familiar sees
            // exactly what's being answered.
            let outgoing = replyingTo.map { replyQuote($0) + text } ?? text
            let mentionedFiles = FileMention.picked(pickedFileMentions, in: text)
            draft = ""
            pickedFileMentions = []
            pendingImages = []
            replyingTo = nil
            Haptics.tap()
            let modelBinding = turnModelBinding
            // Offline compose: park the message on the thread instead of
            // dead-ending in a transport error — it sends automatically on
            // the next reconnect (AppModel.flushQueuedMessages).
            if app.connectionState != .connected {
                thread.enqueue(outgoing, attachments: attachments,
                               modelControls: modelControlValues,
                               modelOverride: modelBinding.modelOverride,
                               modelOverrideScope: modelBinding.scope,
                               mentionedFiles: mentionedFiles)
                app.touch(thread)
                app.showToast("Queued — sends when reconnected", systemImage: "clock")
                return
            }
            let dispatchLease = app.captureConnectionDispatchLease()
            let dispatchBinding = ChatDispatchBinding(thread: thread)
            thread.send(outgoing, attachments: attachments,
                        modelControls: modelControlValues,
                        modelOverride: modelBinding.modelOverride,
                        modelOverrideScope: modelBinding.scope,
                        mentionedFiles: mentionedFiles,
                        onConnectionFailure: { app.noteConnectionFailure($0) },
                        liveDispatchLeaseIsCurrent: {
                            dispatchIsCurrent(dispatchBinding, in: thread, lease: dispatchLease)
                        },
                        persistBeforeDispatch: {
                            await app.persistThreadsBeforeDispatch(for: dispatchLease)
                        },
                        persistAfterRollback: { await app.flushThreadsAndWait() },
                        onDeliverySettled: { app.flushQueuedMessages() },
                        client: client) { app.touch(thread) }
        }
    }

    /// Tap a follow-up suggestion chip → send it as the next message.
    private func sendSuggestion(_ text: String) {
        guard !isRecoveryOnlyThread else {
            showRecoveryOnlyChatGuidance()
            return
        }
        guard let client = app.client else { return }
        guard requireChatAccess() else { return }
        guard thread.canSendMessages else {
            thread.needsProjectSelection = true
            return
        }
        let modelBinding = turnModelBinding
        if app.connectionState != .connected {
            thread.enqueue(text, modelControls: modelControlValues,
                           modelOverride: modelBinding.modelOverride,
                           modelOverrideScope: modelBinding.scope)
            app.touch(thread)
            app.showToast("Queued — sends when reconnected", systemImage: "clock")
            return
        }
        let dispatchLease = app.captureConnectionDispatchLease()
        let dispatchBinding = ChatDispatchBinding(thread: thread)
        thread.send(text, modelControls: modelControlValues,
                    modelOverride: modelBinding.modelOverride,
                    modelOverrideScope: modelBinding.scope,
                    onConnectionFailure: { app.noteConnectionFailure($0) },
                    liveDispatchLeaseIsCurrent: {
                        dispatchIsCurrent(dispatchBinding, in: thread, lease: dispatchLease)
                    },
                    persistBeforeDispatch: {
                        await app.persistThreadsBeforeDispatch(for: dispatchLease)
                    },
                    persistAfterRollback: { await app.flushThreadsAndWait() },
                    onDeliverySettled: { app.flushQueuedMessages() },
                    client: client) { app.touch(thread) }
    }

    /// Retry is offered on a failed reply (any time — a flaky network shouldn't
    /// leave a dead-end error bubble) or on the latest settled reply (regenerate).
    /// `ChatThread.retry` re-streams a single familiar in place, so this is safe
    /// for group threads too — only the one bubble's familiar re-runs.
    private func canRetry(_ message: DisplayMessage) -> Bool {
        guard message.role == .assistant, !message.streaming,
              !thread.isFlowRun,
              let idx = thread.messages.firstIndex(where: { $0.id == message.id }),
              thread.messages[..<idx].contains(where: { $0.role == .user }) else { return false }
        return message.isError || message.id == thread.messages.last?.id
    }

    /// Re-run a reply in place (re-stream its familiar with the original prompt).
    private func retryAssistant(_ assistant: DisplayMessage) {
        guard !isRecoveryOnlyThread else {
            showRecoveryOnlyChatGuidance()
            return
        }
        guard let client = app.client else { return }
        guard let familiarId = assistant.familiarId,
              app.requireCurrentChatAccess(projectRoot: thread.projectRoot, familiarIds: [familiarId])
        else { return }
        guard thread.canSendMessages else {
            thread.needsProjectSelection = true
            return
        }
        Haptics.tap()
        let dispatchLease = app.captureConnectionDispatchLease()
        let dispatchBinding = ChatDispatchBinding(thread: thread, familiarIds: [familiarId])
        thread.retry(
            assistant.id,
            client: client,
            liveDispatchLeaseIsCurrent: {
                dispatchIsCurrent(dispatchBinding, in: thread, lease: dispatchLease)
            },
            persistAfterRefusal: { await app.flushThreadsAndWait() },
            onRefusal: {
                app.showToast("Retry was not sent because chat access or the connection changed.",
                              systemImage: "lock.shield", style: .warning)
            },
            onConnectionFailure: { app.noteConnectionFailure($0) }
        ) { app.touch(thread) }
    }

    /// Tap a row in the inline autocomplete. Commands that take arguments get
    /// prefilled (keyboard stays up); zero-arg commands run immediately.
    /// Pick any row of the suggestion menu (#5879).
    private func pickSuggestion(_ item: ComposerSuggestionItem) {
        suggestionIndex = 0
        switch item.kind {
        case .command(let command):
            pickFromMenu(command)
        case let .argument(row, command):
            pickArgument(row, for: command)
        case .mention(let familiar):
            draft = MentionInput.insert(name: familiar.displayName, into: draft)
            composerFocused = true
        case .file(let path):
            if !pickedFileMentions.contains(path) { pickedFileMentions.append(path) }
            draft = MentionInput.insert(name: path, into: draft)
            composerFocused = true
        }
    }

    /// Pick the keyboard-highlighted row. False when no menu is open.
    private func pickHighlightedSuggestion() -> Bool {
        guard let items = suggestionList?.items, !items.isEmpty else { return false }
        pickSuggestion(items[SuggestionSelection.clamp(suggestionIndex, count: items.count)])
        return true
    }

    private func pickFromMenu(_ command: SlashCommand) {
        if command.argPlaceholder != nil {
            draft = command.name + " "
            composerFocused = true
        } else {
            draft = ""
            dispatch(command, args: "")
        }
    }

    /// Pick from the argument menu: the command runs at once with the row's
    /// value, the way the desktop picker does — no second tap on send.
    private func pickArgument(_ row: ComposerArgumentRow, for command: SlashCommand) {
        Haptics.tap()
        switch command.argCompletion {
        case .skill:
            guard let skill = app.composerSuggestions.skills.first(where: { $0.id == row.value }) else { return }
            // A skill that declares an argument hint is filled in for editing,
            // as on the desktop; any other runs at once.
            if let hint = skill.argumentHint, !hint.trimmingCharacters(in: .whitespaces).isEmpty {
                draft = "/skill \(skill.id) "
                return
            }
            draft = ""
            sendPrompt(SkillInvocation.prompt(for: skill), command: command)
        case .prompt:
            // A prompt is inserted for editing and never sent.
            guard let prompt = app.composerSuggestions.prompts.first(where: { $0.id == row.value }) else { return }
            draft = prompt.body
        default:
            draft = ""
            dispatch(command, args: row.value)
        }
    }

    private func loadProjectFiles(root: String) async {
        guard let client = app.client, let familiarId = thread.familiarIds.first else { return }
        await app.composerSuggestions.ensureProjectFiles(
            root: root, host: app.connection?.host,
            load: { root in try await client.projectFiles(root: root, familiarId: familiarId) })
    }

    private func loadSuggestions(_ kind: ComposerSuggestionStore.Kind) async {
        guard let client = app.client else { return }
        await app.composerSuggestions.ensureLoaded(
            kind, host: app.connection?.host,
            skills: { try await client.localSkills() },
            prompts: { try await client.promptTemplates() })
    }

    /// `/skill <name> [args]` typed and sent: resolve it the desktop's way.
    private func invokeSkill(_ args: String, command: SlashCommand) async {
        let trimmed = args.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            draft = "/skill "
            return
        }
        await loadSuggestions(.skills)
        guard let match = SkillInvocation.resolveInvocation(trimmed, in: app.composerSuggestions.skills) else {
            let failed = app.composerSuggestions.loadState(.skills) == .failed
            thread.appendSystem(failed
                ? "Couldn't load skills from the desktop. Is it reachable?"
                : "No skill matches “\(trimmed)”. Type /skill to pick one.", isError: true)
            app.touch(thread)
            return
        }
        sendPrompt(SkillInvocation.prompt(for: match.skill, args: match.args), command: command)
    }

    /// `/prompt <name>` typed and sent: insert the template, never send it.
    private func insertPrompt(_ args: String) async {
        let trimmed = args.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            draft = "/prompt "
            return
        }
        await loadSuggestions(.prompts)
        guard let prompt = PromptPick.resolve(trimmed, in: app.composerSuggestions.prompts) else {
            let failed = app.composerSuggestions.loadState(.prompts) == .failed
            thread.appendSystem(failed
                ? "Couldn't load prompts from the desktop. Is it reachable?"
                : "No prompt matches “\(trimmed)”. Type /prompt to pick one.", isError: true)
            app.touch(thread)
            return
        }
        draft = prompt.body
    }

    /// Pick from the full Commands sheet — always prefill so the user sees the
    /// command land in the composer, then sends/edits it.
    private func prefill(_ command: SlashCommand) {
        draft = command.name + (command.argPlaceholder != nil ? " " : "")
        composerFocused = true
    }

    private func dispatch(_ command: SlashCommand, args: String) {
        switch command.action {
        case .help:
            showCommands = true
        case .clearTranscript:
            thread.clearMessages()
            app.touch(thread)
            app.showToast("Transcript cleared", systemImage: "eraser.fill", style: .info)
        case .quitToList:
            dismiss()
        case .newChat:
            showNewChat = true
        case .familiarPicker:
            if args.isEmpty {
                showFamiliarPicker = true
            } else if let familiar = app.resolveFamiliar(args) {
                switchTo(familiar)
            } else {
                thread.appendSystem("No familiar matches “\(args)”. Type /familiar to pick one.",
                                    isError: true)
                app.touch(thread)
            }
        case .openSessions:
            app.selectedTab = .chats
            dismiss()
        case .sendAsPrompt:
            sendPrompt(args, command: command)
        case .daemonStatus:
            Task { await runDaemonStatus() }
        case .doctor:
            Task { await runDoctor() }
        case .switchModel:
            Task { await switchModel(args) }
        case .startDiagram:
            startDiagram(args)
        case .invokeSkill:
            Task { await invokeSkill(args, command: command) }
        case .insertPrompt:
            Task { await insertPrompt(args) }
        case .browseSkills:
            draft = args.isEmpty ? "/skills " : "/skills \(args)"
        case .browsePrompts:
            draft = args.isEmpty ? "/prompts " : "/prompts \(args)"
        case .desktopOnly(let surface):
            app.showToast("\(surface) lives on your desktop", systemImage: "desktopcomputer",
                          style: .warning)
        }
    }

    // MARK: - Command handlers

    private func startDiagram(_ args: String) {
        guard let client = app.client else { return }
        guard requireChatAccess() else { return }
        guard thread.canSendMessages else {
            thread.needsProjectSelection = true
            return
        }
        let brief = args.trimmingCharacters(in: .whitespacesAndNewlines)
        let modelBinding = turnModelBinding
        let dispatchLease = app.captureConnectionDispatchLease()
        let dispatchBinding = ChatDispatchBinding(thread: thread)
        thread.send(DiagramCommandPrompt.build(brief),
                    displayText: brief.isEmpty ? DiagramCommandPrompt.start : brief,
                    modelControls: modelControlValues,
                    modelOverride: modelBinding.modelOverride,
                    modelOverrideScope: modelBinding.scope,
                    onConnectionFailure: { app.noteConnectionFailure($0) },
                    liveDispatchLeaseIsCurrent: {
                        dispatchIsCurrent(dispatchBinding, in: thread, lease: dispatchLease)
                    },
                    persistBeforeDispatch: {
                        await app.persistThreadsBeforeDispatch(for: dispatchLease)
                    },
                    persistAfterRollback: { await app.flushThreadsAndWait() },
                    onDeliverySettled: { app.flushQueuedMessages() },
                    client: client) { app.touch(thread) }
    }

    private func switchTo(_ familiar: Familiar) {
        guard let destination = app.openFamiliarLandingThread(
            for: familiar.id,
            in: visibleThreadContext
        ) else {
            showRecoveryOnlyChatGuidance()
            return
        }
        if destination.id == thread.id {
            app.showToast("Already chatting with \(familiar.displayName)",
                          systemImage: "checkmark.circle.fill")
            return
        }
        guard app.requestOpen(destination) else { return }
        app.showToast("Switched to \(familiar.displayName)", systemImage: "arrow.left.arrow.right")
    }

    /// `/model` — no arg opens the picker; an arg resolves to a model and sets it.
    /// Direct chats only (a group fan-out has no single model). Options come from
    /// the server's model-state, so iOS needs no local catalog.
    private func switchModel(_ args: String) async {
        guard let client = app.client else { return }
        guard !thread.isGroup, let familiarId = thread.familiarIds.first else {
            thread.appendSystem("Switch the model from a direct chat with one familiar.", isError: true)
            app.touch(thread)
            return
        }
        let sessionId = modelSessionId(familiarId)
        let target = makeModelRequestTarget(familiarId: familiarId, sessionId: sessionId)
            .withBindingScope(modelBindingScope)
        prepareModelStateLoad(for: target)
        guard let request = modelRequests.beginLoad(for: target) else { return }
        let resp: ChatModelStateResponse
        do {
            resp = try await fetchModelState(
                client: client, familiarId: familiarId, sessionId: sessionId, reusingRecent: false)
            guard modelRequests.canApplyLoad(request, for: currentModelRequestTarget),
                  rekeyModelPresentation(for: target, response: resp) else { return }
            sessionModelState = resp.state
            modelPickerOptions = resp.selectableOptions
            modelPickerAllowsRuntimeDefault =
                resp.inventory?.allowsRuntimeDefault ?? false
            modelPickerProvenance = resp.inventory?.provenance ?? "unavailable"
            if ChatModelTurnBinding.shouldClearPending(
                thread.pendingModelOverride,
                confirmedState: resp.state,
                hasSession: sessionId != nil
            ) {
                thread.pendingModelOverride = nil
                app.touch(thread)
            }
            modelPickerCurrent = thread.pendingModelOverride ?? resp.state.effectiveModel
        } catch {
            guard modelRequests.canApplyLoad(request, for: currentModelRequestTarget),
                  modelPresentationScope.canApplyResponse(
                    for: target,
                    currentTarget: currentModelRequestTarget
                  ) else { return }
            if sessionModelState == nil { modelPickerProvenance = "unavailable" }
            thread.appendSystem("Couldn't load the model list. Is the desktop reachable?", isError: true)
            app.touch(thread)
            return
        }
        let options = resp.selectableOptions
        let trimmed = args.trimmingCharacters(in: .whitespacesAndNewlines)

        if trimmed.isEmpty {
            guard modelPickerAllowsRuntimeDefault || !options.isEmpty else {
                thread.appendSystem("This runtime has no model menu — type /model <id> to set one.")
                app.touch(thread)
                return
            }
            modelPickerOptions = options
            modelPickerCurrent = thread.pendingModelOverride ?? resp.state.effectiveModel
            showModelPicker = true
            return
        }

        if ["default", "runtime-default"].contains(trimmed.lowercased()) {
            if let task = selectModel(nil, familiarId: familiarId, sessionId: sessionId) {
                await task.value
            }
            return
        }

        // Resolve the argument: exact id/label, then substring, else a custom id.
        let lower = trimmed.lowercased()
        let match = options.first { $0.id.lowercased() == lower || $0.label.lowercased() == lower }
            ?? options.first { $0.id.lowercased().contains(lower) || $0.label.lowercased().contains(lower) }
        let allowCustom = resp.allowCustom ?? true
        guard let modelId = match?.id ?? (allowCustom ? trimmed : nil) else {
            thread.appendSystem("Unknown model “\(trimmed)”. Type /model to pick from the list.", isError: true)
            app.touch(thread)
            return
        }
        if let task = selectModel(modelId, familiarId: familiarId, sessionId: sessionId) {
            await task.value
        }
    }

    /// Stage model intent synchronously so a sheet dismissal followed by an
    /// immediate Send cannot outrun the session PATCH. Existing-session writes
    /// are serialized in tap order; the pending intent also rides that next
    /// turn as a one-message override until GET confirms durable session state.
    @discardableResult
    private func selectModel(
        _ model: String?,
        familiarId: String,
        sessionId: String?
    ) -> Task<Void, Never>? {
        let stagedModel = model ?? ""
        let target = makeModelRequestTarget(familiarId: familiarId, sessionId: sessionId)
            .withBindingScope(modelBindingScope)
        modelRequests.beginIntent(for: target)
        thread.pendingModelOverride = stagedModel
        modelPickerCurrent = stagedModel
        modelControlCapabilities = []
        modelControlValues = [:]
        app.touch(thread)
        Haptics.tap()

        guard sessionId != nil || model == nil else {
            // A new chat has no session PATCH to reconcile. Still resolve the
            // selected model's capabilities immediately so the first Send
            // cannot inherit controls from the previously selected model (or
            // appear to support none simply because the thread is new).
            guard let client = app.client,
                  let request = modelRequests.beginLoad(for: target) else {
                app.showToast("Model set for this chat", systemImage: "cpu", style: .info)
                return nil
            }
            app.showToast("Model set for this chat", systemImage: "cpu", style: .info)
            return modelMutationQueue.enqueue {
                await self.loadPendingModelCapabilities(
                    model: stagedModel,
                    familiarId: familiarId,
                    sessionId: sessionId,
                    target: target,
                    request: request,
                    client: client
                )
            }
        }
        guard let client = app.client else {
            app.showToast("Model queued for this chat", systemImage: "cpu", style: .warning)
            return nil
        }
        // The change may set the familiar default that every session of this
        // familiar inherits, so no cached state for it survives the request.
        app.invalidateChatModelStates(familiarId: familiarId)
        let mutation = modelRequests.beginMutation(for: target)
        return modelMutationQueue.enqueue {
            var mutationFailed = false
            do {
                _ = try await client.setChatModel(
                    familiarId: familiarId,
                    sessionId: sessionId,
                    model: model,
                    scope: sessionId == nil ? "familiar-default" : "session")
            } catch {
                mutationFailed = true
            }
            // A reopen that read while the change was in flight may have kept
            // the old answer; the reconciliation below fetches the new one.
            self.app.invalidateChatModelStates(familiarId: familiarId)
            await finishModelMutation(
                mutation,
                model: stagedModel,
                mutationFailed: mutationFailed
            )
        }
    }

    /// Resolve controls for a staged model before a new chat owns a session.
    /// The server treats `model` on GET as a read-only next-message preview, so
    /// this cannot mutate familiar/session intent or race the eventual Send.
    private func loadPendingModelCapabilities(
        model: String,
        familiarId: String,
        sessionId: String?,
        target: ChatModelRequestTarget,
        request: ChatModelRequest,
        client: CaveClient
    ) async {
        do {
            let response = try await client.chatModelState(
                familiarId: familiarId,
                sessionId: sessionId,
                previewModel: model
            )
            guard modelRequests.canApplyLoad(request, for: currentModelRequestTarget),
                  thread.pendingModelOverride == model,
                  rekeyModelPresentation(for: target, response: response) else { return }
            sessionModelState = response.state
            modelControlCapabilities = response.controls ?? []
            let allowed = Dictionary(uniqueKeysWithValues: modelControlCapabilities.map {
                ($0.family, Set($0.values.map(\.value)))
            })
            modelControlValues = modelControlValues.filter {
                allowed[$0.key]?.contains($0.value) == true
            }
            modelPickerOptions = response.selectableOptions
            modelPickerAllowsRuntimeDefault = response.inventory?.allowsRuntimeDefault ?? false
            modelPickerProvenance = response.inventory?.provenance ?? "unavailable"
            modelPickerCurrent = model
            app.touch(thread)
        } catch {
            // The model selection remains staged and will still ride the first
            // turn. Keep controls empty rather than inventing legacy globals.
        }
    }

    private func finishModelMutation(
        _ mutation: ChatModelRequest,
        model: String,
        mutationFailed: Bool
    ) async {
        guard let reconciliationTarget = modelRequests.finishMutation(mutation) else { return }
        let reconciliation = await loadSessionModelState(reconciling: reconciliationTarget)
        switch reconciliation.outcome.messageDisposition {
        case .none:
            return
        case .failure:
            thread.appendSystem("Couldn't confirm the model change.", isError: true)
            app.touch(thread)
            return
        case .success:
            break
        }
        guard let finalState = reconciliation.response else {
            thread.appendSystem(
                mutationFailed
                    ? "Couldn't switch the model."
                    : "Couldn't confirm the model change.",
                isError: true
            )
            app.touch(thread)
            return
        }
        let confirmed = model.isEmpty
            ? finalState.state.source == "runtime-default"
                && finalState.state.effectiveModel.isEmpty
            : finalState.state.source == "session"
                && finalState.state.effectiveModel == model
        guard confirmed else {
            thread.appendSystem(
                mutationFailed
                    ? "Couldn't switch the model."
                    : "Couldn't confirm the model change.",
                isError: true
            )
            app.touch(thread)
            return
        }
        if model.isEmpty {
            thread.pendingModelOverride = nil
            thread.appendSystem("Model reset to runtime default.")
            app.touch(thread)
            Haptics.tap()
            return
        }
        let label = finalState.options?.first { $0.id == finalState.state.effectiveModel }?.label
            ?? finalState.state.effectiveModel
        thread.appendSystem("Model set to \(label).")
        app.touch(thread)
        Haptics.tap()
    }

    @discardableResult
    private func loadSessionModelState(
        reconciling expectedTarget: ChatModelRequestTarget? = nil,
        reusingRecent: Bool = false
    ) async -> (outcome: ChatModelReconciliationOutcome, response: ChatModelStateResponse?) {
        guard !thread.isGroup,
              let familiarId = thread.familiarIds.first else {
            prepareModelStateLoad(for: nil)
            return expectedTarget == nil ? (.failed, nil) : (.superseded, nil)
        }
        let sessionId = modelSessionId(familiarId)
        let target = makeModelRequestTarget(familiarId: familiarId, sessionId: sessionId)
            .withBindingScope(modelBindingScope)
        prepareModelStateLoad(for: target)
        guard expectedTarget == nil || expectedTarget == target else { return (.superseded, nil) }
        guard let client = app.client else {
            if modelPresentationScope.canApplyResponse(
                for: target,
                currentTarget: currentModelRequestTarget
            ) {
                modelPickerProvenance = "unavailable"
            }
            return (.failed, nil)
        }
        guard let request = modelRequests.beginLoad(for: target) else { return (.superseded, nil) }
        // Trying again: the last failure no longer describes what is happening.
        if sessionModelState == nil { modelPickerProvenance = nil }
        do {
            let response = try await fetchModelState(
                client: client,
                familiarId: familiarId,
                sessionId: sessionId,
                reusingRecent: reusingRecent)
            let outcome = modelRequests.reconciliationOutcome(
                for: request, currentTarget: currentModelRequestTarget, failed: false)
            guard outcome == .applied,
                  rekeyModelPresentation(for: target, response: response)
            else { return (outcome, nil) }
            sessionModelState = response.state
            modelControlCapabilities = response.controls ?? []
            let allowed = Dictionary(uniqueKeysWithValues: modelControlCapabilities.map {
                ($0.family, Set($0.values.map(\.value)))
            })
            modelControlValues = modelControlValues.filter { allowed[$0.key]?.contains($0.value) == true }
            modelPickerOptions = response.selectableOptions
            modelPickerAllowsRuntimeDefault =
                response.inventory?.allowsRuntimeDefault ?? false
            modelPickerProvenance = response.inventory?.provenance ?? "unavailable"
            if ChatModelTurnBinding.shouldClearPending(
                thread.pendingModelOverride,
                confirmedState: response.state,
                hasSession: sessionId != nil
            ) {
                thread.pendingModelOverride = nil
                app.touch(thread)
            }
            modelPickerCurrent = thread.pendingModelOverride ?? response.state.effectiveModel
            return (.applied, response)
        } catch {
            let outcome = modelRequests.reconciliationOutcome(
                for: request, currentTarget: currentModelRequestTarget, failed: true)
            guard outcome == .failed,
                  modelPresentationScope.canApplyResponse(
                    for: target,
                    currentTarget: currentModelRequestTarget
                  ) else { return (outcome, nil) }
            if sessionModelState == nil { modelPickerProvenance = "unavailable" }
            return (.failed, nil)
        }
    }

    /// Reads model state through the app's shared cache (#5748), so a reopen
    /// can reuse a recent answer or join a request still in flight. Without a
    /// host to key it by, this is a plain fetch.
    private func fetchModelState(
        client: CaveClient,
        familiarId: String,
        sessionId: String?,
        reusingRecent: Bool
    ) async throws -> ChatModelStateResponse {
        let fetch: @MainActor () async throws -> ChatModelStateResponse = {
            try await client.chatModelState(familiarId: familiarId, sessionId: sessionId)
        }
        guard let key = app.chatModelStateKey(familiarId: familiarId, sessionId: sessionId) else {
            return try await fetch()
        }
        return try await app.chatModelStates.response(
            for: key, reusingRecent: reusingRecent, fetch: fetch)
    }

    private func modelSessionId(_ familiarId: String) -> String? {
        let id = thread.sessionIds[familiarId]
        return (id?.isEmpty == false) ? id : nil
    }

    private func sendPrompt(_ args: String, command: SlashCommand) {
        guard !isRecoveryOnlyThread else {
            showRecoveryOnlyChatGuidance()
            return
        }
        let trimmed = args.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            thread.appendSystem("\(command.name) needs a prompt — e.g. \(command.name) explain this code",
                                isError: true)
            app.touch(thread)
            return
        }
        guard let client = app.client else { return }
        guard requireChatAccess() else { return }
        guard thread.canSendMessages else {
            thread.needsProjectSelection = true
            return
        }
        let modelBinding = turnModelBinding
        let dispatchLease = app.captureConnectionDispatchLease()
        let dispatchBinding = ChatDispatchBinding(thread: thread)
        thread.send(trimmed, modelControls: modelControlValues,
                    modelOverride: modelBinding.modelOverride,
                    modelOverrideScope: modelBinding.scope,
                    onConnectionFailure: { app.noteConnectionFailure($0) },
                    liveDispatchLeaseIsCurrent: {
                        dispatchIsCurrent(dispatchBinding, in: thread, lease: dispatchLease)
                    },
                    persistBeforeDispatch: {
                        await app.persistThreadsBeforeDispatch(for: dispatchLease)
                    },
                    persistAfterRollback: { await app.flushThreadsAndWait() },
                    onDeliverySettled: { app.flushQueuedMessages() },
                    client: client) { app.touch(thread) }
    }

    private func runDaemonStatus() async {
        guard let client = app.client else { return }
        let noteId = thread.appendSystem("coven daemon status\nchecking…")
        app.touch(thread)
        do {
            let status = try await client.daemonStatus()
            let text: String
            if status.running {
                var lines = ["coven daemon — running"]
                if let v = status.covenVersion { lines.append("version \(v)") }
                if let a = status.apiVersion { lines.append("api \(a)") }
                if let w = status.workspacePath { lines.append(w) }
                text = lines.joined(separator: "\n")
            } else {
                text = "coven daemon — not running" + (status.reason.map { "\n\($0)" } ?? "")
            }
            thread.updateText(noteId, text, isError: !status.running)
        } catch {
            thread.updateText(noteId, "coven daemon — error: \(error.localizedDescription)", isError: true)
        }
        app.touch(thread)
    }

    private func runDoctor() async {
        guard let client = app.client else { return }
        let noteId = thread.appendSystem("$ coven doctor\nrunning…")
        app.touch(thread)
        do {
            let result = try await client.covenExec("doctor")
            let out = result.output.isEmpty ? "(no output)" : result.output
            let header = result.ok
                ? "coven doctor — exit 0"
                : "coven doctor — failed" + (result.exitCode.map { " (exit \($0))" } ?? "")
            thread.updateText(noteId, "\(header)\n\n\(out)", isError: !result.ok)
        } catch {
            thread.updateText(noteId, "coven doctor — error: \(error.localizedDescription)", isError: true)
        }
        app.touch(thread)
    }

    private func deleteMessage(_ message: DisplayMessage) {
        // `app.client` may be nil (not connected yet). The thread refuses the
        // delete in that case if the message has a server copy, rather than
        // removing it here and telling nobody.
        // The closure IS the persist: `deleteMessage` calls it on the optimistic
        // removal, on the refusal, and again on a rollback that lands after the
        // request. Touching again here only re-wrote the threads file a second
        // time for the same change.
        // The names are only read if a group delete lands in some of its
        // familiars' sessions and not others: that report names the chats the
        // message survived in, and it is read by a person, so it says "Nyx"
        // rather than the familiar id the thread stores.
        // `uniquingKeysWith:` rather than `uniqueKeysWithValues:` — the latter
        // traps on a repeated key, and a duplicated familiar id in a thread
        // must not turn a swipe into a crash.
        thread.deleteMessage(message.id, client: app.client,
                             familiarNames: deleteFamiliarNames()) { app.touch(thread) }
    }

    /// The display names the partial-delete report (and its retry) read back
    /// to a person, keyed by familiar id. See `deleteMessage`.
    private func deleteFamiliarNames() -> [String: String] {
        Dictionary(
            thread.familiarIds.compactMap { id in
                app.familiar(id).map { (id, $0.displayName) }
            },
            uniquingKeysWith: { first, _ in first })
    }

    /// Retry a partial group delete from the note that reported it: the thread
    /// re-deletes the surviving copies by the turn names the first attempt
    /// already resolved, so a drifted transcript cannot refuse it again.
    private func retryPartialDelete(noteId: String) {
        guard let client = app.client else { return }
        thread.retryPartialDelete(noteId: noteId, client: client,
                                  familiarNames: deleteFamiliarNames()) { app.touch(thread) }
    }

    private func openReader(text: String, familiar: Familiar?) {
        responseReader = ResponseReaderItem(title: familiar?.displayName ?? "Response", markdown: text)
    }

    private func beginForward(_ message: DisplayMessage) {
        guard !message.streaming else { return }
        forwardingMessage = message
    }

    // MARK: - Reply (quote a message into the next send)

    private func beginReply(_ message: DisplayMessage) {
        replyingTo = message
        composerFocused = true
    }

    /// Display name for a message's author, used in the reply banner/quote.
    private func replyAuthor(_ message: DisplayMessage) -> String {
        switch message.role {
        case .user: return app.operatorDisplayName
        case .system: return "System"
        case .assistant: return message.familiarId.flatMap(app.familiar)?.displayName ?? "Familiar"
        }
    }

    /// A Markdown quote of the replied-to message, prepended to the outgoing
    /// prompt so the familiar sees what's being answered.
    private func replyQuote(_ message: DisplayMessage) -> String {
        let snippet = String(message.text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(400))
        let quoted = snippet
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { "> \($0)" }
            .joined(separator: "\n")
        return "Replying to \(replyAuthor(message)):\n\(quoted)\n\n"
    }

    @ViewBuilder private func replyBanner(_ message: DisplayMessage) -> some View {
        HStack(spacing: 10) {
            Rectangle().fill(chrome.accent).frame(width: 3).cornerRadius(1.5)
            VStack(alignment: .leading, spacing: 1) {
                Text("Replying to \(replyAuthor(message))")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(chrome.textPrimary)
                Text(message.text.trimmingCharacters(in: .whitespacesAndNewlines))
                    .font(.caption)
                    .foregroundStyle(chrome.textSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            Button {
                withAnimation(ChatMotion.quick(reduceMotion: reduceMotion)) { replyingTo = nil }
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(chrome.textSecondary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Cancel reply")
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func forward(_ message: DisplayMessage, to familiar: Familiar) {
        guard !isRecoveryOnlyThread else {
            showRecoveryOnlyChatGuidance()
            return
        }
        guard let client = app.client else { return }
        guard requireChatAccess() else { return }
        guard app.requireCurrentChatAccess(projectRoot: thread.projectRoot, familiarIds: [familiar.id])
        else { return }
        let dispatchLease = app.captureConnectionDispatchLease()
        let sourceBinding = ChatDispatchBinding(thread: thread)
        let activeContext = visibleThreadContext
        let needsDeferredHistoryHydration =
            app.landingDirectThread(for: familiar.id, in: activeContext) == nil
                && app.serverOnlySessions(for: familiar.id, in: activeContext).first != nil
        guard let destination = app.openFamiliarLandingThread(
            for: familiar.id,
            in: activeContext,
            loadHistory: false
        ) else {
            app.showToast(
                "Open New chat to choose project access for this familiar before forwarding",
                systemImage: "folder.badge.questionmark",
                style: .warning
            )
            return
        }
        let destinationBinding = ChatDispatchBinding(thread: destination)
        guard app.requireCurrentChatAccess(
            projectRoot: destinationBinding.projectRoot,
            familiarIds: destinationBinding.familiarIds
        ) else { return }
        let prompt = forwardPrompt(for: message, to: familiar)
        let displayText = forwardDisplayText(for: message)
        Task { @MainActor in
            guard sourceBinding.matches(thread),
                  dispatchIsCurrent(destinationBinding, in: destination, lease: dispatchLease)
            else {
                app.showToast("Forward was not sent because chat access or the connection changed.",
                              systemImage: "lock.shield", style: .warning)
                return
            }
            switch app.forwardingRouteDisposition(from: thread, to: destination) {
            case .allowed:
                break
            case .recoveryOnly:
                showRecoveryOnlyChatGuidance()
                return
            case .needsProjectSelection:
                destination.needsProjectSelection = true
                _ = app.requestOpen(destination)
                app.showToast(
                    "Choose a project before forwarding",
                    systemImage: "folder.badge.questionmark",
                    style: .warning
                )
                return
            }

            let destinationModelBinding = ChatModelTurnBinding.resolve(
                pendingModel: destination.pendingModelOverride,
                confirmedState: nil,
                hasSession: destination.sessionIds[familiar.id]?.isEmpty == false
            )
            destination.send(
                prompt,
                displayText: displayText,
                modelControls: [:],
                modelOverride: destinationModelBinding.modelOverride,
                modelOverrideScope: destinationModelBinding.scope,
                onStreamResult: needsDeferredHistoryHydration
                    ? { result in
                        reloadForwardedLandingHistoryIfConfirmed(
                            result,
                            in: destination,
                            client: client
                        )
                    }
                    : nil,
                onConnectionFailure: { app.noteConnectionFailure($0) },
                liveDispatchLeaseIsCurrent: {
                    dispatchIsCurrent(destinationBinding, in: destination, lease: dispatchLease)
                },
                persistBeforeDispatch: {
                    await app.persistThreadsBeforeDispatch(for: dispatchLease)
                },
                persistAfterRollback: { await app.flushThreadsAndWait() },
                onDeliverySettled: { app.flushQueuedMessages() },
                client: client
            ) {
                app.touch(destination)
            }
            _ = app.requestOpen(destination)
            app.showToast(
                "Forwarded to \(familiar.displayName)",
                systemImage: "arrowshape.turn.up.right"
            )
        }
    }

    private func reloadForwardedLandingHistoryIfConfirmed(
        _ result: ChatSendResult,
        in destination: ChatThread,
        client: CaveClient
    ) {
        guard ForwardedLandingHydrationGate.shouldReload(
            thread: destination,
            after: result
        ) else {
            return
        }
        Task { @MainActor in
            do {
                try await destination.reload(client: client)
                app.touch(destination)
            } catch {
                // Keep the just-forwarded transcript when the refresh fails.
            }
        }
    }

    private func startReplacementChat() {
        showNewChat = true
    }

    private func showRecoveryOnlyChatGuidance() {
        app.showToast(
            "Open New chat to choose project access for a replacement chat",
            systemImage: "folder.badge.questionmark",
            style: .warning
        )
    }

    private func beginVoiceCall() {
        guard voiceCall == nil, let client = app.client, requireChatAccess(),
              let launch = voiceCallLaunch else { return }
        let callThread = thread
        let familiarId = launch.familiar.id
        let dispatchLease = app.captureConnectionDispatchLease()
        var binding = ChatDispatchBinding(thread: callThread, familiarIds: [familiarId])
        voiceCall = LiveVoiceCallModel(
            familiar: launch.familiar,
            sessionId: launch.sessionId,
            projectRoot: launch.projectRoot,
            client: client,
            authorityIsCurrent: {
                dispatchIsCurrent(binding, in: callThread, lease: dispatchLease)
                    && binding.matches(callThread, includingSessions: true)
            },
            onSessionEstablished: { sessionId in
                // Accepted first turns can bind after hangup. Only this call
                // may advance its captured session, never a replacement endpoint.
                guard app.connectionDispatchLeaseIsCurrent(dispatchLease),
                      binding.matches(callThread, includingSessions: true) else { return }
                app.bindThreadSession(sessionId, to: callThread, for: familiarId)
                binding = ChatDispatchBinding(thread: callThread, familiarIds: [familiarId])
            },
            onSessionDiscarded: { sessionId in
                guard app.connectionDispatchLeaseIsCurrent(dispatchLease),
                      binding.matches(callThread, includingSessions: true),
                      callThread.sessionIds[familiarId] == sessionId else { return }
                callThread.sessionIds.removeValue(forKey: familiarId)
                binding = ChatDispatchBinding(thread: callThread, familiarIds: [familiarId])
                app.touch(callThread)
            },
            onCleanupWarning: { message in
                app.showToast(message, systemImage: "exclamationmark.triangle.fill", style: .warning)
            }
        )
    }

    private func forwardSenderName(for message: DisplayMessage) -> String {
        switch message.role {
        case .user:
            return app.operatorDisplayName
        case .assistant:
            return app.familiar(message.familiarId ?? "")?.displayName ?? "Assistant"
        case .system:
            return "System"
        }
    }

    private func forwardDisplayText(for message: DisplayMessage) -> String {
        let sender = forwardSenderName(for: message)
        let excerpt = message.text
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let clipped = excerpt.count > 140 ? "\(excerpt.prefix(137))…" : excerpt
        return "Forwarded from \(sender): \(clipped)"
    }

    private func forwardPrompt(for message: DisplayMessage, to familiar: Familiar) -> String {
        let sender = forwardSenderName(for: message)
        let sentAt = message.createdAt.formatted(date: .abbreviated, time: .shortened)
        let sourceFamiliar = message.familiarId.map { "\nOriginal familiar id: \($0)" } ?? ""
        return """
        You are \(familiar.displayName). A message was forwarded to you from another Coven Cave chat. Use the sender and source context when responding.

        Original sender: \(sender)
        Source thread: \(thread.title)
        Original role: \(message.role.rawValue)\(sourceFamiliar)
        Sent at: \(sentAt)

        Forwarded message:
        \(message.text)
        """
    }
}

/// Bounds auto-scroll work to display cadence: the FIRST requested closure is
/// fired one frame (~16ms) later; closures requested while one is pending are
/// DROPPED entirely (first-wins, not latest-wins). That's fine here because
/// every request does the same idempotent "scroll to bottom" — do not reuse
/// this for non-idempotent work that expects the latest closure to run.
///
/// Lifecycle: there is deliberately no `deinit` (a nonisolated deinit can't
/// touch @MainActor state under strict concurrency). The pending task holds
/// `self` weakly and guards liveness before scrolling; a task that dangles
/// past dealloc fires once ≤16ms later and does nothing.
@MainActor
final class ScrollCoalescer {
    private var pending: Task<Void, Never>?

    func request(_ scroll: @escaping @MainActor () -> Void) {
        guard pending == nil else { return }
        pending = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(16))
            guard let self, !Task.isCancelled else { return }
            self.pending = nil
            scroll()
        }
    }

    func cancel() {
        pending?.cancel()
        pending = nil
    }
}

/// A centered date divider between messages from different days — "Today",
/// "Yesterday", a weekday name within the last week, else an abbreviated date.
private struct DaySeparator: View {
    @Environment(\.chrome) private var chrome
    let date: Date

    static func label(for date: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(date) { return "Today" }
        if cal.isDateInYesterday(date) { return "Yesterday" }
        if let days = cal.dateComponents([.day], from: cal.startOfDay(for: date),
                                         to: cal.startOfDay(for: Date())).day, days >= 0, days < 7 {
            return date.formatted(.dateTime.weekday(.wide))
        }
        return date.formatted(date: .abbreviated, time: .omitted)
    }

    var body: some View {
        Text(Self.label(for: date))
            .font(.caption2.weight(.semibold))
            .foregroundStyle(chrome.textSecondary)
            .padding(.horizontal, 12).padding(.vertical, 4)
            .glass(.control, in: Capsule())
            .frame(maxWidth: .infinity)
            .padding(.vertical, 4)
    }
}

/// The floating "current day" pill shown at the top of the transcript while
/// it scrolls — same label rules as `DaySeparator`, lifted with a shadow so
/// it reads as chrome above the messages rather than a row among them.
private struct DayChip: View {
    @Environment(\.chrome) private var chrome
    let date: Date

    var body: some View {
        Text(DaySeparator.label(for: date))
            .font(.caption2.weight(.semibold))
            .foregroundStyle(chrome.textSecondary)
            .padding(.horizontal, 12).padding(.vertical, 4)
            .glassFill(.control, in: Capsule())
            .shadow(color: .black.opacity(0.12), radius: 5, y: 2)
            .accessibilityLabel("Viewing \(DaySeparator.label(for: date))")
    }
}

/// iMessage/Telegram-style marker above the first reply that arrived since
/// the operator last viewed this familiar's chats.
private struct UnreadDividerView: View {
    var body: some View {
        HStack(spacing: 10) {
            hairline
            Text("New messages")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.accentColor)
                .fixedSize()
            hairline
        }
        .padding(.vertical, 2)
        .accessibilityLabel("New messages below")
    }

    private var hairline: some View {
        Rectangle()
            .fill(Color.accentColor.opacity(0.35))
            .frame(height: 1)
    }
}

struct ResponseReaderView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var app
    let item: ResponseReaderItem
    @State private var mdHeight: CGFloat = 0
    @AppStorage("cave:reader:fontScale") private var fontScale: Double = 1.0
    @AppStorage("cave:reader:theme") private var themeRaw: String = ReaderTheme.dark.rawValue
    @State private var headings: [ReaderHeading] = []
    @State private var scrollCommand: ReaderScrollCommand?
    @State private var scrollToken = 0

    private var theme: ReaderTheme { ReaderTheme(rawValue: themeRaw) ?? .dark }

    var body: some View {
        NavigationStack {
            // The reader's WebView scrolls internally (scrollable: true) so the
            // TOC can scroll to a heading and font/theme changes preserve the
            // scroll position. Fills the screen rather than auto-height.
            MarkdownWebView(markdown: item.markdown, height: $mdHeight,
                            scrollable: true,
                            fontScale: CGFloat(fontScale),
                            theme: theme,
                            scrollCommand: scrollCommand,
                            onHeadings: { headings = $0 })
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityIdentifier("Response reader content")
                .background(theme.background.ignoresSafeArea())
                .navigationTitle(item.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { readerToolbar }
        }
    }

    @ToolbarContentBuilder private var readerToolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button {
                app.navigationDrawerOpen = true
            } label: {
                Label("Open navigation", systemImage: "line.3.horizontal")
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if !headings.isEmpty {
                Menu {
                    ForEach(headings) { h in
                        Button {
                            scrollToken += 1
                            scrollCommand = ReaderScrollCommand(index: h.index, token: scrollToken)
                            Haptics.tap()
                        } label: {
                            // Indent nested headings so the outline reads as a tree.
                            Text(String(repeating: "   ", count: max(0, h.level - 1)) + h.text)
                        }
                    }
                } label: {
                    Image(systemName: "list.bullet")
                }
                .accessibilityLabel("Table of contents")
            }
            Menu {
                Button {
                    UIPasteboard.general.string = UiBlockReadableText.project(item.markdown)
                    Haptics.tap()
                } label: {
                    Label("Copy response", systemImage: "doc.on.doc")
                }
                Section("Text size") {
                    Button { fontScale = min(fontScale + 0.1, 1.8) } label: {
                        Label("Larger", systemImage: "textformat.size.larger")
                    }
                    Button { fontScale = max(fontScale - 0.1, 0.7) } label: {
                        Label("Smaller", systemImage: "textformat.size.smaller")
                    }
                    Button { fontScale = 1.0 } label: {
                        Label("Reset size", systemImage: "arrow.counterclockwise")
                    }
                }
                Section("Theme") {
                    ForEach(ReaderTheme.allCases) { t in
                        Button { themeRaw = t.rawValue } label: {
                            Label(t.label, systemImage: theme == t ? "checkmark" : t.icon)
                        }
                    }
                }
            } label: {
                Image(systemName: "textformat.size")
            }
            .accessibilityLabel("Reading options")
            Button("Done") { dismiss() }
        }
    }
}

/// A lightweight familiar chooser for `/familiar` with no argument.
struct FamiliarPickerSheet: View {
    @Environment(\.chrome) private var chrome
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let title: String
    let familiarIds: [String]?
    let onPick: (Familiar) -> Void

    init(
        title: String = "Switch familiar",
        familiarIds: [String]? = nil,
        onPick: @escaping (Familiar) -> Void
    ) {
        self.title = title
        self.familiarIds = familiarIds
        self.onPick = onPick
    }

    private var familiars: [Familiar] {
        guard let familiarIds else { return app.familiars }
        return familiarIds.compactMap { app.familiar($0) }
    }

    var body: some View {
        NavigationStack {
            List {
                if familiars.isEmpty {
                    Text("No familiars are available. Return to Chats and refresh, or check your connection.")
                        .font(.footnote).foregroundStyle(chrome.textSecondary)
                }
                ForEach(familiars) { familiar in
                    Button { onPick(familiar) } label: {
                        HStack(spacing: 12) {
                            AvatarView(familiar: familiar,
                                       source: app.client?.familiarAvatarSource(for: familiar),
                                       size: 40, showStatus: true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(familiar.displayName).font(.body).foregroundStyle(.primary)
                                if let role = familiar.role, !role.isEmpty {
                                    Text(role).font(.caption).foregroundStyle(chrome.textSecondary)
                                }
                            }
                            Spacer()
                            Image(systemName: "arrow.up.left")
                                .font(.caption).foregroundStyle(chrome.textMuted)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .themedListBackground()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .themedSheetBackground()
    }
}
