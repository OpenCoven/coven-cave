import XCTest

/// Replies are what people read most, so they follow the phone's text size and
/// use the width of the chat (#7362).
final class ReplyReadabilityUITests: XCTestCase {
    private static let largest = "UICTContentSizeCategoryAccessibilityXXXL"

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    private func launchReply(textSize: String, extraArguments: [String] = []) -> (app: XCUIApplication, reply: XCUIElement) {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-tool-activity",
                               "-UIPreferredContentSizeCategoryName", textSize] + extraArguments
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-tool-activity"
        app.launch()
        let reply = app.webViews.staticTexts
            .matching(NSPredicate(format: "label CONTAINS %@", "the summary was reading")).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 30), "the reply renders through the shared Markdown page")
        return (app, reply)
    }

    @MainActor
    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func testReplyTextGrowsWithThePhonesTextSize() {
        let standard = launchReply(textSize: "UICTContentSizeCategoryL")
        let standardHeight = standard.reply.frame.height
        capture("Reply at the standard text size")
        standard.app.terminate()

        let large = launchReply(textSize: Self.largest)
        // The page is styled after the first layout pass, so wait for it.
        let grown = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            large.reply.frame.height > standardHeight * 3
        }, object: nil)
        capture("Reply at the largest text size")
        XCTAssertEqual(XCTWaiter.wait(for: [grown], timeout: 10), .completed,
                       "standard \(standardHeight), largest \(large.reply.frame.height): the words must grow, not only the controls around them")
    }

    /// Everything beside a reply's own text: the chat's margins, the card's
    /// padding and the reader button.
    @MainActor
    func testReplyUsesTheWidthOfTheChat() throws {
        let (app, reply) = launchReply(textSize: "UICTContentSizeCategoryL")
        let composer = app.descendants(matching: .any).matching(identifier: "Message").firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        // The message box spans the same column as the transcript.
        let unused = composer.frame.maxX - app.webViews.firstMatch.frame.maxX
        capture("Reply uses the width of the chat")
        XCTAssertLessThanOrEqual(unused, 60, "the reply leaves \(unused) points of the column empty")
        XCTAssertTrue(reply.exists)
    }
}
