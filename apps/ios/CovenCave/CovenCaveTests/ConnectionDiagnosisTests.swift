import Foundation
import XCTest
@testable import CovenCave

final class ConnectionDiagnosisTests: XCTestCase {
    // MARK: - URLError classification

    func testOfflineCodesClassifyAsOffline() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(ProbeFailure(classifying: URLError(.dataNotAllowed)), .offline)
    }

    func testDNSCodesClassifyAsDNSFailure() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.cannotFindHost)), .dnsFailure)
        XCTAssertEqual(ProbeFailure(classifying: URLError(.dnsLookupFailed)), .dnsFailure)
    }

    func testTimeoutClassifies() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.timedOut)), .timeout)
    }

    func testRefusedCodesClassify() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.cannotConnectToHost)), .refused)
        XCTAssertEqual(ProbeFailure(classifying: URLError(.networkConnectionLost)), .transport)
    }

    func testTLSCodesClassify() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.secureConnectionFailed)), .tlsFailure)
        XCTAssertEqual(ProbeFailure(classifying: URLError(.serverCertificateUntrusted)), .tlsFailure)
    }

    func testUnknownErrorsFallBackToTransport() {
        XCTAssertEqual(ProbeFailure(classifying: URLError(.badURL)), .transport)
        struct Weird: Error {}
        XCTAssertEqual(ProbeFailure(classifying: Weird()), .transport)
    }

    // MARK: - App-wide reconnect disposition

    func testTransportFailuresRequestReconnect() {
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(URLError(.notConnectedToInternet)),
            .reconnect(.offline)
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(URLError(.networkConnectionLost)),
            .reconnect(.transport)
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(CaveError.transport("socket closed")),
            .reconnect(.transport)
        )
    }

    func testAuthFailuresRequestPairing() {
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(CaveError.badResponse(401)),
            .needsAuth
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(
                CaveError.serverResponse(status: 403, code: nil, message: nil)
            ),
            .needsAuth
        )
    }

    func testSemanticAndCancelledFailuresDoNotDropTheConnection() {
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(
                CaveError.serverResponse(
                    status: 403,
                    code: "project_access_denied",
                    message: "Choose another project"
                )
            ),
            .ignore
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(CancellationError()),
            .ignore
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(URLError(.cancelled)),
            .ignore
        )
        XCTAssertEqual(
            ConnectionFailureDisposition.classify(CaveError.decoding("bad payload")),
            .ignore
        )
    }

    // MARK: - Adjudication ranking (max = strongest diagnosis)

    func testStrongerSignalsOutrankWeaker() {
        // "Something answered but wasn't Cave" beats "connection refused"
        // beats "DNS failure" beats "timeout" beats raw transport.
        XCTAssertEqual(max(ProbeFailure.timeout, .refused), .refused)
        XCTAssertEqual(max(ProbeFailure.dnsFailure, .wrongServer), .wrongServer)
        XCTAssertEqual(max(ProbeFailure.transport, .timeout), .timeout)
        XCTAssertEqual(max(ProbeFailure.tlsFailure, .dnsFailure), .tlsFailure)
    }

    func testOfflineOutranksEverything() {
        for other: ProbeFailure in [.transport, .timeout, .dnsFailure, .tlsFailure, .refused, .wrongServer, .notReady] {
            XCTAssertEqual(max(ProbeFailure.offline, other), .offline)
        }
    }

    // MARK: - Diagnosis copy

    func testNilFailureUsesTheGenericCopy() {
        let generic = ConnectionDiagnosis.diagnosis(for: nil)
        XCTAssertEqual(generic, .generic)
        XCTAssertEqual(generic.title, "Can’t reach your computer")
        XCTAssertTrue(generic.guidance.contains("Tailscale"))
    }

    func testEveryFailureGetsDistinctActionableCopy() {
        let failures: [ProbeFailure] = [.transport, .timeout, .dnsFailure, .tlsFailure, .refused, .wrongServer, .notReady, .offline]
        let diagnoses = failures.map { ConnectionDiagnosis.diagnosis(for: $0) }
        XCTAssertEqual(Set(diagnoses.map(\.title)).count, failures.count, "every failure class tells its own story")
        for diagnosis in diagnoses {
            XCTAssertFalse(diagnosis.title.isEmpty)
            XCTAssertFalse(diagnosis.message.isEmpty)
            XCTAssertFalse(diagnosis.guidance.isEmpty)
            XCTAssertFalse(diagnosis.systemImage.isEmpty)
        }
    }

    func testKeyDiagnosesNameTheirCause() {
        XCTAssertTrue(ConnectionDiagnosis.diagnosis(for: .offline).title.localizedCaseInsensitiveContains("offline"))
        XCTAssertTrue(ConnectionDiagnosis.diagnosis(for: .dnsFailure).message.contains("Tailscale"))
        XCTAssertTrue(ConnectionDiagnosis.diagnosis(for: .refused).title.contains("may not be open"))
        XCTAssertTrue(ConnectionDiagnosis.diagnosis(for: .wrongServer).title.contains("isn’t Cave"))
    }

    /// Someone pairing for the first time should not need networking words (#7362).
    func testPairingUsesPlainWords() {
        let failures: [ProbeFailure?] = [nil, .transport, .timeout, .dnsFailure, .tlsFailure, .refused, .wrongServer, .notReady, .offline]
        var copy = failures.map(ConnectionDiagnosis.diagnosis(for:)).flatMap { [$0.title, $0.message, $0.guidance] }
        copy += failures.compactMap { $0?.previewLine }
        copy += [DeviceAccessStatus.pending, .allowed, .denied, .revoked, .expired].map(\.message)
        copy += [DeviceAccessError.secureTailnetRequired, .legacyDesktop, .disabled, .invalidResponse, .refused(403), .storage]
            .compactMap(\.errorDescription)
        copy += [CaveHostAdvice.hasSpace, .loopback, .lanAddress, .mdnsLocal].map(\.message)
        for text in copy {
            for word in ["MagicDNS", "tailnet", "handshake", "resolve", "scheme", "Serve", "legacy", "listening", "invalid"] {
                XCTAssertFalse(text.localizedCaseInsensitiveContains(word), "“\(word)” in: \(text)")
            }
        }
    }

    /// The security prompt must be true when the same computer is paired again.
    func testTheApprovalPromptDoesNotNameAnotherComputer() {
        XCTAssertFalse(PairingApprovalPolicy.reason.localizedCaseInsensitiveContains("another"))
    }

    @MainActor
    func testTheReasonForPairingUsesPlainWords() {
        let message = AppModel().pairingMessage()
        for word in ["QR", "invite", "desktop", "token"] { XCTAssertFalse(message.contains(word), message) }
    }

    func testACameraThatIsOffIsNotAMissingScanner() {
        typealias Access = QRScannerSheet.Access
        XCTAssertEqual(Access.resolve(supported: true, camera: .authorized), .ready)
        XCTAssertEqual(Access.resolve(supported: true, camera: .notDetermined), .ready, "asked when the button is tapped")
        XCTAssertEqual(Access.resolve(supported: true, camera: .denied), .cameraOff)
        XCTAssertEqual(Access.resolve(supported: true, camera: .restricted), .cameraRestricted)
        XCTAssertEqual(Access.resolve(supported: false, camera: .authorized), .unsupported)
    }

    func testPreviewLinesAreDistinctAndNonEmpty() {
        let failures: [ProbeFailure] = [.transport, .timeout, .dnsFailure, .tlsFailure, .refused, .wrongServer, .notReady, .offline]
        let lines = failures.map(\.previewLine)
        XCTAssertEqual(Set(lines).count, failures.count)
        for line in lines {
            XCTAssertFalse(line.isEmpty)
        }
    }
}
