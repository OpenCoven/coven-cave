import Foundation

struct ProjectInfo: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var root: String
    var color: String?
    var updatedAt: String?
    var access: ProjectAccessLevel? = nil

    static func precedesInNameOrder(_ left: Self, _ right: Self) -> Bool {
        let order = left.name.localizedCaseInsensitiveCompare(right.name)
        if order == .orderedSame { return left.id < right.id }
        return order == .orderedAscending
    }
}

struct ProjectsResponse: Decodable, Sendable {
    var ok: Bool
    var projects: [ProjectInfo]
}
