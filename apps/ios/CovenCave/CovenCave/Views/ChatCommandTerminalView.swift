import SwiftUI

/// Review one Bash block, then follow the run on the familiar's host.
struct ChatCommandTerminalView: View {
    let familiarName: String
    let projectName: String
    @Environment(\.dismiss) private var dismiss
    @State private var model: ChatCommandModel
    @State private var input = ""

    init(target: ChatCommandTarget, references: ChatCommandReferences, familiarName: String, projectName: String) {
        self.familiarName = familiarName
        self.projectName = projectName
        _model = State(initialValue: ChatCommandModel(target: target, references: references))
    }

    var body: some View {
        NavigationStack {
            Form {
                switch model.phase {
                case .checking:
                    ProgressView("Checking with your desktop…")
                case .review(let review):
                    reviewSections(review)
                case .terminal(let status):
                    terminalSections(status)
                case .problem(let problem):
                    problemSection(problem)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(isReviewing ? "Cancel" : "Close") { dismiss() }
                }
            }
        }
        .privacySensitive()
        .task { await model.load() }
    }

    private var isReviewing: Bool {
        if case .review = model.phase { return true }
        return false
    }

    private var title: String {
        if case .terminal = model.phase { return "Command" }
        return "Run command"
    }

    @ViewBuilder private func reviewSections(_ review: ChatCommandReview) -> some View {
        Section("Command") {
            Text(verbatim: review.script)
                .font(.body.monospaced())
                .textSelection(.enabled)
        }
        Section {
            LabeledContent("Familiar", value: familiarName)
            LabeledContent("Project", value: projectName)
            LabeledContent("Computer", value: review.hostKind == "ssh" ? "\(review.host) (over SSH)" : review.host)
            LabeledContent("Folder", value: review.cwd)
            LabeledContent("Runs with", value: "Bash")
        } header: {
            Text("Where it runs")
        } footer: {
            Text("This command can read and change files in this folder. It can’t use the network or change files anywhere else.")
        }
        Section {
            Button("Run command") { Task { await model.approve() } }
                .disabled(model.busy)
        }
    }

    @ViewBuilder private func terminalSections(_ status: ChatCommandStatus) -> some View {
        Section("Output") {
            if status.output.isEmpty {
                Text(status.exited ? "The command printed nothing." : "Nothing printed yet.")
                    .foregroundStyle(.secondary)
            } else {
                Text(verbatim: status.output)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
            }
        }
        if status.exited {
            Section { Text(Self.ending(status.exitCode)) }
        } else {
            Section {
                TextField("Type a reply to the command", text: $input)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
                Button("Send") {
                    let line = input
                    input = ""
                    Task { await model.send(line) }
                }
                .disabled(model.busy)
            }
            Section {
                Button("Stop command", role: .destructive) { Task { await model.stop() } }
                    .disabled(model.busy)
            } footer: {
                Text("Closing this sheet doesn’t stop the command. Open Run again to come back to it.")
            }
        }
    }

    static func ending(_ exitCode: Int?) -> String {
        switch exitCode {
        case 0: "Finished."
        case 130, 137, 143: "Stopped."
        case let code?: "Ended with an error (exit code \(code))."
        case nil: "Ended."
        }
    }

    @ViewBuilder private func problemSection(_ problem: ChatCommandProblem) -> some View {
        Section {
            Text(problem.message)
            switch problem {
            case .notStarted:
                Button("Run command") { Task { await model.approve() } }.disabled(model.busy)
            case .expired, .gone, .notLaunched, .unverified, .refused:
                Button("Review again") { Task { await model.reviewAgain() } }
            case .switchedOff, .unreachable:
                Button("Try again") { Task { await model.load() } }
            }
        }
    }
}
