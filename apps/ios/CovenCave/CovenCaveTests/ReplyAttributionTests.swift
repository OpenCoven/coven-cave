import CryptoKit
import XCTest
@testable import CovenCave

final class ReplyAttributionTests: XCTestCase {
    func testDisplayBindsExactTextAndKeepsRolesDistinct() throws {
        let text = "The tide turns at nine"
        let digest = SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
        for (label, expected) in [
            ("direct_quotation", "Verified quotation from nova"),
            ("attributed_summary", "Verified summary from nova"),
            ("represented_role", "nova speaking as Editor"),
            ("isolated_session_output", "Verified isolated session output from nova")
        ] {
            let reply = ReplyAttribution(label: label, speaker: "nova", role: "Editor", textDigest: digest,
                                         runCompleted: false, canContinue: false)
            XCTAssertEqual(reply.description(for: text), expected)
            XCTAssertEqual(reply.description(for: text + "!"), "Unverified")
        }
        let claim = ReplyAttribution(label: "direct_quotation", speaker: "nova", role: nil, textDigest: digest,
                                     runCompleted: true, canContinue: true)
        XCTAssertEqual(claim.description(for: text), "Verified quotation from nova · Run completion verified")
    }

    func testNoUpgradeFromLegacyOrUnknown() throws {
        for (label, expected) in [("unverified_historical_text", "Historical text · Unverified"),
                                  ("future", "Unverified"), ("unverified", "Unverified")] {
            let data = try JSONSerialization.data(withJSONObject: ["label": label])
            let reply = try JSONDecoder().decode(ReplyAttribution.self, from: data)
            XCTAssertEqual(reply.description(for: "old"), expected)
        }
    }
}
