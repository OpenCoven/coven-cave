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

extension ConnectorStatus {
    /// A connector's name without asking the desktop, for the chips above
    /// the composer. Matches the desktop's `CONNECTOR_NAMES`
    /// (src/lib/connectors.ts); an id this phone doesn't know shows as itself.
    static func displayName(for id: String) -> String {
        switch id {
        case "github": "GitHub"
        case "asana": "Asana"
        default: id
        }
    }
}

/// One row of a chat's Connectors sheet (#5845): the desktop's status for a
/// connector merged with whether this chat has it on.
struct ConnectorChoiceRow: Identifiable, Equatable {
    /// What the toggles do, under the list. Off only stops the offer (Val,
    /// 28 December 2026), so the sheet must not read as a block on the login.
    static let explanation = "A connector you turn on reaches this chat’s new messages. Messages already sent keep what they had. Turning one off only stops Cave from offering it to new messages. It doesn’t sign your desktop out, so a familiar could still use that login. Your desktop holds the logins, and the phone never stores a token."

    let id: String
    let name: String
    /// "Connected as …", or the desktop's setup hint while not connected.
    let detail: String
    let isOn: Bool
    /// Only a connector the desktop reports as connected can be turned on.
    /// One that is already on can always be turned off.
    let canTurnOn: Bool

    /// Desktop connectors first, in the desktop's order, then any this chat
    /// has on that the desktop no longer reports, so they can be turned off.
    /// `statuses` is nil while the desktop's answer is unknown (still loading
    /// or failed): the chat's own connectors still show, and can be turned off.
    static func rows(statuses: [ConnectorStatus]?, enabledIds: [String]) -> [ConnectorChoiceRow] {
        let unknownDetail = statuses == nil
            ? "Couldn’t check this connector on your desktop."
            : "This desktop doesn’t report this connector."
        let statuses = statuses ?? []
        let reported = statuses.map { status in
            ConnectorChoiceRow(
                id: status.id,
                name: status.name,
                detail: status.connected ? status.statusText : status.setupHint,
                isOn: enabledIds.contains(status.id),
                canTurnOn: status.connected)
        }
        let reportedIds = Set(statuses.map(\.id))
        let unreported = enabledIds.filter { !reportedIds.contains($0) }.map { id in
            ConnectorChoiceRow(
                id: id,
                name: ConnectorStatus.displayName(for: id),
                detail: unknownDetail,
                isOn: true,
                canTurnOn: false)
        }
        return reported + unreported
    }
}

/// `GET /api/connectors` envelope.
struct ConnectorsResponse: Decodable {
    let ok: Bool
    let connectors: [ConnectorStatus]?
    let error: String?
}
