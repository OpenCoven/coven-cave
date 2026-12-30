import Foundation

/// What Cave saves in place of a tool request or result it won't show (#6064).
/// The desktop writes these exact notes into saved chats and explains them in
/// the same words (`src/lib/tool-held-back.ts`).
enum ToolHeldBack {
    static func message(_ what: String, for text: String?) -> String? {
        switch text?.trimmingCharacters(in: .whitespacesAndNewlines) {
        case "[tool payload omitted: disclosure limit exceeded]":
            "This \(what) is too large to check for private details, so Cave doesn’t show it."
        case "[tool payload omitted: could not safely inspect]":
            "Cave couldn’t check this \(what) for private details, so it isn’t shown."
        default: nil
        }
    }
}
