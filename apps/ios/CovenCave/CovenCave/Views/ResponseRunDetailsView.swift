import SwiftUI

/// The one quiet line under a finished reply (#7362): when it was sent, a
/// button that opens the run details, and the reply's own actions.
///
/// The details match the web's `<details>` (#6026, #6045): the runtime, model,
/// control and activity rows. Closed, the button shows words only when a choice
/// was not used; VoiceOver always hears the full summary.
///
/// The rows come from `ChatRunDetails.build`, the same rules as the web's
/// `src/lib/chat-run-details.ts`, so both platforms read the same trail.
struct ResponseRunDetailsView<Actions: View, Check: View>: View {
    let message: DisplayMessage
    let sentAt: String
    @ViewBuilder var actions: () -> Actions
    /// Shown with the open details: the reply's source check, when it has one.
    @ViewBuilder var check: () -> Check

    @Environment(AppModel.self) private var app
    @Environment(\.chrome) private var chrome
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @ScaledMetric(relativeTo: .caption) private var iconSize: CGFloat = 15

    /// Keyed next to the activity trail in `AppModel` rather than held here:
    /// a transcript rebuild re-creates this view, and view-local `@State`
    /// would close the disclosure the reader had just opened (cave-m5tao).
    private var expansionKey: String { "\(message.id):run-metadata" }
    private var expanded: Bool { app.expandedActivityMessages.contains(expansionKey) }

    private var details: ChatRunDetails {
        ChatRunDetails.build(
            identity: message.runtimeIdentity?.validated(),
            requested: message.requestedModel,
            desired: message.desiredModel,
            forwarded: message.forwardedModel,
            confirmed: message.confirmedModel,
            state: message.modelApplicationState,
            source: message.modelSource,
            reason: message.modelApplicationReason,
            requestedControls: message.requestedControls,
            rejectedControlFamilies: message.rejectedControlFamilies,
            promptGuidanceControls: message.promptGuidanceControls,
            forwardedControls: message.forwardedControls,
            appliedControls: message.appliedControls
        )
    }

    var body: some View {
        let details = self.details
        VStack(alignment: .leading, spacing: 4) {
            if details.attention != nil {
                // The warning has the width to itself, so it is never squeezed
                // between the time and the actions.
                summaryButton(details).padding(.leading, 6)
                HStack(spacing: 0) {
                    time
                    Spacer(minLength: 0)
                    actions()
                }
            } else if dynamicTypeSize.isAccessibilitySize {
                // Larger words get their own line; the controls keep theirs.
                time.padding(.top, 6)
                HStack(spacing: 0) {
                    summaryButton(details)
                    actions()
                }
            } else {
                HStack(spacing: 0) {
                    time
                    summaryButton(details)
                    Spacer(minLength: 0)
                    actions()
                }
            }
            if expanded {
                VStack(alignment: .leading, spacing: 0) {
                    rows(details)
                    check().padding(.leading, 14)
                }
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private var time: some View {
        Text(sentAt)
            .font(.caption)
            .foregroundStyle(chrome.textSecondary)
            .padding(.leading, 14)
    }

    private func summaryButton(_ details: ChatRunDetails) -> some View {
        Button {
            withAnimation(reduceMotion ? nil : .snappy(duration: 0.22)) {
                if expanded {
                    app.expandedActivityMessages.remove(expansionKey)
                } else {
                    app.expandedActivityMessages.insert(expansionKey)
                }
            }
            Haptics.tap()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: expanded ? "info.circle.fill" : "info.circle")
                    .font(.system(size: min(iconSize, 24)))
                    // Otherwise the symbol's name becomes the button's identifier.
                    .accessibilityHidden(true)
                if let attention = details.attention {
                    Text(attention)
                        .font(.caption.weight(.medium))
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .foregroundStyle(chrome.textSecondary)
            .padding(.horizontal, 8)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(details.summary)
        // Voice Control answers to the words on screen as well.
        .accessibilityInputLabels(details.attention.map { [$0, "Run details"] } ?? ["Run details"])
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
        .accessibilityHint(expanded ? "Hides the run details." : "Shows the run details.")
    }

    /// One combined accessibility element, as the stacked rows were before
    /// (#6042), so a screen reader hears the whole trail as one status.
    private func rows(_ details: ChatRunDetails) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(details.lines.enumerated()), id: \.offset) { _, line in
                Text(line.text)
                    .font(.caption)
                    .foregroundStyle(chrome.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
        .accessibilityElement(children: .combine)
    }
}

/// An icon-only action under a reply: a small drawing inside a full-size target.
struct ReplyActionButton: View {
    let systemImage: String
    let label: String
    var tint: Color? = nil
    var identifier: String? = nil
    let action: () -> Void
    @Environment(\.chrome) private var chrome
    /// Grows with the words beside it, and stops while it still fits its target.
    @ScaledMetric(relativeTo: .caption) private var iconSize: CGFloat = 15

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: min(iconSize, 24), weight: .medium))
                .foregroundStyle(tint ?? chrome.textSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier ?? label)
    }
}
