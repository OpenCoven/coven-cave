#if DEBUG
import UIKit

/// Answers PDF requests for the `--ui-preview-chat-pdf` screenshots and tests.
enum ChatPDFPreview {
    static let argument = "--ui-preview-chat-pdf"
    static let pdfs = [
        ChatPDF(name: "Project brief.pdf", size: 24_000, storedId: "00000001-0000-4000-8000-000000000000.pdf"),
        ChatPDF(name: "Locked.pdf", size: 24_000, storedId: "00000002-0000-4000-8000-000000000000.pdf"),
        ChatPDF(name: "Last month.pdf", size: 18_000),
    ]

    static func sessionIfRequested() -> URLSession? {
        guard ProcessInfo.processInfo.arguments.contains(argument) else { return nil }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ChatPDFPreviewProtocol.self]
        return URLSession(configuration: config)
    }

    static func document(locked: Bool) -> Data {
        let format = UIGraphicsPDFRendererFormat()
        if locked {
            format.documentInfo = [kCGPDFContextUserPassword as String: "secret", kCGPDFContextOwnerPassword as String: "secret"]
        }
        return UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792), format: format).pdfData { context in
            for number in 1...3 {
                context.beginPage()
                ("Project brief, page \(number)" as NSString).draw(
                    at: CGPoint(x: 72, y: 72), withAttributes: [.font: UIFont.systemFont(ofSize: 32)])
            }
        }
    }
}

private final class ChatPDFPreviewProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "chat-pdf-preview.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let isPDF = url.path == "/api/chat/attachment"
        let body = isPDF ? ChatPDFPreview.document(locked: url.query?.contains("00000002") == true) : Data()
        let response = HTTPURLResponse(url: url, statusCode: isPDF ? 200 : 404, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
#endif
