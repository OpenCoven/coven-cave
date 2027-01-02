import XCTest

final class ChatScrollingUITests: XCTestCase {
    private let latestRichReply = "Latest rich reply bottom marker p7h8u"
    private let topMarker = "Top scroll marker p7h8u"
    private let latestBubble = "Message bubble scroll-latest-rich"
    private var tracePath = ""

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        let app = XCUIApplication()
        app.terminate()
        _ = app.wait(for: .notRunning, timeout: 5)
        if let trace = try? String(contentsOfFile: tracePath, encoding: .utf8) { print("INITIAL SCROLL TRACE\n\(trace)\nEND INITIAL TRACE") }
        super.tearDown()
    }

    private func launch(_ arguments: [String], openThread: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.terminate()
        _ = app.wait(for: .notRunning, timeout: 5)
        app.launchArguments = arguments
        app.launchEnvironment["CAVE_OPEN_THREAD"] = openThread
        tracePath = NSTemporaryDirectory() + "cave-initial-trace-\(UUID().uuidString).log"
        app.launchEnvironment["CAVE_SCROLL_TRACE_PATH"] = tracePath
        app.launch()
        return app
    }

    private func waitForLatest(_ app: XCUIApplication, timeout: TimeInterval = 15) -> XCUIElement {
        let bubble = app.descendants(matching: .any)[latestBubble].firstMatch
        XCTAssertTrue(bubble.waitForExistence(timeout: timeout), "latest rich reply bubble exists")
        let initiallyHittable = bubble.isHittable
        if !initiallyHittable {
            print("INITIAL BUBBLE FALSE frame=\(bubble.frame) all=\(app.descendants(matching: .any)[latestBubble].debugDescription)")
            print("INITIAL FULL HIERARCHY\n\(app.debugDescription)")
            let capture = XCTAttachment(screenshot: app.screenshot()); capture.name = "Initial bubble failed hittability"; capture.lifetime = .keepAlways; add(capture)
        }
        XCTAssertTrue(initiallyHittable, "latest rich reply bubble is on screen")
        let link = app.links["Scroll fixture link"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: timeout), "the real WebView exposes its rendered link")
        let visible = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hittable == true"), object: link
        )
        let result = XCTWaiter.wait(for: [visible], timeout: timeout)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Latest reply landing"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        if result != .completed {
            let hierarchy = XCTAttachment(string: app.debugDescription)
            hierarchy.name = "Latest reply hierarchy"
            hierarchy.lifetime = .keepAlways
            add(hierarchy)
        }
        XCTAssertEqual(result, .completed, "the bottom of the rendered reply is visible and accessible")
        let latest = app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS %@", latestRichReply)
        ).firstMatch
        XCTAssertTrue(latest.waitForExistence(timeout: timeout), "actual latest reply text exists")
        XCTAssertTrue(latest.isHittable, "latest reply text is visible, not just an empty bubble")
        let jumpDismissed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: app.buttons["Scroll to latest"].firstMatch
        )
        XCTAssertEqual(XCTWaiter.wait(for: [jumpDismissed], timeout: 5), .completed,
                       "the latest control disappears once the actual last row is visible")
        return bubble
    }

    // An XCTWaiter timeout can interrupt a remote accessibility query. Finish
    // each synchronous sample and take a final one at or after the deadline.
    private func staysVisible(
        for duration: TimeInterval,
        now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
        sample: () -> Bool
    ) -> Bool {
        let deadline = now() + duration
        while now() < deadline {
            guard sample() else { return false }
        }
        return sample()
    }

    func testScrollObservationFinishesSlowReadsAndRejectsAnyDisplacement() {
        // The second read starts before the deadline and finishes after it.
        for failure in [nil, 1, 2, 3] as [Int?] {
            var reads = 0
            let stable = staysVisible(for: 3, now: { Double(reads * 2) }) {
                reads += 1
                return reads != failure
            }
            XCTAssertEqual(stable, failure == nil)
            XCTAssertEqual(reads, failure ?? 3)
        }
    }

    @MainActor
    func testLatestReplyRemainsStableAfterJump() {
        let app = launch(["--ui-preview-long-chat-scroll-jump"],
                         openThread: "ui-preview-long-chat-scroll-jump")
        _ = waitForLatest(app)
        let transcript = app.scrollViews["Chat transcript"].firstMatch
        for _ in 0..<4 { transcript.swipeDown() }
        let jump = app.buttons["Scroll to latest"].firstMatch
        XCTAssertTrue(jump.waitForExistence(timeout: 5))
        jump.tap()
        _ = waitForLatest(app)
        let link = app.links["Scroll fixture link"].firstMatch
        let initialY = link.frame.midY
        let stable = staysVisible(for: 8) {
            link.isHittable && abs(link.frame.midY - initialY) <= 24
        }
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Latest reply stability"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        XCTAssertTrue(stable,
                      "a completed reply remains readable without repeated viewport corrections")
    }

    @MainActor
    func testLongUnreadThreadOpensAtLatestReply() {
        let app = launch(
            ["--ui-preview-long-chat-scroll"],
            openThread: "ui-preview-long-chat-scroll"
        )

        XCTAssertTrue(app.navigationBars["Long Scroll Chat"].waitForExistence(timeout: 15))
        _ = waitForLatest(app)

        let top = app.descendants(matching: .any)[topMarker].firstMatch
        XCTAssertFalse(top.isHittable, "opening a long unread thread must not land at the top or unread divider")
    }

    @MainActor
    func testDelayedHistoryLoadsAtLatestReply() {
        let app = launch(
            ["--ui-preview-delayed-long-chat-scroll"],
            openThread: "ui-preview-delayed-long-chat-scroll"
        )

        XCTAssertTrue(app.navigationBars["Delayed Scroll Chat"].waitForExistence(timeout: 30))
        _ = waitForLatest(app, timeout: 12)
        XCTAssertFalse(app.staticTexts["Start a chat"].exists, "loaded history replaces the empty-state overlay")
    }

    @MainActor
    func testScrollToLatestFromOlderContentShowsNewestReply() {
        let app = launch(
            ["--ui-preview-long-chat-scroll-jump"],
            openThread: "ui-preview-long-chat-scroll-jump"
        )

        XCTAssertTrue(app.navigationBars["Long Scroll Jump Chat"].waitForExistence(timeout: 15))
        _ = waitForLatest(app)

        let scrollView = app.scrollViews["Chat transcript"].firstMatch
        XCTAssertTrue(scrollView.waitForExistence(timeout: 5))
        for _ in 0..<2 {
            let top = app.staticTexts[topMarker].firstMatch
            // SwiftUI's LazyVStack can re-estimate unmeasured history heights
            // mid-deceleration and move the offset by itself (reproduced on
            // main's ChatView too); slow CI simulators hit that more often.
            // The budget absorbs those transients; the settled check below is
            // what proves the app never re-anchors a reader of older content.
            for _ in 0..<30 {
                scrollView.swipeDown()
                if top.exists && top.isHittable { break }
            }
            XCTAssertTrue(top.isHittable, "the reader can reach older messages")
            XCTAssertTrue(staysVisible(for: 3) { top.isHittable },
                          "a settled reader of older messages is not pulled back to latest")

            let jump = app.buttons["Scroll to latest"].firstMatch
            XCTAssertTrue(jump.waitForExistence(timeout: 5), "jump control appears after an intentional scroll up")
            jump.tap()

            _ = waitForLatest(app, timeout: 8)
        }
    }
}
