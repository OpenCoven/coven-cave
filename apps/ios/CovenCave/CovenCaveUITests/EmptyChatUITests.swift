import XCTest

/// A new chat offers something to tap at every text size, and the side rail's
/// symbols stay inside the rail (#7362).
final class EmptyChatUITests: XCTestCase {
    private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    @MainActor
    private func launchEmptyChat(size: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "-cave.chat.draft.ui-preview-empty-chat", "",
                               "-UIPreferredContentSizeCategoryName", size]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()
        XCTAssertTrue(app.staticTexts["Start a chat"].waitForExistence(timeout: 20))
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
    func testFirstSuggestionShowsWithoutScrollingAtTheLargestText() {
        let app = launchEmptyChat(size: Self.largest)
        let first = app.buttons["Help me explore an idea. Think it through together"].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 5))
        capture("Empty chat at the largest text")
        let access = app.buttons["Chat access"].firstMatch
        if access.exists { XCTAssertLessThanOrEqual(first.frame.maxY, access.frame.minY + 1, "choices come first") }
        // The box above the keyboard starts at the message field, on any branch.
        let message = app.descendants(matching: .any)["Message"].firstMatch
        XCTAssertLessThan(first.frame.minY + 44, message.frame.minY, "the first choice is on screen to tap")
        first.tap()
        XCTAssertEqual(message.value as? String, "Help me explore an idea")
    }

    @MainActor
    func testAccessLineIsItsOwnFullSizeButtonAndOpensPermissions() {
        let app = launchEmptyChat(size: "UICTContentSizeCategoryL")
        let access = app.buttons["Chat access"].firstMatch
        XCTAssertTrue(access.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(access.frame.height, 44 - 0.01)
        XCTAssertTrue(access.label.hasPrefix("Nyx works through your computer"))
        capture("Empty chat")
        access.tap()
        XCTAssertTrue(app.navigationBars["Project access"].waitForExistence(timeout: 10))
    }

    /// True when the symbol's drawing touches its button's top or bottom edge.
    @MainActor
    private func drawsOutside(_ button: XCUIElement, id: String) -> Bool {
        guard let image = button.screenshot().image.cgImage,
              let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else {
            XCTFail("no picture of \(id)")
            return true
        }
        let step = image.bitsPerPixel / 8
        func pixel(_ x: Int, _ y: Int) -> [Int] {
            (0..<3).map { Int(bytes[y * image.bytesPerRow + x * step + $0]) }
        }
        // The middle third avoids the selected button's rounded corners.
        for y in [1, image.height - 2] {
            let row = (image.width / 3..<image.width * 2 / 3).map { pixel($0, y) }
            for channel in 0..<3 {
                let values = row.map { $0[channel] }
                if values.max()! - values.min()! > 40 { return true }
            }
        }
        return false
    }

    @MainActor
    func testRailSymbolsStayInsideTheRailAtTheLargestText() throws {
        let app = launchEmptyChat(size: Self.largest)
        let settings = app.buttons["Navigation rail settings"].firstMatch
        if !settings.waitForExistence(timeout: 3) { XCUIDevice.shared.orientation = .landscapeLeft }
        try XCTSkipUnless(settings.waitForExistence(timeout: 5), "This window has no side rail")
        let window = app.windows.firstMatch.frame
        for id in ["menu", "chats", "search", "new chat", "settings"] {
            let button = app.buttons["Navigation rail \(id)"].firstMatch
            XCTAssertGreaterThanOrEqual(button.frame.width, 44 - 0.01, id)
            // One column, wherever the camera area makes the rail start.
            XCTAssertLessThanOrEqual(button.frame.width, 80, "\(id) stays in the rail")
            XCTAssertEqual(button.frame.midX, settings.frame.midX, accuracy: 1, "\(id) stays in the rail")
            XCTAssertGreaterThanOrEqual(button.frame.minX, window.minX, id)
            // The drawing, not the target, is what used to spill: compare the
            // pixels just outside the button with the rail's own background.
            XCTAssertFalse(drawsOutside(button, id: id), "\(id) is drawn inside its button")
        }
        capture("Side rail at the largest text")
    }
}
