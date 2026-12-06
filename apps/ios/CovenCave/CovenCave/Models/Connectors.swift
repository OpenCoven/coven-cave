import Foundation

/// One outside service the paired desktop can lend a chat (#5845): GitHub or
/// Asana in v1. Decoded from `GET /api/connectors`
/// (src/app/api/connectors/route.ts).
///
/// The desktop holds every credential (Val, 9 October 2026). This status says
/// only whether the desktop is connected and, when it knows, which account.
/// It never carries a token, and a connected desktop is not consent for any
/// chat: turning a connector on stays a per-chat choice.
struct ConnectorStatus: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let connected: Bool
    let account: String?
    let setupHint: String

    /// The status word beside the connector's name. A leftover account name
    /// never makes a disconnected connector read as on.
    var statusText: String {
        guard connected else { return "Not connected" }
        let trimmed = account?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? "Connected" : "Connected as \(trimmed)"
    }

    /// What Settings → Connectors says when the status can't load. A desktop
    /// from before #5989 answers 404 because it has no such route, so that
    /// case names the fix instead of a bare status code.
    static func loadFailureMessage(for error: Error) -> String {
        if case CaveError.badResponse(404) = error {
            return "This desktop doesn’t report connectors. Update Coven Cave on your desktop, then try again."
        }
        return error.localizedDescription
    }
}

/// `GET /api/connectors` envelope.
struct ConnectorsResponse: Decodable {
    let ok: Bool
    let connectors: [ConnectorStatus]?
    let error: String?
}
