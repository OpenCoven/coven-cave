import SwiftUI

/// The words a chat row shows for a message and a time (#7362). Pure, so both
/// row kinds, and the tests, read the same rules.
enum ChatListText {
    /// A reply's first words as a person would read them. The list used to show
    /// the Markdown itself: "## The latest**…". Only replies are read this way:
    /// what a person typed is shown as they typed it.
    static func preview(_ markdown: String) -> String {
        // Two lines are drawn, so a long reply needs no more than its opening.
        let opening = String(markdown.prefix(600))
        let lines = opening.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
        let hasTable = lines.contains(where: isTableDivider)
        var insideCode = false
        var words: [String] = []
        for line in lines {
            if line.hasPrefix("```") || line.hasPrefix("~~~") {
                insideCode.toggle()
            } else if insideCode {
                words.append(line)
            } else if !isRule(line), !isTableDivider(line) {
                words.append(inline(withoutBlockMark(hasTable ? cells(line) : line)))
            }
        }
        let text = collapsed(words.joined(separator: " "))
        return text.isEmpty ? collapsed(opening) : text
    }

    private static func collapsed(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Bold, code, links and the like, read by the system's own parser.
    private static func inline(_ line: String) -> String {
        guard line.contains(where: { "*_`[]\\~<&".contains($0) }),
              let parsed = try? AttributedString(
                markdown: line, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        else { return line }
        // A picture parses to an invisible placeholder character.
        return String(parsed.characters).replacingOccurrences(of: "\u{FFFC}", with: "")
    }

    /// The marks that start a heading, quote, bullet or checkbox line.
    private static func withoutBlockMark(_ line: String) -> String {
        var rest = Substring(line)
        while rest.hasPrefix("> ") { rest = rest.dropFirst(2) }
        let hashes = rest.prefix { $0 == "#" }.count
        if (1...6).contains(hashes), rest.dropFirst(hashes).first == " " {
            rest = rest.dropFirst(hashes + 1)
        } else if let mark = rest.first, "-*+".contains(mark), rest.dropFirst().first == " " {
            rest = rest.dropFirst(2)
            if ["[ ] ", "[x] ", "[X] "].contains(where: rest.hasPrefix) { rest = rest.dropFirst(4) }
        }
        return String(rest)
    }

    /// Three or more of one mark and nothing else.
    private static func isRule(_ line: String) -> Bool {
        let marks = line.filter { $0 != " " }
        guard let mark = marks.first, "-*_".contains(mark), marks.count >= 3 else { return false }
        return marks.allSatisfy { $0 == mark }
    }

    /// "|---|:-:|": a pipe, a dash, and only a divider's characters.
    private static func isTableDivider(_ line: String) -> Bool {
        line.contains("|") && line.contains("-") && line.allSatisfy { "|-: ".contains($0) }
    }

    private static func cells(_ line: String) -> String {
        line.replacingOccurrences(of: "|", with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// Short enough to leave the title its room: "Now", "12 min", "09:41",
    /// "Yesterday", "Tuesday", "26 Jul". VoiceOver still hears "2 days ago".
    static func time(_ date: Date, now: Date = Date(), calendar: Calendar = .current,
                     locale: Locale = .current) -> String {
        let seconds = now.timeIntervalSince(date)
        // A computer clock may run a little ahead of the phone's.
        if seconds > -300, seconds < 60 { return "Now" }
        if seconds >= 60, seconds < 3600 { return "\(Int(seconds / 60)) min" }
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        let days = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 {
            style = style.hour().minute()
        } else if days == 1 {
            return "Yesterday"
        } else if (2..<7).contains(days) {
            style = style.weekday(.wide)
        } else if calendar.isDate(date, equalTo: now, toGranularity: .year) {
            style = style.day().month(.abbreviated)
        } else {
            style = style.day().month(.abbreviated).year()
        }
        return date.formatted(style)
    }
}

/// A row's time. It is worked out again each minute the row is on screen, so
/// "14:30" does not still stand for yesterday the next morning.
struct ChatListTimeLabel: View {
    let date: Date

    var body: some View {
        TimelineView(.everyMinute) { context in
            Text(ChatListText.time(date, now: max(context.date, Date())))
        }
    }
}
