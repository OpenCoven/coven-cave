import SwiftUI
import UIKit

struct MessageBubble: View {
    let message: DisplayMessage
    var isGroup: Bool
    /// Resolved by the installed parent, including when equality is evaluated.
    let colorScheme: ColorScheme
    let chrome: ChromePalette
    var familiar: Familiar?
    var isLast: Bool = false
    var onDelete: (() -> Void)?
    var onSuggestion: ((String) -> Void)? = { _ in }
    var onOpenReader: ((String) -> Void)? = nil
    var onForward: ((DisplayMessage) -> Void)? = nil
    /// Regenerate this reply (assistant messages only); nil hides the action.
    var onRetry: (() -> Void)? = nil
    /// Quote this message into the composer — swipe the bubble right, or use the
    /// long-press menu. nil hides the action.
    var onReply: ((DisplayMessage) -> Void)? = nil
    /// Retry the delete a partial-delete report note is warning about; nil
    /// hides the action.
    var onRetryDelete: (() -> Void)? = nil
    /// The human operator's display name, shown above their own bubbles in
    /// group threads (mirrors the familiar name row). Defaults to "You" so a
    /// missing profile reads exactly as before.
    var operatorName: String = "You"
    /// The operator's server avatar image source for that same row; nil falls back
    /// to name initials.
    var operatorAvatarSource: CaveImageSource? = nil
    /// The speaking familiar's avatar image source for group threads; nil falls
    /// back to initials.
    var familiarAvatarSource: CaveImageSource? = nil
    /// Rich markdown rows report height settlement so ChatView can preserve
    /// bottom-follow without treating WebKit measurement as a reader gesture.
    var onContentHeightChange: (() -> Void)? = nil
    var toolOutputScope: ToolOutputScope? = nil
    var attributionClient: CaveClient? = nil
    var onShowToolOutput: ((ActivityStep) -> Void)? = nil
    var onOpenPDF: ((ChatPDF) -> Void)? = nil

    /// Horizontal offset while swiping right to reply.
    @State private var replyDrag: CGFloat = 0

    /// Brief "copied" confirmation on the action row (design: copy → check).
    @State private var justCopied = false
    private var isUser: Bool { message.role == .user }

    /// Compact send time under the bubble — time only for today, with an
    /// abbreviated date for older messages.
    private var timestampText: String {
        if Calendar.current.isDateInToday(message.createdAt) {
            return message.createdAt.formatted(date: .omitted, time: .shortened)
        }
        return message.createdAt.formatted(date: .abbreviated, time: .shortened)
    }

    /// Long-press actions shared by the bubble and the system note: copy the
    /// text, optionally retry (regenerate), and delete.
    @ViewBuilder private var messageActions: some View {
        if !parsed.visible.isEmpty {
            Button {
                UIPasteboard.general.string = parsed.copyText
                Haptics.tap()
            } label: {
                Label("Copy message", systemImage: "doc.on.doc")
            }
        }
        if canOpenReader {
            Button {
                onOpenReader?(parsed.visible)
                Haptics.tap()
            } label: {
                Label("Open in reader", systemImage: "text.page")
            }
        }
        if canReply {
            Button {
                fireReply()
                Haptics.tap()
            } label: {
                Label("Reply", systemImage: "arrowshape.turn.up.left")
            }
        }
        if canForward {
            Button {
                var forwarded = message
                forwarded.text = parsed.visible
                onForward?(forwarded)
                Haptics.tap()
            } label: {
                Label("Forward to familiar", systemImage: "arrowshape.turn.up.right")
            }
        }
        if let onRetry {
            Button(action: onRetry) {
                Label(message.isError ? "Retry reply" : "Regenerate reply", systemImage: "arrow.clockwise")
            }
        }
        if let onDelete {
            Button(role: .destructive, action: onDelete) {
                Label("Delete message", systemImage: "trash")
            }
        }
    }

    /// Assistant prose and native presentation metadata, with protocol controls
    /// removed before rendering, copying, forwarding, or quoting.
    private var parsed: AssistantResponseProjection {
        if message.role != .assistant {
            return AssistantResponseProjection(
                visible: message.text,
                suggestions: [],
                previewURLs: isUser ? firstLink(in: message.text).map { [$0] } ?? [] : []
            )
        }
        return AssistantResponseProjection.parse(message.text, streaming: message.streaming)
    }

    private var canOpenReader: Bool {
        canOpenReader(parsed)
    }

    private func canOpenReader(_ projection: AssistantResponseProjection) -> Bool {
        !isUser && !message.streaming && !message.isError && !projection.visible.isEmpty && onOpenReader != nil
    }

    private var canForward: Bool {
        !message.streaming && !parsed.visible.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && onForward != nil
    }

    private var canReply: Bool {
        onReply != nil && !message.streaming
            && !parsed.visible.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Swipe a bubble to the right to quote it into the composer. Runs alongside
    /// the transcript and begins only on a rightward horizontal drag.
    private var replySwipe: ReplyPanGesture {
        ReplyPanGesture(enabled: canReply) { distance in
            replyDrag = min(max(distance, 0), 64)
        } onEnd: { completed in
            if completed && replyDrag > 48 { Haptics.tap(); fireReply() }
            withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { replyDrag = 0 }
        }
    }

    private func fireReply() {
        var quoted = message
        quoted.text = parsed.visible
        onReply?(quoted)
    }

    var body: some View {
        Group {
            if message.role == .system {
                if SystemNoteStyle.style(for: message.text, hasAction: onRetryDelete != nil) == .notice {
                    systemNotice
                } else {
                    systemNote
                }
            } else {
                chatBubble
            }
        }
        .offset(x: replyDrag)
        .overlay(alignment: .leading) {
            if replyDrag > 6 {
                Image(systemName: "arrowshape.turn.up.left.fill")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .opacity(Double(min(replyDrag / 50, 1)))
                    .padding(.leading, 14)
                    .accessibilityHidden(true)
            }
        }
        .gesture(replySwipe)
    }

    /// Short one-line feedback ("Model set to Opus 5.5.") as a quiet notice
    /// row rather than a card (#5881). Errors keep their red.
    private var systemNotice: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: message.isError ? "exclamationmark.triangle.fill" : "info.circle")
                .font(.caption2)
            Text(message.text.trimmingCharacters(in: .whitespacesAndNewlines))
                .font(.caption)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(message.isError ? Color.red : Color.secondary)
        .frame(maxWidth: .infinity, alignment: .center)
        .padding(.horizontal, 24).padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(message.isError ? "Error: \(message.text)" : message.text)
        .contextMenu { messageActions }
    }

    /// Inline slash-command output — a subtle monospaced card so it reads as
    /// system feedback rather than a familiar's reply.
    private var systemNote: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: message.isError ? "exclamationmark.triangle.fill" : "terminal.fill")
                    .font(.caption)
                    .foregroundStyle(message.isError ? Color.red : Color.secondary)
                    .padding(.top, 2)
                Text(message.text.isEmpty ? " " : message.text)
                    .font(.callout.monospaced())
                    .foregroundStyle(message.isError ? Color.red : Color.secondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            // A partial-delete report carries its own recovery: the retry
            // re-deletes the surviving copies by the turn names the first
            // attempt already resolved, so a drifted transcript cannot refuse
            // it a second time.
            if let onRetryDelete {
                Button(action: onRetryDelete) {
                    Label("Retry delete", systemImage: "arrow.clockwise")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .tint(.red)
                .accessibilityLabel("Retry deleting the copy that survived")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .glassFill(.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color(.separator).opacity(0.5), lineWidth: 1)
        )
        .padding(.horizontal, 24)
        .contextMenu { messageActions }
    }

    private var chatBubble: some View {
        let projection = parsed
        let timeline = isUser ? nil : ChatActivityTimeline.entries(text: message.text,
            steps: message.activitySteps, reasoning: message.reasoningBlocks ?? [])
        return HStack(alignment: .bottom, spacing: 8) {
            if isUser { Spacer(minLength: 48) }

            if !isUser, isGroup {
                AvatarView(familiar: familiar, source: familiarAvatarSource, size: 28)
            }

            VStack(alignment: isUser ? .trailing : .leading, spacing: 3) {
                if !isUser, isGroup, let name = familiar?.displayName {
                    Text(name)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.color(for: familiar))
                        .padding(.leading, 4)
                }
                // The operator gets the same name row above their own bubbles in
                // a group thread, so a multi-person transcript attributes every
                // turn — not just the familiars'.
                if isUser, isGroup {
                    Text(operatorName)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.color(for: nil))
                        .padding(.trailing, 4)
                }
                if !message.attachmentDataUrls.isEmpty {
                    attachmentImages
                        .contextMenu { messageActions }
                }
                if isUser { pdfCards }
                if let timeline {
                    // Keep row geometry and tool state mounted. Only earlier
                    // prose WebViews may unload outside the viewport; nesting
                    // a lazy stack here can leave blank space on reopening.
                    let display = ChatActivityTimeline.collapsingRepeats(timeline)
                    ForEach(display) { entry in
                        timelineEntry(entry, isTail: entry.id == display.last?.id)
                    }
                } else if !isUser, let blocks = message.reasoningBlocks {
                    ForEach(blocks.compactMap(\.validated)) { block in
                        ReasoningSummaryView(block: block, streaming: message.streaming,
                                             messageId: message.id, onContentHeightChange: onContentHeightChange)
                    }
                }
                // What the familiar is doing (tool calls / progress) — live
                // while streaming, a collapsed summary once finished.
                // A settled timeline reply shows its tools inline, one by one.
                // "Tools this run" sums the whole run up in one place (#5881;
                // "Run details" is the runtime and model disclosure, #6045).
                let timelineTools = timeline == nil ? [] : message.activitySteps.filter { $0.kind == .tool }
                if !isUser, !message.streaming, timelineTools.count >= 2 {
                    AgentActivityView(steps: timelineTools, streaming: false,
                                      messageId: "\(message.id):run-details",
                                      onShowToolOutput: onShowToolOutput,
                                      summaryTitle: "Tools this run")
                        .padding(.leading, 2)
                }
                let remainingActivity = timeline == nil ? message.activitySteps : message.activitySteps.filter { $0.kind == .progress }
                if !isUser, !remainingActivity.isEmpty {
                    AgentActivityView(steps: remainingActivity,
                                      streaming: message.streaming,
                                      messageId: message.id,
                                      onShowToolOutput: onShowToolOutput)
                        .padding(.leading, 2)
                }
                // Hide empty settled bubbles, including image-only and
                // control-only assistant responses.
                if timeline == nil && (!projection.visible.isEmpty || (message.streaming && message.attachmentDataUrls.isEmpty)) {
                    bubble(projection)
                        .contextMenu { messageActions }
                }
                // A familiar's files follow the words that introduce them.
                if !isUser { pdfCards }
                // The runtime, model, control and activity trail, folded into
                // one Run details disclosure like the web (#6045).
                if !isUser {
                    ResponseRunDetailsView(message: message)
                        .padding(.leading, 2)
                }

                // Protocol cards and explicit bare-line links can unfurl. Inline
                // citations remain compact links instead of duplicate cards.
                if !message.streaming {
                    ForEach(projection.previewURLs, id: \.absoluteString) { link in
                        LinkPreviewCard(url: link)
                    }
                }

                // A failed reply gets a visible Retry button, not just the
                // long-press menu — a flaky network shouldn't leave a dead-end
                // red bubble. (Retry re-streams just this bubble's familiar.)
                if !isUser, message.isError, let onRetry {
                    Button(action: onRetry) {
                        Label("Retry reply", systemImage: "arrow.clockwise")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .tint(.red)
                    .padding(.leading, 2)
                    .accessibilityLabel("Retry generating this reply")
                }

                // Durable online sends remain replay-eligible until every
                // fan-out leg settles; offline sends use the quieter clock.
                if isUser, message.isQueued {
                    Label(
                        message.isQueuedDispatchInFlight
                            ? "Sending…"
                            : "Queued — sends when reconnected",
                        systemImage: message.isQueuedDispatchInFlight
                            ? "arrow.up.circle"
                            : "clock"
                    )
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .padding(.trailing, 6)
                        .accessibilityLabel(
                            message.isQueuedDispatchInFlight
                                ? "Sending. Cave will recover this delivery if interrupted."
                                : "Queued. Sends when the desktop is reachable again."
                        )
                }

                if !message.streaming {
                    Text(timestampText)
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .padding(isUser ? .trailing : .leading, 6)
                }

                if message.role == .assistant, !message.streaming, !message.isError,
                   let turn = message.serverTurnId, let source = message.toolOutputReference,
                   let client = attributionClient, source.matches(client.connection) {
                    ReplySourceView(client: client, source: source, turn: turn, text: message.text)
                        .id(ReplySourceKey(scope: source, turn: turn, text: message.text))
                }

                // Design's persistent action row under the latest settled
                // reply — copy (flips to a check) and regenerate — so the two
                // most common actions don't hide behind a long-press.
                if !isUser, isLast, !message.streaming, !message.isError, !projection.visible.isEmpty {
                    actionRow
                }

                if !isUser, isLast, !message.streaming, !projection.suggestions.isEmpty, let onSuggestion {
                    SuggestionPills(suggestions: projection.suggestions, onTap: onSuggestion)
                }
            }

            // Operator avatar sits at the trailing edge, mirroring the familiar
            // avatar on the leading edge for assistant bubbles.
            if isUser, isGroup {
                AvatarView(familiar: nil, source: operatorAvatarSource, size: 28, fallbackName: operatorName)
            }

            if !isUser { Spacer(minLength: 48) }
        }
        // Keep the message identity on this visible native container rather
        // than inheriting it onto a preloading one-point WebView.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("Message bubble \(message.id)")
    }

    /// Quiet icon row under the last settled assistant reply.
    private var actionRow: some View {
        HStack(spacing: 18) {
            Button {
                UIPasteboard.general.string = parsed.copyText
                Haptics.tap()
                withAnimation(.snappy(duration: 0.18)) { justCopied = true }
                Task {
                    try? await Task.sleep(for: .seconds(1.4))
                    withAnimation(.snappy(duration: 0.18)) { justCopied = false }
                }
            } label: {
                Image(systemName: justCopied ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(justCopied ? AnyShapeStyle(Color.green) : AnyShapeStyle(.secondary))
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(justCopied ? "Copied" : "Copy reply")

            if let onRetry {
                Button {
                    Haptics.tap()
                    onRetry()
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 30, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Regenerate reply")
            }
        }
        .padding(.leading, 2)
        .padding(.top, 2)
    }

    @ViewBuilder private var attachmentImages: some View {
        VStack(alignment: isUser ? .trailing : .leading, spacing: 4) {
            ForEach(message.attachmentDataUrls, id: \.self) { dataURL in
                MessageAttachmentImage(dataURL: dataURL)
            }
        }
    }

    @ViewBuilder private var pdfCards: some View {
        if let onOpenPDF, let pdfs = message.pdfs, !pdfs.isEmpty {
            ForEach(Array(pdfs.enumerated()), id: \.offset) { _, pdf in
                ChatPDFCard(pdf: pdf) { onOpenPDF(pdf) }
                    .contextMenu { messageActions }
            }
        }
    }

    private func bubble(_ projection: AssistantResponseProjection) -> some View {
        MessageProseView(message: message, projection: projection, isLast: isLast,
                         deferOffscreenMessage: !isLast,
                         onOpenReader: onOpenReader, onContentHeightChange: onContentHeightChange)
    }

    @ViewBuilder private func timelineEntry(_ entry: ChatTimelineDisplayEntry, isTail: Bool) -> some View {
        switch entry {
        case .text(_, let text):
            timelineProse(text, streaming: message.streaming && isTail, deferOffscreenMarkdown: !isTail)
                .contextMenu { messageActions }
        case .tools(let steps):
            // Identical repeats fold into one row marked ×N; expanding it
            // lists each call (#5881).
            AgentActivityView(steps: steps, streaming: message.streaming,
                              messageId: "\(message.id):\(entry.id)",
                              onShowToolOutput: onShowToolOutput, inlineTool: true,
                              repeatCount: steps.count)
        case .reasoning(let block):
            ReasoningSummaryView(block: block, streaming: message.streaming,
                                 messageId: message.id, onContentHeightChange: onContentHeightChange)
        }
    }

    private func timelineProse(_ text: String, streaming: Bool, deferOffscreenMarkdown: Bool) -> some View {
        var span = message
        span.text = text
        span.streaming = streaming
        let projection = AssistantResponseProjection.parse(text, streaming: message.streaming)
        return MessageProseView(message: span, projection: projection, isLast: isLast,
                                preferNativePlainText: true,
                                deferOffscreenMarkdown: deferOffscreenMarkdown,
                                deferOffscreenMessage: !isLast,
                                onOpenReader: message.streaming ? nil : onOpenReader.map { open in { _ in open(parsed.visible) } },
                                onContentHeightChange: onContentHeightChange)
    }

}

@MainActor
private struct MessageAttachmentImage: View {
    let dataURL: String

    @Environment(\.displayScale) private var displayScale
    @State private var zoomTask: Task<Void, Never>?
    @State private var isNearViewport = false
    @State private var thumbnailSize = CGSize(width: 240, height: 240)

    var body: some View {
        CachedImageView(
            source: isNearViewport ? .dataURL(dataURL) : nil,
            targetSize: CGSize(width: 240, height: 240)
        ) { thumbnail in
            Image(uiImage: thumbnail)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: 240, maxHeight: 240)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(Color(.separator).opacity(0.4), lineWidth: 1))
                .onTapGesture { presentZoom(fallback: thumbnail) }
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Tap to enlarge")
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                    if size.width > 0, size.height > 0 { thumbnailSize = size }
                }
        } placeholder: {
            Color.clear.frame(width: thumbnailSize.width, height: thumbnailSize.height)
                .accessibilityLabel("Image attachment")
                .accessibilityAddTraits(.isImage)
        }
        .onGeometryChange(for: Bool.self) { geometry in
            ChatResourceViewport.isNearby(size: geometry.size,
                viewport: geometry.bounds(of: .scrollView))
        } action: { isNearViewport = $0 }
        .onDisappear {
            zoomTask?.cancel()
            zoomTask = nil
        }
    }

    private func presentZoom(fallback thumbnail: UIImage) {
        zoomTask?.cancel()
        let source = CaveImageSource.dataURL(dataURL)
        // The screen this scene is showing on, never `UIScreen.main`: iPhone
        // Duo has two displays and the scene moves as the device opens.
        let screenSize = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }?
            .screen.bounds.size ?? CGSize(width: 1024, height: 1024)
        let longestScreenPixels = max(screenSize.width, screenSize.height) * displayScale
        let targetPixelSize = CGSize(width: longestScreenPixels, height: longestScreenPixels)

        zoomTask = Task {
            let image = await CaveImageCache.shared.image(
                for: source,
                targetPixelSize: targetPixelSize
            ) ?? thumbnail
            guard !Task.isCancelled else {
                return
            }
            ContentZoom.image(image)
        }
    }
}

/// Three staggered dots while a familiar is thinking — a real wave driven by
/// `PhaseAnimator` (each phase lifts one dot), not a repeat-forever hack.
/// Reduce Motion swaps the wave for calm static dots.
struct TypingIndicator: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if reduceMotion {
            dots { _ in (opacity: 0.55, scale: 1) }
        } else {
            PhaseAnimator([0, 1, 2]) { phase in
                dots { i in (opacity: phase == i ? 1 : 0.3, scale: phase == i ? 1.2 : 1) }
            } animation: { _ in .easeInOut(duration: 0.28) }
        }
    }

    private func dots(_ style: @escaping (Int) -> (opacity: Double, scale: Double)) -> some View {
        HStack(spacing: 4) {
            ForEach(0..<3) { i in
                Circle().frame(width: 6, height: 6)
                    .foregroundStyle(.secondary)
                    .opacity(style(i).opacity)
                    .scaleEffect(style(i).scale)
            }
        }
        .accessibilityLabel("Thinking")
    }
}

/// The pulsing "still streaming" dot in a reply's corner. `PhaseAnimator`
/// breathes it between dim and bright; Reduce Motion holds it steady.
/// One quiet, rotating usage tip shown beside the typing indicator while a
/// reply gathers itself (design's "grimoire hint" card). Every hint names a
/// real affordance of this app. Italic serif per the design; rotation pauses
/// under Reduce Motion (a single static hint instead).
struct GrimoireHintCard: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var index = Int.random(in: 0..<GrimoireHintCard.hints.count)
    @State private var visible = true

    static let hints: [String] = [
        "Type / for commands — /model swaps the mind mid-chat.",
        "@-mention a familiar to pull them into the circle.",
        "Swipe right on any reply to quote it back.",
        "Long-press a bubble for copy, forward, and retry.",
        "/image conjures pictures; /skill runs a ritual.",
        "Pin a chat from the list to keep it on top.",
        "The ☰ menu keeps projects, familiars, tasks, and settings close.",
        "/clear tidies the transcript; /new starts fresh.",
    ]

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "book.closed")
                .font(.caption)
                .foregroundStyle(.tertiary)
                .padding(.top, 2)
            Text(Self.hints[index])
                .font(.system(size: 13.5, design: .serif))
                .italic()
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .glassFill(.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .opacity(visible ? 1 : 0)
        .task {
            guard !reduceMotion else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                withAnimation(.easeOut(duration: 0.3)) { visible = false }
                try? await Task.sleep(for: .seconds(0.32))
                index = (index + 1) % Self.hints.count
                withAnimation(.easeIn(duration: 0.3)) { visible = true }
            }
        }
        .accessibilityLabel("Tip: \(Self.hints[index])")
    }
}

struct StreamingDot: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if reduceMotion {
            dot.opacity(0.6)
        } else {
            PhaseAnimator([0.2, 1.0]) { phase in
                dot.opacity(phase)
            } animation: { _ in .easeInOut(duration: 0.6) }
        }
    }

    private var dot: some View {
        Circle().frame(width: 6, height: 6).foregroundStyle(.secondary)
    }
}

/// Follow-up suggestion chips parsed from the assistant's `<coven:next-paths>`
/// block. The first is the recommended path (accent); tapping sends it.
struct SuggestionPills: View {
    let suggestions: [String]
    var onTap: (String) -> Void

    var body: some View {
        // Full-width, rounded-rect chips (vs. the old left-aligned FlowRow of
        // content-hugging capsules). Each suggestion is a sentence, so it gets
        // its own full-width row with centered text; the recommended one keeps
        // the accent + ✦ sparkle.
        VStack(spacing: 6) {
            ForEach(Array(suggestions.enumerated()), id: \.offset) { index, suggestion in
                Button { onTap(suggestion) } label: {
                    HStack(spacing: 5) {
                        if index == 0 {
                            Image(systemName: "sparkle").font(.caption2.weight(.semibold))
                                .accessibilityHidden(true)
                        }
                        Text(suggestion)
                            .font(.caption.weight(.medium))
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(index == 0 ? Color.accentColor : Color.primary)
                    .background(
                        index == 0 ? Color.accentColor.opacity(0.16) : Color(.secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(
                            index == 0 ? Color.accentColor.opacity(0.45) : Color(.separator).opacity(0.5),
                            lineWidth: 1
                        )
                    )
                }
                .buttonStyle(GlassPressStyle(scale: 0.98))
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
    }
}

// Skip re-rendering a bubble when its render-affecting inputs are unchanged.
// ChatView's composer keeps `draft` in the same view body as the message list,
// so every keystroke invalidates ChatView.body and would otherwise re-diff
// every bubble (each hosts a WKWebView) — the cause of slow typing on long
// threads. Closures are excluded (they capture fresh state each render but
// don't change what's drawn); optional-action closures are compared by presence
// since that toggles which buttons appear. Resolved appearance inputs and the complete
// familiar model are included because they directly control colours, markdown
// styling, and the familiar attribution row.
extension MessageBubble: Equatable {
    static func == (lhs: MessageBubble, rhs: MessageBubble) -> Bool {
        lhs.message == rhs.message
            && lhs.isGroup == rhs.isGroup
            && lhs.familiar == rhs.familiar
            && lhs.isLast == rhs.isLast
            && lhs.operatorName == rhs.operatorName
            && lhs.operatorAvatarSource == rhs.operatorAvatarSource
            && lhs.familiarAvatarSource == rhs.familiarAvatarSource
            && lhs.colorScheme == rhs.colorScheme
            && lhs.chrome == rhs.chrome
            && lhs.toolOutputScope == rhs.toolOutputScope
            && (lhs.onShowToolOutput == nil) == (rhs.onShowToolOutput == nil)
            && (lhs.onOpenPDF == nil) == (rhs.onOpenPDF == nil)
            && (lhs.onDelete == nil) == (rhs.onDelete == nil)
            && (lhs.onSuggestion == nil) == (rhs.onSuggestion == nil)
            && (lhs.onRetry == nil) == (rhs.onRetry == nil)
            && (lhs.onReply == nil) == (rhs.onReply == nil)
            && (lhs.onRetryDelete == nil) == (rhs.onRetryDelete == nil)
            && (lhs.onOpenReader == nil) == (rhs.onOpenReader == nil)
            && (lhs.onForward == nil) == (rhs.onForward == nil)
            && (lhs.onContentHeightChange == nil) == (rhs.onContentHeightChange == nil)
    }
}


private struct ReasoningSummaryView: View {
    let block: ChatReasoningBlock
    let streaming: Bool
    let messageId: String
    var onContentHeightChange: (() -> Void)? = nil
    @Environment(AppModel.self) private var app
    @AppStorage("cave.chat.showReasoningSummaries") private var showSummaries = true
    private var key: String { "\(messageId):reasoning:\(block.id)" }
    private var expanded: Bool { app.reasoningDisclosureState.isExpanded(key, defaultValue: showSummaries) }

    private var label: String {
        switch block.representation {
        case "provider-progress": "Provider progress"
        case "application-activity": "Activity description"
        case "legacy-unverified": "Unverified reasoning text"
        default: "Reasoning summary"
        }
    }

    var body: some View {
        DisclosureGroup(isExpanded: Binding(
            get: { expanded },
            set: { app.reasoningDisclosureState.setExpanded($0, for: key) }
        )) {
            VStack(alignment: .leading, spacing: 4) {
                if let observation = block.observation {
                    Text("\(observation.producer.harness) · \(observation.source == "runtime-report" ? "provider report" : "Cave observation")")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Text(block.text ?? (block.unavailableReason == "provider-withheld" ? "Provider withheld this summary." : block.phase == "running" && streaming ? "Summary in progress." : "Summary unavailable."))
                    .font(.caption)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } label: {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "brain")
                    .accessibilityHidden(true)
                Text(label)
                    .lineLimit(nil)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .font(.caption.weight(.medium))
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityIdentifier("Reasoning summary \(block.id)")
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
        .onChange(of: showSummaries) { _, _ in app.reasoningDisclosureState.reset() }
        .onChange(of: expanded) { _, _ in onContentHeightChange?() }
    }
}

/// Decide direction before UIKit recognizes the gesture so a vertical drag
/// on a reply stays available to the enclosing transcript.
private struct ReplyPanGesture: UIGestureRecognizerRepresentable {
    var enabled: Bool
    var onChange: (CGFloat) -> Void
    var onEnd: (Bool) -> Void

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return velocity.x > abs(velocity.y)
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.maximumNumberOfTouches = 1
        pan.isEnabled = enabled
        return pan
    }

    func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
        pan.isEnabled = enabled
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        switch pan.state {
        case .began, .changed: onChange(pan.translation(in: pan.view).x)
        case .ended: onEnd(true)
        case .cancelled, .failed: onEnd(false)
        default: break
        }
    }
}

private struct ReplySourceKey: Hashable {
    let scope: ToolOutputReference
    let turn: String
    let text: String
}

private struct ReplySourceView: View {
    let client: CaveClient
    let source: ToolOutputReference
    let turn: String
    let text: String
    @State private var status: String?
    @State private var citation: String?
    @State private var prompt = ""
    @State private var requesting = false
    @State private var checking = false

    var body: some View {
        VStack(alignment: .leading) {
            Button(checking ? "Checking…" : status == nil ? "Check reply source" : "Check again") {
                checking = true
                status = nil
            }
            .disabled(checking || requesting)
            if let status { Text(status) }
            if let citation {
                TextField("Reply to the cited conversation", text: $prompt, axis: .vertical)
                    .disabled(requesting)
                Button("Request desktop confirmation") {
                    requesting = true
                    Task {
                        defer { requesting = false }
                        do {
                            let accepted = try await client.proposeContinuation(
                                sessionId: source.sessionId, turnId: turn, citation: citation, prompt: prompt
                            )
                            status = accepted
                                ? "Waiting for confirmation. On desktop, check this reply’s source within five minutes."
                                : "Continuation unavailable. No new conversation started."
                        } catch {
                            status = "Request status unknown. Check the desktop before trying again."
                        }
                        self.citation = nil
                    }
                }
                .disabled(requesting || checking || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                          prompt.utf16.count > 4096)
            }
        }
        .font(.caption)
        .task(id: checking) {
            guard checking else { return }
            let reply = try? await client.replyAttribution(sessionId: source.sessionId, turnId: turn)
            guard !Task.isCancelled else { return }
            status = reply?.description(for: text) ?? "Unverified"
            if let reply, reply.canPropose == true || reply.canContinue == true, status != "Unverified",
               ["direct_quotation", "represented_role"].contains(reply.label) {
                citation = reply.citation
            } else {
                citation = nil
            }
            checking = false
        }
    }
}
