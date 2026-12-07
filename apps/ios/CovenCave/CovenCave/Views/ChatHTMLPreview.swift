import OSLog
import SwiftUI
import WebKit

/// Only explicitly fenced assistant HTML becomes previewable. A partial final
/// fence is offered during streaming, while the original message stays intact.
struct ChatHTMLArtifact: Identifiable, Equatable {
    let id: Int
    let source: String
    let isComplete: Bool

    static let byteLimit = 512 * 1024

    static func extract(from text: String, streaming: Bool) -> [Self] {
        guard text.contains("```") || text.contains("~~~"), text.utf8.count <= byteLimit else { return [] }
        var result: [Self] = []
        var fence: (marker: Character, count: Int, isHTML: Bool)?
        var lines: [String] = []
        func append(complete: Bool) {
            let source = lines.joined(separator: "\n")
            if !source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                result.append(Self(id: result.count, source: source, isComplete: complete))
            }
        }
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.drop(while: { $0 == " " })
            let marker = trimmed.first
            let count = trimmed.prefix(while: { $0 == marker }).count
            let delimiter = (marker == "`" || marker == "~") && count >= 3 && line.count - trimmed.count <= 3
            let info = trimmed.dropFirst(count).trimmingCharacters(in: .whitespacesAndNewlines)
            if let open = fence {
                if delimiter && marker == open.marker && count >= open.count && info.isEmpty {
                    if open.isHTML { append(complete: true) }
                    fence = nil
                    lines.removeAll(keepingCapacity: true)
                } else if open.isHTML { lines.append(String(line)) }
            } else if delimiter, let marker {
                let language = info.split(whereSeparator: \.isWhitespace).first?.lowercased()
                fence = (marker, count, language == "html" || language == "htm")
            }
        }
        if streaming && fence?.isHTML == true { append(complete: false) }
        return result
    }
}

/// Load one disposable, offline WebView on demand. It has no chat credentials,
/// script bridge or file base URL. HTML, CSS, SVG and embedded images render.
struct ChatHTMLPreview: View {
    let artifact: ChatHTMLArtifact
    @Environment(\.dismiss) private var dismiss
    @State private var showsSource = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            Group {
                if showsSource {
                    ScrollView {
                        Text(artifact.source).font(.system(.footnote, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding()
                    }
                } else if failed {
                    ContentUnavailableView {
                        Label("Preview unavailable", systemImage: "exclamationmark.triangle")
                    } actions: {
                        Button("Retry") { failed = false }
                        Button("View source") { showsSource = true }
                    }
                } else {
                    OfflineHTMLView(source: artifact.source, failed: $failed)
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if !artifact.isComplete {
                    Label("Updating as the reply arrives", systemImage: "waveform")
                        .font(.footnote)
                        .padding(8)
                        .frame(maxWidth: .infinity)
                        .background(.regularMaterial)
                }
            }
            .navigationTitle("Web preview")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }.frame(minHeight: ChatChrome.touchTarget)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button(showsSource ? "Preview" : "Source") { showsSource.toggle() }
                        .frame(minHeight: ChatChrome.touchTarget)
                }
            }
        }
        .themedSheetBackground()
    }
}

private struct OfflineHTMLView: UIViewRepresentable {
    let source: String
    @Binding var failed: Bool

    func makeCoordinator() -> Coordinator { Coordinator(failed: $failed) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.allowsLinkPreview = false
        context.coordinator.prepare(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.update(source, in: view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.invalidate()
        view.stopLoading()
        view.navigationDelegate = nil
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        private static let logger = Logger(subsystem: "ai.opencoven.cave", category: "chat-web-preview")
        private var loaded: String?
        private var pending: String?
        private var task: Task<Void, Never>?
        private var ready = false
        private var active = true
        private var permitsDocumentLoad = false
        private let failed: Binding<Bool>

        init(failed: Binding<Bool>) { self.failed = failed }

        func prepare(_ view: WKWebView) {
            let rules = """
            [
              {"trigger":{"url-filter":"^http"},"action":{"type":"block"}},
              {"trigger":{"url-filter":"^ws"},"action":{"type":"block"}},
              {"trigger":{"url-filter":"^ftp:"},"action":{"type":"block"}},
              {"trigger":{"url-filter":"^file:"},"action":{"type":"block"}}
            ]
            """
            WKContentRuleListStore.default().compileContentRuleList(
                forIdentifier: "cave-chat-preview-offline-v2", encodedContentRuleList: rules
            ) { [weak self, weak view] rules, error in
                Task { @MainActor in
                    guard let self, self.active, let view else { return }
                    guard let rules else {
                        Self.logger.error("Couldn't compile offline policy: \(error?.localizedDescription ?? "unknown", privacy: .public)")
                        self.failed.wrappedValue = true
                        return
                    }
                    view.configuration.userContentController.add(rules)
                    self.ready = true
                    self.schedule(view)
                }
            }
        }

        func update(_ source: String, in view: WKWebView) {
            pending = source
            schedule(view)
        }

        func invalidate() {
            active = false
            task?.cancel()
        }

        private func schedule(_ view: WKWebView) {
            guard active, ready, task == nil, let pending, pending != loaded else { return }
            task = Task { [weak self, weak view] in
                try? await Task.sleep(for: .milliseconds(180))
                guard !Task.isCancelled, let self, let view, let latest = self.pending else { return }
                self.task = nil
                guard self.loaded != latest else { return }
                self.loaded = latest
                self.permitsDocumentLoad = true
                // This policy precedes all generated bytes. A later document
                // policy can only tighten it. No author-provided base URL.
                view.loadHTMLString("""
                <!doctype html><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'">
                \(latest)
                """, baseURL: URL(string: "about:blank"))
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if permitsDocumentLoad, action.targetFrame?.isMainFrame == true,
               action.navigationType == .other, action.request.url?.absoluteString == "about:blank" {
                permitsDocumentLoad = false
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            let failure = error as NSError
            if failure.code != NSURLErrorCancelled {
                Self.logger.error("Preview load failed: \(failure.domain, privacy: .public) \(failure.code)")
                failed.wrappedValue = true
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            self.webView(webView, didFail: navigation, withError: error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed.wrappedValue = true }
    }
}
