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
    func testEveryFilterFitsAPhoneAndThreeFitTheIPadSidebar() {
        let app = launchList(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL"])
        let row = app.scrollViews["Chat filters"].firstMatch.frame
        // The iPad's list is a narrow column beside the chat; there the last,
        // least used filter is one swipe away.
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        for name in ["Status", "Project", "Familiar"] + (pad ? [] : ["Archive"]) {
            let filter = app.buttons["\(name) filter menu"].firstMatch.frame
            XCTAssertGreaterThanOrEqual(filter.minX, row.minX, "\(name) starts inside the row")
            XCTAssertLessThanOrEqual(filter.maxX, row.maxX, "\(name) is not cut off")
            XCTAssertGreaterThanOrEqual(filter.height, 44 - 0.01, "\(name) stays easy to tap")
            XCTAssertGreaterThanOrEqual(filter.width, 44, "\(name) stays easy to tap")
        }
        capture("Every filter fits")
        if pad {
            app.scrollViews["Chat filters"].firstMatch.swipeLeft()
            let archive = app.buttons["Archive filter menu"].firstMatch.frame
            XCTAssertLessThanOrEqual(archive.maxX, row.maxX + 1, "a swipe shows all of Archive")
        }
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
        // Drag on the list itself: on iPad the middle of the screen is the chat.
        let list = app.scrollViews["Chat filters"].firstMatch.frame
        let window = app.windows.firstMatch
        func point(_ y: CGFloat) -> XCUICoordinate {
            window.coordinate(withNormalizedOffset: .zero)
                .withOffset(CGVector(dx: list.midX - window.frame.minX, dy: window.frame.height * y))
        }
        for _ in 0..<8 where !row.exists { point(0.75).press(forDuration: 0.05, thenDragTo: point(0.35)) }
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("Closeout The iOS design closeout is ready"), row.label)
        XCTAssertFalse(row.label.contains("**") || row.label.contains("##"), row.label)
        capture("Chat rows at the largest text")
    }

    @MainActor
    func testStatusWordsAreReadable() {
        continueAfterFailure = true
        for mode in ["light", "dark"] {
            let app = launchList(["--ui-preview-list-statuses", "-cave.appearance", mode])
            capture("Status words in \(mode)")
            assertReadable(["Running", "Failed"], in: app)
            app.terminate()
        }
    }
}
