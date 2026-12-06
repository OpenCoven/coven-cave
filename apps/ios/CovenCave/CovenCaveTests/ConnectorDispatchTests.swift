import Foundation
import XCTest
@testable import CovenCave

/// Captures every `POST /api/chat/send` body and refuses it, so a dispatch
/// ends after one request and the test can read what went over the wire.
private final class ConnectorSendCaptureURLProtocol: URLProtocol {
    nonisolated(unsafe) static var sentBodies: [[String: Any]] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        if request.httpMethod == "POST", request.url?.path == "/api/chat/send",
           let data = try? request.bodyDataForTesting(),
           let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            Self.sentBodies.append(body)
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: 400, httpVersion: nil,
                                       headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"error":"refused by the test"}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Per-chat connectors (#5845; Val, 19 November): the chat keeps the
/// connectors turned on from the composer's + sheet, every user turn records
/// the ones that were on when it was sent, and a retry or queued replay sends
/// exactly that record, never the chat's current choice.
@MainActor
final class ConnectorDispatchTests: XCTestCase {
    override func setUp() {
        super.setUp()
        ConnectorSendCaptureURLProtocol.sentBodies = []
    }

    override func tearDown() {
        ConnectorSendCaptureURLProtocol.sentBodies = []
        super.tearDown()
    }

    private func client() -> CaveClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ConnectorSendCaptureURLProtocol.self]
        return CaveClient(connection: CaveConnection(host: "http://cave.test:3000"),
                          session: URLSession(configuration: configuration))
    }

    private func thread(messages: [DisplayMessage] = []) -> ChatThread {
        ChatThread(
            title: "Nyx", familiarIds: ["nyx"], sessionIds: ["nyx": "session-nyx"],
            projectRoot: "/repos/cave", messages: messages)
    }

    private func firstSentBody(file: StaticString = #filePath, line: UInt = #line) async throws -> [String: Any] {
        for _ in 0..<200 where ConnectorSendCaptureURLProtocol.sentBodies.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        return try XCTUnwrap(ConnectorSendCaptureURLProtocol.sentBodies.first,
                             "the turn reached the send route", file: file, line: line)
    }

    // MARK: - The chat's choice

    func testTheChatKeepsEachConnectorOnceInTheOrderItWasTurnedOn() {
        let chat = thread()
        chat.setConnector("asana", enabled: true)
        chat.setConnector("github", enabled: true)
        chat.setConnector("asana", enabled: true)
        XCTAssertEqual(chat.connectorIds, ["asana", "github"])

        chat.setConnector("asana", enabled: false)
        XCTAssertEqual(chat.connectorIds, ["github"])
    }

    func testTheChoiceSurvivesTheSnapshotAndOlderSnapshotsHaveNone() throws {
        let chat = thread()
        chat.setConnector("github", enabled: true)
        let restored = ChatThread(snapshot: chat.snapshot)
        XCTAssertEqual(restored.connectorIds, ["github"])

        var legacy = chat.snapshot
        legacy.connectorIds = nil
        let data = try JSONEncoder().encode(legacy)
        let decoded = try JSONDecoder().decode(ThreadSnapshot.self, from: data)
        XCTAssertNil(decoded.connectorIds)
        XCTAssertEqual(ChatThread(snapshot: decoded).connectorIds, [])
    }

    func testRevokedAccessForgetsTheChoice() {
        let chat = thread()
        chat.setConnector("github", enabled: true)
        chat.revokeAccess()
        XCTAssertEqual(chat.connectorIds, [])
        chat.setConnector("asana", enabled: true)
        XCTAssertEqual(chat.connectorIds, [], "a revoked chat can't turn a connector back on")
    }

    // MARK: - New turns

    func testABodyCarriesTheChatsChoiceAndNothingWhenNoneIsOn() throws {
        let chat = thread()
        let none = try XCTUnwrap(chat.makeSendBody(familiarId: "nyx", prompt: "hi", runId: "run-1"))
        XCTAssertNil(none.connectors, "no connectors on means the field is left out")

        chat.setConnector("github", enabled: true)
        let some = try XCTUnwrap(chat.makeSendBody(familiarId: "nyx", prompt: "hi", runId: "run-2"))
        XCTAssertEqual(some.connectors, ["github"])
    }

    func testASendRecordsTheConnectorsOnTheTurnAndSendsThem() async throws {
        let chat = thread()
        chat.setConnector("github", enabled: true)
        chat.setConnector("asana", enabled: true)
        chat.send("Open an issue for this",
                  liveDispatchLeaseIsCurrent: { true },
                  persistBeforeDispatch: { true },
                  persistAfterRollback: { true },
                  client: client()) {}

        let body = try await firstSentBody()
        XCTAssertEqual(body["connectors"] as? [String], ["github", "asana"])
        let user = try XCTUnwrap(chat.messages.first { $0.role == .user })
        XCTAssertEqual(user.connectors, ["github", "asana"])
    }

    func testAnOfflineTurnRecordsTheConnectorsOnWhenItWasWritten() throws {
        let chat = thread()
        chat.setConnector("asana", enabled: true)
        chat.enqueue("File this later")
        chat.setConnector("asana", enabled: false)

        let queued = try XCTUnwrap(chat.messages.first)
        XCTAssertEqual(queued.connectors, ["asana"])
    }

    // MARK: - Retry and replay

    func testRetrySendsTheTurnsRecordNotTheChatsCurrentChoice() async throws {
        var user = DisplayMessage(role: .user, text: "Update the Asana task")
        user.connectors = ["asana"]
        let chat = thread(messages: [
            user,
            DisplayMessage(role: .assistant, familiarId: "nyx", text: "It failed", isError: true),
        ])
        chat.setConnector("github", enabled: true)

        let task = try XCTUnwrap(chat.retry(
            chat.messages[1].id, client: client(),
            liveDispatchLeaseIsCurrent: { true },
            persistAfterRefusal: { true },
            onRefusal: {},
            onChange: {}))
        await task.value

        let body = try await firstSentBody()
        XCTAssertEqual(body["connectors"] as? [String], ["asana"])
    }

    func testRetryOfATurnSentWithNoneSendsNoneEvenWhenTheChatHasSomeOnNow() async throws {
        let chat = thread(messages: [
            DisplayMessage(role: .user, text: "Summarize this"),
            DisplayMessage(role: .assistant, familiarId: "nyx", text: "It failed", isError: true),
        ])
        chat.setConnector("github", enabled: true)

        let task = try XCTUnwrap(chat.retry(
            chat.messages[1].id, client: client(),
            liveDispatchLeaseIsCurrent: { true },
            persistAfterRefusal: { true },
            onRefusal: {},
            onChange: {}))
        await task.value

        let body = try await firstSentBody()
        XCTAssertNil(body["connectors"], "turning a connector on never widens an earlier turn")
    }

    func testQueuedReplaySendsTheTurnsRecord() async throws {
        var queued = DisplayMessage(role: .user, text: "Open a GitHub issue")
        queued.connectors = ["github"]
        queued.queued = true
        queued.queuedTargetFamiliarIds = ["nyx"]
        queued.queuedContext = .init(projectRoot: "/repos/cave", sessionIds: ["nyx": "session-nyx"])
        let chat = thread(messages: [queued])

        await chat.replayQueued(
            client: client(),
            onConnectionFailure: { _ in },
            dispatchLeaseIsCurrent: { true },
            targetAccessIsCurrent: { _, _ in true },
            onAccessRefused: { _ in XCTFail("The queued project binding remains valid.") },
            persistBeforeDispatch: { true },
            persistAfterRollback: { true }, onChange: {})

        let body = try await firstSentBody()
        XCTAssertEqual(body["connectors"] as? [String], ["github"])
    }
}
