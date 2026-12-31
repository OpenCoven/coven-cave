import SwiftUI
import XCTest
@testable import CovenCave

/// The shared loading, empty and failed views, and their motion (#7362).
@MainActor
final class ChatStatesTests: XCTestCase {
    func testReduceMotionRemovesMovement() {
        XCTAssertNil(ChatMotion.quick(reduceMotion: true))
        XCTAssertNotNil(ChatMotion.quick(reduceMotion: false))
    }

    func testAFailureAlwaysOffersRetry() {
        var retried = 0
        let failed = ChatStateView.failed("Couldn’t load chats", detail: "The computer didn’t answer.") { retried += 1 }
        XCTAssertEqual(failed.actionTitle, "Retry")
        failed.action?()
        XCTAssertEqual(retried, 1)
    }

    func testEveryStateFitsAPhoneAtTheLargestText() {
        let states: [ChatStateView] = [
            .loading("Loading permissions…"),
            .empty("No chats yet", symbol: "bubble.left.and.bubble.right",
                   detail: "Choose a familiar to start one. Your chats will stay here.", actionTitle: "New chat") {},
            .failed("Couldn’t load connectors", detail: "The computer didn’t answer.") {},
        ]
        for state in states {
            let host = UIHostingController(rootView: state.environment(\.dynamicTypeSize, .accessibility5))
            // The room left under the bar on an iPhone 17. A state that needed more
            // would push its button off screen, and these screens do not scroll.
            let size = host.sizeThatFits(in: CGSize(width: 402, height: CGFloat.greatestFiniteMagnitude))
            XCTAssertLessThanOrEqual(size.height, 760, "\(state.title) needs \(size.height) points")
        }
    }
}
