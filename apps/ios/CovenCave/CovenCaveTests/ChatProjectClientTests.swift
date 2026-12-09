import Foundation
import XCTest
@testable import CovenCave

private final class ChatProjectURLProtocol: StubbedCaveURLProtocol {
    static var handler: Handler?

    override func startLoading() {
        respond(using: Self.handler)
    }
}

final class ChatProjectClientTests: XCTestCase {
    override func tearDown() {
        ChatProjectURLProtocol.handler = nil
        super.tearDown()
    }

    func testProjectRequestUsesInjectedSessionAndRetriesTransientFailure() async throws {
        var attempts = 0
        ChatProjectURLProtocol.handler = { request in
            attempts += 1
            XCTAssertEqual(request.url?.path, "/api/projects")
            XCTAssertEqual(
                URLComponents(url: try XCTUnwrap(request.url), resolvingAgainstBaseURL: false)?
                    .queryItems?.first(where: { $0.name == "familiarId" })?.value,
                "nyx"
            )
            if attempts == 1 {
                throw URLError(.networkConnectionLost)
            }
            let response = try XCTUnwrap(
                HTTPURLResponse(
                    url: try XCTUnwrap(request.url),
                    statusCode: 200,
                    httpVersion: nil,
                    headerFields: ["Content-Type": "application/json"]
                )
            )
            return (
                response,
                Data(
                    """
                    {
                      "ok": true,
                      "projects": [{
                        "id": "cave",
                        "name": "Coven Cave",
                        "root": "/repos/cave",
                        "access": "write"
                      }]
                    }
                    """.utf8
                )
            )
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ChatProjectURLProtocol.self]
        let client = CaveClient(
            connection: CaveConnection(host: "http://cave.test:3000"),
            session: URLSession(configuration: configuration)
        )

        let projects = try await client.projects(familiarId: "nyx")

        XCTAssertEqual(attempts, 2)
        XCTAssertEqual(projects.map(\.id), ["cave"])
        XCTAssertEqual(projects.first?.access, .write)
    }
}
