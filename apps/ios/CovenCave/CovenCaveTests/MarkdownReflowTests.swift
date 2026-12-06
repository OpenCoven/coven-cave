import XCTest
import UIKit
import WebKit
@testable import CovenCave

/// Native auto-height bubbles must follow WebKit reflow without a new render.
final class MarkdownReflowTests: XCTestCase {
    @MainActor
    func testWidthReflowPublishesTheNewNativeHeightWithoutRenderingAgain() async throws {
        let recorder = CavePerformanceRecorder(enabled: true)
        let coordinator = MarkdownWebView.Coordinator(performanceRecorder: recorder)
        let webView = coordinator.webView
        webView.frame = CGRect(x: 0, y: 0, width: 360, height: 200)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let previousKeyWindow = scene.windows.first(where: \.isKeyWindow)
        let host = UIViewController()
        let window = UIWindow(windowScene: scene)
        window.rootViewController = host
        host.view.addSubview(webView)
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        defer {
            coordinator.invalidate()
            window.isHidden = true
            window.rootViewController = nil
            previousKeyWindow?.makeKey()
        }
        var reportedHeight: CGFloat = 0
        let firstRender = expectation(description: "The initial settled render reports its native height")
        var receivedSettledHeight = false
        coordinator.onHeight = { height in
            reportedHeight = height
            if !receivedSettledHeight, recorder.snapshot()["markdown.render.settled"] != nil {
                receivedSettledHeight = true
                firstRender.fulfill()
            }
        }
        coordinator.apply(markdown: Array(repeating: "A wrapping paragraph with enough words to change height when its width changes.", count: 12).joined(separator: "\n\n"),
                          streaming: false, fontScale: 1, theme: .dark, accentHex: nil, reader: false)
        await fulfillment(of: [firstRender], timeout: 30)
        XCTAssertNotNil(recorder.snapshot()["markdown.render.settled"])
        // Drain the render's two-frame report before changing only native width.
        let before = try await webView.callAsyncJavaScript("await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.ceil(document.body.getBoundingClientRect().height);", arguments: [:], in: nil, contentWorld: .page) as? Double
        let initial = try XCTUnwrap(before)
        XCTAssertGreaterThan(initial, 0)
        let renderCount = recorder.snapshot()["markdown.render.settled"]?.count
        webView.frame.size.width = 180
        let after = try await webView.callAsyncJavaScript("await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.ceil(document.body.getBoundingClientRect().height);", arguments: [:], in: nil, contentWorld: .page) as? Double
        let reflowed = try XCTUnwrap(after)
        XCTAssertGreaterThan(reflowed, initial + 100, "the real bundled document actually reflowed")
        if abs(Double(reportedHeight) - reflowed) > 0.5 {
            let reflow = expectation(description: "A width change reaches the native height callback")
            coordinator.onHeight = { height in
                reportedHeight = height
                if abs(Double(height) - reflowed) <= 0.5 {
                    coordinator.onHeight = nil
                    reflow.fulfill()
                }
            }
            await fulfillment(of: [reflow], timeout: 3)
        }
        print("REFLOW initial=\(initial) document=\(reflowed) native=\(reportedHeight)")
        XCTAssertEqual(Double(reportedHeight), reflowed, accuracy: 0.5,
                       "the bubble must receive the new document height after width-only reflow")
        XCTAssertEqual(recorder.snapshot()["markdown.render.settled"]?.count, renderCount,
                       "height recovery does not require re-rendering the same markdown")
    }
}
