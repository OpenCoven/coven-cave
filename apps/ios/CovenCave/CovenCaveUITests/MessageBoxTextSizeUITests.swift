import XCTest

/// The message box keeps its hint, its model name and matching controls at every
/// text size, and never makes the chat wider than the screen (#7362).
final class MessageBoxTextSizeUITests: XCTestCase {
    private static let sizes = ["L", "XXXL", "AccessibilityM", "AccessibilityXXXL"]

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launchChat(size: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "-cave.chat.draft.ui-preview-empty-chat", "",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(size)"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()
        XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 20))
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
    func testControlsMatchAndStayInsideTheScreen() {
        for size in Self.sizes {
            let app = launchChat(size: size)
            capture("Message box at \(size)")
            let window = app.windows.firstMatch.frame
            let attach = app.buttons["Attach or run a tool"].frame
            let dictate = app.buttons["Dictate"].frame
            let send = app.buttons["Send"].frame
            for (name, frame) in [("attach", attach), ("dictate", dictate), ("send", send)] {
                XCTAssertGreaterThanOrEqual(frame.width, 44, "\(name) at \(size)")
                XCTAssertGreaterThanOrEqual(frame.height, 44, "\(name) at \(size)")
                XCTAssertEqual(frame.height, attach.height, accuracy: 1, "\(name) matches the others at \(size)")
                XCTAssertEqual(frame.midY, attach.midY, accuracy: 1, "\(name) shares the row at \(size)")
            }
            // The composer's margin is what shows the chat was not pushed wider.
            XCTAssertGreaterThanOrEqual(attach.minX, window.minX + 20, "nothing pushes the chat off the side at \(size)")
            XCTAssertLessThanOrEqual(send.maxX, window.maxX - 20, "Send stays inside the margin at \(size)")
            app.terminate()
        }
    }

    @MainActor
    func testModelNameKeepsRoomToBeReadAtTheLargestText() {
        let app = launchChat(size: "AccessibilityXXXL")
        let model = app.buttons["Composer session controls"]
        XCTAssertTrue(model.isHittable)
        XCTAssertLessThanOrEqual(model.frame.maxY, app.buttons["Send"].frame.minY + 1,
                                 "the model has its own line above the controls")
        XCTAssertGreaterThanOrEqual(model.frame.width, 160, "the name is drawn, not only the symbols beside it")
        capture("Model name at the largest text")
    }

    @MainActor
    func testHintNamesTheFamiliarAndFilesOpenByTouch() {
        let app = launchChat(size: "L")
        let message = app.descendants(matching: .any).matching(identifier: "Message").firstMatch
        XCTAssertEqual(message.placeholderValue, "Message Nyx…")
        capture("Message box hint")
        app.buttons["Attach or run a tool"].tap()
        let file = app.buttons["Project file"].firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 5))
        capture("Attach menu")
        file.tap()
        XCTAssertEqual(message.value as? String, "@", "the mark is typed, so its menu opens")
    }

    @MainActor
    func testDayLabelAndDrawerHeadingAreReadableInLightMode() {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-tool-activity", "-cave.appearance", "light"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-tool-activity"
        app.launch()
        XCTAssertTrue(app.staticTexts["Today"].firstMatch.waitForExistence(timeout: 20))
        capture("Day label in light mode")
        assertReadable(["Today"], in: app)
        app.terminate()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-open-drawer", "-cave.appearance", "light"]
        app.launchEnvironment = [:]
        app.launch()
        let heading = app.buttons["Recent chats"].firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20))
        capture("Menu in light mode")
        XCTAssertGreaterThanOrEqual(heading.frame.height, 44 - 0.01)
        assertReadable(["Recent chats"], in: app)
    }
}
