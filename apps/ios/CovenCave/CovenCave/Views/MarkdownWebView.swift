import SwiftUI
import WebKit

/// Reader colour theme — overrides the bundle's prose CSS variables. Code blocks
/// stay dark in every theme (a dark code card on a light page is intentional).
enum ReaderTheme: String, CaseIterable, Identifiable {
    case dark, light, sepia
    var id: String { rawValue }
    var label: String {
        switch self {
        case .dark: return "Dark"
        case .light: return "Light"
        case .sepia: return "Sepia"
        }
    }
    var icon: String {
        switch self {
        case .dark: return "moon.fill"
        case .light: return "sun.max.fill"
        case .sepia: return "book.fill"
        }
    }
    /// SwiftUI page background behind the (transparent) WebView, matched to the
    /// CSS `bg` the renderer paints so there's no seam at the edges.
    var background: Color {
        switch self {
        case .dark: return .black
        case .light: return .white
        case .sepia: return Color(red: 0.957, green: 0.925, blue: 0.847)
        }
    }
}

/// WebKit callbacks can arrive outside MainActor. Capture the authority at
/// ingress so a queued callback cannot become work for replaced content or pairing.
private final class MarkdownCallbackEpoch: @unchecked Sendable {
    private let lock = NSLock()
    private var value: UInt64 = 0
    func snapshot() -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        return value
    }
    func advance() {
        lock.lock()
        value &+= 1
        lock.unlock()
    }
}

struct MarkdownRenderSignature: Equatable {
    let markdown: String
    let streaming: Bool
    let reader: Bool
}

struct MarkdownStyleSignature: Equatable {
    let fontScale: CGFloat
    let theme: ReaderTheme
    let accentHex: String?
    /// Body text in points at the phone's text size.
    var textSize: CGFloat = MarkdownStyleSignature.defaultTextSize

    /// The system body size at the default setting: the size of your own
    /// messages, so both sides of a chat read alike.
    static let defaultTextSize: CGFloat = 17
}

/// A heading reported by the renderer, used to build the reader's table of
/// contents. `index` is its document order so native can ask the WebView to
/// scroll to it without translating coordinates.
struct ReaderHeading: Identifiable, Equatable {
    let id = UUID()
    let index: Int
    let level: Int
    let text: String
}

/// A request to scroll the reader to a heading. The `token` makes repeated taps
/// on the same heading distinct so the command re-fires.
struct ReaderScrollCommand: Equatable { var index: Int; var token: Int }

/// Renders markdown with the SAME pipeline as the desktop chat — the bundled
/// `markdown.html` runs `@create-markdown` + Mermaid in a transparent WKWebView.
/// Two modes:
///  - bubble (default): auto-height, non-scrolling, sits inside a chat bubble.
///    Renders live during streaming (throttled; Mermaid deferred to settle).
///  - reader (`scrollable: true`): fills the screen, scrolls internally, and
///    honours `fontScale` / `theme`, with a TOC driven by `scrollCommand`.
private struct CavePerformancePresentationActiveKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    var cavePerformancePresentationActive: Bool {
        get { self[CavePerformancePresentationActiveKey.self] }
        set { self[CavePerformancePresentationActiveKey.self] = newValue }
    }
}

struct MarkdownWebView: UIViewRepresentable {
    @Environment(\.cavePerformancePresentationActive) private var performancePresentationActive
    /// WebKit does not follow Dynamic Type for a bundled page, so the renderer
    /// is told how large body text is (#7362).
    @ScaledMetric(relativeTo: .body) private var textSize = MarkdownStyleSignature.defaultTextSize
    let markdown: String
    @Binding var height: CGFloat
    /// Render live while the reply streams in (bubble mode). Renders are
    /// throttled and Mermaid is deferred to the final settle.
    var streaming: Bool = false
    /// Reader mode: scroll internally + accept font/theme/TOC commands.
    var scrollable: Bool = false
    var fontScale: CGFloat = 1
    var theme: ReaderTheme = .dark
    /// Optional accent (`#rrggbb`) from the desktop theme. When set, the renderer
    /// colours inline code / links / markers off it so they match the selected
    /// theme; `nil` keeps the bundle's built-in accent. The reader leaves this nil.
    var accentHex: String? = nil
    var scrollCommand: ReaderScrollCommand? = nil
    /// Called if the bundled renderer can't run (missing/stale `markdown.html`,
    /// `window.caveRender` undefined, or a JS error) so the caller can fall back
    /// to native `Text` instead of leaving the reply as a blank sliver.
    var onFailure: (() -> Void)? = nil
    /// Reader TOC: the renderer's headings, in document order.
    var onHeadings: (([ReaderHeading]) -> Void)? = nil
    /// Only assistant bubbles participate in the first-rich-content baseline.
    var measureFirstRichRender = false

    func makeCoordinator() -> Coordinator {
        Coordinator(measureFirstRichRender: measureFirstRichRender && performancePresentationActive)
    }

    func makeUIView(context: Context) -> WKWebView { context.coordinator.webView }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        let c = context.coordinator
        guard !c.isInvalidated else { return }
        c.setPresentationActive(performancePresentationActive)
        c.onHeight = { h in if abs(h - height) > 0.5 { height = h } }
        c.onFailure = onFailure
        c.onHeadings = onHeadings
        c.setScrollable(scrollable)
        c.apply(markdown: markdown, streaming: streaming,
                fontScale: fontScale, theme: theme, accentHex: accentHex, reader: scrollable,
                textSize: textSize)
        c.applyScroll(scrollCommand)
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        coordinator.invalidate()
    }

    /// WKUserContentController retains registered handlers. Forward weakly so
    /// that keeping WebKit's configuration alive cannot keep the row alive.
    private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
        weak var target: (any WKScriptMessageHandler)?

        init(target: any WKScriptMessageHandler) {
            self.target = target
            super.init()
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            target?.userContentController(controller, didReceive: message)
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let webView: WKWebView
        var onHeight: ((CGFloat) -> Void)?
        var onFailure: (() -> Void)?
        var onHeadings: (([ReaderHeading]) -> Void)?

        private(set) var isInvalidated = false
        private var callbackGeneration: UInt64 = 0
        private var throttleTask: Task<Void, Never>?
        private var imageTask: Task<Void, Never>?
        private var imageGeneration: UInt64 = 0
        private nonisolated let messageEpoch = MarkdownCallbackEpoch()
        private var renderSpan: CavePerformanceSpan?

        private var ready = false
        private var failed = false
        private var failedReported = false
        private var pending: String?
        private var rendering = false
        private var lastRenderSignature: MarkdownRenderSignature?
        private var lastStyleSignature: MarkdownStyleSignature?
        private var lastScrollToken: Int?
        private let performanceRecorder: CavePerformanceRecorder
        private var rendererAcquisitionSpan: CavePerformanceSpan?
        private var firstRichRenderSpan: CavePerformanceSpan?
        private var firstRichFrameReporter: CavePerformanceStableFrame.ReporterView?
        private var recordedFirstRender = false

        private struct Opts {
            var streaming = false
            var fontScale: CGFloat = 1
            var theme: ReaderTheme = .dark
            var accentHex: String? = nil
            var reader = false
            var textSize = MarkdownStyleSignature.defaultTextSize
        }
        private var opts = Opts()

        init(performanceRecorder: CavePerformanceRecorder? = nil,
             measureFirstRichRender: Bool = false) {
            let recorder = performanceRecorder ?? .shared
            self.performanceRecorder = recorder
            self.rendererAcquisitionSpan = recorder.begin("markdown.webview.init")
            if measureFirstRichRender {
                self.firstRichRenderSpan = recorder.begin(CavePerformanceSpanName.chatFirstRichRender.rawValue)
            }
            let config = WKWebViewConfiguration()
            let userContentController = WKUserContentController()
            config.userContentController = userContentController
            webView = WKWebView(frame: .zero, configuration: config)
            super.init()
            recorder.increment("markdown.webview.created")
            if firstRichRenderSpan != nil {
                NotificationCenter.default.addObserver(self, selector: #selector(cancelFirstRichRender),
                                                       name: UIApplication.willResignActiveNotification, object: nil)
            }
            NotificationCenter.default.addObserver(self, selector: #selector(imageAuthorityDidChange),
                                                   name: .caveImageAuthorityChanged, object: nil)
            userContentController.add(WeakScriptMessageHandler(target: self), name: "cave")
            webView.navigationDelegate = self
            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            webView.scrollView.isScrollEnabled = false
            webView.scrollView.bounces = false
            webView.scrollView.contentInset = .zero
            if let url = Bundle.main.url(forResource: "markdown", withExtension: "html") {
                webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
            } else {
                // The renderer bundle (gitignored, built by scripts/build-ios-markdown.mjs)
                // is missing from this build — never leave the reply blank.
                failed = true
                finishRendererAcquisition()
            }
        }

        @objc private func imageAuthorityDidChange() {
            messageEpoch.advance()
            imageTask?.cancel()
            imageTask = nil
            imageGeneration &+= 1
        }

        /// Terminal and idempotent. Cancellation fences native publication;
        /// it does not pretend to synchronously abort WebKit JavaScript.
        func invalidate() {
            guard !isInvalidated else { return }
            isInvalidated = true
            performanceRecorder.increment("markdown.webview.invalidated")
            NotificationCenter.default.removeObserver(self, name: .caveImageAuthorityChanged, object: nil)
            NotificationCenter.default.removeObserver(self, name: UIApplication.willResignActiveNotification, object: nil)
            callbackGeneration &+= 1
            stopPendingWork()
            webView.configuration.userContentController.removeScriptMessageHandler(forName: "cave")
            webView.navigationDelegate = nil
            webView.uiDelegate = nil
            onHeight = nil
            onFailure = nil
            onHeadings = nil
            lastRenderSignature = nil
            lastStyleSignature = nil
            lastScrollToken = nil
        }

        func setPresentationActive(_ active: Bool) {
            if !active { cancelFirstRichRender() }
        }

        @objc private func cancelFirstRichRender() {
            firstRichFrameReporter?.cancelPendingReport()
            firstRichFrameReporter?.removeFromSuperview()
            firstRichFrameReporter = nil
            performanceRecorder.cancel(firstRichRenderSpan)
            firstRichRenderSpan = nil
        }

        private func stopPendingWork() {
            cancelFirstRichRender()
            ready = false
            pending = nil
            rendering = false
            throttleTask?.cancel()
            throttleTask = nil
            imageTask?.cancel()
            imageTask = nil
            imageGeneration &+= 1
            if renderSpan != nil {
                performanceRecorder.increment("markdown.render.cancelled")
            }
            finishRenderSpan()
            finishRendererAcquisition()
            webView.stopLoading()
        }

        private func finishRenderSpan() {
            performanceRecorder.end(renderSpan)
            renderSpan = nil
        }

        func setScrollable(_ on: Bool) {
            guard !isInvalidated, !failed else { return }
            if webView.scrollView.isScrollEnabled != on {
                webView.scrollView.isScrollEnabled = on
                webView.scrollView.bounces = on
            }
        }

        func apply(markdown md: String, streaming: Bool, fontScale: CGFloat, theme: ReaderTheme, accentHex: String?, reader: Bool,
                   textSize: CGFloat = MarkdownStyleSignature.defaultTextSize) {
            guard !isInvalidated else { return }
            opts = Opts(streaming: streaming, fontScale: fontScale, theme: theme, accentHex: accentHex, reader: reader,
                        textSize: textSize)
            if failed { reportFailure(); return }
            // Markdown / streaming / reader changes need a full re-render; a pure
            // font-size / theme / accent change is applied without rebuilding the
            // DOM so the reader's scroll position survives.
            let renderSignature = MarkdownRenderSignature(markdown: md, streaming: streaming, reader: reader)
            let styleSignature = MarkdownStyleSignature(fontScale: fontScale, theme: theme, accentHex: accentHex,
                                                        textSize: textSize)
            if renderSignature == lastRenderSignature {
                if styleSignature != lastStyleSignature {
                    lastStyleSignature = styleSignature
                    applyStyleOnly()
                } else {
                    performanceRecorder.increment("markdown.render.skipped")
                }
                return
            }
            imageTask?.cancel()
            imageTask = nil
            imageGeneration &+= 1
            messageEpoch.advance()
            lastRenderSignature = renderSignature
            lastStyleSignature = styleSignature
            pending = md
            requestRender()
        }

        func applyScroll(_ cmd: ReaderScrollCommand?) {
            guard !isInvalidated, let cmd, cmd.token != lastScrollToken else { return }
            lastScrollToken = cmd.token
            guard ready, !failed, !isInvalidated else { return }
            webView.evaluateJavaScript("window.caveScrollToHeading && window.caveScrollToHeading(\(cmd.index))",
                                       completionHandler: nil)
        }

        private func applyStyleOnly() {
            guard ready, !failed, !isInvalidated else { return }
            let o = opts
            let accent = o.accentHex.map { "'\($0)'" } ?? "null"
            let js = "window.caveStyle && window.caveStyle({fontScale:\(Double(o.fontScale)),theme:'\(o.theme.rawValue)',accent:\(accent),reader:\(o.reader),textSize:\(Double(o.textSize))})"
            webView.evaluateJavaScript(js, completionHandler: nil)
        }

        private func requestRender() {
            guard !isInvalidated, !failed else { return }
            if opts.streaming {
                // Keep one cancellable throttle, never one task per delta.
                guard throttleTask == nil else { return }
                let generation = callbackGeneration
                throttleTask = Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .milliseconds(150)) }
                    catch { return }
                    guard let self, !Task.isCancelled,
                          !self.isInvalidated, !self.failed,
                          self.callbackGeneration == generation else { return }
                    self.throttleTask = nil
                    self.flush()
                }
            } else {
                // Settled text flushes immediately instead of waiting for the
                // streaming timer, which must not fire a second render later.
                throttleTask?.cancel()
                throttleTask = nil
                flush()
            }
        }

        private func flush() {
            guard !isInvalidated, !failed, ready, !rendering, let md = pending else { return }
            pending = nil
            rendering = true
            let o = opts
            let generation = callbackGeneration
            let spanName = o.streaming ? "markdown.render.streaming" : "markdown.render.settled"
            renderSpan = performanceRecorder.begin(spanName)
            // The completion API deliberately holds only a weak coordinator.
            // An async Task that promotes self before awaiting JavaScript keeps
            // the coordinator/WebView alive even after the row is dismantled.
            webView.callAsyncJavaScript(
                "if (typeof window.caveRender !== 'function') throw new Error('caveRender unavailable'); await window.caveRender(md, opts); return Math.ceil(document.body.getBoundingClientRect().height);",
                arguments: [
                    "md": md,
                    "opts": [
                        "streaming": o.streaming,
                        "fontScale": Double(o.fontScale),
                        "theme": o.theme.rawValue,
                        "accent": o.accentHex ?? "",
                        "reader": o.reader,
                        "textSize": Double(o.textSize),
                    ],
                ],
                in: nil,
                in: .page
            ) { [weak self] result in
                guard let self, !self.isInvalidated, !self.failed,
                      self.callbackGeneration == generation else { return }
                self.finishRenderSpan()
                self.rendering = false
                switch result {
                case .success(let value):
                    if let h = value as? Double, h.isFinite, h > 0 {
                        if !self.recordedFirstRender {
                            self.recordedFirstRender = true
                            self.performanceRecorder.increment("markdown.webview.first-render")
                        }
                        self.onHeight?(CGFloat(h))
                        self.scheduleFirstRichFrame()
                    } else if !o.streaming {
                        self.reportFailure()
                        return
                    }
                case .failure:
                    // Streaming failures can be transient; the settled render
                    // decides fallback. WebContent termination is terminal via
                    // its delegate callback and fences this completion itself.
                    if !o.streaming {
                        self.reportFailure()
                        return
                    }
                }
                if self.pending != nil { self.requestRender() }
            }
        }

        private func reportFailure() {
            guard !isInvalidated, !failedReported else { return }
            failedReported = true
            performanceRecorder.increment("markdown.webview.failed")
            failed = true
            callbackGeneration &+= 1
            let generation = callbackGeneration
            stopPendingWork()
            // Defer past the current SwiftUI update cycle — `apply()` runs inside
            // `updateUIView`, and mutating the caller's @State synchronously there
            // is dropped ("Modifying state during view update").
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.isInvalidated,
                      self.callbackGeneration == generation else { return }
                self.onFailure?()
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard !isInvalidated, !failed else { return }
            ready = true
            finishRendererAcquisition()
            flush()
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            reportFailure()
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            reportFailure()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            // Fail to the caller's readable fallback once, never auto-reload a
            // terminated renderer into a memory-pressure/reload loop.
            reportFailure()
        }

        private func scheduleFirstRichFrame() {
            guard let span = firstRichRenderSpan, firstRichFrameReporter == nil else { return }
            let reporter = CavePerformanceStableFrame.ReporterView()
            reporter.isAccessibilityElement = false
            reporter.isUserInteractionEnabled = false
            firstRichFrameReporter = reporter
            webView.addSubview(reporter)
            reporter.schedule(token: "first-rich-render", minimumDelay: 0) { [weak self] in
                guard let self, !self.isInvalidated, !self.failed,
                      self.firstRichRenderSpan === span else { return }
                self.performanceRecorder.end(span)
                self.firstRichRenderSpan = nil
                self.firstRichFrameReporter?.removeFromSuperview()
                self.firstRichFrameReporter = nil
            }
        }

        private func finishRendererAcquisition() {
            performanceRecorder.end(rendererAcquisitionSpan)
            rendererAcquisitionSpan = nil
        }

        nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            enqueueScriptBody(message.body)
        }

        nonisolated func enqueueScriptBody(_ messageBody: Any) {
            let authority = messageEpoch.snapshot()
            Task { @MainActor [weak self] in
                guard let self, !self.isInvalidated, !self.failed,
                      self.messageEpoch.snapshot() == authority,
                      let body = messageBody as? [String: Any],
                      let type = body["type"] as? String else { return }
                switch type {
                case "height":
                    if let h = body["height"] as? Double, h.isFinite, h > 0 { self.onHeight?(CGFloat(h)) }
                case "headings":
                    if let arr = body["headings"] as? [[String: Any]] {
                        let hs: [ReaderHeading] = arr.compactMap { d in
                            guard let level = d["level"] as? Int,
                                  let text = d["text"] as? String, !text.isEmpty else { return nil }
                            let index = (d["index"] as? Int) ?? 0
                            return ReaderHeading(index: index, level: level, text: text)
                        }
                        self.onHeadings?(hs)
                    }
                case "link":
                    if let href = body["href"] as? String, let url = URL(string: href) {
                        await UIApplication.shared.open(url)
                    }
                case "copy":
                    if let text = body["text"] as? String, !text.isEmpty {
                        UIPasteboard.general.string = text
                        Haptics.tap()
                    }
                case "enlarge":
                    self.handleEnlarge(body)
                default:
                    break
                }
            }
        }

        /// A tapped table / Mermaid diagram / inline image, or an expanded code
        /// block — hand it to the full-screen zoom surface.
        private func handleEnlarge(_ body: [String: Any]) {
            guard !isInvalidated, !failed else { return }
            let kind = body["kind"] as? String
            switch kind {
            case "code":
                if let html = body["html"] as? String, !html.isEmpty {
                    Haptics.tap()
                    ContentZoom.code(html: html, text: body["text"] as? String ?? "")
                }
            case "image":
                Haptics.tap()
                presentImage(src: body["src"] as? String, alt: body["alt"] as? String,
                             fallbackHTML: body["html"] as? String ?? "")
            default:
                if let html = body["html"] as? String, !html.isEmpty {
                    Haptics.tap()
                    ContentZoom.html(html)
                }
            }
        }

        /// Inline zoom shares the bounded loader and off-main ImageIO path used
        /// by attachments. Never render the original HTML as a failure fallback:
        /// its image could bypass the encoded-byte and decoded-pixel limits.
        func presentImage(src: String?, alt: String? = nil, fallbackHTML _: String) {
            guard !isInvalidated, !failed else { return }
            imageTask?.cancel()
            imageTask = nil
            imageGeneration &+= 1
            let requestGeneration = imageGeneration
            let generation = callbackGeneration
            let source: CaveImageSource?
            if let src, src.range(of: "data:image/", options: [.anchored, .caseInsensitive]) != nil {
                source = .dataURL(src)
            } else if let src, let url = URL(string: src),
                      let scheme = url.scheme?.lowercased(),
                      (scheme == "http" || scheme == "https"),
                      url.user == nil, url.password == nil {
                source = .remoteURL(url)
            } else {
                source = nil
            }
            imageTask = Task { @MainActor [weak self] in
                let image: UIImage?
                if let source {
                    image = await CaveImageCache.shared.image(
                        for: source, targetPixelSize: CGSize(width: 4096, height: 4096)
                    )
                } else {
                    image = nil
                }
                guard let self, !Task.isCancelled,
                      !self.isInvalidated, !self.failed,
                      self.callbackGeneration == generation,
                      self.imageGeneration == requestGeneration else { return }
                self.imageTask = nil
                if let image {
                    ContentZoom.image(image, description: alt)
                } else {
                    ContentZoom.html("<p>Couldn't open this image. It may be unavailable, unsupported, or too large.</p>")
                }
            }
        }

    }
}
