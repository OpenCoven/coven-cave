import SwiftUI
import UIKit
import WebKit
import XCTest
@testable import CovenCave

final class MessageBubbleAppearanceTests: XCTestCase {
    @MainActor
    private func bubble(mode: ColorScheme = .dark, palette: ChromePalette = .fallback) -> MessageBubble {
        MessageBubble(message: DisplayMessage(id: "appearance", role: .assistant, familiarId: nil,
            text: "Appearance stays current", createdAt: Date(timeIntervalSince1970: 1)),
            isGroup: false, colorScheme: mode, chrome: palette)
    }

    @MainActor
    func testEquivalentResolvedInputsKeepTheBubbleEqual() {
        XCTAssertEqual(bubble(), bubble())
    }

    @MainActor
    func testLightModeInvalidatesTheDarkBubble() {
        XCTAssertNotEqual(bubble(mode: .dark), bubble(mode: .light))
    }

    @MainActor
    func testPaletteChangesInvalidateTheBubble() {
        var changed = ChromePalette.fallback
        changed.bgRaised = .red
        XCTAssertNotEqual(bubble(), bubble(palette: changed))
    }

    /// A reply sits on the bubble's own colour, so its page must stay clear in
    /// every theme. Only the full-screen reader paints a page colour (#7275).
    @MainActor
    func testRepliesLetTheBubbleColourThroughAndTheReaderKeepsItsPage() async throws {
        let recorder = CavePerformanceRecorder(enabled: true)
        let coordinator = MarkdownWebView.Coordinator(performanceRecorder: recorder)
        defer { coordinator.invalidate() }
        coordinator.webView.frame = CGRect(x: 0, y: 0, width: 360, height: 200)
        let clear = "rgba(0, 0, 0, 0)"

        func background(_ theme: ReaderTheme, reader: Bool, markdown: String) async throws -> String? {
            let settled = recorder.snapshot()["markdown.render.settled"]?.count ?? 0
            coordinator.apply(markdown: markdown, streaming: false, fontScale: 1, theme: theme,
                              accentHex: nil, reader: reader)
            let clock = ContinuousClock()
            let deadline = clock.now.advanced(by: .seconds(30))
            while (recorder.snapshot()["markdown.render.settled"]?.count ?? 0) == settled, clock.now < deadline {
                try await Task.sleep(for: .milliseconds(20))
            }
            XCTAssertGreaterThan(recorder.snapshot()["markdown.render.settled"]?.count ?? 0, settled,
                                 "the reply must finish rendering")
            return try await pageBackground()
        }
        func pageBackground() async throws -> String? {
            try await coordinator.webView.callAsyncJavaScript(
                "return getComputedStyle(document.body).backgroundColor;",
                arguments: [:], in: nil, contentWorld: .page) as? String
        }

        let dark = try await background(.dark, reader: false, markdown: "Dark reply")
        XCTAssertEqual(dark, clear)
        // Switching the phone to light mode restyles the reply without rendering it again.
        coordinator.apply(markdown: "Dark reply", streaming: false, fontScale: 1, theme: .light,
                          accentHex: nil, reader: false)
        let switched = try await pageBackground()
        XCTAssertEqual(switched, clear, "switching to light mode must not add a white box")
        let light = try await background(.light, reader: false, markdown: "Light reply")
        XCTAssertEqual(light, clear, "a light reply must not add a white box")

        let lightPage = try await background(.light, reader: true, markdown: "Light page")
        XCTAssertEqual(lightPage, "rgb(255, 255, 255)")
        let sepiaPage = try await background(.sepia, reader: true, markdown: "Sepia page")
        XCTAssertEqual(sepiaPage, "rgb(244, 236, 216)")
        let backToChat = try await background(.light, reader: false, markdown: "Back in the chat")
        XCTAssertEqual(backToChat, clear)
    }
}
