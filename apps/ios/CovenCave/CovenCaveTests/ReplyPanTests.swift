import UIKit
import XCTest
@testable import CovenCave

/// A busy app hands touches over late. Text selection's long press can then
/// start before the movement of a quick swipe arrives.
@MainActor
final class ReplyPanTests: XCTestCase {
    /// The values of the long press in a rendered reply, read on iOS 26.5.
    private func textSelection() -> UILongPressGestureRecognizer {
        let press = UILongPressGestureRecognizer()
        press.minimumPressDuration = 0.5
        press.allowableMovement = 8
        return press
    }

    func testALongPressDoesNotCancelTheSwipe() {
        XCTAssertFalse(ReplyPan().canBePrevented(by: textSelection()))
    }

    func testScrollingStillCancelsTheSwipe() {
        XCTAssertTrue(ReplyPan().canBePrevented(by: UIPanGestureRecognizer()))
    }

    func testASwipeThatArrivesLateIsNotAHold() {
        let pan = ReplyPan()
        pan.path.add(CGPoint(x: 66, y: 614), at: 100)
        pan.path.add(CGPoint(x: 72, y: 614), at: 100.084)
        _ = pan.canBePrevented(by: textSelection())
        pan.path.add(CGPoint(x: 236, y: 614), at: 100.416)
        XCTAssertFalse(pan.heldStill)
    }

    func testHoldingStillThenDraggingBelongsToTheLongPress() {
        let pan = ReplyPan()
        pan.path.add(CGPoint(x: 66, y: 614), at: 100)
        pan.path.add(CGPoint(x: 70, y: 616), at: 100.3)
        _ = pan.canBePrevented(by: textSelection())
        pan.path.add(CGPoint(x: 236, y: 614), at: 100.9)
        XCTAssertTrue(pan.heldStill)
    }

    func testASlowStartWithoutALongPressStillSwipes() {
        let pan = ReplyPan()
        pan.path.add(CGPoint(x: 66, y: 614), at: 100)
        pan.path.add(CGPoint(x: 236, y: 614), at: 100.9)
        XCTAssertFalse(pan.heldStill)
    }

    func testMovementIsMeasuredInEveryDirection() {
        var path = ReplySwipePath()
        XCTAssertFalse(path.left(8, within: 0.5))
        path.add(.zero, at: 10)
        path.add(CGPoint(x: 6, y: -5), at: 10.5)
        XCTAssertFalse(path.left(8, within: 0.5), "half a second is already a long press")
        XCTAssertTrue(path.left(7, within: 0.6))
        XCTAssertFalse(path.left(8, within: 0.6))
    }
}
