import PDFKit
import XCTest
@testable import CovenCave

private final class ChatPDFURLProtocol: URLProtocol {
    static var status = 200
    static var body = Data()
    static var requests: [URLRequest] = []
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.requests.append(request)
        let response = HTTPURLResponse(url: request.url!, statusCode: Self.status, httpVersion: nil,
                                       headerFields: ["Content-Type": "application/pdf"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

/// The live reply is gone; the saved chat has it, with its PDF.
private final class RecoveredReplyURLProtocol: StubbedCaveURLProtocol {
    static let saved = #"{"ok":true,"conversation":{"sessionId":"s1","turns":[{"id":"u1","role":"user","text":"Write it up","attentionClearOperationId":"run-1"},{"id":"a1","parentId":"u1","role":"assistant","text":"Here it is.","attachments":[{"name":"report.pdf","storedId":"0b8f7d4e-1c2a-4b3c-8d4e-5f6a7b8c9d0e.pdf"}]}]}}"#
    override func startLoading() {
        respond { request in
            let url = try XCTUnwrap(request.url)
            let found = url.path.hasPrefix("/api/chat/conversation/")
            let response = HTTPURLResponse(url: url, statusCode: found ? 200 : 404, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            return (response, Data((found ? Self.saved : #"{"ok":false}"#).utf8))
        }
    }
}

@MainActor
final class ChatPDFTests: XCTestCase {
    private let id = "0b8f7d4e-1c2a-4b3c-8d4e-5f6a7b8c9d0e.pdf"

    private func client(_ status: Int, _ body: Data = Data()) -> CaveClient {
        ChatPDFURLProtocol.status = status
        ChatPDFURLProtocol.body = body
        ChatPDFURLProtocol.requests = []
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ChatPDFURLProtocol.self]
        return CaveClient(connection: CaveConnection(host: "https://chat-pdf.example.test"),
                          session: URLSession(configuration: config))
    }

    private func turn(_ attachments: String, id: String = "t1") throws -> ChatTurn {
        try JSONDecoder().decode(ChatTurn.self, from: Data(
            #"{"id":"\#(id)","role":"user","text":"Read this","attachments":\#(attachments)}"#.utf8))
    }

    func testASavedMessageKeepsItsPDFs() throws {
        let saved = try turn(#"[{"name":"brief.pdf","type":"application/pdf","size":24000,"storedId":"\#(id)"},{"name":"photo.png","type":"image/png","storedId":"0b8f7d4e-1c2a-4b3c-8d4e-5f6a7b8c9d0e.png"},{"name":"old.pdf"}]"#)
        let message = DisplayMessage.restored(from: saved, familiarId: nil)
        XCTAssertEqual(message.pdfs, [ChatPDF(name: "brief.pdf", size: 24000, storedId: id), ChatPDF(name: "old.pdf")])
        XCTAssertEqual(DisplayMessage.duplicate(of: message).pdfs, message.pdfs)
        let copy = try JSONDecoder().decode(DisplayMessage.self, from: JSONEncoder().encode(message))
        XCTAssertEqual(copy.pdfs, message.pdfs)
        let again = try JSONDecoder().decode(ChatTurn.self, from: JSONEncoder().encode(saved))
        XCTAssertEqual(again.pdfs, saved.pdfs)
    }

    func testAnOddAttachmentNeverStopsTheChatFromOpening() throws {
        for odd in ["null", "{}", "7", #"["text", 4, null, {"name": 3}, {"size": "big"}]"#] {
            XCTAssertNil(DisplayMessage.restored(from: try turn(odd), familiarId: nil).pdfs, odd)
        }
        let mixed = try turn(#"[4, {"name":"a.pdf","size":"big","storedId":"../../secret.pdf"}]"#)
        XCTAssertEqual(mixed.pdfs?.items, [ChatPDF(name: "a.pdf")], "an id the desktop can't have made is dropped")
    }

    func testAPDFAFamiliarSendsArrivesWithItsReply() {
        guard case .pdf(let pdf)? = StreamEvent.decode(
            #"{"kind":"attachment","attachment":{"name":"report.pdf","mimeType":"application/pdf","storedId":"\#(id)"}}"#)
        else { return XCTFail("not read as a PDF") }
        XCTAssertEqual(pdf, ChatPDF(name: "report.pdf", storedId: id))
        guard case .unknown? = StreamEvent.decode(
            #"{"kind":"attachment","attachment":{"name":"a.png","mimeType":"image/png"}}"#)
        else { return XCTFail("a picture is not a PDF") }
    }

    func testAGroupChatPicksUpItsPDFsWhenItRefreshes() throws {
        let local = DisplayMessage(role: .user, text: "Read this")
        let saved = try turn(#"[{"name":"brief.pdf","storedId":"\#(id)"}]"#)
        let result = ChatThread.reconciledGroupTranscript(current: [local], transcripts: [("nyx", [saved])])
        XCTAssertEqual(result.messages.map(\.pdfs), [[ChatPDF(name: "brief.pdf", storedId: id)]])
    }

    func testAGroupChatKeepsTheCopyThatCanBeOpened() throws {
        let local = DisplayMessage(role: .user, text: "Read this")
        let kept = try turn(#"[{"name":"brief.pdf","storedId":"\#(id)"}]"#)
        let result = ChatThread.reconciledGroupTranscript(
            current: [local], transcripts: [("nyx", [kept]), ("ember", [try turn(#"[{"name":"brief.pdf"}]"#, id: "t2")])])
        XCTAssertEqual(result.messages.map(\.pdfs), [[ChatPDF(name: "brief.pdf", storedId: id)]])
    }

    func testAnInterruptedReplyComesBackWithItsPDF() async {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RecoveredReplyURLProtocol.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let client = CaveClient(connection: CaveConnection(host: "http://cave.test:3000"), session: session)
        let thread = ChatThread(title: "Recovery", familiarIds: ["nova"], sessionIds: ["nova": "s1"], projectRoot: "/repos/cave")
        thread.messages = [DisplayMessage(
            role: .user, text: "Write it up", queued: true, queuedRunIdsByFamiliarId: ["nova": "run-1"],
            queuedAttemptedFamiliarIds: ["nova"], queuedTargetFamiliarIds: ["nova"],
            queuedContext: .init(projectRoot: thread.projectRoot, sessionIds: thread.sessionIds))]
        await thread.replayQueued(
            client: client, onConnectionFailure: { XCTFail("\($0)") }, dispatchLeaseIsCurrent: { true },
            targetAccessIsCurrent: { _, _ in true }, onAccessRefused: { _ in XCTFail("refused") },
            persistBeforeDispatch: { XCTFail("sent again"); return false },
            persistAfterRollback: { true }, onChange: {})
        XCTAssertEqual(thread.messages.last?.text, "Here it is.")
        XCTAssertEqual(thread.messages.last?.pdfs, [ChatPDF(name: "report.pdf", storedId: id)])
    }

    func testLoadingAsksForExactlyThisFile() async throws {
        let bytes = Data("%PDF-1.4 example".utf8)
        let loaded = try await client(200, bytes).chatPDF(storedId: id)
        XCTAssertEqual(loaded, bytes)
        let url = try XCTUnwrap(ChatPDFURLProtocol.requests.first?.url)
        XCTAssertEqual(url.absoluteString, "https://chat-pdf.example.test/api/chat/attachment?id=\(id)")
    }

    func testEachFailureSaysWhatHappened() async {
        for (status, expected) in [(404, ChatPDFError.notKept), (403, .refused), (401, .refused), (500, .transport)] {
            do {
                _ = try await client(status).chatPDF(storedId: id)
                XCTFail("\(status) was accepted")
            } catch { XCTAssertEqual(error as? ChatPDFError, expected, "\(status)") }
        }
        let refusing = client(200)
        do {
            _ = try await refusing.chatPDF(storedId: "../../secret.pdf")
            XCTFail("a made-up id was sent")
        } catch { XCTAssertEqual(error as? ChatPDFError, .notKept) }
        XCTAssertTrue(ChatPDFURLProtocol.requests.isEmpty)
    }

    func testAPDFIsReadFromMemoryAndSharedUnderAPlainName() async throws {
        XCTAssertEqual(ChatPDF(name: "../../a/Brief.PDF").fileName, "Brief.pdf")
        XCTAssertEqual(ChatPDF(name: "..").fileName, "Attachment.pdf")
        XCTAssertEqual(ChatPDF(name: "invoice\u{202E}fdp.pdf").fileName, "invoicefdp.pdf")
        let data = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 100, height: 100)).pdfData { $0.beginPage() }
        let opened = try await OpenedPDF.open(data, name: "Brief.pdf")
        XCTAssertEqual(opened.document.pageCount, 1)
        XCTAssertEqual(opened.shared, SharedPDF(data: data, name: "Brief.pdf"))
        do {
            _ = try await OpenedPDF.open(Data("not a PDF".utf8), name: "a.pdf")
            XCTFail("opened a damaged file")
        } catch { XCTAssertEqual(error as? ChatPDFError, .damaged) }
    }
}
