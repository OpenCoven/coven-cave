import XCTest
@testable import CovenCave

final class ChatHTMLArtifactTests: XCTestCase {
    func testOnlyExplicitHTMLFencesBecomeArtifacts() {
        let text = [
            "<h1>Unfenced</h1>", "````markdown", "```html", "<p>Example</p>",
            "```", "````", "~~~HTML", "<p>Preview</p>", "~~~",
        ].joined(separator: "\n")
        XCTAssertEqual(ChatHTMLArtifact.extract(from: text, streaming: false),
                       [ChatHTMLArtifact(id: 0, source: "<p>Preview</p>", isComplete: true)])
    }

    func testStreamingArtifactRetainsIdentityWhenFenceCloses() {
        let partial = "```html\n<h1>Live</h1>"
        XCTAssertEqual(ChatHTMLArtifact.extract(from: partial, streaming: true).first,
                       ChatHTMLArtifact(id: 0, source: "<h1>Live</h1>", isComplete: false))
        XCTAssertTrue(ChatHTMLArtifact.extract(from: partial, streaming: false).isEmpty)
        let complete = partial + "\n<p>Finished</p>\n```"
        XCTAssertEqual(ChatHTMLArtifact.extract(from: complete, streaming: false).first,
                       ChatHTMLArtifact(id: 0, source: "<h1>Live</h1>\n<p>Finished</p>", isComplete: true))
    }

    func testBoundsAndEmptyFrames() {
        XCTAssertTrue(ChatHTMLArtifact.extract(from: "```html\n\n```", streaming: false).isEmpty)
        let largeDocument = "```html\n" + String(repeating: "a", count: ChatHTMLArtifact.byteLimit) + "\n```"
        XCTAssertTrue(ChatHTMLArtifact.extract(from: largeDocument, streaming: false).isEmpty)
    }
}
