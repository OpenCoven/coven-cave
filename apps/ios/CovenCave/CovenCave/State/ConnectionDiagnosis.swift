import Foundation

/// Why a discovery probe failed, ranked by diagnostic strength. Higher raw
/// values are MORE specific signals: "an HTTP server answered but it wasn't
/// Cave" pins the problem to one address, while "timed out" could be anything.
/// When candidates fail for different reasons, `max()` picks the story the
/// user should hear (`.offline` outranks everything — it explains everything).
enum ProbeFailure: Int, Equatable, Comparable, Sendable {
    /// Transport failed in some unclassified way.
    case transport = 0
    /// No response inside the probe window — host asleep, tailnet stalled.
    case timeout = 1
    /// The name never resolved — Tailscale names only resolve while Tailscale is up.
    case dnsFailure = 2
    /// TLS negotiation failed — usually a scheme/port mismatch.
    case tlsFailure = 3
    /// Route reached the machine but the port refused — Cave isn't listening.
    case refused = 4
    /// An HTTP server answered, but the body wasn't the Cave API.
    case wrongServer = 5
    /// The address answered with a server error: Cave is starting or its
    /// service is down, or Tailscale answered for a Cave that is closed.
    case notReady = 6
    /// This phone has no network at all.
    case offline = 7

    static func < (lhs: ProbeFailure, rhs: ProbeFailure) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    /// One-line phrasing for the connect screen's live as-you-type preview —
    /// terse next to the full recovery callout copy in ConnectionDiagnosis.
    var previewLine: String {
        switch self {
        case .offline: return "This device is offline."
        case .dnsFailure: return "Can’t find that name. Is Tailscale on?"
        case .refused: return "Found the computer, but Cave may not be open there."
        case .notReady: return "Your computer answered, but Cave isn’t ready there."
        case .timeout: return "No answer yet. Is your computer awake?"
        case .tlsFailure: return "Can’t connect securely to that address."
        case .wrongServer: return "Something answered, but it isn’t Cave."
        case .transport: return "Can’t reach that address yet."
        }
    }

    /// Map a thrown transport error onto a failure class. Pure so the
    /// adjudication story is unit-testable without spinning up URLSession.
    init(classifying error: any Error) {
        guard let urlError = error as? URLError else {
            self = .transport
            return
        }
        switch urlError.code {
        case .notConnectedToInternet, .internationalRoamingOff, .dataNotAllowed:
            self = .offline
        case .cannotFindHost, .dnsLookupFailed:
            self = .dnsFailure
        case .timedOut:
            self = .timeout
        case .cannotConnectToHost:
            self = .refused
        case .secureConnectionFailed, .serverCertificateUntrusted,
             .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot,
             .serverCertificateNotYetValid, .clientCertificateRejected,
             .clientCertificateRequired, .appTransportSecurityRequiresSecureConnection:
            self = .tlsFailure
        default:
            self = .transport
        }
    }
}

/// How a failed foreground operation should affect the app-wide connection
/// state. Chat streams report their terminal transport error through this
/// classifier after resume and transcript resync have both failed. Keeping the
/// decision pure prevents a project-level 403 or a cancelled task from
/// masquerading as a dead Cave while still making real URL transport failures
/// kick the reconnect supervisor immediately.
enum ConnectionFailureDisposition: Equatable, Sendable {
    case ignore
    case needsAuth
    case reconnect(ProbeFailure)

    static func classify(_ error: any Error) -> ConnectionFailureDisposition {
        if error is CancellationError { return .ignore }
        if CaveError.isAuthFailure(error) { return .needsAuth }
        if let urlError = error as? URLError {
            // URLSession reports ordinary task cancellation as URLError rather
            // than Swift CancellationError. Treat both representations alike:
            // navigation/background cancellation is not evidence that Cave died.
            if urlError.code == .cancelled { return .ignore }
            return .reconnect(ProbeFailure(classifying: urlError))
        }
        if let caveError = error as? CaveError,
           case .transport = caveError {
            return .reconnect(.transport)
        }
        return .ignore
    }
}

/// What the connect screen should say when discovery fails: a titled recovery
/// callout derived from the strongest probe signal instead of one generic
/// "couldn't reach the desktop" shrug for every distinct failure.
struct ConnectionDiagnosis: Equatable, Sendable {
    var title: String
    var message: String
    var guidance: String
    var systemImage: String

    /// Said when nothing more exact is known.
    static let generic = ConnectionDiagnosis(
        title: "Can’t reach your computer",
        message: "It may be asleep or offline, or Tailscale may be off on one of your devices.",
        guidance: "Open Tailscale on this device and make sure it says Connected. Then check that Cave is open on your computer.",
        systemImage: "exclamationmark.triangle.fill"
    )

    static func credentialFailure(_ message: String) -> ConnectionDiagnosis {
        ConnectionDiagnosis(
            title: "Pair again",
            message: message,
            guidance: "In Cave on your computer, choose “Open on phone”. Then scan the code or paste the link here.",
            systemImage: "lock.trianglebadge.exclamationmark"
        )
    }

    static func diagnosis(for failure: ProbeFailure?) -> ConnectionDiagnosis {
        guard let failure else { return .generic }
        switch failure {
        case .offline:
            return ConnectionDiagnosis(
                title: "This device is offline",
                message: "Wi‑Fi and mobile data are both unavailable.",
                guidance: "Turn off Airplane Mode or join a network. Cave will try again.",
                systemImage: "wifi.slash"
            )
        case .dnsFailure:
            return ConnectionDiagnosis(
                title: "Can’t find your computer",
                message: "Its name only works while Tailscale is on for this device.",
                guidance: "Open Tailscale and make sure it says Connected.",
                systemImage: "questionmark.circle.fill"
            )
        case .refused:
            return ConnectionDiagnosis(
                title: "Cave may not be open",
                message: "This device reached your computer, but Cave didn’t answer there.",
                guidance: "Open Cave on your computer. If it’s already open, scan a new code from “Open on phone”.",
                systemImage: "bolt.horizontal.circle"
            )
        case .timeout:
            return ConnectionDiagnosis(
                title: "Your computer didn’t answer",
                message: "It may be asleep or offline.",
                guidance: "Wake it, then check that Tailscale says Connected on both devices.",
                systemImage: "clock.badge.exclamationmark"
            )
        case .tlsFailure:
            return ConnectionDiagnosis(
                title: "Can’t connect securely",
                message: "Your computer answered, but not with a secure connection. The address may be out of date.",
                guidance: "Scan a new code from “Open on phone” to get the current address.",
                systemImage: "lock.trianglebadge.exclamationmark"
            )
        case .notReady:
            return ConnectionDiagnosis(
                title: "Cave isn’t ready",
                message: "Your computer answered, but Cave there is closed, starting or having a problem.",
                guidance: "Open Cave on your computer. If it’s already open, restart it.",
                systemImage: "hourglass"
            )
        case .wrongServer:
            return ConnectionDiagnosis(
                title: "That isn’t Cave",
                message: "Something else answered at that address.",
                guidance: "Scan the code from “Open on phone”, or check the address, including the number at the end.",
                systemImage: "server.rack"
            )
        case .transport:
            return ConnectionDiagnosis(
                title: "The connection failed",
                message: "It stopped before this device could reach your computer.",
                guidance: "Check that Tailscale says Connected on this device.",
                systemImage: "exclamationmark.triangle.fill"
            )
        }
    }
}
