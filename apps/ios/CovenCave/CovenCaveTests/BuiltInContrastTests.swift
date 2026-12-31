import SwiftUI
import XCTest
@testable import CovenCave

/// Small text must stay readable before the computer sends a theme (#7362).
final class BuiltInContrastTests: XCTestCase {
    private func luminance(_ color: Color, _ traits: UITraitCollection) -> CGFloat {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(color).resolvedColor(with: traits)
            .getRed(&r, green: &g, blue: &b, alpha: &a)
        XCTAssertEqual(a, 1, accuracy: 0.001, "a see-through colour has no fixed contrast")
        let linear = [r, g, b].map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }

    func testQuietTextKeepsItsContrastOnEveryBuiltInBackground() {
        let palette = ChromePalette.fallback
        for style in [UIUserInterfaceStyle.light, .dark] {
            // Sheets use the elevated level, where dark backgrounds are lighter.
            for level in [UIUserInterfaceLevel.base, .elevated] {
                let traits = UITraitCollection {
                    $0.userInterfaceStyle = style
                    $0.userInterfaceLevel = level
                }
                for (name, text) in [("secondary", palette.textSecondary), ("muted", palette.textMuted)] {
                    for background in [palette.bgBase, palette.bgRaised, palette.bgElevated] {
                        let pair = [luminance(text, traits), luminance(background, traits)].sorted()
                        let ratio = (pair[1] + 0.05) / (pair[0] + 0.05)
                        XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(name) text, style \(style.rawValue), level \(level.rawValue)")
                    }
                }
            }
        }
    }
}
