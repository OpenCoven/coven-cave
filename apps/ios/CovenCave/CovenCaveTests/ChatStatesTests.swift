import SwiftUI
import XCTest
@testable import CovenCave

/// The shared loading, empty and failed views, and their motion (#7362).
@MainActor
final class ChatStatesTests: XCTestCase {
    func testReduceMotionRemovesMovement() {
        XCTAssertNil(ChatMotion.quick(reduceMotion: true))
        XCTAssertNotNil(ChatMotion.quick(reduceMotion: false))
    }

    func testAFailureAlwaysOffersRetry() {
        var retried = 0
        let failed = ChatStateView.failed("Couldn’t load chats", detail: "The computer didn’t answer.") { retried += 1 }
        XCTAssertEqual(failed.actionTitle, "Retry")
        failed.action?()
        XCTAssertEqual(retried, 1)
    }

    func testEachNetworkFailureNamesItsOwnRemedy() {
        let remedies: [(URLError.Code, String)] = [
            (.notConnectedToInternet, "Check your connection"),
            (.cannotFindHost, "Open Tailscale on this device"),
            (.dnsLookupFailed, "Open Tailscale on this device"),
            (.timedOut, "Tailscale says Connected"),
            (.cannotConnectToHost, "Open Cave on it"),
            (.networkConnectionLost, "Try again"),
            (.serverCertificateHasBadDate, "Check the date and time"),
            (.serverCertificateNotYetValid, "Check the date and time"),
            (.appTransportSecurityRequiresSecureConnection, "Scan a new code"),
            (.secureConnectionFailed, "Scan a new code"),
            (.serverCertificateUntrusted, "Scan a new code"),
        ]
        for (code, remedy) in remedies {
            let reason = URLError(code).plainReason
            XCTAssertTrue(reason.contains(remedy), "\(code.rawValue): \(reason)")
            for jargon in ["App Transport Security", "hostname", "SSL", "TLS", "server"] {
                XCTAssertFalse(reason.contains(jargon), reason)
            }
        }
    }

    func testCavesOwnFailuresSayWhatToDo() {
        let remedies: [(CaveError, String)] = [
            (.badResponse(502), "Open it there"),
            (.serverResponse(status: 503, code: nil, message: " "), "Open it there"),
            (.badResponse(401), "pair again"),
            (.badResponse(404), "Update Cave"),
            (.decoding("keyNotFound"), "Update Cave"),
            (.notConfigured, "isn’t paired"),
            (.insecureCredentialTransport, "Scan a new code"),
            (.credentialOriginMismatch, "that computer"),
        ]
        for (error, remedy) in remedies {
            XCTAssertTrue(error.plainReason.contains(remedy), error.plainReason)
        }
        XCTAssertEqual(CaveError.serverResponse(status: 500, code: nil, message: "Disk full.").plainReason, "Disk full.",
                       "the computer's own explanation is kept")
    }

    func testEveryStateFitsAPhoneAtTheLargestText() {
        let states: [ChatStateView] = [
            .loading("Loading permissions…"),
            .empty("No chats yet", symbol: "bubble.left.and.bubble.right",
                   detail: "Choose a familiar to start one. Your chats will stay here.", actionTitle: "New chat") {},
            .failed("Couldn’t load connectors", detail: "The computer didn’t answer.") {},
        ]
        for state in states {
            let host = UIHostingController(rootView: state.environment(\.dynamicTypeSize, .accessibility5))
            // The room left under the bar on an iPhone 17. A state that needed more
            // would push its button off screen, and these screens do not scroll.
            let size = host.sizeThatFits(in: CGSize(width: 402, height: CGFloat.greatestFiniteMagnitude))
            XCTAssertLessThanOrEqual(size.height, 760, "\(state.title) needs \(size.height) points")
        }
    }
}
