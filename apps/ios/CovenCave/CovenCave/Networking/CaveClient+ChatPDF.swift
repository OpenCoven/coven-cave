import Foundation

protocol ChatPDFLoading: Sendable {
    func chatPDF(storedId: String) async throws -> Data
}

/// Fixed messages: never show a server's error body.
enum ChatPDFError: Error, Equatable {
    case notKept, refused, tooLarge, damaged, locked, transport

    var message: String {
        switch self {
        case .notKept: "Cave no longer has a copy of this PDF."
        case .refused: "Your computer didn’t allow this. Update Cave there, then try again."
        case .tooLarge: "This PDF is too large to open here. Open it on your computer."
        case .damaged: "This PDF is damaged and can’t be opened."
        case .locked: "This PDF needs a password. Share it to open it in another app."
        case .transport: "The PDF couldn’t be loaded. Check your connection and try again."
        }
    }

    var canRetry: Bool { self == .transport || self == .refused }
}

extension CaveClient: ChatPDFLoading {
    /// The desktop's own limit for a kept file.
    static let chatPDFLimit = 50 * 1024 * 1024

    /// Private files: nothing goes into a shared cache or cookie store.
    private static let chatPDFSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 300
        return URLSession(configuration: config, delegate: DeviceAccessRedirectGuard.shared, delegateQueue: nil)
    }()

    func chatPDF(storedId: String) async throws -> Data {
        guard ChatPDF.isStoredId(storedId) else { throw ChatPDFError.notKept }
        var req = try request("api/chat/attachment?id=\(storedId)")
        req.setValue("application/pdf", forHTTPHeaderField: "Accept")
        req.cachePolicy = .reloadIgnoringLocalCacheData
        let (file, response) = try await (injectedSession ?? Self.chatPDFSession)
            .download(for: req, delegate: DeviceAccessRedirectGuard.shared)
        defer { try? FileManager.default.removeItem(at: file) }
        guard let http = response as? HTTPURLResponse, http.url == req.url else { throw ChatPDFError.transport }
        switch http.statusCode {
        case 200: break
        case 404: throw ChatPDFError.notKept
        case 401, 403: throw ChatPDFError.refused
        default: throw ChatPDFError.transport
        }
        let size = try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int ?? 0
        guard size <= Self.chatPDFLimit else { throw ChatPDFError.tooLarge }
        return try Data(contentsOf: file)
    }
}
