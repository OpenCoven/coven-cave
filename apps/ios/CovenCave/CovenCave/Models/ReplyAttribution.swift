import CryptoKit
import Foundation

struct ReplyAttribution: Decodable, Sendable {
    let label: String
    let speaker: String?
    let role: String?
    let textDigest: String?
    let runCompleted: Bool?
    let canContinue: Bool?
    var citation: String?
    var canPropose: Bool?

    func description(for text: String) -> String {
        if label == "unverified_historical_text" { return "Historical text · Unverified" }
        guard let speaker, !speaker.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              textDigest == SHA256.hash(data: Data(text.utf8)).map({ String(format: "%02x", $0) }).joined()
        else { return "Unverified" }
        let run = runCompleted == true ? " · Run completion verified" : ""
        switch label {
        case "direct_quotation": return "Verified quotation from " + speaker + run
        case "attributed_summary": return "Verified summary from " + speaker + run
        case "isolated_session_output": return "Verified isolated session output from " + speaker + run
        case "represented_role":
            guard let role, !role.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return "Unverified" }
            return speaker + " speaking as " + role + run
        default: return "Unverified"
        }
    }
}
