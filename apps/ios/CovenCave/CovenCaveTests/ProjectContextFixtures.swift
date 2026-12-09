import Foundation
@testable import CovenCave

func makeProject(
    _ id: String,
    _ name: String,
    root: String? = nil,
    updatedAt: String? = nil,
    access: ProjectAccessLevel? = nil
) -> ProjectInfo {
    ProjectInfo(id: id, name: name, root: root ?? "/repos/\(id)", updatedAt: updatedAt, access: access)
}

func makeFamiliar(_ id: String, _ name: String) -> Familiar {
    Familiar(id: id, displayName: name)
}

func makeSession(
    _ id: String,
    familiarId: String?,
    projectRoot: String?,
    updatedAt: String? = nil,
    archivedAt: String? = nil,
    origin: String? = nil,
    generated: Bool? = nil
) -> SessionRow {
    SessionRow(
        id: id,
        title: id,
        familiarId: familiarId,
        updatedAt: updatedAt,
        archivedAt: archivedAt,
        projectRoot: projectRoot,
        origin: origin,
        generated: generated
    )
}

func makeCard(
    _ id: String,
    familiarId: String?,
    projectId: String?,
    sessionId: String? = nil,
    createdAt: String? = nil,
    updatedAt: String? = nil
) -> BoardCard {
    BoardCard(
        id: id,
        title: id,
        statusRaw: "backlog",
        priorityRaw: "medium",
        familiarId: familiarId,
        projectId: projectId,
        sessionId: sessionId,
        createdAt: createdAt,
        updatedAt: updatedAt
    )
}

func fixtureISO(_ seconds: TimeInterval) -> String {
    PermissionModels.isoFormatter.string(from: Date(timeIntervalSince1970: seconds))
}
