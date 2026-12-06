import XCTest

/// The chat header's Back control (#5695). On iOS 26 the header draws its own
/// Back button so it shares one glass capsule with Open navigation; tapping it
/// and the edge-swipe gesture must both still return to the previous screen.
final class ChatHeaderBackNavigationUITests: XCTestCase {
    private let threadTitle = "Chat with Nyx on Jul 26"

    @MainActor
    private func launchIntoConversation(extraArguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat"] + extraArguments
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()
        XCTAssertTrue(app.navigationBars[threadTitle].waitForExistence(timeout: 10),
                      "the fixture conversation opens")
        let bounds = app.windows.firstMatch.frame.size
        let geometry = XCTAttachment(string: "Window in points: \(bounds.width) × \(bounds.height)")
        geometry.name = "Chat navigation window"
        geometry.lifetime = .keepAlways
        add(geometry)
        return app
    }

    /// Whether the chat list sits beside the conversation rather than under
    /// it in a stack. That follows the window's width, not the device: iPad
    /// and an open iPhone Duo show both; a closed Duo or any other iPhone in
    /// portrait shows one. An idiom check gets the open Duo wrong.
    @MainActor
    private func listIsBesideConversation(_ app: XCUIApplication) -> Bool {
        app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].waitForExistence(timeout: 2)
    }

    @MainActor
    func testBackButtonReturnsToChatList() throws {
        let app = launchIntoConversation(extraArguments: ["--ui-test-800pt-split"])
        try XCTSkipIf(listIsBesideConversation(app),
                      "a wide window shows the list beside the conversation; there is no Back")

        // App-wide, like Open navigation: on iPhone Duo (iOS 27.1 SDK) the bar's
        // buttons lay out in a column under the status bar, outside the bar.
        let back = app.buttons["Back"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 5), "the header keeps a labelled Back control")
        XCTAssertTrue(app.buttons["Open navigation"].exists, "Open navigation stays beside Back")
        back.tap()

        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].waitForExistence(timeout: 10),
                      "Back returns to the chat list")
    }

    @MainActor
    func testSplitDetailRootHasNoBack() throws {
        let app = launchIntoConversation()
        try XCTSkipUnless(listIsBesideConversation(app),
                          "only a wide window's split view shows the conversation as a detail root")

        // Queried app-wide: on iPhone Duo (iOS 27.1 SDK) the bar's buttons lay
        // out in a column under the status bar, outside the bar's own element.
        XCTAssertTrue(app.buttons["Open navigation"].waitForExistence(timeout: 5),
                      "the detail root keeps Open navigation")
        XCTAssertFalse(app.buttons["Back"].exists,
                       "a detail root beside the list has nothing to go back to")
    }

    @MainActor
    func testEdgeSwipeReturnsToChatList() throws {
        let app = launchIntoConversation(extraArguments: ["--ui-test-800pt-split"])
        try XCTSkipIf(listIsBesideConversation(app),
                      "a wide window shows the list beside the conversation; there is no Back")

        assertSwipePopsToList(app)
    }

    /// A portrait mini is regular in UIKit and narrower than the test split.
    /// Rotation widens the very same scene enough to show two real columns.
    @MainActor
    func testStackedRegularSwipeAndSelectionAcrossRotation() throws {
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = launchIntoConversation(extraArguments: ["--ui-test-800pt-split", "--ui-preview-second-thread"])
        let width = app.windows.firstMatch.frame.width
        try XCTSkipUnless((700..<800).contains(width), "requires a portrait iPad mini, measured width \(width)")
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 5))
        assertSwipePopsToList(app)

        let row = app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"]
        // Keep the older conversation selected. Re-selecting the most recent
        // thread after a layout change would show the other fixture instead.
        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-second-chat"].exists)
        row.tap()
        XCTAssertTrue(app.navigationBars[threadTitle].waitForExistence(timeout: 5))
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(row.waitForExistence(timeout: 8), "the sidebar returns in the expanded split")
        XCTAssertTrue(app.navigationBars[threadTitle].exists, "the selected conversation remains in detail")
        XCTAssertFalse(app.buttons["Back"].exists, "the selected detail is at its root")

        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 8))
        XCTAssertTrue(app.navigationBars[threadTitle].exists)
        assertSwipePopsToList(app)
    }

    @MainActor
    private func assertSwipePopsToList(_ app: XCUIApplication) {
        let window = app.windows.firstMatch
        let edge = window.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
        let middle = window.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5))
        edge.press(forDuration: 0.05, thenDragTo: middle)

        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].waitForExistence(timeout: 10),
                      "one edge swipe returns to the chat list")
        XCTAssertFalse(app.navigationBars[threadTitle].exists)
        XCTAssertFalse(app.buttons["Back"].exists, "the chat list is the root")
    }
}
