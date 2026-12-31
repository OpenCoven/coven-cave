import SwiftUI

/// One look for a screen that is loading, empty or failed (#7362). Each names
/// what it is about, and an empty or failed one offers the next step as a
/// single full-size button.
struct ChatStateView: View {
    enum Kind: Equatable {
        case loading
        case empty(symbol: String)
        case failed
    }

    let kind: Kind
    let title: String
    var detail: String? = nil
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil
    @Environment(\.chrome) private var chrome

    static func loading(_ title: String) -> ChatStateView { .init(kind: .loading, title: title) }

    static func empty(_ title: String, symbol: String, detail: String? = nil,
                      actionTitle: String? = nil, action: (() -> Void)? = nil) -> ChatStateView {
        .init(kind: .empty(symbol: symbol), title: title, detail: detail, actionTitle: actionTitle, action: action)
    }

    static func failed(_ title: String, detail: String, retry: @escaping () -> Void) -> ChatStateView {
        .init(kind: .failed, title: title, detail: detail, actionTitle: "Retry", action: retry)
    }

    var body: some View {
        switch kind {
        case .loading:
            ProgressView(title)
                .font(.subheadline)
                .foregroundStyle(chrome.textSecondary)
                .multilineTextAlignment(.center)
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .empty(let symbol):
            message(symbol: symbol)
        case .failed:
            message(symbol: "exclamationmark.triangle")
        }
    }

    private func message(symbol: String) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: symbol)
        } description: {
            if let detail { Text(detail) }
        } actions: {
            if let actionTitle, let action {
                Button(action: action) {
                    Text(actionTitle).frame(minHeight: 32)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .frame(minWidth: 44, minHeight: 44)
            }
        }
    }
}

/// The one motion for small changes on chat screens: quick and without bounce,
/// and none at all under Reduce Motion.
enum ChatMotion {
    static func quick(reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .snappy(duration: 0.2)
    }

    /// For an action's own closure, where a view keeps no environment.
    @MainActor static var quickNow: Animation? { quick(reduceMotion: UIAccessibility.isReduceMotionEnabled) }

    /// Something arriving from an edge. Under Reduce Motion it fades in place.
    static func arrival(from edge: Edge, reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .move(edge: edge).combined(with: .opacity)
    }

    /// A control taking another's place. Under Reduce Motion it fades.
    static func swap(reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .scale.combined(with: .opacity)
    }
}
