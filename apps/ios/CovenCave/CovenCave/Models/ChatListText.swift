import Foundation

/// The words a chat row shows for a message and a time (#7362). Pure, so both
/// row kinds, and the tests, read the same rules.
enum ChatListText {
    /// A reply's first words as a person would read them. The list used to show
    /// the Markdown itself: "## The latest**…".
    static func preview(_ markdown: String) -> String {
        // Two lines are drawn, so a long reply needs no more than its opening.
        var text = String(markdown.prefix(600))
        for (pattern, replacement) in blockMarks {
            text = text.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        text = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        let inline = try? AttributedString(
            markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        let plain = inline.map { String($0.characters) } ?? text
        return plain.isEmpty ? text : plain
    }

    private static let blockMarks: [(String, String)] = [
        ("(?m)^[ \\t]*(```|~~~).*$", ""),               // code fences, not the code
        ("(?m)^[ \\t]{0,3}#{1,6}[ \\t]+", ""),          // headings
        ("(?m)^[ \\t]*>[ \\t]?", ""),                  // quotes
        ("(?m)^[ \\t]*[-*+][ \\t]+(\\[[ xX]\\][ \\t]+)?", ""), // bullets and checkboxes
        ("(?m)^[ \\t]*([-*_][ \\t]*){3,}$", ""),       // rules
        ("(?m)^[ \\t]*\\|?[ \\t]*:?-{3,}.*$", ""),     // a table's divider line
        ("[ \\t]*\\|[ \\t]*", " "),                   // table cells
    ]

    /// Short enough to leave the title its room: "Now", "12 min", "09:41",
    /// "Yesterday", "Tuesday", "26 Jul". VoiceOver still hears "2 days ago".
    static func time(_ date: Date, now: Date = Date(), calendar: Calendar = .current,
                     locale: Locale = .current) -> String {
        let seconds = now.timeIntervalSince(date)
        if seconds < 60 { return "Now" }
        if seconds < 3600 { return "\(Int(seconds / 60)) min" }
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 {
            style = style.hour().minute()
        } else if days == 1 {
            return "Yesterday"
        } else if days < 7 {
            style = style.weekday(.wide)
        } else if calendar.isDate(date, equalTo: now, toGranularity: .year) {
            style = style.day().month(.abbreviated)
        } else {
            style = style.day().month(.abbreviated).year()
        }
        return date.formatted(style)
    }
}
