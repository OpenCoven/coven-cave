import XCTest

final class NewChatUITests: XCTestCase {
    private func launchContextualNewChat(extraArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "--ui-preview-empty-chat",
            "--ui-open-contextual-new-chat",
        ] + extraArguments
        app.launch()
        XCTAssertTrue(app.navigationBars["New chat"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["Choose familiars"].exists)
        XCTAssertFalse(app.staticTexts["1 selected"].exists)
        return app
    }

    @MainActor
    func testContextualNewChatRequiresLocalProjectSelection() {
        let app = launchContextualNewChat()

        let picker = app.buttons["New chat project"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Start chat"].isEnabled)
        picker.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Coven Cave")).firstMatch.tap()
        XCTAssertTrue(app.buttons["Start chat"].isEnabled)
    }

    @MainActor
    func testContextualNewChatBlocksCommitWhenAccessIsRevoked() {
        let app = launchContextualNewChat(
            extraArguments: ["--ui-preview-new-chat-access-revoked"]
        )

        let picker = app.buttons["New chat project"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        picker.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Coven Cave")).firstMatch.tap()
        app.buttons["Start chat"].tap()
        XCTAssertTrue(app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS %@", "Project access was revoked")
        ).firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.navigationBars["New chat"].exists)
    }

    @MainActor
    func testUsualPathIsOneTapAndComesFirst() {
        let app = launchContextualNewChat()
        let again = app.buttons["Start a chat with Nyx in Coven Cave"].firstMatch
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        XCTAssertGreaterThanOrEqual(again.frame.height, 44)
        XCTAssertLessThan(again.frame.minY, app.buttons["New chat project"].frame.minY)
        let importRow = app.buttons["Import from Markdown…"].firstMatch
        if importRow.exists { XCTAssertGreaterThan(importRow.frame.minY, app.buttons["New chat project"].frame.minY) }
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "New chat, usual path first"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        again.tap()
        XCTAssertTrue(app.navigationBars["New chat"].waitForNonExistence(timeout: 10))
        // The chat behind the sheet is dated Jul 26; the new one carries today's date.
        let opened = app.navigationBars.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND NOT identifier CONTAINS %@", "Chat with Nyx on", "Jul 26")).firstMatch
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "the new chat opens")
    }

    @MainActor
    func testUsualPathStillChecksAccessBeforeStarting() {
        let app = launchContextualNewChat(extraArguments: ["--ui-preview-new-chat-access-revoked-later"])
        let again = app.buttons["Start a chat with Nyx in Coven Cave"].firstMatch
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        again.tap()
        XCTAssertTrue(app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS %@", "Project access was revoked")
        ).firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.navigationBars["New chat"].exists, "nothing starts without access")
    }

    @MainActor
    func testNewChatCanConfigureAccessWithoutAmbientProject() {
        let app = launchContextualNewChat(extraArguments: ["--ui-preview-new-chat-unassigned"])
        XCTAssertTrue(app.buttons["New chat project"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Start chat"].isEnabled)
        XCTAssertTrue(app.buttons["Refresh access"].exists)
    }

    @MainActor
    func testEmptyChatUsesCanonicalCopyAndPersistentComposerLabel() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        XCTAssertTrue(app.staticTexts["Start a chat"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["Start a new session"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["Message"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Session controls"].exists,
                      "execution controls retain their precise session terminology")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Native chat copy"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    @MainActor
    func testTheChosenFamiliarIsShownNotDimmed() {
        continueAfterFailure = true
        for mode in ["light", "dark"] {
            let app = launchContextualNewChat(extraArguments: ["-cave.appearance", mode])
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "New chat with its familiar chosen in \(mode)"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            // The row is read out as one, so measure where the role is drawn: the
            // lower half, between the picture and the tick.
            assertReadable(in: app) {
                let rows = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Code familiar"))
                    .allElementsBoundByIndex.map(\.frame).filter { !$0.isEmpty }
                guard let row = rows.max(by: { $0.width < $1.width }), row.width > 200 else { return [("the role", [])] }
                return [("the role", [CGRect(x: row.minX + 56, y: row.midY + 2, width: row.width - 110, height: row.height / 2 - 2)])]
            }
            app.terminate()
        }
    }
}
