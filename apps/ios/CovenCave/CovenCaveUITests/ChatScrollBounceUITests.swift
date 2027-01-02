import Vision
import XCTest

/// #6090: the transcript moving away from the latest reply after the reader has
/// reached it. Accessibility frames report off-screen WebView content as
/// hittable, so every check reads what is actually drawn, from a screenshot.
final class ChatScrollBounceUITests: XCTestCase {
    private let bottomMarker = "bottom marker q3k9z"
    private let streamingTail = "tail q3k9z"
    private var tracePath = ""
    private var metricsPath = ""

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        if let trace = try? String(contentsOfFile: tracePath, encoding: .utf8) {
            print("=== SCROLL TRACE \(name) ===\n\(trace)\n=== END SCROLL TRACE ===")
        } else {
            print("=== SCROLL TRACE \(name): unavailable at \(tracePath) ===")
        }
        try? FileManager.default.removeItem(atPath: tracePath)
        try? FileManager.default.removeItem(atPath: metricsPath)
        super.tearDown()
    }

    private func launch(_ argument: String, thread: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.terminate()
        _ = app.wait(for: .notRunning, timeout: 5)
        tracePath = NSTemporaryDirectory() + "cave-scroll-trace-\(UUID().uuidString).log"
        app.launchArguments = [argument, "--performance-instrumentation"]
        if argument == "--ui-preview-large-rich-chat-scroll" {
            app.launchArguments.append("--timeline-performance-rich")
        }
        app.launchEnvironment["CAVE_OPEN_THREAD"] = thread
        app.launchEnvironment["CAVE_SCROLL_TRACE_PATH"] = tracePath
        metricsPath = NSTemporaryDirectory() + "cave-scroll-metrics-\(UUID().uuidString).json"
        app.launchEnvironment["CAVE_SCROLL_METRICS_PATH"] = metricsPath
        addTeardownBlock { @MainActor in
            if app.state == .runningForeground { app.sendToBackground() }
            if app.state != .notRunning { app.terminate() }
            XCTAssertTrue(app.wait(for: .notRunning, timeout: 5), "the launched fixture must stop before collecting its trace")
        }
        app.launch()
        return app
    }

    private func drawnText(in screenshot: XCUIScreenshot = XCUIScreen.main.screenshot()) -> String {
        guard let image = screenshot.image.cgImage else { return "" }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        try? VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? [])
            .compactMap { $0.topCandidates(1).first?.string }
            .joined(separator: "\n")
            .lowercased()
    }

    /// Text recognition mixes up q, g and 9, which differ by a pixel or two.
    /// The marker's last letter tells the newest line from older ones, and it
    /// is still compared exactly.
    private func lookalikesMerged(_ text: String) -> String {
        String(text.map { "g9".contains($0) ? "q" : $0 })
    }

    private func isDrawn(_ needle: String) -> Bool {
        lookalikesMerged(drawnText()).contains(lookalikesMerged(needle))
    }

    private func waitUntilDrawn(_ needle: String, timeout: TimeInterval = 30) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if isDrawn(needle) { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    private func attachScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Finger moves slowly up, the way a reader drags while looking at the text.
    private func slowDragTowardLatest(_ transcript: XCUIElement) {
        let start = transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
        let end = transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }

    /// Reach the needle using `step`, then require it to stay drawn while the
    /// reader does nothing. Losing it after arrival is the reported bounce.
    private func assertReturnsAndStays(_ needle: String, _ transcript: XCUIElement, attempts: Int,
                                       _ what: String, step: () -> Void) {
        var arrived = false
        for attempt in 0..<attempts {
            step()
            if isDrawn(needle) {
                print("=== \(what): arrived after \(attempt + 1) steps ===")
                arrived = true
                break
            }
        }
        attachScreenshot("\(what): arrival")
        XCTAssertTrue(arrived, "\(what): the reader can reach the latest reply")

        var lost = 0
        for sample in 0..<12 {
            Thread.sleep(forTimeInterval: 0.5)
            if !isDrawn(needle) {
                lost += 1
                attachScreenshot("\(what): lost at sample \(sample)")
            }
        }
        attachScreenshot("\(what): settled")
        XCTAssertEqual(lost, 0, "\(what): the latest reply stays on screen once reached")
    }

    private func openRich(_ argument: String, thread: String, needle: String) -> (XCUIApplication, XCUIElement) {
        let app = launch(argument, thread: thread)
        let transcript = app.scrollViews["Chat transcript"].firstMatch
        XCTAssertTrue(transcript.waitForExistence(timeout: 30), "the transcript opens")
        if !waitUntilDrawn(needle) {
            // OCR and rich WebKit layout can both span the polling deadline.
            // Grade the same final frame that someone inspecting a failure sees.
            let frame = XCUIScreen.main.screenshot()
            let text = drawnText(in: frame)
            let attachment = XCTAttachment(screenshot: frame)
            attachment.name = "Open: final transcript frame"
            attachment.lifetime = .keepAlways
            add(attachment)
            XCTAssertTrue(text.contains(needle), "the transcript opens on the latest reply; final rendered text: \(text)")
        }
        return (app, transcript)
    }

    @MainActor
    func testFlickingBackToLatestStaysOnLatest() {
        let (_, transcript) = openRich("--ui-preview-rich-chat-scroll",
                                       thread: "ui-preview-rich-chat-scroll", needle: bottomMarker)
        for _ in 0..<6 { transcript.swipeDown() }
        XCTAssertFalse(isDrawn(bottomMarker), "the reader left the latest reply")
        assertReturnsAndStays(bottomMarker, transcript, attempts: 40, "Flick") {
            transcript.swipeUp()
        }
    }

    @MainActor
    func testSlowDragBackToLatestStaysOnLatest() {
        let (_, transcript) = openRich("--ui-preview-rich-chat-scroll",
                                       thread: "ui-preview-rich-chat-scroll", needle: bottomMarker)
        for _ in 0..<2 { transcript.swipeDown() }
        XCTAssertFalse(isDrawn(bottomMarker), "the reader left the latest reply")
        assertReturnsAndStays(bottomMarker, transcript, attempts: 60, "Slow drag") {
            self.slowDragTowardLatest(transcript)
        }
    }

    @MainActor
    func testHorizontalDragOnLatestRichReplyQuotesIt() {
        let (app, transcript) = openRich("--ui-preview-rich-chat-scroll",
                                         thread: "ui-preview-rich-chat-scroll", needle: bottomMarker)
        // Drag across the reply's own last line: on a wide screen the chat's
        // scroll area continues under the chat list, so a share of it can miss.
        // Find that line by its words and read its place once. Counting
        // paragraphs picks another one while older messages load, and the drag
        // then ends past the top edge, where iOS switches apps.
        let lastLine = transcript.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", bottomMarker)).firstMatch
        let onScreen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND hittable == true"),
                                                 object: lastLine)
        XCTAssertEqual(XCTWaiter.wait(for: [onScreen], timeout: 10), .completed,
                       "the latest reply's last line is on screen")
        let line = lastLine.frame.offsetBy(dx: -app.frame.minX, dy: -app.frame.minY)
        let start = app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: line.minX + 40, dy: line.midY))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 170, dy: 0)))
        let cancelReply = app.buttons["Cancel reply"]
        XCTAssertTrue(cancelReply.waitForExistence(timeout: 5))
        cancelReply.tap()
        XCTAssertFalse(cancelReply.exists)
    }

    @MainActor
    func testSmallDragsAtLatestStayOnLatest() {
        let (_, transcript) = openRich("--ui-preview-rich-chat-scroll",
                                       thread: "ui-preview-rich-chat-scroll", needle: bottomMarker)
        func drag(from fromY: CGFloat, to toY: CGFloat) {
            let start = transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: fromY))
            let end = transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: toY))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        var lost = 0
        for pass in 0..<6 {
            // A nudge away with momentum can legitimately carry the marker off
            // screen with no layout change, so it is never sampled. Only the
            // pull back to the end is: nothing the reader did asks to leave it.
            if !pass.isMultiple(of: 2) { drag(from: 0.5, to: 0.53) }
            drag(from: 0.6, to: 0.5)
            for sample in 0..<3 {
                Thread.sleep(forTimeInterval: 0.5)
                if !isDrawn(bottomMarker) {
                    lost += 1
                    attachScreenshot("Small drag: lost at pass \(pass) sample \(sample)")
                    print("=== Small drag pass \(pass) sample \(sample) rendered text: \(drawnText()) ===")
                }
            }
        }
        attachScreenshot("Small drag: settled")
        XCTAssertEqual(lost, 0, "small drags at the end of the transcript do not move it away")
    }

    @MainActor
    func testFlickingBackToStreamingReplyStaysOnLatest() {
        let (_, transcript) = openRich("--ui-preview-rich-streaming-chat-scroll",
                                       thread: "ui-preview-rich-streaming-chat-scroll", needle: streamingTail)
        for _ in 0..<4 { transcript.swipeDown() }
        attachScreenshot("Streaming flick: after history gestures")
        XCTAssertFalse(isDrawn(streamingTail), "the reader left the latest reply")
        assertReturnsAndStays(streamingTail, transcript, attempts: 40, "Streaming flick") {
            transcript.swipeUp()
        }
    }

    /// Finishing a stream adds the footer and its reader control under the prose.
    /// The last line must remain drawn after that layout change.
    @MainActor
    func testStreamingCompletionKeepsTheReflowedTailVisible() {
        let (app, _) = openRich("--ui-preview-rich-completing-chat-scroll",
                               thread: "ui-preview-rich-completing-chat-scroll", needle: "completion marker n8v2")
        // SwiftUI propagates this row identifier to its accessible children;
        // the first match is the WebView, not a container for the sibling button.
        let reader = app.buttons.matching(identifier: "Message bubble rich-latest")
            .matching(NSPredicate(format: "label == %@", "Open response in reader")).firstMatch
        XCTAssertTrue(reader.waitForExistence(timeout: 30), "the fixture finishes streaming and exposes its real reader action")
        XCTAssertTrue(waitUntilDrawn("completion marker n8v2"), "the reflowed latest line remains drawn after streaming completes")
        attachScreenshot("Streaming completion: reflowed tail")
        var lost = 0
        for sample in 0..<12 {
            Thread.sleep(forTimeInterval: 0.5)
            if !isDrawn("completion marker n8v2") {
                lost += 1
                attachScreenshot("Streaming completion: lost at sample \(sample)")
            }
        }
        XCTAssertEqual(lost, 0, "settling streaming controls does not clip or move away the latest line")
    }

    @MainActor
    func testThousandMessageConversationKeepsRichRenderingBounded() {
        let (app, transcript) = openRich("--ui-preview-large-rich-chat-scroll",
            thread: "ui-preview-large-rich-chat-scroll", needle: bottomMarker)
        let capture = app.buttons["Capture timeline metrics"].firstMatch
        XCTAssertTrue(capture.waitForExistence(timeout: 5))
        var counted = 0
        var pressedAgain = false
        typealias Report = (data: Data, samples: [[String: Any]])

        func report() -> Report? {
            guard let data = try? Data(contentsOf: URL(fileURLWithPath: metricsPath)),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let samples = json["captures"] as? [[String: Any]] else { return nil }
            return (data, samples)
        }

        func newReport(after count: Int, within seconds: TimeInterval) -> Report? {
            let deadline = Date().addingTimeInterval(seconds)
            while Date() < deadline {
                if let latest = report(), latest.samples.count > count { return latest }
                Thread.sleep(forTimeInterval: 0.1)
            }
            return nil
        }

        // One measurement per answered press. An extra one is a press that was
        // given up on and then answered, so the app was slow.
        func assertNoLateAnswer() {
            XCTAssertEqual(report()?.samples.count ?? 0, counted, "a press was answered, but too late")
        }

        func captureAndCheck() {
            assertNoLateAnswer()
            let earlier = counted
            capture.tap()
            // Opening 1,001 messages keeps the app busy laying out rows for a
            // while after the newest one is drawn, and a slow runner can take
            // over 30 s to answer the first press. Later ones get 30 s.
            var captured = newReport(after: earlier, within: earlier == 0 ? 120 : 30)
            if captured == nil, !pressedAgain {
                // On a hosted runner a press has dimmed the button and recorded
                // nothing while the app sat idle; the cause is not known. Allow
                // one second press in the whole test.
                pressedAgain = true
                attachScreenshot("1,001-message conversation: no measurement after the first press")
                capture.tap()
                captured = newReport(after: earlier, within: 30)
            }
            guard let captured, captured.samples.count > earlier else {
                XCTFail("real view-hierarchy and renderer ownership metrics must be captured")
                return
            }
            counted = earlier + 1
            for (index, sample) in captured.samples.enumerated().dropFirst(earlier) {
                check(sample, index: index)
            }
            let attachment = XCTAttachment(data: captured.data, uniformTypeIdentifier: "public.json")
            attachment.name = "1,001-message renderer and app-footprint metrics"
            attachment.lifetime = .keepAlways
            add(attachment)
        }

        func check(_ sample: [String: Any], index: Int) {
            guard let attached = sample["attachedWebViews"] as? Int,
                  let counters = sample["counters"] as? [String: Int],
                  let created = counters["markdown.webview.created"],
                  let invalidated = counters["markdown.webview.invalidated"] else {
                XCTFail("real view-hierarchy and renderer ownership metrics must be captured")
                return
            }
            XCTAssertEqual(sample["index"] as? Int, index)
            XCTAssertEqual(sample["messageCount"] as? Int, 1_001)
            // A generous fixture guard, not a production memory-budget claim:
            // 500 historical rich replies must not create 500 resident WebViews.
            XCTAssertLessThanOrEqual(attached, 16)
            XCTAssertGreaterThan(attached, 0)
            XCTAssertGreaterThan(created, 0)
            XCTAssertGreaterThan(counters["markdown.webview.first-render"] ?? 0, 0)
            XCTAssertGreaterThanOrEqual(created - invalidated, 0)
            XCTAssertLessThanOrEqual(created - invalidated, 16)
        }

        captureAndCheck()
        for _ in 0..<2 {
            for _ in 0..<4 { transcript.swipeDown() }
            captureAndCheck()
            let jump = app.buttons["Scroll to latest"].firstMatch
            XCTAssertTrue(jump.waitForExistence(timeout: 5))
            jump.tap()
            XCTAssertTrue(waitUntilDrawn(bottomMarker))
            captureAndCheck()
        }
        if pressedAgain { _ = newReport(after: counted, within: 30) }
        assertNoLateAnswer()
        attachScreenshot("1,001-message conversation after revisiting history")
    }
}
