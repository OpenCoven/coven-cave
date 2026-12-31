import XCTest

/// The chat list shows what needs you without being opened or scrolled (#7362).
final class ChatListReadabilityUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launchList(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-design-closeout", "--ui-preview-chats-home"] + extra
        app.launch()
        XCTAssertTrue(app.buttons["Status filter menu"].firstMatch.waitForExistence(timeout: 20))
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
    func testEveryFilterFitsWithoutScrolling() {
        let app = launchList(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL"])
        let row = app.scrollViews["Chat filters"].firstMatch.frame
        for name in ["Status", "Project", "Familiar", "Archive"] {
            let filter = app.buttons["\(name) filter menu"].firstMatch.frame
            XCTAssertGreaterThanOrEqual(filter.minX, row.minX, "\(name) starts inside the row")
            XCTAssertLessThanOrEqual(filter.maxX, row.maxX, "\(name) is not cut off")
            XCTAssertGreaterThanOrEqual(filter.height, 44 - 0.01, "\(name) stays easy to tap")
            XCTAssertGreaterThanOrEqual(filter.width, 44, "\(name) stays easy to tap")
        }
        capture("Every filter fits")
    }

    @MainActor
    func testHeaderCountsTheChatsThatNeedYou() {
        let app = launchList(["--ui-preview-list-statuses"])
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", "conversations · 1 needs you"))
            .firstMatch.waitForExistence(timeout: 5))
        capture("The header counts chats that need you")
        app.terminate()
        let calm = launchList()
        XCTAssertFalse(calm.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "you")).firstMatch.exists,
                       "nothing is said when no chat needs you")
    }

    @MainActor
    func testRowsReadAsWordsAtTheLargestText() {
        let app = launchList(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "Chat row ")).firstMatch.waitForExistence(timeout: 5))
        let row = app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].firstMatch
        for _ in 0..<6 where !row.exists { app.swipeUp() }
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("Closeout The iOS design closeout is ready"), row.label)
        XCTAssertFalse(row.label.contains("**") || row.label.contains("##"), row.label)
        capture("Chat rows at the largest text")
    }
}
