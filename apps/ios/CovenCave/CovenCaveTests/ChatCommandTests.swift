import Foundation
import XCTest
@testable import CovenCave

private final class ChatCommandURLProtocol: URLProtocol {
    /// Answers one request. Throwing stands for a lost connection.
    static var handler: (([String: String]) throws -> (Int, [String: Any]))?
    static var paths: [String] = []
    static var actions: [String] = []
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            Self.paths.append(request.url!.path)
            let body = try JSONDecoder().decode([String: String].self, from: Self.body(of: request))
            Self.actions.append(body["action"] ?? "")
            let (status, json) = try XCTUnwrap(Self.handler)(body)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: try JSONSerialization.data(withJSONObject: json))
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}

    private static func body(of request: URLRequest) -> Data {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(contentsOf: buffer[..<count])
        }
        return data
    }
}

@MainActor
final class ChatCommandTests: XCTestCase {
    private let script = "printf 'hi  '\r\n"
    private let references = ChatCommandReferences()

    override func tearDown() {
        ChatCommandURLProtocol.handler = nil
        ChatCommandURLProtocol.paths = []
        ChatCommandURLProtocol.actions = []
        super.tearDown()
    }

    private func model() -> ChatCommandModel {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ChatCommandURLProtocol.self]
        let connection = CaveConnection(host: "https://commands.example.test")
        let target = ChatCommandTarget(
            reference: ToolOutputReference(sessionId: "chat", connection: connection)!,
            projectId: "p", familiarId: "cody", messageId: "m", script: script,
            client: CaveClient(connection: connection, session: URLSession(configuration: config))
        )
        return ChatCommandModel(target: target, references: references, pollInterval: .milliseconds(1))
    }

    private func review(_ id: String, script: String? = nil) -> [String: Any] {
        ["id": id, "sessionId": "chat", "familiarId": "cody", "projectId": "p", "host": "desk", "hostKind": "local",
         "cwd": "/repo", "interpreter": "/bin/bash", "access": "write", "script": script ?? self.script]
    }
    private func status(_ output: String, exit: Int?) -> [String: Any] {
        ["output": output, "exited": exit != nil, "exitCode": exit.map { $0 as Any } ?? NSNull()]
    }
    private func refusal(_ code: String, _ error: String = "server text") -> [String: Any] {
        ["ok": false, "code": code, "error": error]
    }

    func testReviewStartsNothingAndOneApprovalRunsTheExactScript() async {
        var sent: [String: String] = [:]
        ChatCommandURLProtocol.handler = { body in
            if body["action"] == "review" { sent = body; return (200, self.review("run-1")) }
            return (200, self.status("hi  ", exit: 0))
        }
        let model = model()
        await model.load()
        XCTAssertEqual(sent["script"], script)
        XCTAssertEqual(ChatCommandURLProtocol.actions, ["review"])
        guard case .review(let review) = model.phase else { return XCTFail("\(model.phase)") }
        XCTAssertEqual(review.cwd, "/repo")

        await model.approve()
        XCTAssertEqual(model.phase, .terminal(ChatCommandStatus(output: "hi  ", exited: true, exitCode: 0)))
        XCTAssertEqual(ChatCommandURLProtocol.actions.filter { $0 == "approve" }.count, 1)
        XCTAssertTrue(ChatCommandURLProtocol.paths.allSatisfy { $0 == "/api/chat/command-runs" })
    }

    func testAChangedScriptIsNeverOffered() async {
        ChatCommandURLProtocol.handler = { _ in (200, self.review("run-1", script: "printf other\n")) }
        let model = model()
        await model.load()
        XCTAssertEqual(model.phase, .problem(.unverified))
    }

    func testASwitchedOffDesktopNamesTheSwitch() async {
        ChatCommandURLProtocol.handler = { _ in (403, self.refusal("phone_commands_off")) }
        let model = model()
        await model.load()
        XCTAssertEqual(model.phase, .problem(.switchedOff))
        XCTAssertTrue(ChatCommandProblem.switchedOff.message.contains("Allow commands from phone"))
    }

    func testALostApprovalReplyReattachesInsteadOfRunningAgain() async {
        ChatCommandURLProtocol.handler = { body in
            switch body["action"] {
            case "review": return (200, self.review("run-1"))
            case "approve": throw URLError(.networkConnectionLost)
            default: return (200, self.status("done", exit: 0))
            }
        }
        let first = model()
        await first.load()
        await first.approve()
        XCTAssertEqual(first.phase, .problem(.unreachable))

        // Closing and reopening the sheet makes a new model.
        let reopened = model()
        await reopened.load()
        XCTAssertEqual(reopened.phase, .terminal(ChatCommandStatus(output: "done", exited: true, exitCode: 0)))
        XCTAssertEqual(ChatCommandURLProtocol.actions, ["review", "approve", "attach"])
    }

    func testALostApprovalRequestCanBeSentAgainForTheSameRun() async {
        var approvals: [String] = []
        ChatCommandURLProtocol.handler = { body in
            switch body["action"] {
            case "review": return (200, self.review("run-1"))
            case "approve":
                approvals.append(body["id"] ?? "")
                if approvals.count == 1 { throw URLError(.networkConnectionLost) }
                return (200, self.status("", exit: 0))
            default: return (409, self.refusal("not_started"))
            }
        }
        let first = model()
        await first.load()
        await first.approve()
        let reopened = model()
        await reopened.load()
        XCTAssertEqual(reopened.phase, .problem(.notStarted))
        await reopened.approve()
        XCTAssertEqual(reopened.phase, .terminal(ChatCommandStatus(output: "", exited: true, exitCode: 0)))
        XCTAssertEqual(approvals, ["run-1", "run-1"])
    }

    func testARunTheDesktopNoLongerHasCanBeReviewedAgain() async {
        var reviews = 0
        ChatCommandURLProtocol.handler = { body in
            if body["action"] == "review" { reviews += 1; return (200, self.review("run-\(reviews)")) }
            return (404, self.refusal("gone"))
        }
        let first = model()
        await first.load()
        await first.approve()
        XCTAssertEqual(first.phase, .problem(.gone))
        await first.reviewAgain()
        guard case .review(let review) = first.phase else { return XCTFail("\(first.phase)") }
        XCTAssertEqual(review.id, "run-2")
    }

    func testStopAndInputBelongToTheApprovedRun() async {
        var bodies: [[String: String]] = []
        ChatCommandURLProtocol.handler = { body in
            bodies.append(body)
            switch body["action"] {
            case "review": return (200, self.review("run-1"))
            case "stop": return (200, self.status("", exit: 137))
            default: return (200, self.status("> ", exit: nil))
            }
        }
        let model = model()
        await model.load()
        let run = Task { await model.approve() }
        while !ChatCommandURLProtocol.actions.contains("attach") { await Task.yield() }
        await model.send("yes  ")
        await model.stop()
        await run.value
        XCTAssertEqual(bodies.last { $0["action"] == "input" }?["input"], "yes  \r")
        XCTAssertEqual(bodies.last { $0["action"] == "stop" }?["id"], "run-1")
        XCTAssertEqual(model.phase, .terminal(ChatCommandStatus(output: "", exited: true, exitCode: 137)))
    }
}
