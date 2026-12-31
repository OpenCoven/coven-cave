import XCTest
@testable import CovenCave

/// Which past choices New chat may offer in one tap (#7362).
final class NewChatSuggestionTests: XCTestCase {
    private func familiar(_ id: String) throws -> Familiar {
        try JSONDecoder().decode(Familiar.self, from: Data(#"{"id":"\#(id)","display_name":"\#(id)"}"#.utf8))
    }
    private func project(_ id: String) throws -> ProjectInfo {
        try JSONDecoder().decode(ProjectInfo.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","root":"/work/\#(id)"}"#.utf8))
    }
    private func chat(_ familiars: [String], _ root: String?, _ at: TimeInterval) -> NewChatSuggestion.Recent {
        .init(familiarIds: familiars, projectRoot: root, updatedAt: Date(timeIntervalSince1970: at))
    }

    func testOffersEachRecentPairOnceNewestFirst() throws {
        let result = NewChatSuggestion.recent(
            from: [chat(["nyx"], "/work/a", 1), chat(["nyx"], "/work/b", 5), chat(["nyx"], "/work/a", 9),
                   chat(["lyra"], "/work/a", 7), chat(["lyra"], "/work/b", 2)],
            familiars: [try familiar("nyx"), try familiar("lyra")], projects: [try project("a"), try project("b")],
            membership: ProjectMembershipIndex(familiarIDsByProjectID: ["a": ["nyx", "lyra"], "b": ["nyx", "lyra"]]),
            membershipLoaded: true)
        XCTAssertEqual(result.map(\.id), ["nyx|a", "lyra|a", "nyx|b"], "newest first, no repeats, at most three")
    }

    func testLeavesOutAnythingNotKnownToWorkNow() throws {
        let familiars = [try familiar("nyx"), try familiar("lyra")]
        let projects = [try project("a"), try project("b")]
        let chats = [chat(["nyx"], "/work/a", 9), chat(["lyra"], "/work/a", 8), chat(["gone"], "/work/a", 7),
                     chat(["nyx"], "/work/removed", 6), chat(["nyx"], nil, 5), chat(["nyx", "lyra"], "/work/a", 4)]
        let membership = ProjectMembershipIndex(familiarIDsByProjectID: ["a": ["nyx"]])
        func ids(loaded: Bool, fixed: String? = nil) -> [String] {
            NewChatSuggestion.recent(from: chats, familiars: familiars, projects: projects, membership: membership,
                                     membershipLoaded: loaded, fixedFamiliarId: fixed).map(\.id)
        }
        XCTAssertEqual(ids(loaded: true), ["nyx|a"], "no access, missing familiar, moved project, no project and groups are left out")
        XCTAssertEqual(ids(loaded: false), [], "unknown access offers nothing")
        XCTAssertEqual(ids(loaded: true, fixed: "lyra"), [], "a fixed familiar is never swapped for another")
    }

    /// Reads the same list the person sees, so nothing hidden there comes back here.
    @MainActor
    func testOnlyChatsFromTheListAreOffered() {
        let direct = ChatThread(id: "direct", title: "Direct", familiarIds: ["nyx"], projectRoot: "/work/a")
        let archived = ChatThread(id: "archived", title: "Old", familiarIds: ["nyx"], projectRoot: "/work/old")
        archived.archived = true
        let group = ChatThread(id: "group", title: "Group", familiarIds: ["nyx", "lyra"], projectRoot: "/work/group")
        group.sessionIds = ["nyx": "s1", "lyra": "s2"]
        let list = ChatListSnapshot(threads: [direct, archived, group], sessions: [
            SessionRow(id: "s1", title: "Nyx turn", familiarId: "nyx", projectRoot: "/work/group"),
            SessionRow(id: "s2", title: "Lyra turn", familiarId: "lyra", projectRoot: "/work/group"),
        ], familiars: [], includeArchived: true)
        let chats = NewChatSuggestion.chats(in: list)
        XCTAssertEqual(Set(chats.map { $0.projectRoot }), ["/work/a", "/work/group"], "archived chats are left out")
        XCTAssertEqual(chats.filter { $0.projectRoot == "/work/group" }.map { $0.familiarIds.count }, [2],
                       "a group's member sessions never look like direct chats")
    }
}
