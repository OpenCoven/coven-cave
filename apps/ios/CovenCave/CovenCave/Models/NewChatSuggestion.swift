import Foundation

/// A familiar and project you last chatted with, offered as one tap in New chat
/// (#7362). It is only a shortcut to a choice already made once: the tap is the
/// explicit choice, and the launch checks access again before a chat is made.
struct NewChatSuggestion: Identifiable, Equatable {
    /// One past chat, from this phone or another device.
    struct Recent {
        let familiarIds: [String]
        let projectRoot: String?
        let updatedAt: Date
    }

    let familiar: Familiar
    let project: ProjectInfo
    var id: String { "\(familiar.id)|\(project.id)" }

    static let limit = 3

    /// The chats a person would recognise as theirs. The chat list already
    /// leaves out archived chats, reviews and automated runs, and folds a group's
    /// member sessions into the group, so this reads the list instead of raw rows.
    @MainActor static func chats(in list: ChatListSnapshot) -> [Recent] {
        list.entries.filter { !$0.archived }.map { entry in
            let root = switch entry.conversation {
            case .local(let thread): thread.projectRoot
            case .server(let session): session.projectRoot
            }
            return Recent(familiarIds: entry.familiarIds, projectRoot: root, updatedAt: entry.updatedAt)
        }
    }

    /// Newest first, each pair once. A pair is left out unless the familiar is
    /// here, the project is registered at exactly that path, and the familiar is
    /// known to have access to it now.
    static func recent(
        from chats: [Recent],
        familiars: [Familiar],
        projects: [ProjectInfo],
        membership: ProjectMembershipIndex,
        membershipLoaded: Bool,
        fixedFamiliarId: String? = nil
    ) -> [NewChatSuggestion] {
        guard membershipLoaded else { return [] }
        var seen: Set<String> = []
        var result: [NewChatSuggestion] = []
        for chat in chats.sorted(by: { $0.updatedAt > $1.updatedAt }) {
            guard chat.familiarIds.count == 1, let id = chat.familiarIds.first,
                  fixedFamiliarId == nil || fixedFamiliarId == id,
                  let root = chat.projectRoot,
                  let familiar = familiars.first(where: { $0.id == id }),
                  let project = projects.first(where: { $0.root == root }),
                  membership.contains(id, inProjectID: project.id) else { continue }
            let suggestion = NewChatSuggestion(familiar: familiar, project: project)
            guard seen.insert(suggestion.id).inserted else { continue }
            result.append(suggestion)
            if result.count == limit { break }
        }
        return result
    }
}
