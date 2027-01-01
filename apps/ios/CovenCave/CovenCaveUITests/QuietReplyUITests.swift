import XCTest

/// A finished reply ends in one quiet line: the time, its run details and its
/// actions (#7362). Before, those took four rows.
final class QuietReplyUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launchReply(extraArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-tool-activity"] + extraArguments
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-tool-activity"
        app.launch()
        XCTAssertTrue(app.buttons["Copy reply"].waitForExistence(timeout: 20))
        return app
    }

    @MainActor
    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func runDetails(in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Run details")).firstMatch
    }

    @MainActor
    func testFinishedReplyEndsInOneRowOfFullSizeControls() {
        let app = launchReply()
        let copy = app.buttons["Copy reply"]
        let controls = [runDetails(in: app), copy, app.buttons["Regenerate reply"], app.buttons["Open response in reader"]]
        capture("Finished reply with one quiet footer")
        for control in controls {
            XCTAssertTrue(control.exists)
            XCTAssertGreaterThanOrEqual(control.frame.width, 44 - 0.01, control.label)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44 - 0.01, control.label)
            XCTAssertEqual(control.frame.midY, copy.frame.midY, accuracy: 1, "\(control.label) shares the one row")
            XCTAssertTrue(control.isHittable, control.label)
        }
        XCTAssertEqual(controls[0].label, "Run details · runtime not recorded · 3 unverified",
                       "VoiceOver still hears the full summary that is no longer drawn")
    }

    @MainActor
    func testRunDetailsOpenAndCloseFromTheFooter() {
        let app = launchReply()
        let details = runDetails(in: app)
        XCTAssertEqual(details.value as? String, "Collapsed")
        details.tap()
        let rows = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Runtime:")).firstMatch
        XCTAssertTrue(rows.waitForExistence(timeout: 5))
        XCTAssertEqual(details.value as? String, "Expanded")
        capture("Run details open")
        details.tap()
        XCTAssertTrue(rows.waitForNonExistence(timeout: 5))
    }

    @MainActor
    func testFooterStaysInsideTheScreenAtTheLargestText() {
        let app = launchReply(extraArguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let window = app.windows.firstMatch.frame
        for name in ["Copy reply", "Regenerate reply", "Open response in reader"] {
            let control = app.buttons[name]
            XCTAssertTrue(control.exists)
            XCTAssertGreaterThanOrEqual(control.frame.minX, window.minX, name)
            XCTAssertLessThanOrEqual(control.frame.maxX, window.maxX, name)
            XCTAssertGreaterThanOrEqual(control.frame.width, 44 - 0.01, name)
        }
        capture("Finished reply footer at the largest text")
    }

    @MainActor
    func testRefusedChoicesAreWrittenOutWithRoomToRead() {
        for size in ["L", "AccessibilityXXXL"] {
            let app = launchReply(extraArguments: ["--ui-preview-refused-settings",
                                                   "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(size)"])
            let details = runDetails(in: app)
            XCTAssertTrue(details.exists)
            let window = app.windows.firstMatch.frame
            XCTAssertLessThanOrEqual(details.frame.maxX, window.maxX)
            XCTAssertGreaterThan(details.frame.width, 200, "the warning is written out at \(size), not only an icon")
            XCTAssertLessThanOrEqual(details.frame.maxY, app.buttons["Copy reply"].frame.minY + 1,
                                     "the warning has its own line at \(size)")
            capture("Refused settings at \(size)")
            app.terminate()
        }
    }

    /// The part of the chat nothing floats over: under the bar, above the box.
    @MainActor
    private func openArea(of app: XCUIApplication) -> CGRect {
        let window = app.windows.firstMatch.frame
        let transcript = app.scrollViews["Chat transcript"].firstMatch.frame
        let top = app.navigationBars.firstMatch.frame.maxY + 4
        let bottom = app.descendants(matching: .any)["Message"].firstMatch.frame.minY - 12
        return CGRect(x: transcript.minX, y: top, width: transcript.width, height: bottom - top).intersection(window)
    }

    @MainActor
    func testToolLineIsEasyToTapAndRead() {
        continueAfterFailure = true
        for mode in ["light", "dark"] {
            let app = launchReply(extraArguments: ["-cave.appearance", mode])
            let tools = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Agent activity")).firstMatch
            XCTAssertGreaterThanOrEqual(tools.frame.height, 44 - 0.01, "the tool line takes a whole fingertip")
            capture("Reply with its tool line in \(mode)")
            assertReadable(["tool calls", ":"], in: app, inside: openArea(of: app))
            tools.tap()
            XCTAssertTrue(app.staticTexts["Approval and change confirmation unavailable."].firstMatch.waitForExistence(timeout: 5))
            // Opening the steps can lift the first ones under the bar.
            let transcript = app.scrollViews["Chat transcript"].firstMatch
            let first = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "tool-arg-summary")).firstMatch
            for _ in 0..<6 where first.frame.minY < openArea(of: app).minY {
                transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4))
                    .press(forDuration: 0.05, thenDragTo: transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
            }
            capture("Tool steps open in \(mode)")
            assertReadable(["Approval and change", "cannot find module", "tool-arg-summary"], in: app, inside: openArea(of: app))
            let output = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Show output for")).firstMatch
            XCTAssertGreaterThanOrEqual(output.frame.height, 44 - 0.01, "Show output takes a whole fingertip")
            assertReadable(in: app) { [("Show output", [output.frame])] }
            app.terminate()
        }
    }

    @MainActor
    func testNamesInAGroupChatAreReadable() {
        continueAfterFailure = true
        for mode in ["light", "dark"] {
            let app = launchReply(extraArguments: ["--ui-preview-group-reply", "-cave.appearance", mode])
            capture("Group reply in \(mode)")
            // The bar says Nyx too; only the name over the reply counts here.
            let area = openArea(of: app)
            assertReadable(in: app) {
                [("the name over a reply", app.staticTexts.matching(NSPredicate(format: "label == %@", "Nyx"))
                    .allElementsBoundByIndex.map(\.frame).filter { area.contains($0) })]
            }
            app.terminate()
        }
    }
}
