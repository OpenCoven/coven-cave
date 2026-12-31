import Foundation

/// A PDF attached to a chat message. The desktop keeps the file; this is only
/// its name and where to ask for it.
struct ChatPDF: Codable, Hashable {
    var name: String
    var size: Int? = nil
    /// Nil when the desktop kept no copy, as with PDFs from before Cave kept them.
    var storedId: String? = nil

    /// The exact shape the desktop's store gives an id: a UUID and the ending.
    static func isStoredId(_ id: String) -> Bool {
        id.range(of: #"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$"#, options: .regularExpression) != nil
    }

    /// A plain file name to save under, whatever the attachment was called.
    var fileName: String {
        let last = name.components(separatedBy: CharacterSet(charactersIn: "/\\:")).last ?? ""
        let clean = String(last.unicodeScalars.filter {
            !CharacterSet.controlCharacters.contains($0) && $0.properties.generalCategory != .format
        }.map(Character.init)).trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        let base = clean.lowercased().hasSuffix(".pdf") ? String(clean.dropLast(4)) : clean
        return (base.isEmpty ? "Attachment" : String(base.prefix(100))) + ".pdf"
    }

    var detail: String {
        guard let size, size > 0 else { return "PDF" }
        return "PDF · " + Int64(size).formatted(.byteCount(style: .file))
    }

    /// Of two copies of one message's PDFs, the one with more that can be
    /// opened. The first wins a tie; nil when neither has any.
    static func better(_ first: [ChatPDF]?, _ second: [ChatPDF]?) -> [ChatPDF]? {
        let first = first ?? [], second = second ?? []
        let kept = { (pdfs: [ChatPDF]) in pdfs.filter { $0.storedId != nil }.count }
        let best = first.isEmpty || kept(second) > kept(first) ? second : first
        return best.isEmpty ? nil : best
    }

    /// Reads one saved or streamed attachment. Nil for anything but a PDF.
    static func decode(_ value: Any?) -> ChatPDF? {
        guard let item = value as? [String: Any],
              let name = item["name"] as? String, !name.isEmpty else { return nil }
        let type = ((item["mimeType"] ?? item["type"]) as? String ?? "").lowercased()
        let named = type.isEmpty || type == "application/octet-stream"
        guard named ? name.lowercased().hasSuffix(".pdf") : type == "application/pdf" else { return nil }
        return ChatPDF(name: name, size: item["size"] as? Int,
                       storedId: (item["storedId"] as? String).flatMap { isStoredId($0) ? $0 : nil })
    }
}

/// The PDFs in a saved message's `attachments`. Never throws: an attachment
/// this version can't read must not stop the whole chat from opening.
struct ChatTurnPDFs: Codable, Hashable {
    var items: [ChatPDF]

    private struct Item: Codable {
        var name: String?
        var type: String?
        var mimeType: String?
        var size: Int?
        var storedId: String?

        init(from decoder: Decoder) throws {
            let values = try? decoder.container(keyedBy: CodingKeys.self)
            name = try? values?.decodeIfPresent(String.self, forKey: .name)
            type = try? values?.decodeIfPresent(String.self, forKey: .type)
            mimeType = try? values?.decodeIfPresent(String.self, forKey: .mimeType)
            size = try? values?.decodeIfPresent(Int.self, forKey: .size)
            storedId = try? values?.decodeIfPresent(String.self, forKey: .storedId)
        }
    }

    init(items: [ChatPDF]) { self.items = items }

    init(from decoder: Decoder) throws {
        let list = (try? decoder.singleValueContainer().decode([Item].self)) ?? []
        items = list.compactMap { item in
            var fields: [String: Any] = [:]
            fields["name"] = item.name
            fields["type"] = item.type
            fields["mimeType"] = item.mimeType
            fields["size"] = item.size
            fields["storedId"] = item.storedId
            return ChatPDF.decode(fields)
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(items)
    }
}
