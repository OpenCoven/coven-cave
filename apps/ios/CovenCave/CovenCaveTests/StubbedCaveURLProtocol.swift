import Foundation
import XCTest
@testable import CovenCave

/// Shared URLProtocol callbacks. Each concrete fixture owns its own handler.
class StubbedCaveURLProtocol: URLProtocol {
    typealias Handler = (URLRequest) throws -> (HTTPURLResponse, Data)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    final func respond(using handler: Handler?) {
        do {
            let handler = try XCTUnwrap(handler)
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

/// Refuses dispatch after recording the send body in the concrete suite's buffer.
class ChatSendCaptureURLProtocol: StubbedCaveURLProtocol {
    final class Capture: @unchecked Sendable {
        private let lock = NSLock()
        private var bodies: [[String: Any]] = []

        var isEmpty: Bool { lock.withLock { bodies.isEmpty } }
        var first: [String: Any]? { lock.withLock { bodies.first } }

        func reset() { lock.withLock { bodies.removeAll() } }
        func append(_ body: [String: Any]) { lock.withLock { bodies.append(body) } }
    }

    class var capture: Capture {
        preconditionFailure("Each dispatch suite must supply its own capture buffer.")
    }

    class func makeClient() -> CaveClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [self]
        return CaveClient(connection: CaveConnection(host: "http://cave.test:3000"),
                          session: URLSession(configuration: configuration))
    }

    override func startLoading() {
        respond { request in
            guard let url = request.url else { throw URLError(.badURL) }
            if request.httpMethod == "POST", url.path == "/api/chat/send",
               let data = try? request.bodyDataForTesting(),
               let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                Self.capture.append(body)
            }
            let response = HTTPURLResponse(url: url, statusCode: 400, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            return (response, Data(#"{"error":"refused by the test"}"#.utf8))
        }
    }
}
