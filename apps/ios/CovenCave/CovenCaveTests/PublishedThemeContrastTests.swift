import SwiftUI
import XCTest
@testable import CovenCave

/// The computer's seven built-in themes must stay readable on the phone
/// (#7362). A custom theme gets the same treatment but can use any colours.
final class PublishedThemeContrastTests: XCTestCase {
    private static let keys = ["--accent-presence", "--bg-base", "--bg-raised", "--bg-elevated",
                               "--text-primary", "--text-secondary", "--text-muted"]

    /// The tokens the seven built-in themes publish, in the order of `keys`.
    private static let themes: [(id: String, mode: String, tokens: [String])] = [
        ("coven", "dark", ["#b3a7e6", "#131313", "#1b1b1b", "#232323", "#f1eff4", "#c0bbc7", "#9c97a4"]),
        ("coven", "light", ["#5d4d9f", "#f7f6f8", "#ffffff", "#f0eef2", "#1c1a21", "#56515d", "#65606c"]),
        ("ember", "dark", ["#c0a080", "#2d2621", "#3a322c", "#4a4039", "#ece5d8", "#c5bcac", "#ece5d8b8"]),
        ("ember", "light", ["#a67c52", "#f5f1e6", "#fffcf5", "#ece5d8", "#4a3f35", "#705e4a", "#4a3f35c2"]),
        ("slate", "dark", ["#b8b8c2", "#000000", "#030303", "#090909", "#ebebeb", "#929292", "#ecececb8"]),
        ("slate", "light", ["#525258", "#fafafa", "#f2f2f2", "#e8e8e8", "#0d0d0d", "#484848", "#0d0d0dc2"]),
        ("ghosty", "dark", ["#a6a6a6", "#1a1a1a", "#1a1a1a", "#1e1e1e", "#fafafa", "#a6a6a6", "#f9f9f9b8"]),
        ("ghosty", "light", ["#808080", "#fafafa", "#f5f5f5", "#f2f2f2", "#1a1a1a", "#666666", "#1a1a1ac2"]),
        ("claymorphism", "dark", ["#818cf8", "#1e1b18", "#2c2825", "#3a3633", "#e2e8f0", "#9ca3af", "#eee5e7b8"]),
        ("claymorphism", "light", ["#5457e9", "#e7e5e4", "#f5f5f4", "#d6d3d1", "#1e293b", "#555c6a", "#1e293bc2"]),
        ("claude", "dark", ["#d97757", "#262624", "#262624", "#30302e", "#c3c0b6", "#b7b5a9", "#c8bcc1b8"]),
        ("claude", "light", ["#c96442", "#faf9f5", "#faf9f5", "#e9e6dc", "#3d3929", "#676661", "#3c3929c2"]),
        ("codex", "dark", ["#ececec", "#0d0d0d", "#171717", "#212121", "#ececec", "#b4b4b4", "#ecececb8"]),
        ("codex", "light", ["#0d0d0d", "#ffffff", "#f9f9f9", "#ececec", "#0d0d0d", "#5d5d5d", "#0d0d0dc2"]),
    ]

    private func eachTheme(_ check: (String, ChromePalette) throws -> Void) rethrows {
        for theme in Self.themes {
            let tokens = Dictionary(uniqueKeysWithValues: zip(Self.keys, theme.tokens))
            let snapshot = ThemeSnapshot(themeId: theme.id, mode: theme.mode, tokens: tokens,
                                         updatedAt: "2026-12-31T00:00:00Z")
            try check("\(theme.id) \(theme.mode)", ChromePalette(snapshot: snapshot))
        }
    }

    /// Measured here again, so the test does not trust the code it checks.
    private func ratio(_ ink: Color, on ground: Color) -> CGFloat {
        func parts(_ color: Color) -> [CGFloat] {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            XCTAssertTrue(UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a))
            return [r, g, b, a]
        }
        func luminance(_ c: [CGFloat]) -> CGFloat {
            let l = c.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
        }
        let top = parts(ink), under = parts(ground)
        let drawn = (0..<3).map { top[$0] * top[3] + under[$0] * (1 - top[3]) }
        let pair = [luminance(drawn), luminance(Array(under[0..<3]))].sorted()
        return (pair[1] + 0.05) / (pair[0] + 0.05)
    }

    func testTheSendArrowIsReadableOnEveryAccent() {
        eachTheme { name, palette in
            XCTAssertGreaterThanOrEqual(ratio(palette.accentForeground, on: palette.accent), 4.5, name)
        }
    }

    func testQuietTextIsReadableOnEveryBackground() {
        eachTheme { name, palette in
            let traits = UITraitCollection {
                $0.userInterfaceStyle = palette.colorScheme == .light ? .light : .dark
                $0.userInterfaceLevel = .elevated
            }
            let card = Color(uiColor: UIColor.secondarySystemGroupedBackground.resolvedColor(with: traits))
            for (kind, ink) in [("secondary", palette.textSecondary), ("muted", palette.textMuted)] {
                for (place, ground) in [("base", palette.bgBase), ("raised", palette.bgRaised), ("elevated", palette.bgElevated),
                                        ("a sheet's card", card)] {
                    XCTAssertGreaterThanOrEqual(ratio(ink, on: ground), 4.5, "\(name), \(kind) text on \(place)")
                }
            }
        }
    }

    func testAThemeThatIsAlreadyReadableKeepsItsOwnColours() throws {
        let coven = try XCTUnwrap(Self.themes.first { $0.id == "coven" && $0.mode == "dark" })
        let tokens = Dictionary(uniqueKeysWithValues: zip(Self.keys, coven.tokens))
        let palette = ChromePalette(snapshot: ThemeSnapshot(themeId: "coven", mode: "dark", tokens: tokens,
                                                            updatedAt: "2026-12-31T00:00:00Z"))
        XCTAssertEqual(palette.textSecondary, Color(hex: tokens["--text-secondary"]))
        XCTAssertEqual(palette.textMuted, Color(hex: tokens["--text-muted"]))
    }
}
