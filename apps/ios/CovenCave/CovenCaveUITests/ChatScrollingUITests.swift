import XCTest

// A waiter timeout can interrupt a remote WebKit accessibility query.
// Finish the current read even when it crosses the observation deadline.
enum ScrollObservation {
    case eventually
    case throughout

    @MainActor
    func check(
        for duration: Duration,
        now: () -> ContinuousClock.Instant = { .now },
        waitUntil: (ContinuousClock.Instant) async throws -> Void = { try await ContinuousClock().sleep(until: $0) },
        sample: () -> Bool
    ) async throws -> Bool {
        let deadline = now() + duration
        while now() < deadline {
            // Match the predicate's one-second cadence without queuing extra
            // snapshots when the previous accessibility read was slow.
            let next = min(now() + .seconds(1), deadline)
            let matches = sample()
            switch self {
            case .eventually where matches: return true
            case .throughout where !matches: return false
            default: break
            }
            if now() < next { try await waitUntil(next) }
        }
        // Stability needs a final sample. Never start a new search after expiry.
        return self == .throughout && sample()
    }
}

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

    @MainActor
    func testScrollObservationFinishesSlowReadsAndRejectsAnyDisplacement() async throws {
        let start = ContinuousClock.now
        var time = start
        var samples: [Duration] = []
        let visible = try await ScrollObservation.throughout.check(for: .seconds(3), now: { time }, waitUntil: { time = $0 }) {
            samples.append(start.duration(to: time))
            time += .milliseconds(100)
            return true
        }
        XCTAssertTrue(visible)
        XCTAssertEqual(samples, [.zero, .seconds(1), .seconds(2), .seconds(3)])

        // The second read starts before the deadline and finishes after it.
        for failure in [nil, 1, 2, 3] as [Int?] {
            var reads = 0
            let stable = try await ScrollObservation.throughout.check(
                for: .seconds(3),
                now: { start + .seconds(reads * 2) },
                waitUntil: { _ in XCTFail("slow reads need no delay") }
            ) {
                reads += 1
                return reads != failure
            }
            XCTAssertEqual(stable, failure == nil)
            XCTAssertEqual(reads, failure ?? 3)
        }
    }

    @MainActor
    func testScrollTargetSearchFinishesAnInFlightReadWithoutStartingAnother() async throws {
        for hittable in [true, false] {
            var time = ContinuousClock.now
            var reads = 0
            let found = try await ScrollObservation.eventually.check(
                for: .seconds(10), now: { time }, waitUntil: { time = $0 }
            ) {
                reads += 1
                time += .seconds(11)
                return hittable
            }
            XCTAssertEqual(found, hittable)
            XCTAssertEqual(reads, 1)
        }
    }

    @MainActor
    func testLatestReplyRemainsStableAfterJump() async throws {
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
        let stable = try await ScrollObservation.throughout.check(for: .seconds(8)) {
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
    func testScrollToLatestFromOlderContentShowsNewestReply() async throws {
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
            let stayed = try await ScrollObservation.throughout.check(for: .seconds(3)) { top.isHittable }
            XCTAssertTrue(stayed, "a settled reader of older messages is not pulled back to latest")

            let jump = app.buttons["Scroll to latest"].firstMatch
            XCTAssertTrue(jump.waitForExistence(timeout: 5), "jump control appears after an intentional scroll up")
            jump.tap()

            _ = waitForLatest(app, timeout: 8)
        }
    }
}
