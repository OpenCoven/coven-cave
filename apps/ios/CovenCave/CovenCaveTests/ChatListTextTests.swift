import XCTest
@testable import CovenCave

/// What a chat row says about a message and a time (#7362).
final class ChatListTextTests: XCTestCase {
    func testPreviewReadsAsWordsNotMarkdown() {
        XCTAssertEqual(ChatListText.preview("## The latest **three** changes\n\n- [Docs](https://example.com) moved\n- `make` runs"),
                       "The latest three changes Docs moved make runs")
        XCTAssertEqual(ChatListText.preview("> Quoted\n\n---\n\n1. First"), "Quoted 1. First")
        XCTAssertEqual(ChatListText.preview("```swift\nlet a = 1\n```"), "let a = 1")
        XCTAssertEqual(ChatListText.preview("| Name | Size |\n|---|---|\n| a | 2 |"), "Name Size a 2")
        XCTAssertEqual(ChatListText.preview("- [x] Done\n- [ ] Next"), "Done Next")
    }

    func testPreviewLeavesOrdinaryWritingAlone() {
        for text in ["2 * 3 * 4 is 24", "snake_case_name stays", "A dash - in a sentence", "#7362 is the issue", "-5 degrees",
                     "cat app.log | grep error", "if a || b", "重要：次", "---", ""] {
            XCTAssertEqual(ChatListText.preview(text), text)
        }
    }

    func testPreviewKeepsWordsThatOnlyLookLikeMarks() {
        XCTAssertEqual(ChatListText.preview("--- Original Message ---\nHello"), "--- Original Message --- Hello")
        XCTAssertEqual(ChatListText.preview("```\na | b ** c\n# not a heading\n```"), "a | b ** c # not a heading")
        XCTAssertEqual(ChatListText.preview("| A | B |\n|:-:|:-:|\n| 1 | 2 |"), "A B 1 2")
        XCTAssertEqual(ChatListText.preview("* * *\nNext"), "Next")
        XCTAssertEqual(ChatListText.preview("![](https://example.com/a.png) Chart"), "Chart")
        XCTAssertEqual(ChatListText.preview("![](https://example.com/a.png)"), "![](https://example.com/a.png)",
                       "a row is never blank")
    }

    func testPreviewReadsOnlyTheOpeningOfALongReply() {
        XCTAssertLessThanOrEqual(ChatListText.preview(String(repeating: "word ", count: 50_000)).count, 600)
    }

    func testTimeIsShortAndNeverNegative() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let locale = Locale(identifier: "en_GB")
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 30, hour: 15, minute: 30)))
        func label(_ secondsAgo: TimeInterval) -> String {
            ChatListText.time(now.addingTimeInterval(-secondsAgo), now: now, calendar: calendar, locale: locale)
        }
        XCTAssertEqual(label(-30), "Now", "a computer clock a little ahead of the phone")
        XCTAssertEqual(label(0), "Now")
        XCTAssertEqual(label(-5 * 86_400), "4 Jan 2027", "a clock that is days ahead is not \"Now\"")
        XCTAssertEqual(label(59), "Now")
        XCTAssertEqual(label(60), "1 min")
        XCTAssertEqual(label(59 * 60 + 59), "59 min")
        XCTAssertEqual(label(3600), "14:30")
        XCTAssertEqual(label(15 * 3600), "00:30")
        XCTAssertEqual(label(16 * 3600), "Yesterday")
        XCTAssertEqual(label(2 * 86_400), "Monday")
        XCTAssertEqual(label(7 * 86_400), "23 Dec")
        XCTAssertEqual(label(400 * 86_400), "25 Nov 2025")
    }

    func testTimeJustAfterMidnightStillCountsMinutes() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 30, hour: 0, minute: 5)))
        XCTAssertEqual(ChatListText.time(now.addingTimeInterval(-600), now: now, calendar: calendar), "10 min")
    }
}
