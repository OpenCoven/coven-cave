import XCTest

/// Settings opens calm: short groups, a folded theme grid and named links (#7362).
final class SettingsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launchSettings(size: String = "L") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-tab", "settings",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(size)"]
        app.launch()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 20))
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
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<8 where !(element.exists && element.isHittable) { app.swipeUp() }
    }

    @MainActor
    func testThemeGridIsFoldedAndOneTapAway() {
        let app = launchSettings()
        capture("Settings")
        XCTAssertFalse(app.buttons["Vintage Paper"].exists, "the grid is folded at first")
        let theme = app.buttons["Theme"].firstMatch
        reveal(theme, in: app)
        XCTAssertGreaterThanOrEqual(theme.frame.height, 44 - 0.01)
        XCTAssertTrue((theme.value as? String ?? "").hasSuffix("Collapsed"))
        theme.tap()
        XCTAssertTrue(app.buttons["Vintage Paper"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue((theme.value as? String ?? "").hasSuffix("Expanded"))
        capture("Settings with themes open")
    }

    @MainActor
    func testEveryGroupIsReachableAtTheLargestText() {
        let app = launchSettings(size: "AccessibilityXXXL")
        capture("Settings at the largest text")
        for name in ["Export all chats", "Familiar permissions", "Connectors"] {
            let row = app.buttons[name].firstMatch
            reveal(row, in: app)
            XCTAssertTrue(row.exists, name)
        }
        for name in ["Terms of Service", "Privacy"] {
            let link = app.descendants(matching: .any)[name].firstMatch
            reveal(link, in: app)
            XCTAssertTrue(link.exists, name)
            XCTAssertGreaterThanOrEqual(link.frame.height, 44 - 0.01, name)
            XCTAssertGreaterThan(link.frame.width, 150, "\(name) is written out, not only an icon")
        }
        capture("Settings legal rows at the largest text")
    }
}
