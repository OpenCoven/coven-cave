import XCTest

/// The one next step on a failed screen is easy to tap (#7362).
final class ChatStatesUITests: XCTestCase {
    @MainActor
    func testRetryTakesAWholeFingertip() {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-project-context-gate"]
        app.launch()
        let retry = app.buttons["Retry"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 30))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Retry"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        XCTAssertGreaterThanOrEqual(retry.frame.height, 44 - 0.01)
        XCTAssertGreaterThanOrEqual(retry.frame.width, 44 - 0.01)
    }
}
