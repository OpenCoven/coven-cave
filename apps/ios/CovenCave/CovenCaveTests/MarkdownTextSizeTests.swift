import XCTest
import UIKit
import WebKit
@testable import CovenCave

/// The bundled page draws body text at the size it is given, and the bubble
/// keeps the height that size needs (#7362).
final class MarkdownTextSizeTests: XCTestCase {
    @MainActor
    func testTextSizeChangeRestylesWithoutRenderingAgain() async throws {
        let recorder = CavePerformanceRecorder(enabled: true)
        let coordinator = MarkdownWebView.Coordinator(performanceRecorder: recorder)
        let webView = coordinator.webView
        webView.frame = CGRect(x: 0, y: 0, width: 340, height: 200)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let previousKeyWindow = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.rootViewController!.view.addSubview(webView)
        window.makeKeyAndVisible()
        defer {
            coordinator.invalidate()
            window.isHidden = true
            previousKeyWindow?.makeKey()
        }
        var reported: CGFloat = 0
        coordinator.onHeight = { reported = $0 }
        let markdown = "# Heading\n\nA paragraph with enough words to wrap at every size.\n\n```swift\nlet a = 1\n```"

        func apply(_ size: CGFloat, readerScale: CGFloat = 1) {
            coordinator.apply(markdown: markdown, streaming: false, fontScale: readerScale, theme: .dark,
                              accentHex: nil, reader: false, textSize: size)
        }
        func zoom() async throws -> Double {
            let value = try await webView.callAsyncJavaScript(
                "return parseFloat(document.body.style.zoom || '1')", arguments: [:], in: nil, contentWorld: .page)
            return try XCTUnwrap(value as? Double)
        }
        func measured() async throws -> [Double] {
            let value = try await webView.callAsyncJavaScript("""
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const px = s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize);
                return [px('p'), px('h1'), px('pre code'), Math.ceil(document.body.getBoundingClientRect().height),
                        document.documentElement.scrollWidth];
                """, arguments: [:], in: nil, contentWorld: .page)
            return try XCTUnwrap(value as? [Double])
        }
        func waitFor(_ condition: () -> Bool) async {
            let clock = ContinuousClock()
            let deadline = clock.now.advanced(by: .seconds(30))
            while !condition(), clock.now < deadline { try? await Task.sleep(for: .milliseconds(20)) }
        }

        apply(17)
        await waitFor { recorder.snapshot()["markdown.render.settled"] != nil }
        let standard = try await measured()
        XCTAssertEqual(standard[0], 17, accuracy: 0.1)
        XCTAssertEqual(standard[1], 17 * 1.45, accuracy: 0.1)

        apply(53)
        let large = try await measured()
        await waitFor { abs(Double(reported) - large[3]) <= 0.5 }
        XCTAssertEqual(large[0], 53, accuracy: 0.1, "body text is the size the phone asked for")
        XCTAssertLessThan(large[1], 53 * 1.2, "headings stay near body size so a line still holds words")
        XCTAssertGreaterThan(large[1], large[0])
        XCTAssertLessThan(large[2], 53 * 0.7, "code stays readable in a phone-width block")
        XCTAssertEqual(large[4], 340, accuracy: 1, "larger text never pushes the page wider than its bubble")
        XCTAssertGreaterThan(large[3], standard[3] * 2)
        XCTAssertEqual(Double(reported), large[3], accuracy: 0.5, "the bubble receives the new height")
        XCTAssertEqual(recorder.snapshot()["markdown.render.settled"]?.count, 1,
                       "a text size change is a restyle, not another render")

        apply(53, readerScale: 1.8)
        let capped = try await zoom()
        XCTAssertEqual(capped, 64.0 / 53.0, accuracy: 0.01, "the reader's own size control stops where a line holds a word")
        apply(17, readerScale: 1.8)
        let full = try await zoom()
        XCTAssertEqual(full, 1.8, accuracy: 0.01, "and is untouched at ordinary sizes")
    }
}
