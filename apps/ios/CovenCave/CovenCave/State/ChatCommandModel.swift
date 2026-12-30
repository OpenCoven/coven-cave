import CryptoKit
import Foundation
import Observation

struct ChatCommandTarget: Identifiable {
    let id = UUID()
    let reference: ToolOutputReference
    let projectId: String
    let familiarId: String
    let messageId: String
    let script: String
    let client: CaveClient

    var key: [String] {
        let digest = SHA256.hash(data: Data(script.utf8)).map { String(format: "%02x", $0) }.joined()
        return [reference.endpoint, reference.sessionId, projectId, familiarId, messageId, digest]
    }
}

/// Which run belongs to which Bash block, kept while the app is open so
/// reopening the sheet finds the same run. Holds no command text.
@MainActor final class ChatCommandReferences {
    var runs: [[String]: String] = [:]
}

struct ChatCommandReview: Decodable, Equatable {
    let id, sessionId, familiarId, projectId, host, hostKind, cwd, interpreter, access, script: String
}

struct ChatCommandStatus: Decodable, Equatable {
    let output: String
    let exited: Bool
    let exitCode: Int?
}

enum ChatCommandProblem: Error, Equatable {
    case switchedOff, unreachable, unverified, notStarted, notLaunched, expired, gone
    case refused(String)

    var message: String {
        switch self {
        case .switchedOff: "Commands from your phone are off. On your desktop, open Cave’s Settings, choose Phone, and turn on “Allow commands from phone”."
        case .unreachable: "Couldn’t reach your desktop. If you already approved this command, it may still be running."
        case .unverified: "Your desktop sent back a different command, so Cave won’t run it."
        case .notStarted: "Your approval didn’t reach the desktop, so nothing has run yet."
        case .notLaunched: "Your desktop couldn’t start this command."
        case .expired: "This review timed out before you approved it, so nothing has run."
        case .gone: "Your desktop no longer has this run. The command may already have run, so check before you run it again."
        case .refused(let reason): reason
        }
    }
}

/// Only the command route sends a reason code. Anything else is a gateway or
/// proxy answer whose text isn't written for people.
private struct ChatCommandRefusal: Decodable {
    let code: String
    let error: String
}

extension CaveClient {
    /// Commands and their output never enter the shared URL cache.
    private static let chatCommandSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config, delegate: DeviceAccessRedirectGuard.shared, delegateQueue: nil)
    }()

    func chatCommand<T: Decodable>(_ body: [String: String], as type: T.Type) async throws -> T {
        let encoded = try JSONEncoder().encode(body)
        let req = try request("api/chat/command-runs", method: "POST", body: encoded)
        let data: Data, response: URLResponse
        do {
            (data, response) = try await (injectedSession ?? Self.chatCommandSession).data(for: req)
        } catch {
            try Task.checkCancellation()
            throw ChatCommandProblem.unreachable
        }
        guard let http = response as? HTTPURLResponse else { throw ChatCommandProblem.unreachable }
        if http.statusCode == 200 {
            guard let decoded = try? JSONDecoder().decode(type, from: data) else { throw ChatCommandProblem.unreachable }
            return decoded
        }
        guard let refusal = try? JSONDecoder().decode(ChatCommandRefusal.self, from: data) else { throw ChatCommandProblem.unreachable }
        switch refusal.code {
        case "phone_commands_off": throw ChatCommandProblem.switchedOff
        case "not_started": throw ChatCommandProblem.notStarted
        case "launch_failed": throw ChatCommandProblem.notLaunched
        case "expired": throw ChatCommandProblem.expired
        case "gone": throw ChatCommandProblem.gone
        default: throw ChatCommandProblem.refused(refusal.error)
        }
    }
}

/// Reviews, starts and follows one Bash block from a saved reply (#6580).
@MainActor @Observable final class ChatCommandModel {
    enum Phase: Equatable {
        case checking
        case review(ChatCommandReview)
        case terminal(ChatCommandStatus)
        case problem(ChatCommandProblem)
    }

    private(set) var phase = Phase.checking
    private(set) var busy = false
    private let target: ChatCommandTarget
    private let references: ChatCommandReferences
    private let pollInterval: Duration

    init(target: ChatCommandTarget, references: ChatCommandReferences, pollInterval: Duration = .seconds(1)) {
        self.target = target
        self.references = references
        self.pollInterval = pollInterval
    }

    private var run: String? { references.runs[target.key] }

    /// Follows the approved run when there is one, otherwise asks for a review.
    func load() async {
        if let run { return await follow(run) }
        phase = .checking
        await attempt {
            let review = try await target.client.chatCommand([
                "action": "review", "script": target.script, "sessionId": target.reference.sessionId,
                "familiarId": target.familiarId, "projectId": target.projectId,
            ], as: ChatCommandReview.self)
            guard review.script.utf8.elementsEqual(target.script.utf8), review.sessionId == target.reference.sessionId,
                  review.familiarId == target.familiarId, review.projectId == target.projectId,
                  review.interpreter == "/bin/bash", review.access == "write" else { throw ChatCommandProblem.unverified }
            phase = .review(review)
        }
    }

    /// Approves the reviewed command, or sends a lost approval again. The
    /// desktop starts a run id once, however often it is approved.
    func approve() async {
        if case .review(let review) = phase {
            // Remember the run before asking: the reply can get lost.
            references.runs[target.key] = review.id
        }
        guard let run, !busy else { return }
        guard await act(["action": "approve", "id": run]) else { return }
        await follow(run)
    }

    func send(_ line: String) async {
        guard let run, !busy else { return }
        await act(["action": "input", "id": run, "input": line + "\r"])
    }

    func stop() async {
        guard let run, !busy else { return }
        await act(["action": "stop", "id": run])
    }

    func reviewAgain() async {
        references.runs[target.key] = nil
        await load()
    }

    private func follow(_ run: String) async {
        while !Task.isCancelled {
            if case .terminal(let status) = phase, status.exited { return }
            let ok = await attempt {
                let latest = try await target.client.chatCommand(["action": "attach", "id": run], as: ChatCommandStatus.self)
                // A Stop can finish while this older answer is on its way.
                if case .terminal(let current) = phase, current.exited { return }
                phase = .terminal(latest)
            }
            guard ok else { return }
            if case .terminal(let status) = phase, status.exited { return }
            try? await Task.sleep(for: pollInterval)
        }
    }

    @discardableResult private func act(_ body: [String: String]) async -> Bool {
        busy = true
        defer { busy = false }
        return await attempt { phase = .terminal(try await target.client.chatCommand(body, as: ChatCommandStatus.self)) }
    }

    @discardableResult private func attempt(_ work: () async throws -> Void) async -> Bool {
        do {
            try await work()
            return true
        } catch let problem as ChatCommandProblem {
            phase = .problem(problem)
        } catch {
            // Closing the sheet cancels the request; there is nothing to show.
        }
        return false
    }
}
