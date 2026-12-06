import Foundation
import XCTest
@testable import CovenCave

private final class ConnectorsURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let handler = try XCTUnwrap(Self.handler)
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

/// Settings → Connectors (#5845): the read-only status call and the words the
/// phone shows for it. The desktop holds every credential; the phone only
/// learns whether each connector is connected.
final class ConnectorsClientTests: XCTestCase {
    /// The exact shape `GET /api/connectors` answers with
    /// (src/app/api/connectors/route.ts).
    private static let desktopAnswer = """
    {"ok":true,"connectors":[
      {"id":"github","name":"GitHub","connected":true,"account":null,
       "setupHint":"Connect GitHub on your desktop: open GitHub in Coven Cave and choose Connect GitHub."},
      {"id":"asana","name":"Asana","connected":false,"account":null,
       "setupHint":"Connect Asana on your desktop: open the Queue or a Board task in Coven Cave and choose Connect Asana."}
    ]}
    """

    override func tearDown() {
        ConnectorsURLProtocol.handler = nil
        super.tearDown()
    }

    private func client() -> CaveClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ConnectorsURLProtocol.self]
        return CaveClient(
            connection: CaveConnection(host: "http://cave.test:3000"),
            session: URLSession(configuration: configuration)
        )
    }

    private func respond(status: Int, body: String) {
        ConnectorsURLProtocol.handler = { request in
            let response = try XCTUnwrap(HTTPURLResponse(
                url: try XCTUnwrap(request.url),
                statusCode: status,
                httpVersion: nil,
                headerFields: ["Content-Type": "application/json"]
            ))
            return (response, Data(body.utf8))
        }
    }

    // MARK: - The request

    func testTheStatusIsAPlainGetThatSendsNoCredentialOfItsOwn() async throws {
        ConnectorsURLProtocol.handler = { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(url.path, "/api/connectors")
            XCTAssertNil(url.query)
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertNil(request.httpBody)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil,
                headerFields: ["Content-Type": "application/json"]))
            return (response, Data(Self.desktopAnswer.utf8))
        }

        let connectors = try await client().connectors()
        XCTAssertEqual(connectors.map(\.id), ["github", "asana"])
    }

    // MARK: - Decoding

    func testTheDesktopAnswerDecodesInItsOrder() async throws {
        respond(status: 200, body: Self.desktopAnswer)

        let connectors = try await client().connectors()

        XCTAssertEqual(connectors.count, 2)
        XCTAssertEqual(connectors[0].name, "GitHub")
        XCTAssertTrue(connectors[0].connected)
        XCTAssertNil(connectors[0].account)
        XCTAssertEqual(connectors[1].name, "Asana")
        XCTAssertFalse(connectors[1].connected)
        XCTAssertTrue(connectors[1].setupHint.hasPrefix("Connect Asana on your desktop"))
    }

    func testARefusalCarriesTheDesktopsOwnMessage() async {
        respond(status: 200, body: #"{"ok":false,"error":"Connectors are unavailable."}"#)

        do {
            _ = try await client().connectors()
            XCTFail("expected a refusal")
        } catch CaveError.transport(let message) {
            XCTAssertEqual(message, "Connectors are unavailable.")
        } catch {
            XCTFail("expected CaveError.transport, got \(error)")
        }
    }

    func testAnOlderDesktopWithoutTheRouteIsNamedAsSuch() async {
        respond(status: 404, body: "Not found")

        do {
            _ = try await client().connectors()
            XCTFail("expected a 404")
        } catch {
            XCTAssertEqual(
                ConnectorStatus.loadFailureMessage(for: error),
                "This desktop doesn’t report connectors. Update Coven Cave on your desktop, then try again.")
        }
    }

    func testOtherFailuresKeepTheirOwnDescription() {
        let error = CaveError.transport("The network connection was lost.")
        XCTAssertEqual(ConnectorStatus.loadFailureMessage(for: error), error.localizedDescription)
    }

    // MARK: - Status words

    func testTheStatusNamesTheAccountOnlyWhenTheDesktopKnowsIt() {
        XCTAssertEqual(status(connected: true, account: "BunsDev").statusText, "Connected as BunsDev")
        XCTAssertEqual(status(connected: true, account: nil).statusText, "Connected")
        XCTAssertEqual(status(connected: true, account: "  ").statusText, "Connected")
        XCTAssertEqual(status(connected: false, account: nil).statusText, "Not connected")
        // A stale account name never makes a disconnected connector look on.
        XCTAssertEqual(status(connected: false, account: "BunsDev").statusText, "Not connected")
    }

    // MARK: - A chat's Connectors sheet

    func testAConnectorCanBeTurnedOnOnlyWhileTheDesktopIsConnected() {
        let rows = ConnectorChoiceRow.rows(
            statuses: [
                status(connected: true, account: "BunsDev"),
                ConnectorStatus(id: "asana", name: "Asana", connected: false, account: nil,
                                setupHint: "Connect Asana on your desktop."),
            ],
            enabledIds: [])

        XCTAssertEqual(rows.map(\.id), ["github", "asana"])
        XCTAssertEqual(rows[0].detail, "Connected as BunsDev")
        XCTAssertTrue(rows[0].canTurnOn)
        XCTAssertFalse(rows[0].isOn)
        XCTAssertEqual(rows[1].detail, "Connect Asana on your desktop.")
        XCTAssertFalse(rows[1].canTurnOn)
    }

    func testAConnectorThatIsOnStaysVisibleSoItCanBeTurnedOff() {
        let disconnected = ConnectorChoiceRow.rows(
            statuses: [status(connected: false, account: nil)], enabledIds: ["github"])
        XCTAssertEqual(disconnected.first?.isOn, true)
        XCTAssertEqual(disconnected.first?.canTurnOn, false)

        let unreported = ConnectorChoiceRow.rows(statuses: [], enabledIds: ["linear"])
        XCTAssertEqual(unreported.map(\.name), ["linear"])
        XCTAssertEqual(unreported.first?.detail, "This desktop doesn’t report this connector.")

        let unknown = ConnectorChoiceRow.rows(statuses: nil, enabledIds: ["github"])
        XCTAssertEqual(unknown.map(\.name), ["GitHub"])
        XCTAssertEqual(unknown.first?.detail, "Couldn’t check this connector on your desktop.")
        XCTAssertEqual(unknown.first?.isOn, true)
    }

    func testChipNamesMatchTheDesktopsNames() {
        XCTAssertEqual(ConnectorStatus.displayName(for: "github"), "GitHub")
        XCTAssertEqual(ConnectorStatus.displayName(for: "asana"), "Asana")
        XCTAssertEqual(ConnectorStatus.displayName(for: "linear"), "linear")
    }

    private func status(connected: Bool, account: String?) -> ConnectorStatus {
        ConnectorStatus(
            id: "github", name: "GitHub", connected: connected,
            account: account, setupHint: "Connect GitHub on your desktop.")
    }
}
