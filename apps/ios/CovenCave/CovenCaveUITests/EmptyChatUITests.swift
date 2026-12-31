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
        XCTAssertTrue(access.label.hasPrefix("Nyx works on your computer"))
        capture("Empty chat")
        access.tap()
        XCTAssertTrue(app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS[c] %@", "permission"))
            .firstMatch.waitForExistence(timeout: 10))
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
            for symbol in button.images.allElementsBoundByIndex where symbol.exists {
                XCTAssertGreaterThanOrEqual(symbol.frame.minX, window.minX, "\(id) is not cut off by the window edge")
                XCTAssertLessThanOrEqual(symbol.frame.width, 44, "\(id) stays inside its button")
            }
        }
        capture("Side rail at the largest text")
    }
}
