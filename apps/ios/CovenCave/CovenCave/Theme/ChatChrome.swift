import SwiftUI

// MARK: - Chat chrome — shared tokens + small reusable controls
//
// The restyled chat experience is built from a handful of repeated shapes:
// circular glass icon buttons, capsule pill selectors, floating action menus,
// and icon+label rows. They live here (next to Theme/Glass) so every screen
// draws them identically instead of hand-rolling paddings per call site.
//
// Identity rules (arcane-terminal): near-black canvas comes from the published
// theme's bgBase; surfaces are the existing glass levels; the accent (violet /
// cyan depending on theme) appears ONLY on selected or active states via
// `accentGlow(active:)` — never as ambient decoration.

enum ChatChrome {
    static let touchTarget: CGFloat = 44
    static let composerControl: CGFloat = 36
    /// Standard circular control diameter (composer attach, header actions).
    static let control: CGFloat = 34
    /// Compact circular control (nav-bar trailing actions).
    static let controlCompact: CGFloat = 30
    /// Corner radius for floating menus / suggestion rows.
    static let menuRadius: CGFloat = 20
    /// Circular icon "well" inside menu rows.
    static let iconWell: CGFloat = 34
}

/// Shared editorial title treatment for primary iOS destinations. Large mode
/// belongs to the custom Chats header; compact mode fits a native toolbar.
struct EditorialSurfaceTitle: View {
    @Environment(\.chrome) private var chrome

    let title: String
    var detail: String?
    var large = false

    var body: some View {
        // Centred, not baseline-aligned: on the baseline the detail capsule
        // hangs below the serif title's visual middle.
        HStack(alignment: .center, spacing: large ? 8 : 6) {
            Text(title)
                .font(.system(size: large ? 32 : 20, weight: .semibold, design: .serif))
                .foregroundStyle(chrome.textPrimary)
                .lineLimit(1)
            if let detail {
                Text(detail)
                    .font((large ? Font.caption : Font.caption2).weight(.semibold))
                    .foregroundStyle(chrome.textSecondary)
                    .padding(.horizontal, large ? 8 : 6)
                    .padding(.vertical, large ? 3 : 2)
                    .background(chrome.bgElevated, in: Capsule())
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - GlassPressStyle

/// The app's standard pressed state: a quick springy dip plus a slight dim, so
/// every glass control answers the finger the way native Apple controls do
/// (`.plain` gives no feedback at all on custom-backgrounded buttons). Under
/// Reduce Motion the scale is dropped and only the dim remains.
struct GlassPressStyle: ButtonStyle {
    var scale: CGFloat = 0.96
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(reduceMotion ? 1 : (configuration.isPressed ? scale : 1))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.75),
                       value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == GlassPressStyle {
    /// Springy scale-on-press for glass chrome controls.
    static var glassPress: GlassPressStyle { GlassPressStyle() }
}

// MARK: - CircularIconButton

/// A round glass icon button — the app's standard tap target for icon-only
/// actions. Always carries an accessibility label; the accent halo appears
/// only while `active` (selected/recording/etc.), keeping accent usage sparse.
struct CircularIconButton: View {
    let systemImage: String
    var size: CGFloat = ChatChrome.control
    var active: Bool = false
    var label: String
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: size * 0.44, weight: .semibold))
                .foregroundStyle(active ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.secondary))
                .scaledControlFrame(size)
                .glass(.control, in: Circle())
                .accentGlow(active: active)
        }
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .buttonStyle(.glassPress)
        .accessibilityLabel(label)
    }
}

// MARK: - PillSelector

/// A capsule chip that names a current choice and opens a picker: optional
/// leading view (avatar/icon), label, optional chevron. Used for the chat
/// header's agent pill and anywhere a compact "current value" control fits.
struct PillSelector<Leading: View>: View {
    var label: String
    var sublabel: String? = nil
    var chevron: Bool = true
    var active: Bool = false
    var fillsWidth: Bool = false
    var accessibilityHint: String? = nil
    var action: () -> Void
    @ViewBuilder var leading: Leading

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                leading
                VStack(alignment: .leading, spacing: 0) {
                    Text(label)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    if let sublabel {
                        Text(sublabel)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                if fillsWidth {
                    Spacer(minLength: 8)
                }
                if chevron {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 5)
            .frame(maxWidth: fillsWidth ? .infinity : nil, alignment: .leading)
            .glass(.control, in: Capsule())
            .accentGlow(active: active)
        }
        .buttonStyle(.glassPress)
        .accessibilityLabel(label)
        .accessibilityHint(accessibilityHint ?? "")
    }
}

// MARK: - FloatingActionMenu

/// One entry in the composer's floating "+" menu.
struct FloatingAction: Identifiable {
    let id: String
    let systemImage: String
    let label: String
    let action: () -> Void
}

/// The rounded menu that floats above the composer when "+" is tapped:
/// icon-well + label rows on an elevated glass panel. The presenting view owns
/// the outside-tap scrim; rows dismiss on selection.
struct FloatingActionMenu: View {
    let actions: [FloatingAction]
    var onDismiss: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(actions) { item in
                Button {
                    onDismiss()
                    item.action()
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: item.systemImage)
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(.primary)
                            .frame(width: ChatChrome.iconWell, height: ChatChrome.iconWell)
                            .glassFill(.raised, in: Circle())
                        Text(item.label)
                            .font(.body)
                            .foregroundStyle(.primary)
                        Spacer(minLength: 12)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .contentShape(Rectangle())
                }
                .buttonStyle(GlassPressStyle(scale: 0.98))
                .accessibilityLabel(item.label)
            }
        }
        .padding(6)
        .frame(maxWidth: 260, alignment: .leading)
        .glass(.elevated, in: RoundedRectangle(cornerRadius: ChatChrome.menuRadius, style: .continuous))
        .accessibilityAddTraits(.isModal)
    }
}

// MARK: - EmptyChatSuggestionRow

/// A spacious icon + short-label row for the empty chat state; tapping fills
/// the composer so the user can tweak before sending.
struct EmptyChatSuggestionRow: View {
    @Environment(\.chrome) private var chrome
    let systemImage: String
    let label: String
    /// Optional muted second line (design's suggestion-card hint).
    var hint: String? = nil
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: systemImage)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(chrome.accent)
                    .frame(width: 34, height: 34)
                    .background(
                        chrome.accent.opacity(0.14),
                        in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                    )
                VStack(alignment: .leading, spacing: 1) {
                    Text(label)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hint {
                        Text(hint)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 8)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .frame(minHeight: 64)
            .background(
                chrome.bgRaised,
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(chrome.border, lineWidth: 1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(GlassPressStyle(scale: 0.98))
        .accessibilityLabel(hint == nil ? label : "\(label). \(hint!)")
        .accessibilityHint("Fills the message field")
    }
}
