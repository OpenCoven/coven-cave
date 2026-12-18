import SwiftUI

/// A chat's Connectors sheet, opened from the composer's + (#5845; Val,
/// 19 November). Each connector the desktop reports is a toggle for this chat
/// only. A connector can be turned on only while the desktop is connected to
/// it; one that is already on can always be turned off. The desktop holds
/// every credential: turning a connector on only names it on this chat's new
/// turns, and the desktop decides what the familiar can really use.
struct ChatConnectorsSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let thread: ChatThread

    /// nil until the desktop answers (or when it can't), so the chat's own
    /// connectors still show and can be turned off.
    @State private var statuses: [ConnectorStatus]?
    @State private var loading = true
    @State private var loadError: String?

    private var rows: [ConnectorChoiceRow] {
        ConnectorChoiceRow.rows(statuses: statuses, enabledIds: thread.connectorIds)
    }

    var body: some View {
        NavigationStack {
            List {
                if let loadError {
                    Section {
                        Label(loadError, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.secondary)
                        Button("Retry") { Task { await load() } }
                    }
                }
                Section {
                    if loading && statuses == nil && rows.isEmpty {
                        HStack {
                            Spacer()
                            ProgressView()
                            Spacer()
                        }
                    }
                    ForEach(rows) { row in
                        Toggle(isOn: binding(for: row)) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.name)
                                Text(row.detail)
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .disabled(!row.isOn && !row.canTurnOn)
                    }
                } footer: {
                    Text("A connector you turn on reaches this chat’s new messages. Messages already sent keep what they had. Your desktop holds the logins, and the phone never stores a token.")
                }
            }
            .listStyle(.insetGrouped)
            .themedListBackground()
            .navigationTitle("Connectors")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .task { await load() }
            .refreshable { await load() }
        }
        .themedSheetBackground()
    }

    private func binding(for row: ConnectorChoiceRow) -> Binding<Bool> {
        Binding(
            get: { thread.connectorIds.contains(row.id) },
            set: { enabled in app.setThreadConnector(thread, row.id, enabled: enabled) }
        )
    }

    private func load() async {
        guard let client = app.client else {
            loadError = "Not connected to your desktop."
            loading = false
            return
        }
        loading = true
        defer { loading = false }
        do {
            statuses = try await client.connectors()
            loadError = nil
        } catch {
            loadError = ConnectorStatus.loadFailureMessage(for: error)
        }
    }
}
