import XCTest

final class ChatHTMLPreviewUITests: XCTestCase {
    @MainActor
    func testGeneratedHTMLRendersInDedicatedPreview() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-preview-chat-html"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        let preview = app.buttons["Open web preview"]
        XCTAssertTrue(preview.waitForExistence(timeout: 15))
        preview.tap()
        XCTAssertTrue(app.navigationBars["Web preview"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.webViews.staticTexts["Rendered in Chat"].firstMatch.waitForExistence(timeout: 10))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Generated HTML preview"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.buttons["Source"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "<h1>Coven preview</h1>")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["Done"].tap()
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
    }

    @MainActor
    func testOpenPreviewUpdatesWhenStreamingFinishes() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-preview-chat-html", "--ui-preview-chat-html-live"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        let preview = app.buttons["Open web preview"]
        XCTAssertTrue(preview.waitForExistence(timeout: 10))
        preview.tap()
        XCTAssertTrue(app.staticTexts["Updating as the reply arrives"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.webViews.staticTexts["Rendered in Chat"].firstMatch.waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["Updating as the reply arrives"].exists)
    }
}
