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
        // In page order: a row that has scrolled away leaves the hierarchy.
        for name in ["Export all chats", "Theme", "Familiar permissions", "Connectors"] {
            let row = app.buttons[name].firstMatch
            reveal(row, in: app)
            XCTAssertTrue(row.exists, name)
            if name == "Theme" { capture("The theme row at the largest text") }
        }
        for name in ["Terms of Service", "Privacy"] {
            let link = app.descendants(matching: .any)[name].firstMatch
            reveal(link, in: app)
            XCTAssertTrue(link.exists, name)
            XCTAssertGreaterThanOrEqual(link.frame.height, 44 - 0.01, name)
            // The old icons spoke these names but never showed them.
            XCTAssertTrue(app.staticTexts[name].exists || link.frame.width > app.windows.firstMatch.frame.width * 0.6,
                          "\(name) is written out on its own row")
        }
        capture("Settings legal rows at the largest text")
    }

    /// VoiceOver walks what is on screen. A list hosted by UIKit ignores
    /// SwiftUI's accessibilityHidden, so the chats must be moved away.
    @MainActor
    func testNoChatIsLeftBehindSettings() {
        let app = launchSettings()
        let window = app.windows.firstMatch.frame
        let words = ["Chat with Nyx", "Tap to start chatting", "Start a chat"]
        let behind = words.flatMap { word in
            app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", word)).allElementsBoundByIndex
                .filter { $0.frame.intersects(window) }.map(\.label)
        }
        XCTAssertEqual(behind, [], "these can still be reached behind Settings")
    }

    @MainActor
    func testOpeningSettingsFromTheChatListLeavesNoRowBehind() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-design-closeout", "--ui-preview-chats-home"]
        app.launch()
        let window = app.windows.firstMatch.frame
        func rowsInReach() -> [String] {
            app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "Chat row "))
                .allElementsBoundByIndex.filter { $0.frame.intersects(window) }.map(\.identifier)
        }
        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-lyra-chat"].waitForExistence(timeout: 15))
        XCTAssertFalse(rowsInReach().isEmpty, "the list is on screen before Settings opens")
        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Profile and settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
        XCTAssertEqual(rowsInReach(), [], "these can still be reached behind Settings")
    }

    @MainActor
    func testThemeNamesAreReadableInLightMode() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-tab", "settings", "-cave.appearance", "light"]
        app.launch()
        let theme = app.buttons["Theme"].firstMatch
        XCTAssertTrue(theme.waitForExistence(timeout: 20))
        reveal(theme, in: app)
        theme.tap()
        XCTAssertTrue(app.buttons["Vintage Paper"].firstMatch.waitForExistence(timeout: 5))
        // On a short screen the cards open below the edge.
        let window = app.windows.firstMatch.frame
        for _ in 0..<4 where !["Vintage Paper", "Slate"].allSatisfy({ name in
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", name))
                .allElementsBoundByIndex.contains { !$0.frame.isEmpty && window.contains($0.frame) }
        }) { app.swipeUp(velocity: .slow) }
        capture("Theme names in light mode")
        assertReadable(["Vintage Paper", "Slate"], in: app)
    }
}
