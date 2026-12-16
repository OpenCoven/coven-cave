import Foundation
import XCTest
@testable import CovenCave

private final class CaveClientRetryURLProtocol: StubbedCaveURLProtocol {
    static var handler: Handler?

    override func startLoading() {
        respond(using: Self.handler)
    }
}

private final class CaveClientHangingURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {}
    override func stopLoading() {}
}

final class CaveClientRetryTests: XCTestCase {
    override func tearDown() {
        CaveClientRetryURLProtocol.handler = nil
        super.tearDown()
    }

    private func client() -> CaveClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CaveClientRetryURLProtocol.self]
        return CaveClient(
            connection: CaveConnection(host: "http://cave.test:3000"),
            session: URLSession(configuration: configuration)
        )
    }

    private func response(for request: URLRequest, status: Int = 200) throws -> HTTPURLResponse {
        try XCTUnwrap(
            HTTPURLResponse(
                url: try XCTUnwrap(request.url),
                statusCode: status,
                httpVersion: nil,
                headerFields: nil
            )
        )
    }

    func testContinuationOnlyQueuesForDesktopAndNeverRetries() async throws {
        for status in [202, 409, 200, 502, -1] {
            var attempts = 0
            CaveClientRetryURLProtocol.handler = { [self] request in
                attempts += 1
                XCTAssertEqual(request.httpMethod, "PATCH")
                XCTAssertEqual(request.url?.path, "/api/chat/conversation/example/attribution")
                XCTAssertEqual(request.url?.query, "turnId=answer")
                if status == -1 { throw URLError(.networkConnectionLost) }
                return (try response(for: request, status: status), Data(#"{"delivery":"awaiting_desktop"}"#.utf8))
            }
            do {
                let queued = try await client().proposeContinuation(sessionId: "example", turnId: "answer",
                    citation: String(repeating: "a", count: 64), prompt: "Next step?")
                XCTAssertTrue(status == 202 || status == 409)
                XCTAssertEqual(queued, status == 202)
            } catch {
                XCTAssertTrue([200, 502, -1].contains(status), "Unexpected failure for status \(status)")
            }
            XCTAssertEqual(attempts, 1)
        }
    }

    func testDeleteRetriesTransientFailureAndAcceptsAlreadyDeletedResource() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { [self] request in
            attempts += 1
            XCTAssertEqual(request.httpMethod, "DELETE")
            if attempts == 1 {
                throw URLError(.networkConnectionLost)
            }
            return (try response(for: request, status: 404), Data())
        }

        try await client().deleteTask(cardId: "task-42")

        XCTAssertEqual(attempts, 2)
    }

    func testDiscardVoiceConversationIfEmptyRetriesTransientFailure() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { [self] request in
            attempts += 1
            XCTAssertEqual(request.httpMethod, "DELETE")
            XCTAssertEqual(request.url?.path, "/api/chat/conversation/task-42")
            XCTAssertEqual(request.url?.query, "ifEmpty=1")
            if attempts == 1 {
                throw URLError(.networkConnectionLost)
            }
            return (try response(for: request), Data(#"{"ok":true,"deleted":true}"#.utf8))
        }

        let deleted = try await client().discardVoiceConversationIfEmpty(sessionId: "task-42")

        XCTAssertTrue(deleted)
        XCTAssertEqual(attempts, 2)
    }

    func testPatchRetriesTransientFailure() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { [self] request in
            attempts += 1
            if attempts == 1 {
                throw URLError(.notConnectedToInternet)
            }
            return (try response(for: request), Data())
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/board/task-42")))
        request.httpMethod = "PATCH"

        _ = try await client().data(for: request, retryingIdempotentMutation: true)

        XCTAssertEqual(attempts, 2)
    }

    func testUpdateTaskProjectPatchesProjectIdThroughBoardHelper() async throws {
        var body: [String: String] = [:]
        CaveClientRetryURLProtocol.handler = { [self] request in
            XCTAssertEqual(request.httpMethod, "PATCH")
            XCTAssertEqual(request.url?.path, "/api/board/task-42")
            let data = try request.bodyDataForTesting()
            body = try XCTUnwrap(
                JSONSerialization.jsonObject(with: data) as? [String: String]
            )
            return (
                try response(for: request),
                Data(
                    #"""
                    {"ok":true,"card":{"id":"task-42","title":"Recover","notes":null,"status":"backlog","priority":"medium","familiarId":null,"projectId":"alpha","sessionId":null,"labels":null,"startDate":null,"endDate":null,"createdAt":null,"updatedAt":null,"needsHuman":null,"steps":null,"github":null}}
                    """#.utf8
                )
            )
        }

        let updated = try await client().updateTaskProject(cardId: "task-42", projectId: "alpha")

        XCTAssertEqual(body, ["projectId": "alpha"])
        XCTAssertEqual(updated.projectId, "alpha")
    }

    func testUpdateTaskProjectDecodesStructuredBoardConflictErrors() async throws {
        CaveClientRetryURLProtocol.handler = { [self] request in
            XCTAssertEqual(request.httpMethod, "PATCH")
            XCTAssertEqual(request.url?.path, "/api/board/task-42")
            return (
                try response(for: request, status: 409),
                Data(
                    #"""
                    {"ok":false,"code":"assigned_project_not_found","error":"This project no longer exists."}
                    """#.utf8
                )
            )
        }

        do {
            _ = try await client().updateTaskProject(cardId: "task-42", projectId: "alpha")
            XCTFail("Expected the structured board error to throw")
        } catch let CaveError.serverResponse(status, code, message) {
            XCTAssertEqual(status, 409)
            XCTAssertEqual(code, "assigned_project_not_found")
            XCTAssertEqual(message, "This project no longer exists.")
        }
    }

    func testPostWithoutIdempotencyKeyDoesNotRetry() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { _ in
            attempts += 1
            throw URLError(.networkConnectionLost)
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/inbox")))
        request.httpMethod = "POST"

        do {
            _ = try await client().data(for: request)
            XCTFail("Expected the transport error to propagate")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .networkConnectionLost)
        }

        XCTAssertEqual(attempts, 1)
    }

    func testMutationWithoutExplicitOptInDoesNotRetry() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { _ in
            attempts += 1
            throw URLError(.networkConnectionLost)
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/example")))
        request.httpMethod = "PATCH"

        do {
            _ = try await client().data(for: request)
            XCTFail("Expected the transport error to propagate")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .networkConnectionLost)
        }

        XCTAssertEqual(attempts, 1)
    }

    func testIdempotencyKeyAllowsPostRetry() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { [self] request in
            attempts += 1
            if attempts == 1 {
                throw URLError(.timedOut)
            }
            return (try response(for: request), Data())
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/example")))
        request.httpMethod = "POST"
        request.setValue("stable-operation-42", forHTTPHeaderField: "Idempotency-Key")

        _ = try await client().data(for: request)

        XCTAssertEqual(attempts, 2)
    }

    func testIdempotentMutationRetriesAreBounded() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { _ in
            attempts += 1
            throw URLError(.cannotConnectToHost)
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/board/task-42")))
        request.httpMethod = "DELETE"

        do {
            _ = try await client().data(for: request, retryingIdempotentMutation: true)
            XCTFail("Expected the transport error to propagate")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .cannotConnectToHost)
        }

        XCTAssertEqual(attempts, 4)
    }

    func testNonTransientMutationFailureDoesNotRetry() async throws {
        var attempts = 0
        CaveClientRetryURLProtocol.handler = { _ in
            attempts += 1
            throw URLError(.badURL)
        }
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/board/task-42")))
        request.httpMethod = "PATCH"

        do {
            _ = try await client().data(for: request, retryingIdempotentMutation: true)
            XCTFail("Expected the transport error to propagate")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .badURL)
        }

        XCTAssertEqual(attempts, 1)
    }

    func testMutationRetryBudgetMatchesTheExistingRequestTimeout() {
        XCTAssertEqual(CaveClient.defaultIdempotentMutationRetryBudget, .seconds(20))
    }

    func testMutationRetryBudgetCancelsARequestThatNeverCompletes() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CaveClientHangingURLProtocol.self]
        let client = CaveClient(
            connection: CaveConnection(host: "http://cave.test:3000"),
            session: URLSession(configuration: configuration),
            idempotentMutationRetryBudget: .milliseconds(100)
        )
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://cave.test:3000/api/board/task-42")))
        request.httpMethod = "DELETE"
        let clock = ContinuousClock()
        let startedAt = clock.now

        do {
            _ = try await client.data(for: request, retryingIdempotentMutation: true)
            XCTFail("Expected the request budget to expire")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .timedOut)
        }

        XCTAssertLessThan(startedAt.duration(to: clock.now), .seconds(1))
    }
}
