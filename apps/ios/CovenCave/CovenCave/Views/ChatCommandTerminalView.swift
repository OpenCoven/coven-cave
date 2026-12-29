import CryptoKit
import SwiftUI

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

/// Keep only opaque invocation references across sheet and conversation visits.
@MainActor final class ChatCommandReferences {
    var runs: [[String]: String] = [:]
}

private struct ChatCommandReview: Decodable {
    let id, sessionId, familiarId, projectId, host, hostKind, cwd, interpreter, access, script: String
}

private struct ChatCommandStatus: Decodable {
    let output: String
    let exited: Bool
    let exitCode: Int?
}

struct ChatCommandTerminalView: View {
    let target: ChatCommandTarget
    let references: ChatCommandReferences
    @Environment(\.dismiss) private var dismiss
    @State private var review: ChatCommandReview?
    @State private var run: String?
    @State private var status: ChatCommandStatus?
    @State private var input = ""
    @State private var error: String?
    @State private var busy = false
    @State private var poll = UUID()

    var body: some View {
        NavigationStack {
            Form {
                if let run {
                    Section("Terminal") {
                        Text(status?.output ?? "").font(.body.monospaced()).textSelection(.enabled)
                        if let status, status.exited {
                            Text("Exited with status \(status.exitCode.map(String.init) ?? "unknown")")
                        } else if status != nil {
                            TextField("Terminal input", text: $input)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            Button("Send line") {
                                let bytes = input + "\r"
                                input = ""
                                act("input", id: run, input: bytes)
                            }.disabled(busy)
                            Button("Stop command", role: .destructive) { act("stop", id: run) }.disabled(busy)
                        }
                    }
                } else if let review {
                    Section("Command") {
                        Text(verbatim: review.script).font(.body.monospaced()).textSelection(.enabled)
                    }
                    Section("Run on host") {
                        LabeledContent("Familiar", value: review.familiarId)
                        LabeledContent("Host", value: review.host)
                        LabeledContent("Connection", value: review.hostKind == "ssh" ? "SSH" : "Local")
                        LabeledContent("Working directory", value: review.cwd)
                        LabeledContent("Interpreter", value: review.interpreter)
                        LabeledContent("Project access", value: "Read and write")
                    }
                    Button("Approve and run") {
                        // Bind before awaiting the response. A lost reply or a
                        // dismissed sheet must reopen this invocation.
                        references.runs[target.key] = review.id
                        run = review.id
                        act("approve", id: review.id)
                    }.disabled(busy)
                } else if error == nil {
                    ProgressView("Checking command permissions…")
                }
                if let error {
                    Text(error).accessibilityLabel("Terminal error. \(error)")
                    Button(run == nil ? "Review again" : "Reconnect") {
                        self.error = nil
                        poll = UUID()
                    }.disabled(busy)
                    if let run, status == nil, references.runs[target.key] == run {
                        Button("Retry approved run") { act("approve", id: run) }.disabled(busy)
                    }
                }
            }
            .navigationTitle(run == nil ? "Review Bash command" : "Command terminal")
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(run == nil ? "Cancel" : "Close") { dismiss() }
            } }
        }
        .task(id: poll) { await load() }
    }

    private func call<T: Decodable>(_ body: [String: String], as type: T.Type) async throws -> T {
        let req = try target.client.request("api/pty-command", method: "POST", body: JSONEncoder().encode(body))
        let (data, response) = try await target.client.data(for: req)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw CaveError.badResponse((response as? HTTPURLResponse)?.statusCode ?? 0)
        }
        return try JSONDecoder().decode(type, from: data)
    }

    private func load() async {
        do {
            if let id = references.runs[target.key] {
                run = id
                while !Task.isCancelled {
                    let latest = try await call(["action": "attach", "id": id], as: ChatCommandStatus.self)
                    try Task.checkCancellation()
                    status = latest
                    if latest.exited { return }
                    try await Task.sleep(for: .seconds(1))
                }
            } else {
                let prepared = try await call(["action": "review", "script": target.script,
                    "sessionId": target.reference.sessionId, "familiarId": target.familiarId,
                    "projectId": target.projectId], as: ChatCommandReview.self)
                try Task.checkCancellation()
                guard prepared.script.utf8.elementsEqual(target.script.utf8),
                      prepared.sessionId == target.reference.sessionId, prepared.projectId == target.projectId,
                      prepared.familiarId == target.familiarId, prepared.access == "write",
                      prepared.interpreter == "/bin/bash", ["local", "ssh"].contains(prepared.hostKind)
                else { throw CaveError.badResponse(409) }
                review = prepared
            }
        } catch {
            if !Task.isCancelled {
                status = nil
                self.error = run == nil ? "Couldn’t verify the host and project grant. Check the paired connection and project access." : "Couldn’t attach to this command. Reconnect to check its status."
            }
        }
    }

    private func act(_ action: String, id: String, input: String? = nil) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                var body = ["action": action, "id": id]
                body["input"] = input
                status = try await call(body, as: ChatCommandStatus.self)
                self.error = nil
                poll = UUID()
            } catch {
                status = nil
                self.error = "Couldn’t verify the terminal response. Reconnect before sending more input."
            }
        }
    }
}
