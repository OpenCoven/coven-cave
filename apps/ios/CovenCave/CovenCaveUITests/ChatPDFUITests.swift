import XCTest

/// Opens PDFs from a prepared chat (#7352).
final class ChatPDFUITests: XCTestCase {
    @MainActor
    func testAPDFOpensFromTheChatAndSaysWhenItCant() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-tool-activity", "--ui-preview-chat-pdf"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-tool-activity"
        app.launch()

        let card = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Project brief.pdf'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20))
        XCTAssertGreaterThanOrEqual(card.frame.height, 44)
        attach("chat")
        card.press(forDuration: 1.2)
        XCTAssertTrue(app.buttons["Copy message"].waitForExistence(timeout: 5), "a card has its message's menu")
        attach("menu")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.12)).tap()
        XCTAssertTrue(app.buttons["Copy message"].waitForNonExistence(timeout: 5))
        card.tap()
        XCTAssertTrue(app.staticTexts["Page 1 of 3"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["Share PDF"].exists)
        attach("open")
        app.swipeUp(velocity: .fast)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label MATCHES 'Page [23] of 3'")).firstMatch
            .waitForExistence(timeout: 5), "the count follows the page")
        app.buttons["Share PDF"].tap()
        XCTAssertTrue(app.otherElements["ActivityListView"].waitForExistence(timeout: 10), "Share opens")
        attach("share")
        app.swipeDown(velocity: .fast)
        if app.otherElements["ActivityListView"].exists { app.buttons["header.closeButton"].tap() }
        app.buttons["Close PDF"].tap()

        for (name, words) in [("Locked.pdf", "This PDF needs a password. Share it to open it in another app."),
                              ("Last month.pdf", "Cave no longer has a copy of this PDF.")] {
            let other = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
            XCTAssertTrue(other.waitForExistence(timeout: 5))
            other.tap()
            XCTAssertTrue(app.staticTexts[words].waitForExistence(timeout: 10), name)
            attach(name)
            app.buttons["Close PDF"].tap()
        }
    }

    @MainActor
    private func attach(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = "chat-pdf-\(name)"
        picture.lifetime = .keepAlways
        add(picture)
    }
}
