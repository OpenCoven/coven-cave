import SwiftUI
import UIKit

// MARK: - App-chrome palette

/// The desktop's active appearance, resolved from the colour tokens it publishes
/// at `GET /api/theme`. Every colour defaults to the value the app shipped with,
/// so a missing or partial payload (the desktop hasn't published a theme yet, or
/// only sent some tokens) never produces an unreadable screen — and `.fallback`
/// is exactly the pre-theme look, so nothing changes until a theme arrives.
struct ChromePalette: Equatable {
    var bgBase: Color = Color(uiColor: .systemBackground)
    var bgRaised: Color = Color(uiColor: .secondarySystemBackground)
    var bgElevated: Color = Color(uiColor: .tertiarySystemBackground)
    var bgPanel: Color = Color(uiColor: .secondarySystemBackground)
    var bgSubtle: Color = Color(uiColor: .tertiarySystemBackground)
    var bgSunken: Color = Color(uiColor: .systemGroupedBackground)
    var borderHairline: Color {
        get { border }
        set { border = newValue }
    }
    var borderStrong: Color = Color(uiColor: .opaqueSeparator)
    var success: Color = Color(uiColor: .systemGreen)
    var successSoft: Color = Color(uiColor: .systemGreen).opacity(0.12)
    var warning: Color = Color(uiColor: .systemOrange)
    var warningSoft: Color = Color(uiColor: .systemOrange).opacity(0.12)
    var danger: Color = Color(uiColor: .systemRed)
    var dangerSoft: Color = Color(uiColor: .systemRed).opacity(0.12)
    var info: Color = Color(uiColor: .systemBlue)
    var textPrimary: Color = .primary
    /// The system's secondary and tertiary labels are about 3.5 and 2 to 1 on
    /// white, too faint for small text. These keep 4.5 to 1 on every built-in
    /// background, in light and dark (#7362).
    var textSecondary: Color = .readableSecondary
    var textMuted: Color = .readableMuted
    var border: Color = Color(uiColor: .separator)
    /// `accent` mirrors the asset-catalog accent, so `.tint(accent)` is a no-op
    /// until the desktop publishes `--accent-presence`.
    var accent: Color = .accentColor
    /// The raw `--accent-presence` hex, kept alongside `accent` so it can be
    /// handed to the markdown WebView (which colours inline code / links off a
    /// CSS `--accent`). `nil` until the desktop publishes a theme, so the chat
    /// bubble keeps its built-in lavender accent when disconnected.
    var accentHex: String? = nil
    /// Drives `preferredColorScheme` so the whole app flips light/dark with the
    /// desktop. Defaults to dark — the app's original fixed scheme.
    var colorScheme: ColorScheme = .dark

    /// The built-in look used before (and as a backstop after) a theme loads.
    static let fallback = ChromePalette()
}

private extension Color {
    // Shared, because two colours built from a closure never compare equal, and
    // an unchanged palette must stay equal or every chat view redraws.
    static let readableSecondary = readable(light: 0x5C5C63, dark: 0xA6A6AD, darkSheet: 0xB0B0B7)
    static let readableMuted = readable(light: 0x6B6B70, dark: 0x96969C, darkSheet: 0xA6A6AD)

    /// In dark mode a sheet's backgrounds are lighter, so its quiet text is too.
    static func readable(light: UInt32, dark: UInt32, darkSheet: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .light ? light : traits.userInterfaceLevel == .elevated ? darkSheet : dark
            return UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
                           blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

extension ChromePalette {
    /// Build a palette from a published theme, keeping the fallback colour for
    /// any token the desktop didn't send.
    init(snapshot: ThemeSnapshot) {
        self.init()
        let t = snapshot.tokens
        if let c = Color(hex: t["--bg-base"]) { bgBase = c }
        if let c = Color(hex: t["--bg-raised"]) { bgRaised = c }
        if let c = Color(hex: t["--bg-elevated"]) { bgElevated = c }
        if let c = Color(hex: t["--text-primary"]) { textPrimary = c }
        // Some published themes are a little under 4.5 to 1 for small text.
        // Sheets keep the phone's own card colour, so that counts as well.
        let grounds = ["--bg-base", "--bg-raised", "--bg-elevated"].compactMap { Color(hex: t[$0]) }
            + [Self.sheetCard(light: snapshot.mode.lowercased() == "light")]
        if let c = Color(hex: t["--text-secondary"]) { textSecondary = c.readable(on: grounds, toward: textPrimary) }
        if let c = Color(hex: t["--text-muted"]) { textMuted = c.readable(on: grounds, toward: textPrimary) }
        if let c = Color(hex: t["--border-hairline"]) { border = c }
        if let c = Color(hex: t["--accent-presence"]) { accent = c; accentHex = t["--accent-presence"] }
        if let c = Color(hex: t["--bg-panel"]) { bgPanel = c }
        if let c = Color(hex: t["--bg-subtle"]) { bgSubtle = c }
        if let c = Color(hex: t["--bg-sunken"]) { bgSunken = c }
        if let c = Color(hex: t["--border-strong"]) { borderStrong = c }
        if let c = Color(hex: t["--color-success"]) { success = c }
        if let c = Color(hex: t["--color-success-soft"]) { successSoft = c }
        if let c = Color(hex: t["--color-warning"]) { warning = c }
        if let c = Color(hex: t["--color-warning-soft"]) { warningSoft = c }
        if let c = Color(hex: t["--color-danger"]) { danger = c }
        if let c = Color(hex: t["--color-danger-soft"]) { dangerSoft = c }
        if let c = Color(hex: t["--color-info"]) { info = c }
        colorScheme = snapshot.mode.lowercased() == "light" ? .light : .dark
    }

    /// What the system draws behind a row in a grouped list on a sheet.
    static func sheetCard(light: Bool) -> Color {
        let traits = UITraitCollection {
            $0.userInterfaceStyle = light ? .light : .dark
            $0.userInterfaceLevel = .elevated
        }
        return Color(uiColor: UIColor.secondarySystemGroupedBackground.resolvedColor(with: traits))
    }

    /// Readable text/icon colour on an accent-filled surface: near-black or
    /// white, whichever has the higher contrast on this accent. The iOS mirror
    /// of the desktop's `--accent-presence-foreground` token. Falls back to
    /// white when the accent can't be resolved.
    var accentForeground: Color {
        let nearBlack = Color(white: 0.08)
        guard let onBlack = nearBlack.contrast(on: accent), let onWhite = Color.white.contrast(on: accent) else {
            return .white
        }
        return onBlack > onWhite ? nearBlack : .white
    }

    /// A soft vertical wash of the accent for filled "presence" surfaces (the
    /// user's chat bubble): slightly brighter at the top, the pure accent at
    /// the bottom — the same treatment the system Messages bubble uses instead
    /// of a flat fill.
    var accentGradient: LinearGradient {
        LinearGradient(colors: [accent.toned(lighter: 0.10), accent],
                       startPoint: .top, endPoint: .bottom)
    }
}

extension Color {
    private var channels: (r: Double, g: Double, b: Double, a: Double)? {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
        return (Double(r), Double(g), Double(b), Double(a))
    }

    /// WCAG contrast of this colour drawn on an opaque background, from 1 to
    /// 21. A see-through colour is blended with the background first.
    func contrast(on background: Color) -> Double? {
        guard let ink = channels, let ground = background.channels else { return nil }
        func luminance(_ r: Double, _ g: Double, _ b: Double) -> Double {
            func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
        func drawn(_ top: Double, _ under: Double) -> Double { top * ink.a + under * (1 - ink.a) }
        let text = luminance(drawn(ink.r, ground.r), drawn(ink.g, ground.g), drawn(ink.b, ground.b))
        let behind = luminance(ground.r, ground.g, ground.b)
        return (max(text, behind) + 0.05) / (min(text, behind) + 0.05)
    }

    /// This colour, moved toward `strong` in tenths until it reaches 4.5 to 1
    /// on every background. Unchanged when it already does.
    func readable(on backgrounds: [Color], toward strong: Color) -> Color {
        guard let from = channels, let to = strong.channels else { return self }
        for step in 0...10 {
            let t = Double(step) / 10
            func mix(_ a: Double, _ b: Double) -> Double { a + (b - a) * t }
            let candidate = step == 0 ? self : Color(.sRGB, red: mix(from.r, to.r), green: mix(from.g, to.g),
                                                     blue: mix(from.b, to.b), opacity: mix(from.a, to.a))
            if backgrounds.allSatisfy({ (candidate.contrast(on: $0) ?? 21) >= 4.5 }) { return candidate }
        }
        return strong
    }

    /// Blend a colour toward white by `lighter` (0–1). Returns self unchanged
    /// when the colour can't be resolved to RGBA (e.g. some dynamic colours),
    /// so callers degrade to the flat original rather than misrendering.
    func toned(lighter amount: Double) -> Color {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a) else { return self }
        let t = CGFloat(max(0, min(1, amount)))
        return Color(.sRGB,
                     red: Double(r + (1 - r) * t),
                     green: Double(g + (1 - g) * t),
                     blue: Double(b + (1 - b) * t),
                     opacity: Double(a))
    }
}

/// Reach the desktop palette from any view (`@Environment(\.chrome)`); defaults
/// to the built-in look so previews and disconnected screens still render.
private struct ChromePaletteKey: EnvironmentKey {
    static let defaultValue: ChromePalette = .fallback
}

extension EnvironmentValues {
    var chrome: ChromePalette {
        get { self[ChromePaletteKey.self] }
        set { self[ChromePaletteKey.self] = newValue }
    }
}

private struct ThemedListBackground: ViewModifier {
    @Environment(\.chrome) private var chrome
    func body(content: Content) -> some View {
        content
            // Hide the List's opaque system fill and paint the desktop theme's
            // base colour instead; clear row backgrounds so that fill shows
            // through each cell rather than the default system cell colour.
            .scrollContentBackground(.hidden)
            .background(chrome.bgBase)
    }
}

private struct ThemedSheetBackground: ViewModifier {
    @Environment(\.chrome) private var chrome
    func body(content: Content) -> some View {
        // Theme the sheet's own presentation surface so the area around the
        // List (nav bar, search field, insets) matches the desktop background
        // rather than the system sheet material.
        content.presentationBackground(chrome.bgBase)
    }
}

extension View {
    /// Reveal the desktop theme's `bgBase` behind a `List` instead of the opaque
    /// system background. Apply after `.listStyle(…)`. Works for both `.plain`
    /// and `.insetGrouped` — the inset cards keep their adaptive system surface
    /// (which reads as themed cards floating on the `bgBase` floor and preserves
    /// row contrast), only the floor behind/around them becomes `bgBase`.
    func themedListBackground() -> some View { modifier(ThemedListBackground()) }

    /// Theme a modal sheet's presentation background to the desktop `bgBase`.
    /// Apply to the sheet's root (e.g. its `NavigationStack`); pair with
    /// `.themedListBackground()` on the list inside.
    func themedSheetBackground() -> some View { modifier(ThemedSheetBackground()) }
}

/// A familiar's live presence, mirroring the desktop `statusMeta()` mapping so
/// the iOS dots match the colours the daemon publishes.
enum Presence {
    /// Dot colour for a daemon status string, or nil when there's nothing
    /// meaningful to show (no status reported).
    static func color(for status: String?) -> Color? {
        switch status?.lowercased() {
        case "active", "online": return Color(hex: "#4ade80")   // green
        case "idle": return Color(hex: "#60a5fa")               // blue
        case "busy", "running": return Color(hex: "#fbbf24")    // amber
        case "offline": return Color(hex: "#8a8a8e")            // gray
        case .some(let s) where !s.isEmpty: return Color(hex: "#8a8a8e")
        default: return nil
        }
    }

    /// Whether the status reads as "actively doing something" (drives a subtle
    /// pulse), matching the desktop's `pulse` flag.
    static func isActive(_ status: String?) -> Bool {
        switch status?.lowercased() {
        case "active", "online", "busy", "running": return true
        default: return false
        }
    }
}

extension Color {
    /// Parse a `#RRGGBB` / `#RRGGBBAA` hex string. Returns nil if unparseable.
    init?(hex: String?) {
        guard var hex else { return nil }
        hex = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if hex.hasPrefix("#") { hex.removeFirst() }
        guard hex.count == 6 || hex.count == 8,
              let value = UInt64(hex, radix: 16) else { return nil }
        let r, g, b, a: Double
        if hex.count == 6 {
            r = Double((value & 0xFF0000) >> 16) / 255
            g = Double((value & 0x00FF00) >> 8) / 255
            b = Double(value & 0x0000FF) / 255
            a = 1
        } else {
            r = Double((value & 0xFF000000) >> 24) / 255
            g = Double((value & 0x00FF0000) >> 16) / 255
            b = Double((value & 0x0000FF00) >> 8) / 255
            a = Double(value & 0x000000FF) / 255
        }
        self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
    }
}

enum Theme {
    /// Stable per-familiar colour: honour the configured colour, else derive one.
    static func color(for familiar: Familiar?) -> Color {
        if let c = Color(hex: familiar?.color) { return c }
        return palette(for: familiar?.id ?? "")
    }

    static func color(forId id: String, in familiars: [Familiar]) -> Color {
        color(for: familiars.first { $0.id == id })
    }

    private static let swatches: [Color] = [
        .init(hex: "#6366F1")!, .init(hex: "#EC4899")!, .init(hex: "#10B981")!,
        .init(hex: "#F59E0B")!, .init(hex: "#3B82F6")!, .init(hex: "#8B5CF6")!,
        .init(hex: "#EF4444")!, .init(hex: "#14B8A6")!,
    ]

    static func palette(for key: String) -> Color {
        guard !key.isEmpty else { return swatches[0] }
        let hash = key.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0xFFFFFF }
        return swatches[hash % swatches.count]
    }

    static func initials(_ name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let letters = parts.compactMap { $0.first }.map(String.init)
        return letters.isEmpty ? "?" : letters.joined().uppercased()
    }

    // MARK: - Tasks

    static func color(for status: CardStatus) -> Color {
        switch status {
        case .running: return Color(hex: "#3B82F6")!   // blue
        case .review: return Color(hex: "#8B5CF6")!    // violet
        case .blocked: return Color(hex: "#EF4444")!   // red
        case .inbox: return Color(hex: "#14B8A6")!     // teal
        case .backlog: return Color(hex: "#94A3B8")!   // slate
        case .done: return Color(hex: "#10B981")!      // green
        }
    }

    static func color(for priority: CardPriority) -> Color {
        switch priority {
        case .urgent: return Color(hex: "#EF4444")!
        case .high: return Color(hex: "#F59E0B")!
        case .medium: return Color(hex: "#3B82F6")!
        case .low: return Color(hex: "#94A3B8")!
        }
    }
}
