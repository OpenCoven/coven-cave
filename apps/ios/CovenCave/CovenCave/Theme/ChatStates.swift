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
                    // The system picks black here in light mode, which is too
                    // faint on the accent.
                    Text(actionTitle).foregroundStyle(chrome.accentForeground).frame(minHeight: 32)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .frame(minWidth: 44, minHeight: 44)
            }
        }
    }
}

extension Error {
    /// What to tell a reader when something could not load. The system's own
    /// network messages name policies and codes, so those get plain words;
    /// Cave's own errors are already written for people.
    var plainReason: String {
        guard let code = (self as? URLError)?.code else { return localizedDescription }
        switch code {
        case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff:
            return "You’re offline. Check your connection, then try again."
        case .timedOut:
            return "Your computer took too long to answer. Check that it’s awake, then try again."
        case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost, .networkConnectionLost:
            return "Your computer didn’t answer. Check that it’s awake and Cave is open, then try again."
        case .appTransportSecurityRequiresSecureConnection, .secureConnectionFailed,
             .serverCertificateUntrusted, .serverCertificateHasBadDate,
             .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot:
            return "The connection to your computer isn’t secure, so nothing was loaded. Scan the code on your computer again."
        default:
            return localizedDescription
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
