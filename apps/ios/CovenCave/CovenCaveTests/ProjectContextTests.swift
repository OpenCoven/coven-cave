import XCTest
@testable import CovenCave

@MainActor
final class ProjectContextTests: XCTestCase {
    private func thread(
        _ title: String,
        familiarIds: [String],
        projectRoot: String?,
        updatedAt: Date = .distantPast
    ) -> ChatThread {
        let thread = ChatThread(title: title, familiarIds: familiarIds, projectRoot: projectRoot)
        thread.updatedAt = updatedAt
        return thread
    }

    func testProjectContextAccessorsAndCodableRoundTrip() throws {
        let context = ProjectContext.project(makeProject("cave", "Coven Cave"))

        XCTAssertEqual(context.id, "project:cave")
        XCTAssertEqual(context.projectId, "cave")
        XCTAssertEqual(context.root, "/repos/cave")
        XCTAssertEqual(context.displayName, "Coven Cave")

        let decoded = try JSONDecoder().decode(
            ProjectContext.self,
            from: JSONEncoder().encode(context)
        )
        XCTAssertEqual(decoded, context)

        XCTAssertEqual(ProjectContext.unassigned.id, "unassigned")
        XCTAssertNil(ProjectContext.unassigned.projectId)
        XCTAssertNil(ProjectContext.unassigned.root)
        XCTAssertEqual(ProjectContext.unassigned.displayName, "Unassigned")
    }

    func testMembershipIndexBuildsFromDirectAndGroupAccess() {
        let index = ProjectMembershipIndex.build(
            projects: [
                makeProject("cave", "Cave"),
                makeProject("docs", "Docs"),
            ],
            familiars: [
                makeFamiliar("nova", "Nova"),
                makeFamiliar("sage", "Sage"),
            ],
            directGrants: [
                ProjectGrant(familiarId: "nova", projectId: "cave", access: .read),
            ],
            groups: [
                FamiliarAccessGroup(
                    id: "g1",
                    name: "Docs",
                    description: nil,
                    memberFamiliarIds: ["sage"],
                    projectGrants: [GroupProjectGrant(projectId: "docs", access: .write)]
                ),
                FamiliarAccessGroup(
                    id: "g2",
                    name: "Ignored",
                    description: nil,
                    memberFamiliarIds: ["ember"],
                    projectGrants: [GroupProjectGrant(projectId: "cave", access: .read)]
                ),
            ]
        )

        XCTAssertEqual(index.familiarIDs(forProjectID: "cave"), Set(["nova"]))
        XCTAssertEqual(index.familiarIDs(forProjectID: "docs"), Set(["sage"]))
        XCTAssertTrue(index.contains("nova", inProjectID: "cave"))
        XCTAssertFalse(index.contains("sage", inProjectID: "cave"))
    }

    func testMembershipIndexGivesTheSupremeFamiliarOnlyItsRealGrants() {
        // #6526: the desktop server uses only direct and group grants, so a
        // supreme familiar is a member exactly where it holds one.
        let index = ProjectMembershipIndex.build(
            projects: [makeProject("cave", "Cave"), makeProject("docs", "Docs")],
            familiars: [makeFamiliar("supreme", "Supreme")],
            directGrants: [ProjectGrant(familiarId: "supreme", projectId: "cave", access: .read)],
            groups: []
        )

        XCTAssertEqual(index.projectIDs(forFamiliarID: "supreme"), ["cave"])
        XCTAssertFalse(index.contains("supreme", inProjectID: "docs"))
    }

    func testMembershipIndexDoesNotInferRegisteredAccessFromActivity() {
        let index = ProjectMembershipIndex.build(
            projects: [makeProject("cave", "Cave")],
            familiars: [makeFamiliar("nova", "Nova")],
            directGrants: [],
            groups: []
        )

        XCTAssertTrue(index.familiarIDs(forProjectID: "cave").isEmpty)
        XCTAssertEqual(
            ProjectContext.unassignedFamiliarIDs(
                threads: [thread("Offline", familiarIds: ["nova"], projectRoot: nil)],
                sessions: [],
                tasks: [],
                registeredProjects: [makeProject("cave", "Cave")]
            ),
            ["nova"]
        )
    }

    func testDefaultSelectionRestoresCurrentRegisteredProjectBeforeOtherFallbacks() {
        let selection = ProjectContext.defaultSelection(
            restored: .project(makeProject("cave", "Old Name", root: "/old/root")),
            projects: [
                makeProject("docs", "Docs"),
                makeProject("cave", "Coven Cave"),
            ],
            threads: [
                thread(
                    "Docs thread",
                    familiarIds: ["sage"],
                    projectRoot: "/repos/docs",
                    updatedAt: Date(timeIntervalSince1970: 2)
                ),
            ],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("cave", "Coven Cave")))
    }

    func testDefaultSelectionRestoresUnassignedWhenArtifactsStillExist() {
        let selection = ProjectContext.defaultSelection(
            restored: .unassigned,
            projects: [makeProject("cave", "Coven Cave")],
            threads: [thread("Offline", familiarIds: ["nova"], projectRoot: nil)],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(selection, .unassigned)
    }

    func testDefaultSelectionRestoresUnassignedWhenUnregisteredOrTraversalRootsStillExist() {
        let selection = ProjectContext.defaultSelection(
            restored: .unassigned,
            projects: [makeProject("cave", "Coven Cave")],
            threads: [thread("Unknown", familiarIds: ["nova"], projectRoot: "/repos/ghost")],
            sessions: [
                makeSession(
                    "traversal",
                    familiarId: "sage",
                    projectRoot: "/repos/cave/.worktrees/feat-cave/../../escape"
                ),
            ],
            tasks: []
        )

        XCTAssertEqual(selection, .unassigned)
    }

    func testDefaultSelectionUsesMostRecentRegisteredThreadRootAfterInvalidRestore() {
        let selection = ProjectContext.defaultSelection(
            restored: .project(makeProject("missing", "Missing")),
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [
                thread(
                    "Unregistered",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/missing",
                    updatedAt: Date(timeIntervalSince1970: 3)
                ),
                thread(
                    "Zulu",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/zulu",
                    updatedAt: Date(timeIntervalSince1970: 2)
                ),
                thread(
                    "Alpha",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/alpha",
                    updatedAt: Date(timeIntervalSince1970: 1)
                ),
            ],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("zulu", "Zulu")))
    }

    func testDefaultSelectionResolvesTrailingSlashBackslashAndWorktreeThreadRoots() {
        let selection = ProjectContext.defaultSelection(
            restored: .project(makeProject("missing", "Missing")),
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [
                thread(
                    "Missing",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/missing",
                    updatedAt: Date(timeIntervalSince1970: 4)
                ),
                thread(
                    "Zulu",
                    familiarIds: ["nova"],
                    projectRoot: "\\repos\\zulu\\",
                    updatedAt: Date(timeIntervalSince1970: 3)
                ),
                thread(
                    "Alpha worktree",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/alpha/.worktrees/feat-alpha/",
                    updatedAt: Date(timeIntervalSince1970: 2)
                ),
            ],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("zulu", "Zulu")))
    }

    func testDefaultSelectionChoosesLongestRegisteredRootWhenWorktreeRootsNest() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("parent", "Parent", root: "/repos/cave"),
                makeProject("nested", "Nested", root: "/repos/cave/.worktrees/feature"),
            ],
            threads: [
                thread(
                    "Nested worktree",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feature/.worktrees/fix/",
                    updatedAt: Date(timeIntervalSince1970: 1)
                ),
            ],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(
            selection,
            .project(makeProject("nested", "Nested", root: "/repos/cave/.worktrees/feature"))
        )
    }

    func testDefaultSelectionSkipsTraversalLikeWorktreeRoots() {
        let selection = ProjectContext.defaultSelection(
            restored: .project(makeProject("missing", "Missing")),
            projects: [
                makeProject("alpha", "Alpha", root: "/work/alpha"),
                makeProject("zulu", "Zulu", root: "/work/zulu"),
            ],
            threads: [
                thread(
                    "Traversal slash",
                    familiarIds: ["nova"],
                    projectRoot: "/work/alpha/.worktrees/feat-x/../../escape",
                    updatedAt: Date(timeIntervalSince1970: 4)
                ),
                thread(
                    "Traversal backslash",
                    familiarIds: ["nova"],
                    projectRoot: "\\work\\alpha\\.worktrees\\feat-x\\..\\..\\escape",
                    updatedAt: Date(timeIntervalSince1970: 3)
                ),
                thread(
                    "Zulu",
                    familiarIds: ["nova"],
                    projectRoot: "/work/zulu",
                    updatedAt: Date(timeIntervalSince1970: 2)
                ),
            ],
            sessions: [],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("zulu", "Zulu", root: "/work/zulu")))
    }

    func testDefaultSelectionCanDelayAlphabeticalFallbackUntilHistoryHydrates() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [],
            sessions: [],
            tasks: [],
            allowAlphabeticalFallback: false
        )

        XCTAssertNil(selection)
    }

    func testDefaultSelectionUsesMostRecentVisibleServerSessionBeforeAlphabeticalFallback() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [],
            sessions: [
                makeSession(
                    "generated",
                    familiarId: "nova",
                    projectRoot: "/repos/zulu",
                    updatedAt: fixtureISO(40),
                    generated: true
                ),
                makeSession(
                    "archived",
                    familiarId: "nova",
                    projectRoot: "/repos/zulu",
                    updatedAt: fixtureISO(30),
                    archivedAt: fixtureISO(45)
                ),
                makeSession(
                    "missing",
                    familiarId: "nova",
                    projectRoot: "/repos/missing",
                    updatedAt: fixtureISO(20)
                ),
                makeSession(
                    "alpha",
                    familiarId: "nova",
                    projectRoot: "/repos/alpha",
                    updatedAt: fixtureISO(10)
                ),
            ],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("alpha", "Alpha")))
    }

    func testDefaultSelectionUsesMostRecentRegisteredTaskBeforeAlphabeticalFallback() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [],
            sessions: [],
            tasks: [
                makeCard("ghost", familiarId: "nova", projectId: "ghost", updatedAt: fixtureISO(50)),
                makeCard("alpha-task", familiarId: "nova", projectId: "alpha", updatedAt: fixtureISO(10)),
                makeCard("zulu-task", familiarId: "nova", projectId: "zulu", updatedAt: fixtureISO(20)),
            ]
        )

        XCTAssertEqual(selection, .project(makeProject("zulu", "Zulu")))
    }

    func testDefaultSelectionFallsBackToTaskCreatedAtWhenUpdatedAtIsMissing() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [],
            sessions: [],
            tasks: [
                makeCard("ghost", familiarId: "nova", projectId: "ghost", createdAt: fixtureISO(40)),
                makeCard("alpha-task", familiarId: "nova", projectId: "alpha", createdAt: fixtureISO(10)),
                makeCard("zulu-task", familiarId: "nova", projectId: "zulu", createdAt: fixtureISO(20)),
            ]
        )

        XCTAssertEqual(selection, .project(makeProject("zulu", "Zulu")))
    }

    func testDefaultSelectionPrefersVisibleServerSessionProjectOverNewerTaskHistory() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [],
            sessions: [
                makeSession(
                    "alpha-session",
                    familiarId: "nova",
                    projectRoot: "/repos/alpha",
                    updatedAt: fixtureISO(10)
                ),
            ],
            tasks: [
                makeCard("zulu-task", familiarId: "nova", projectId: "zulu", updatedAt: fixtureISO(100)),
            ]
        )

        XCTAssertEqual(selection, .project(makeProject("alpha", "Alpha")))
    }

    func testDefaultSelectionPrefersLocalThreadProjectOverNewerVisibleServerSession() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [
                thread(
                    "Alpha local",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/alpha",
                    updatedAt: Date(timeIntervalSince1970: 1)
                ),
            ],
            sessions: [
                makeSession(
                    "zulu-session",
                    familiarId: "nova",
                    projectRoot: "/repos/zulu",
                    updatedAt: fixtureISO(100)
                ),
            ],
            tasks: []
        )

        XCTAssertEqual(selection, .project(makeProject("alpha", "Alpha")))
    }

    func testDefaultSelectionPrefersLocalThreadProjectOverNewerTaskHistory() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("alpha", "Alpha"),
                makeProject("zulu", "Zulu"),
            ],
            threads: [
                thread(
                    "Alpha local",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/alpha",
                    updatedAt: Date(timeIntervalSince1970: 1)
                ),
            ],
            sessions: [],
            tasks: [
                makeCard("zulu-task", familiarId: "nova", projectId: "zulu", updatedAt: fixtureISO(100)),
            ]
        )

        XCTAssertEqual(selection, .project(makeProject("alpha", "Alpha")))
    }

    func testDefaultSelectionUsesAlphabeticalRegisteredProjectBeforeUnassignedFallback() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [
                makeProject("zulu", "Zulu"),
                makeProject("alpha", "Alpha"),
            ],
            threads: [],
            sessions: [makeSession("session", familiarId: "nova", projectRoot: nil)],
            tasks: [makeCard("task", familiarId: "nova", projectId: nil)]
        )

        XCTAssertEqual(selection, .project(makeProject("alpha", "Alpha")))
    }

    func testDefaultSelectionUsesUnassignedOnlyWhenNoRegisteredFallbackExists() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [],
            threads: [thread("Offline", familiarIds: ["nova"], projectRoot: nil)],
            sessions: [makeSession("session", familiarId: "sage", projectRoot: nil)],
            tasks: [makeCard("task", familiarId: "ember", projectId: nil)]
        )

        XCTAssertEqual(selection, .unassigned)
    }

    func testDefaultSelectionTreatsDeletedTaskProjectsAsUnassignedWhenCatalogIsEmpty() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [],
            threads: [],
            sessions: [],
            tasks: [makeCard("task", familiarId: "ember", projectId: "deleted-project")]
        )

        XCTAssertEqual(selection, .unassigned)
    }

    func testDefaultSelectionReturnsNilWithoutRegisteredOrUnassignedArtifacts() {
        let selection = ProjectContext.defaultSelection(
            restored: nil,
            projects: [],
            threads: [],
            sessions: [],
            tasks: []
        )

        XCTAssertNil(selection)
    }

    func testProjectScopeNormalizesThreadAndSessionRootsBeforeMatching() {
        let context = ProjectContext.project(makeProject("windows", "Windows", root: "C:/repos/cave"))

        XCTAssertTrue(
            context.matches(
                thread: thread("Thread", familiarIds: ["nova"], projectRoot: "C:\\repos\\cave\\")
            )
        )
        XCTAssertTrue(
            context.matches(
                session: makeSession("session", familiarId: "nova", projectRoot: "C:\\repos\\cave\\")
            )
        )
    }

    func testProjectScopeResolvesWorktreeRootsBackToRegisteredProject() {
        let context = ProjectContext.project(makeProject("cave", "Cave"))

        XCTAssertTrue(context.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/repos/cave")))
        XCTAssertTrue(context.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/repos/cave/")))
        XCTAssertTrue(
            context.matches(
                thread: thread(
                    "Thread",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feat-cave/"
                )
            )
        )
        XCTAssertFalse(context.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/repos/cave/child")))
        XCTAssertFalse(
            context.matches(
                thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/repos/cave/.worktrees")
            )
        )
        XCTAssertTrue(context.matches(session: makeSession("session", familiarId: "nova", projectRoot: "/repos/cave")))
        XCTAssertTrue(
            context.matches(
                session: makeSession(
                    "session",
                    familiarId: "nova",
                    projectRoot: "/repos/cave/.worktrees/feat-cave/inner"
                )
            )
        )
        XCTAssertFalse(context.matches(session: makeSession("session", familiarId: "nova", projectRoot: nil)))
    }

    func testRootProjectsResolveTheirWorktreesWithoutADoubledSlash() {
        // A normalized root keeps its trailing slash, so a drive-root project
        // looked for worktrees under "C://.worktrees/" and read them as
        // Unassigned (#5828).
        let drive = ProjectContext.project(makeProject("drive", "Drive", root: "C:/"))
        XCTAssertTrue(drive.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "C:/.worktrees/feat")))
        XCTAssertTrue(drive.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "C:\\.worktrees\\feat\\")))
        XCTAssertTrue(drive.matches(session: makeSession("session", familiarId: "nova", projectRoot: "C:/.worktrees/feat/inner")))
        XCTAssertFalse(drive.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "C:/.worktrees")))
        XCTAssertFalse(drive.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "C:/elsewhere")))

        let posixRoot = ProjectContext.project(makeProject("root", "Root", root: "/"))
        XCTAssertTrue(posixRoot.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/.worktrees/feat")))

        let share = ProjectContext.project(makeProject("share", "Share", root: "//server/share"))
        XCTAssertTrue(share.matches(thread: thread("Thread", familiarIds: ["nova"], projectRoot: "//server/share/.worktrees/feat")))
    }

    func testRegisteredProjectScopeAssignsNestedProjectAndWorktreeToSingleWinningContext() {
        let parent = makeProject("parent", "Parent", root: "/repos/cave")
        let nested = makeProject("nested", "Nested", root: "/repos/cave/.worktrees/feature")
        let registeredProjects = [parent, nested]
        let parentContext = ProjectContext.project(parent)
        let nestedContext = ProjectContext.project(nested)

        XCTAssertFalse(
            parentContext.matches(
                thread: thread(
                    "Nested project thread",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feature"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertTrue(
            nestedContext.matches(
                thread: thread(
                    "Nested project thread",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feature"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertFalse(
            parentContext.matches(
                thread: thread(
                    "Nested worktree thread",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feature/.worktrees/fix"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertTrue(
            nestedContext.matches(
                thread: thread(
                    "Nested worktree thread",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feature/.worktrees/fix"
                ),
                registeredProjects: registeredProjects
            )
        )

        XCTAssertFalse(
            parentContext.matches(
                session: makeSession(
                    "nested-project-session",
                    familiarId: "nova",
                    projectRoot: "/repos/cave/.worktrees/feature"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertTrue(
            nestedContext.matches(
                session: makeSession(
                    "nested-project-session",
                    familiarId: "nova",
                    projectRoot: "/repos/cave/.worktrees/feature"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertFalse(
            parentContext.matches(
                session: makeSession(
                    "nested-worktree-session",
                    familiarId: "nova",
                    projectRoot: "/repos/cave/.worktrees/feature/.worktrees/fix/inner"
                ),
                registeredProjects: registeredProjects
            )
        )
        XCTAssertTrue(
            nestedContext.matches(
                session: makeSession(
                    "nested-worktree-session",
                    familiarId: "nova",
                    projectRoot: "/repos/cave/.worktrees/feature/.worktrees/fix/inner"
                ),
                registeredProjects: registeredProjects
            )
        )
    }

    func testProjectScopeRejectsTraversalLikeWorktreeRoots() {
        let context = ProjectContext.project(makeProject("alpha", "Alpha", root: "/work/alpha"))

        XCTAssertFalse(
            context.matches(
                thread: thread(
                    "Traversal slash",
                    familiarIds: ["nova"],
                    projectRoot: "/work/alpha/.worktrees/feat-x/../../escape"
                )
            )
        )
        XCTAssertFalse(
            context.matches(
                session: makeSession(
                    "session",
                    familiarId: "nova",
                    projectRoot: "\\work\\alpha\\.worktrees\\feat-x\\..\\..\\escape"
                )
            )
        )
    }

    func testProjectScopeKeepsFilesystemRootWorktreeHandling() {
        let context = ProjectContext.project(makeProject("root", "Root", root: "/"))

        XCTAssertTrue(
            context.matches(
                thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/.worktrees/feat-root/")
            )
        )
        XCTAssertTrue(
            context.matches(
                session: makeSession(
                    "session",
                    familiarId: "nova",
                    projectRoot: "/.worktrees/feat-root/inner"
                )
            )
        )
        XCTAssertFalse(
            context.matches(
                thread: thread("Thread", familiarIds: ["nova"], projectRoot: "/.worktrees")
            )
        )
    }

    func testProjectScopeMatchesTaskProjectIdsExactly() {
        let context = ProjectContext.project(makeProject("cave", "Cave"))
        let projects = [makeProject("cave", "Cave")]

        XCTAssertTrue(
            context.matches(
                task: makeCard("task", familiarId: "nova", projectId: "cave"),
                registeredProjects: projects
            )
        )
        XCTAssertFalse(
            context.matches(
                task: makeCard("task", familiarId: "nova", projectId: "docs"),
                registeredProjects: projects
            )
        )
        XCTAssertFalse(
            context.matches(
                task: makeCard("task", familiarId: "nova", projectId: " cave "),
                registeredProjects: projects
            )
        )
    }

    func testUnassignedScopeMatchesNilAndEmptyProjectFields() {
        let context = ProjectContext.unassigned
        let projects = [makeProject("cave", "Cave")]

        XCTAssertTrue(
            context.matches(
                thread: thread("Offline", familiarIds: ["nova"], projectRoot: nil),
                registeredProjects: projects
            )
        )
        XCTAssertTrue(
            context.matches(
                thread: thread("Offline", familiarIds: ["nova"], projectRoot: "  "),
                registeredProjects: projects
            )
        )
        XCTAssertFalse(
            context.matches(
                thread: thread("Bound", familiarIds: ["nova"], projectRoot: "/repos/cave"),
                registeredProjects: projects
            )
        )

        XCTAssertTrue(
            context.matches(
                session: makeSession("session", familiarId: "sage", projectRoot: nil),
                registeredProjects: projects
            )
        )
        XCTAssertTrue(
            context.matches(
                session: makeSession("session", familiarId: "sage", projectRoot: ""),
                registeredProjects: projects
            )
        )
        XCTAssertFalse(
            context.matches(
                session: makeSession("session", familiarId: "sage", projectRoot: "/repos/cave"),
                registeredProjects: projects
            )
        )

        XCTAssertTrue(context.matches(task: makeCard("task", familiarId: "ember", projectId: nil)))
        XCTAssertTrue(context.matches(task: makeCard("task", familiarId: "ember", projectId: " ")))
        XCTAssertFalse(context.matches(task: makeCard("task", familiarId: "ember", projectId: "cave")))
        XCTAssertTrue(
            context.matches(
                task: makeCard("task", familiarId: "ember", projectId: "deleted-project"),
                registeredProjects: projects
            )
        )
    }

    func testUnassignedScopeMatchesUnregisteredAndTraversalRootsAgainstRegisteredProjects() {
        let context = ProjectContext.unassigned
        let projects = [makeProject("cave", "Cave")]

        XCTAssertTrue(
            context.matches(
                thread: thread("Unknown", familiarIds: ["nova"], projectRoot: "/repos/ghost"),
                registeredProjects: projects
            )
        )
        XCTAssertTrue(
            context.matches(
                thread: thread(
                    "Orphan worktree",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/ghost/.worktrees/feat-ghost"
                ),
                registeredProjects: projects
            )
        )
        XCTAssertTrue(
            context.matches(
                thread: thread(
                    "Traversal",
                    familiarIds: ["nova"],
                    projectRoot: "/repos/cave/.worktrees/feat-cave/../../escape"
                ),
                registeredProjects: projects
            )
        )
        XCTAssertTrue(
            context.matches(
                session: makeSession(
                    "session",
                    familiarId: "sage",
                    projectRoot: "\\repos\\ghost\\.worktrees\\feat-ghost\\..\\..\\escape"
                ),
                registeredProjects: projects
            )
        )
    }

    func testUnassignedFamiliarIDsIncludeOnlyUnassignedArtifacts() {
        let ids = ProjectContext.unassignedFamiliarIDs(
            threads: [
                thread("Offline", familiarIds: ["nova", "sage"], projectRoot: nil),
                thread("Unknown", familiarIds: ["lyra"], projectRoot: "/repos/ghost"),
                thread(
                    "Traversal",
                    familiarIds: ["moss"],
                    projectRoot: "/repos/cave/.worktrees/feat-cave/../../escape"
                ),
                thread("Bound", familiarIds: ["ember"], projectRoot: "/repos/cave"),
            ],
            sessions: [
                makeSession("projectless-session", familiarId: "nyx", projectRoot: ""),
                makeSession(
                    "orphan-worktree-session",
                    familiarId: "sol",
                    projectRoot: "/repos/ghost/.worktrees/feat-ghost"
                ),
                makeSession("bound-session", familiarId: "ember", projectRoot: "/repos/cave"),
                makeSession("blank-session", familiarId: " ", projectRoot: nil),
            ],
            tasks: [
                makeCard("projectless-task", familiarId: "moss", projectId: nil),
                makeCard("deleted-project-task", familiarId: "rune", projectId: "deleted-project"),
                makeCard("bound-task", familiarId: "ember", projectId: "cave"),
                makeCard("blank-task", familiarId: "", projectId: ""),
            ],
            registeredProjects: [makeProject("cave", "Cave")]
        )

        XCTAssertEqual(ids, ["nova", "sage", "lyra", "moss", "nyx", "sol", "rune"])
    }
}
