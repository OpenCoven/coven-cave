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
                    Text(actionTitle).foregroundStyle(chrome.bgBase).frame(minWidth: 34, minHeight: 34)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                // The plain pill: it reads clearly whatever accent the theme has.
                .tint(chrome.textPrimary)
                .frame(minWidth: 44, minHeight: 44)
            }
        }
    }
}

extension Error {
    /// What to tell a reader when something could not load from their computer:
    /// what happened and what to do, without policies, codes or status numbers.
    /// The advice follows `ProbeFailure`, so it agrees with the connect screen.
    var plainReason: String {
        if let error = self as? CaveError { return error.plainCaveReason ?? localizedDescription }
        guard let code = (self as? URLError)?.code else { return localizedDescription }
        switch code {
        case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff:
            return "You’re offline. Check your connection, then try again."
        case .cannotFindHost, .dnsLookupFailed:
            return "Can’t find your computer. Open Tailscale on this device and make sure it says Connected, then try again."
        case .timedOut:
            return "Your computer took too long to answer. Check that it’s awake and that Tailscale says Connected, then try again."
        case .cannotConnectToHost:
            return "Your computer is there, but Cave didn’t answer. Open Cave on it, then try again."
        case .networkConnectionLost:
            return "The connection dropped before this finished. Try again."
        case .serverCertificateHasBadDate, .serverCertificateNotYetValid:
            return "A secure connection couldn’t be made. Check the date and time on both devices, then try again."
        case .appTransportSecurityRequiresSecureConnection, .secureConnectionFailed,
             .serverCertificateUntrusted, .serverCertificateHasUnknownRoot:
            return CaveError.notSecure
        default:
            return localizedDescription
        }
    }
}

private extension CaveError {
    static let notSecure = "The connection to your computer isn’t secure, so nothing was loaded. Scan a new code in Cave on your computer."

    /// Nil when the computer sent its own explanation, which says more.
    var plainCaveReason: String? {
        switch self {
        case .serverResponse(let status, _, let message):
            let sent = message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return sent.isEmpty ? CaveError.badResponse(status).plainCaveReason : nil
        case .badResponse(let status) where status >= 500:
            // Tailscale answers with these for a computer whose Cave is closed.
            return "Cave isn’t ready on your computer. Open it there, or restart it, then try again."
        case .badResponse where CaveError.isAuthFailure(self):
            return "This device needs to pair again. Scan the code in Cave on your computer."
        case .badResponse, .decoding:
            return "Your computer sent an answer this app doesn’t understand. Update Cave on both devices, then try again."
        case .notConfigured:
            return "This device isn’t paired with a computer yet. Scan the code in Cave on your computer."
        case .insecureCredentialTransport:
            return CaveError.notSecure
        case .credentialOriginMismatch:
            return "This isn’t the computer you paired with. Scan the code in Cave on that computer."
        case .transport:
            return nil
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
