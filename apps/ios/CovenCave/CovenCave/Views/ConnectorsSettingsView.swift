import SwiftUI

/// Settings → Connectors (#5845): which outside services the paired desktop
/// can lend a chat. Read-only. The desktop holds every credential (Val,
/// 9 October 2026), so this screen only reports what `GET /api/connectors`
/// says and, for a connector that isn't connected, the desktop's own setup
/// hint. Nothing here turns a connector on for a chat.
struct ConnectorsSettingsView: View {
    @Environment(AppModel.self) private var app

    @State private var connectors: [ConnectorStatus] = []
    @State private var loading = true
    @State private var loadError: String?

    var body: some View {
        content
            .navigationTitle("Connectors")
            .navigationBarTitleDisplayMode(.inline)
            .task { await load() }
            .refreshable { await load() }
    }

    @ViewBuilder private var content: some View {
        if loading && connectors.isEmpty && loadError == nil {
            ProgressView().controlSize(.large)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let loadError, connectors.isEmpty {
            ContentUnavailableView {
                Label("Couldn’t load connectors", systemImage: "exclamationmark.triangle")
            } description: {
                Text(loadError)
            } actions: {
                Button("Retry") { Task { await load() } }.buttonStyle(.borderedProminent)
            }
        } else {
            List {
                Section {
                    ForEach(connectors) { connector in
                        ConnectorStatusRow(connector: connector)
                    }
                } footer: {
                    Text("Your desktop holds these logins. The phone never stores or asks for a token.")
                }
            }
            .themedListBackground()
            .readableListWidth(680)
        }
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
            connectors = try await client.connectors()
            loadError = nil
        } catch {
            loadError = ConnectorStatus.loadFailureMessage(for: error)
        }
    }
}

/// One connector: its name and status word, plus the desktop's setup hint
/// while it isn't connected. Status is always spelled out, never shown by
/// color alone.
private struct ConnectorStatusRow: View {
    let connector: ConnectorStatus

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Label(connector.name, systemImage: connector.connected ? "checkmark.circle.fill" : "circle.dashed")
                    .foregroundStyle(.primary)
                Spacer(minLength: 12)
                Text(connector.statusText)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.trailing)
            }
            if !connector.connected {
                Text(connector.setupHint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
