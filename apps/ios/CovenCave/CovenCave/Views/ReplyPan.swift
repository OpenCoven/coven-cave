import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Where a finger has been since it landed, by the time each touch happened.
struct ReplySwipePath {
    private var points: [(place: CGPoint, time: TimeInterval)] = []

    mutating func add(_ place: CGPoint, at time: TimeInterval) { points.append((place, time)) }

    /// Whether the finger was already farther than `distance` from where it
    /// landed before `delay` was up.
    func left(_ distance: CGFloat, within delay: TimeInterval) -> Bool {
        guard let landed = points.first else { return false }
        return points.contains { point in
            point.time - landed.time < delay
                && hypot(point.place.x - landed.place.x, point.place.y - landed.place.y) > distance
        }
    }
}

/// The pan behind swiping a reply to quote it.
///
/// A swipe never holds still, so text selection's long press should lose to it.
/// When the app is busy, touches wait in a queue, and the long press can run out
/// its timer before the movement that rules it out arrives. It then cancelled
/// the swipe and selected text instead. So a long press does not cancel this
/// pan. The pan decides once movement is in, by when the finger really moved.
final class ReplyPan: UIPanGestureRecognizer {
    var path = ReplySwipePath()
    private var longPresses: [UILongPressGestureRecognizer] = []

    /// The finger held still long enough for a long press that has started, so
    /// dragging now belongs to that long press.
    var heldStill: Bool {
        longPresses.contains { !path.left($0.allowableMovement, within: $0.minimumPressDuration) }
    }

    override func canBePrevented(by other: UIGestureRecognizer) -> Bool {
        guard let longPress = other as? UILongPressGestureRecognizer else { return super.canBePrevented(by: other) }
        longPresses.append(longPress)
        return false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        record(touches, event)
        super.touchesBegan(touches, with: event)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        // `super` asks whether the pan may begin, so the path comes first.
        if state == .possible { record(touches, event) }
        super.touchesMoved(touches, with: event)
    }

    override func reset() {
        super.reset()
        path = ReplySwipePath()
        longPresses.removeAll()
    }

    private func record(_ touches: Set<UITouch>, _ event: UIEvent) {
        guard let touch = touches.first else { return }
        for sample in event.coalescedTouches(for: touch) ?? [touch] {
            path.add(sample.location(in: nil), at: sample.timestamp)
        }
    }
}
