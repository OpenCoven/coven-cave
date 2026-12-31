import CoreTransferable
import PDFKit
import SwiftUI

struct ChatPDFTarget: Identifiable {
    let id = UUID()
    let messageId: String
    let pdf: ChatPDF
    let scope: ToolOutputScope
    let client: CaveClient?
}

/// What Share hands on. It comes from memory, so Cave never writes a copy.
struct SharedPDF: Transferable, Equatable {
    let data: Data
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .pdf) { $0.data }.suggestedFileName { $0.name }
    }
}

/// Unchecked: made off the main thread, then used only by the view.
struct OpenedPDF: @unchecked Sendable {
    let document: PDFDocument
    let shared: SharedPDF

    /// A large PDF takes a moment to read, so it doesn't happen on the main thread.
    static func open(_ data: Data, name: String) async throws -> OpenedPDF {
        try await Task.detached {
            guard let document = PDFDocument(data: data) else { throw ChatPDFError.damaged }
            return OpenedPDF(document: document, shared: SharedPDF(data: data, name: name))
        }.value
    }
}

/// A PDF card in a message.
struct ChatPDFCard: View {
    let pdf: ChatPDF
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: "doc.text")
                    .font(.title3)
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(pdf.name).font(.subheadline.weight(.medium)).lineLimit(2)
                    Text(pdf.detail).font(.caption).foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.leading)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .glassFill(.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
            .strokeBorder(Color(.separator).opacity(0.5), lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the PDF")
    }
}

struct PDFReaderView: View {
    let target: ChatPDFTarget
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(AppLock.self) private var appLock: AppLock?
    @State private var opened: OpenedPDF?
    @State private var failure: ChatPDFError?
    @State private var page = 1
    @State private var attempt = 0

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(target.pdf.name).font(.headline).lineLimit(1).truncationMode(.middle)
                        .accessibilityAddTraits(.isHeader)
                    if let opened, failure == nil {
                        Text("Page \(page) of \(opened.document.pageCount)")
                            .font(.caption).foregroundStyle(.secondary).monospacedDigit()
                    }
                }
                Spacer(minLength: 0)
                if let shared = opened?.shared {
                    ShareLink(item: shared, preview: SharePreview(shared.name, image: Image(systemName: "doc.text"))) {
                        Image(systemName: "square.and.arrow.up").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel("Share PDF")
                }
                Button("Close") { dismiss() }
                    .buttonStyle(.bordered)
                    .frame(minHeight: 44)
                    .accessibilityLabel("Close PDF")
            }
            .padding()
            .background(.bar)
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .presentationDetents([.large])
        .privacySensitive()
        .accessibilityHidden(isCovered)
        .overlay { if isCovered { PrivacyShieldView() } }
        .task(id: attempt) { await load() }
    }

    /// Also covered while the app is locked, until the sheet has closed.
    private var isCovered: Bool { scenePhase != .active || appLock?.isLocked == true }

    @ViewBuilder private var content: some View {
        if let failure {
            ContentUnavailableView {
                Label("Can’t show this PDF", systemImage: "doc.text")
            } description: {
                Text(failure.message)
            } actions: {
                if failure.canRetry {
                    Button("Try again") { self.failure = nil; attempt += 1 }.buttonStyle(.bordered)
                }
            }
        } else if let opened {
            PDFPages(document: opened.document, page: $page).ignoresSafeArea(edges: .bottom)
        } else {
            ProgressView("Opening PDF…")
        }
    }

    private func load() async {
        guard let storedId = target.pdf.storedId else { failure = .notKept; return }
        guard let client = target.client else { failure = .transport; return }
        do {
            let data = try await client.chatPDF(storedId: storedId)
            let result = try await OpenedPDF.open(data, name: target.pdf.fileName)
            guard !Task.isCancelled else { return }
            opened = result
            if result.document.isLocked { failure = .locked } else if result.document.pageCount == 0 { failure = .damaged }
        } catch {
            guard !Task.isCancelled else { return }
            failure = (error as? ChatPDFError) ?? .transport
        }
    }
}

/// Apple's PDF view: scrolling, pinch to zoom, text selection and VoiceOver.
private struct PDFPages: UIViewRepresentable {
    let document: PDFDocument
    @Binding var page: Int

    func makeCoordinator() -> Coordinator { Coordinator(page: $page) }

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.displayMode = .singlePageContinuous
        view.autoScales = true
        view.backgroundColor = .secondarySystemBackground
        view.delegate = context.coordinator
        view.document = document
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.pageChanged),
                                               name: .PDFViewPageChanged, object: view)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {}

    static func dismantleUIView(_ view: PDFView, coordinator: Coordinator) {
        NotificationCenter.default.removeObserver(coordinator)
        view.document = nil
    }

    @MainActor
    final class Coordinator: NSObject, PDFViewDelegate {
        private let page: Binding<Int>
        init(page: Binding<Int>) { self.page = page }

        @objc func pageChanged(_ note: Notification) {
            guard let view = note.object as? PDFView, let current = view.currentPage,
                  let index = view.document?.index(for: current) else { return }
            page.wrappedValue = index + 1
        }

        /// A PDF may link to the web, not to other apps or back into Cave.
        func pdfViewWillClick(onLink sender: PDFView, with url: URL) {
            guard ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return }
            UIApplication.shared.open(url)
        }
    }
}
