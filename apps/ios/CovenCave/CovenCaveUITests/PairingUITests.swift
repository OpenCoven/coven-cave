import XCTest

/// Pairing leads with scanning and explains itself in plain words (#7362).
final class PairingUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launch(_ arguments: [String], size: String = "L") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(size)"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Connect to Cave"].waitForExistence(timeout: 20))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'MagicDNS'")).firstMatch.exists)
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
    func testScanningLeadsAndTheAddressIsOneTapAway() {
        let app = launch(["--ui-preview-scanner-ready"])
        capture("Pairing with a scanner")
        let scan = app.buttons["Scan the code"]
        let other = app.buttons["Paste a link or type an address"]
        XCTAssertTrue(scan.isHittable)
        XCTAssertLessThan(scan.frame.maxY, other.frame.minY + 1)
        for button in [scan, other] { XCTAssertGreaterThanOrEqual(button.frame.height, 44 - 0.01) }
        XCTAssertFalse(app.textFields["Link or computer address"].exists)
        other.tap()
        XCTAssertTrue(app.textFields["Link or computer address"].waitForExistence(timeout: 5))
        XCTAssertTrue(scan.exists, "scanning stays available")
        capture("Pairing with the address open")
    }

    /// The one action must be on screen, not under the words that explain it.
    @MainActor
    func testScanningIsOnScreenAtTheLargestText() {
        let app = launch(["--ui-preview-scanner-ready"], size: "AccessibilityXXXL")
        capture("Pairing with a scanner at the largest text")
        let scan = app.buttons["Scan the code"]
        XCTAssertTrue(scan.isHittable)
        XCTAssertLessThanOrEqual(scan.frame.maxY, app.windows.firstMatch.frame.maxY)
    }

    @MainActor
    func testACameraThatIsOffSaysHowToTurnItOn() {
        let app = launch(["--ui-preview-scanner-camera-off"])
        capture("Pairing with the camera off")
        XCTAssertTrue(app.buttons["Allow the camera in Settings"].isHittable)
        XCTAssertTrue(app.buttons["Paste a link or type an address"].exists)
    }

    @MainActor
    func testADeviceWithoutAScannerOffersTheLinkAtTheLargestText() {
        let app = launch([], size: "AccessibilityXXXL")
        capture("Pairing without a scanner at the largest text")
        let field = app.textFields["Link or computer address"]
        for _ in 0..<8 where !(field.exists && field.isHittable) { app.swipeUp() }
        XCTAssertTrue(field.isHittable)
        capture("The address field at the largest text")
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(field.frame.minX, window.minX)
        XCTAssertLessThanOrEqual(field.frame.maxX, window.maxX)
    }
}
