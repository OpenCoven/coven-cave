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
}
