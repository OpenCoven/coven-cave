import SwiftUI

struct TasksView: View {
    @Environment(AppModel.self) private var app
    @AppStorage("cave.tasks.groupBy") private var groupByRaw = GroupBy.familiar.rawValue
    @AppStorage("cave.tasks.sortBy") private var sortByRaw = SortBy.priority.rawValue
    @AppStorage("cave.tasks.viewMode") private var viewModeRaw = ViewMode.list.rawValue
    @State private var query = ""
    /// Filters (session-scoped). Empty set = no filter on that dimension.
    @State private var statusFilter: Set<CardStatus> = []
    @State private var priorityFilter: Set<CardPriority> = []
    @State private var familiarFilter: Set<String> = []
    /// Board (kanban) card taps open the detail in a sheet — the List path uses
    /// the split-view selection, which only a `List(selection:)` can drive.
    @State private var boardDetail: BoardCard?
    /// The task shown in the detail column. On iPad this fills the detail pane
    /// beside the list; on iPhone `NavigationSplitView` collapses and selecting a
    /// row pushes the detail, so the single-column behaviour is unchanged.
    @State private var selection: BoardCard?
    /// A task awaiting delete confirmation (swipe or context menu).
    @State private var pendingDelete: BoardCard?
    @State private var showReminders = false
    @State private var collapsedSections: Set<String> = []
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    /// How the task list is partitioned into sections.
    enum GroupBy: String, CaseIterable, Identifiable {
        case status = "Status", familiar = "Familiar", priority = "Priority"
        var id: String { rawValue }
    }

    /// How the cards within each section are ordered.
    enum SortBy: String, CaseIterable, Identifiable {
        case priority = "Priority", recent = "Recent", title = "Title"
        var id: String { rawValue }
        var systemImage: String {
            switch self {
            case .priority: return "flag"
            case .recent: return "clock"
            case .title: return "textformat"
            }
        }
    }

    /// List (sections) vs Board (horizontal kanban columns). Both honor the
    /// group-by, sort, search, and filters.
    enum ViewMode: String, CaseIterable, Identifiable {
        case list = "List", board = "Board"
        var id: String { rawValue }
        var systemImage: String { self == .list ? "list.bullet" : "rectangle.split.3x1" }
    }

    static func normalizedGroupByRaw(_ rawValue: String) -> String {
        GroupBy(rawValue: rawValue)?.rawValue ?? GroupBy.familiar.rawValue
    }

    static func requestedCardToOpen(_ requested: BoardCard?, in visibleCards: [BoardCard]) -> BoardCard? {
        guard let requested else { return nil }
        return visibleCards.first { $0.id == requested.id }
    }

    private var groupBy: GroupBy {
        GroupBy(rawValue: Self.normalizedGroupByRaw(groupByRaw)) ?? .familiar
    }
    private var sortBy: SortBy { SortBy(rawValue: sortByRaw) ?? .priority }
    private var viewMode: ViewMode { ViewMode(rawValue: viewModeRaw) ?? .list }
    private var anyFilterActive: Bool {
        !statusFilter.isEmpty || !priorityFilter.isEmpty || !familiarFilter.isEmpty
    }

    private var visibleTaskLabel: String {
        filtered.count == 1 ? "1 task" : "\(filtered.count) tasks"
    }

    /// While Enhance runs, the title's detail line shows its progress.
    private var titleDetail: String {
        guard let tally = app.enhanceTasksTally else { return visibleTaskLabel }
        return tally.total > 0 ? "Enhancing \(tally.reached)/\(tally.total)" : "Enhancing…"
    }

    private var groupBySelection: Binding<String> {
        Binding(
            get: { Self.normalizedGroupByRaw(groupByRaw) },
            set: { groupByRaw = Self.normalizedGroupByRaw($0) }
        )
    }

    private var visibleTaskIds: [String] {
        app.projectTasks.map(\.id)
    }

    private var compactDetail: Binding<BoardCard?> {
        Binding(
            get: {
                if let boardDetail { return boardDetail }
                guard horizontalSizeClass != .regular, app.tasksLoaded else { return nil }
                return Self.requestedCardToOpen(app.cardToOpen, in: app.projectTasks)
            },
            set: { card in
                let wasPresentingBoardDetail = boardDetail != nil
                let consumesRequestedCard = card == nil
                    && horizontalSizeClass != .regular
                    && !wasPresentingBoardDetail
                boardDetail = card
                if consumesRequestedCard {
                    app.cardToOpen = nil
                }
            }
        )
    }

    var body: some View {
        NavigationSplitView {
            content
                .navigationTitle("Tasks")
                .navigationBarTitleDisplayMode(.inline)
                .searchable(text: $query, prompt: "Search tasks…")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { app.navigationDrawerOpen = true } label: {
                            Image(systemName: "line.3.horizontal")
                        }
                        .accessibilityLabel("Open navigation")
                    }
                    ToolbarItem(placement: .principal) {
                        EditorialSurfaceTitle(title: "Tasks", detail: titleDetail)
                    }
                    ToolbarItem(placement: .topBarTrailing) { filterMenu }
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Picker("View", selection: $viewModeRaw) {
                                ForEach(ViewMode.allCases) { m in
                                    Label(m.rawValue, systemImage: m.systemImage).tag(m.rawValue)
                                }
                            }
                            Picker("Sort by", selection: $sortByRaw) {
                                ForEach(SortBy.allCases) { s in
                                    Label(s.rawValue, systemImage: s.systemImage).tag(s.rawValue)
                                }
                            }
                            // Each open task's assigned familiar reviews it,
                            // then updates or closes it (#5652).
                            Section {
                                Button {
                                    app.enhanceAllTasks()
                                } label: {
                                    Label(
                                        app.enhancingTasks ? "Enhancing tasks…" : "Enhance tasks",
                                        systemImage: "sparkles"
                                    )
                                }
                                .disabled(app.enhancingTasks)
                                .accessibilityHint("Each assigned familiar reviews its open tasks, then updates or closes them")
                            }
                        } label: {
                            Label("View options", systemImage: "ellipsis.circle")
                        }
                    }
                }
                .refreshable { await app.loadTasks() }
                .task {
                    migrateLegacyGroupByIfNeeded()
                    if !app.tasksLoaded { await app.loadTasks() }
                    if !app.projectsLoaded { await app.loadProjects() }
                }
                .safeAreaInset(edge: .top) { groupBar }
                .onAppear(perform: deferRequestedCardOpen)
                // A chat asked to open one of its linked tasks.
                .onChange(of: app.cardToOpen) { _, _ in deferRequestedCardOpen() }
                .onChange(of: visibleTaskIds) { _, _ in
                    deferRequestedCardOpen()
                    reconcileScopedSelection()
                }
                .confirmationDialog("Delete this task?",
                                    isPresented: deleteDialogBinding,
                                    titleVisibility: .visible,
                                    presenting: pendingDelete) { card in
                    Button("Delete", role: .destructive) { Task { await app.deleteTask(card) } }
                    Button("Cancel", role: .cancel) {}
                } message: { card in Text(card.title) }
                .sidebarColumn()
        } detail: {
            Group {
                if let selection {
                    NavigationStack { TaskDetailView(card: selection) }
                } else {
                    ContentUnavailableView {
                        Label("Select a task", systemImage: "checklist")
                    } description: {
                        Text("Pick a task to see its details and steps.")
                    }
                }
            }
            .splitDetailColumn()
        }
        // Keep the task list visible beside the detail on iPad rather than letting
        // the detail take over; on iPhone the split view still collapses to a stack.
        .navigationSplitViewStyle(.balanced)
        .sheet(item: compactDetail) { card in
            NavigationStack { TaskDetailView(card: card) }
        }
    }

    private var deleteDialogBinding: Binding<Bool> {
        Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })
    }

    /// Status / priority / delete actions, shared by the row context menu and
    /// the detail-view toolbar menu.
    @ViewBuilder private func taskMenu(_ card: BoardCard) -> some View {
        Menu {
            ForEach(CardStatus.allCases, id: \.self) { status in
                Button {
                    app.requestTaskStatus(card, status)
                } label: {
                    Label(status.label, systemImage: card.status == status ? "checkmark" : status.systemImage)
                }
            }
        } label: { Label("Status", systemImage: "circle.dashed") }

        Menu {
            ForEach(CardPriority.allCases, id: \.self) { priority in
                Button {
                    app.requestTaskPriority(card, priority)
                } label: {
                    Label(priority.label, systemImage: card.priority == priority ? "checkmark" : "flag")
                }
            }
        } label: { Label("Priority", systemImage: "flag") }

        Divider()
        Button(role: .destructive) { pendingDelete = card } label: {
            Label("Delete", systemImage: "trash")
        }
    }

    /// Status / priority / familiar filters, applied to both List and Board.
    @ViewBuilder private var filterMenu: some View {
        Menu {
            if anyFilterActive {
                Button(role: .destructive) { clearFilters() } label: {
                    Label("Clear filters", systemImage: "xmark.circle")
                }
                Divider()
            }
            Menu {
                ForEach(CardStatus.allCases, id: \.self) { s in
                    Button { toggleStatus(s) } label: {
                        Label(s.label, systemImage: statusFilter.contains(s) ? "checkmark" : s.systemImage)
                    }
                }
            } label: { Label(statusFilter.isEmpty ? "Status" : "Status (\(statusFilter.count))", systemImage: "circle.dashed") }
            Menu {
                ForEach(CardPriority.allCases, id: \.self) { p in
                    Button { togglePriority(p) } label: {
                        Label(p.label, systemImage: priorityFilter.contains(p) ? "checkmark" : "flag")
                    }
                }
            } label: { Label(priorityFilter.isEmpty ? "Priority" : "Priority (\(priorityFilter.count))", systemImage: "flag") }
            if !app.projectFamiliars.isEmpty {
                Menu {
                    ForEach(app.projectFamiliars) { f in
                        Button { toggleFamiliar(f.id) } label: {
                            Label(f.displayName, systemImage: familiarFilter.contains(f.id) ? "checkmark" : "person")
                        }
                    }
                } label: { Label(familiarFilter.isEmpty ? "Familiar" : "Familiar (\(familiarFilter.count))", systemImage: "person.circle") }
            }
        } label: {
            Label("Filter", systemImage: anyFilterActive ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
    }

    private func toggleStatus(_ s: CardStatus) {
        if statusFilter.contains(s) { statusFilter.remove(s) } else { statusFilter.insert(s) }
    }
    private func togglePriority(_ p: CardPriority) {
        if priorityFilter.contains(p) { priorityFilter.remove(p) } else { priorityFilter.insert(p) }
    }
    private func toggleFamiliar(_ id: String) {
        if familiarFilter.contains(id) { familiarFilter.remove(id) } else { familiarFilter.insert(id) }
    }
    private func clearFilters() {
        statusFilter = []; priorityFilter = []; familiarFilter = []
    }

    private func migrateLegacyGroupByIfNeeded() {
        let normalized = Self.normalizedGroupByRaw(groupByRaw)
        if groupByRaw != normalized {
            groupByRaw = normalized
        }
    }

    private func reconcileScopedSelection() {
        let visibleIds = Set(app.projectTasks.map(\.id))
        if let selection, !visibleIds.contains(selection.id) {
            self.selection = nil
        }
        if let boardDetail, !visibleIds.contains(boardDetail.id) {
            self.boardDetail = nil
        }
    }

    private func deferRequestedCardOpen() {
        Task { @MainActor in
            await Task.yield()
            openRequestedCard()
        }
    }

    /// Consume a cross-destination "open this task" intent set by `requestOpenTask`.
    private func openRequestedCard() {
        guard app.tasksLoaded else { return }
        guard let card = Self.requestedCardToOpen(app.cardToOpen, in: app.projectTasks) else {
            return
        }
        if horizontalSizeClass == .regular {
            if selection?.id != card.id { selection = card }
            app.cardToOpen = nil
        } else {
            return
        }
    }


    private var groupBar: some View {
        Picker("Group by", selection: groupBySelection) {
            ForEach(GroupBy.allCases) { g in Text(g.rawValue).tag(g.rawValue) }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .glassBar()
    }

    @ViewBuilder private var content: some View {
        if !app.tasksLoaded {
            ProgressView().controlSize(.large)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = app.tasksError, app.projectTasks.isEmpty {
            ContentUnavailableView {
                Label("Couldn’t load tasks", systemImage: "exclamationmark.triangle")
            } description: { Text(error) } actions: {
                Button("Retry") { Task { await app.loadTasks() } }.buttonStyle(.borderedProminent)
            }
        } else if sections.isEmpty {
            emptyState
        } else if viewMode == .board {
            kanbanBoard
        } else {
            taskList
        }
    }

    // MARK: - Board (kanban)

    /// Horizontally-scrolling columns, one per current group (status by default),
    /// reusing the same `sections` as the list — so group-by, sort, search, and
    /// filters all apply. Tap a card for its detail; long-press for the actions.
    private var kanbanBoard: some View {
        GeometryReader { geo in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(sections) { section in
                        kanbanColumn(section, width: kanbanColumnWidth(available: geo.size.width))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
    }

    /// Fit as many 280pt-minimum columns as the pane allows (capped at the
    /// section count), then stretch them to consume the leftover width — no
    /// dead right margin on iPad/Mac.
    private func kanbanColumnWidth(available: CGFloat) -> CGFloat {
        let inset: CGFloat = 32, spacing: CGFloat = 12, minWidth: CGFloat = 280
        let usable = max(minWidth, available - inset)
        let fit = max(1, min(CGFloat(sections.count), ((usable + spacing) / (minWidth + spacing)).rounded(.down)))
        return max(minWidth, (usable - spacing * (fit - 1)) / fit)
    }

    @ViewBuilder private func kanbanColumn(_ section: TaskSection, width: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                if let image = section.systemImage { Image(systemName: image).accessibilityHidden(true) }
                Text(section.title)
                Spacer()
                Text("\(section.cards.count)").monospacedDigit()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(section.tint ?? .secondary)
            .padding(.horizontal, 4)
            .accessibilityElement(children: .combine)

            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: 8) {
                    ForEach(section.cards) { card in
                        Button {
                            // Regular width has a live detail column — use it,
                            // matching the List path; compact keeps the sheet.
                            if horizontalSizeClass == .regular { selection = card }
                            else { boardDetail = card }
                        } label: {
                            TaskRow(card: card)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .glass(.raised, cornerRadius: 12)
                        }
                        .buttonStyle(.plain)
                        .contextMenu { taskMenu(card) }
                    }
                }
                .padding(.bottom, 8)
            }
        }
        .frame(width: width)
    }

    private var taskList: some View {
        List(selection: $selection) {
            ForEach(sections) { section in
                Section {
                    if !collapsedSections.contains(section.id) {
                        ForEach(section.cards) { card in
                            TaskRow(card: card)
                                .tag(card)
                                .padding(12)
                                .glass(.raised, cornerRadius: 14)
                                .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
                                .listRowBackground(Color.clear)
                                .contextMenu { taskMenu(card) }
                            // Trailing = destructive (delete); leading = the
                            // positive quick-action (done/reopen), full-swipe to
                            // complete — matching standard iOS selection behavior.
                            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                Button(role: .destructive) { pendingDelete = card } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                Button { app.requestTaskStatus(card, card.status == .done ? .running : .done) } label: {
                                    Label(card.status == .done ? "Reopen" : "Done",
                                          systemImage: card.status == .done ? "arrow.uturn.backward" : "checkmark")
                                }
                                .tint(card.status == .done ? .orange : .green)
                            }
                        }
                    }
                } header: {
                    Button {
                        Haptics.tap()
                        if collapsedSections.contains(section.id) {
                            collapsedSections.remove(section.id)
                        } else {
                            collapsedSections.insert(section.id)
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: collapsedSections.contains(section.id) ? "chevron.right" : "chevron.down")
                                .font(.caption.weight(.bold))
                            Circle().fill(section.tint ?? .secondary).frame(width: 8, height: 8)
                            Text(section.title)
                            Spacer()
                            Text("\(section.cards.count)")
                                .font(.caption.weight(.semibold).monospacedDigit())
                                .padding(.horizontal, 7).padding(.vertical, 2)
                                .background(Color.secondary.opacity(0.14), in: Capsule())
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(section.tint ?? .secondary)
                    .accessibilityLabel("\(section.title), \(section.cards.count) tasks")
                    .accessibilityValue(collapsedSections.contains(section.id) ? "Collapsed" : "Expanded")
                }
            }
        }
        .listStyle(.plain)
        .themedListBackground()
    }

    private var emptyState: some View {
        let unfiltered = query.isEmpty && !anyFilterActive
        let emptyCopy: (title: String, message: String) = {
            switch app.projectContext {
            case .project:
                return ("No tasks", "Tasks from this project appear here.")
            case .unassigned:
                return (
                    "No recovery tasks",
                    "Projectless or unregistered tasks appear here until you move them to a project."
                )
            case nil:
                return ("No tasks", "Choose a project to load its tasks.")
            }
        }()
        return ContentUnavailableView {
            Label(unfiltered ? emptyCopy.title : "No matches", systemImage: "checkmark.circle")
        } description: {
            Text(unfiltered ? emptyCopy.message : "Try different search or filters.")
        } actions: {
            if !unfiltered && anyFilterActive {
                Button("Clear filters") { clearFilters() }
            }
        }
    }

    // MARK: - Grouping

    /// A list section: a stable id, a header (title + optional icon/tint), a
    /// sort key, and its cards.
    struct TaskSection: Identifiable {
        let id: String
        let title: String
        let systemImage: String?
        let tint: Color?
        let order: Int
        let cards: [BoardCard]
    }

    private var filtered: [BoardCard] {
        var cards = app.projectTasks
        if !statusFilter.isEmpty { cards = cards.filter { statusFilter.contains($0.status) } }
        if !priorityFilter.isEmpty { cards = cards.filter { priorityFilter.contains($0.priority) } }
        if !familiarFilter.isEmpty { cards = cards.filter { familiarFilter.contains($0.familiarId ?? "") } }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !q.isEmpty {
            cards = cards.filter { card in
                card.title.lowercased().contains(q)
                    || card.labelList.contains { $0.lowercased().contains(q) }
            }
        }
        return cards
    }

    private var sections: [TaskSection] {
        switch groupBy {
        case .status: return statusSections
        case .familiar: return familiarSections
        case .priority: return prioritySections
        }
    }

    private var statusSections: [TaskSection] {
        Dictionary(grouping: filtered, by: \.status).map { status, cards in
            TaskSection(id: "status:\(status.rawValue)", title: status.label,
                        systemImage: status.systemImage, tint: Theme.color(for: status),
                        order: status.sectionOrder, cards: sortCards(cards))
        }
        .sorted { $0.order < $1.order }
    }

    private var prioritySections: [TaskSection] {
        Dictionary(grouping: filtered, by: \.priority).map { priority, cards in
            TaskSection(id: "priority:\(priority.rawValue)", title: priority.label,
                        systemImage: "flag.fill", tint: Theme.color(for: priority),
                        order: priority.rank, cards: sortCards(cards))
        }
        .sorted { $0.order < $1.order }
    }

    private var familiarSections: [TaskSection] {
        Dictionary(grouping: filtered, by: { $0.familiarId ?? "" }).map { id, cards in
            let unassigned = id.isEmpty
            let name = unassigned ? "Unassigned" : (app.familiar(id)?.displayName ?? "Unassigned")
            return TaskSection(id: "familiar:\(unassigned ? "__none__" : id)", title: name,
                               systemImage: "person.circle", tint: .secondary,
                               order: unassigned ? 1 : 0, cards: sortCards(cards))
        }
        .sorted { a, b in
            if a.order != b.order { return a.order < b.order }
            return a.title.lowercased() < b.title.lowercased()
        }
    }

    private func sortCards(_ cards: [BoardCard]) -> [BoardCard] {
        switch sortBy {
        case .priority:
            // Highest priority first, ties broken by most-recently updated.
            return cards.sorted { a, b in
                if a.priority.rank != b.priority.rank { return a.priority.rank < b.priority.rank }
                let da = caveParseISO(a.updatedAt) ?? .distantPast
                let db = caveParseISO(b.updatedAt) ?? .distantPast
                return da > db
            }
        case .recent:
            return cards.sorted {
                (caveParseISO($0.updatedAt) ?? .distantPast) > (caveParseISO($1.updatedAt) ?? .distantPast)
            }
        case .title:
            return cards.sorted { $0.title.lowercased() < $1.title.lowercased() }
        }
    }
}

// MARK: - Row

struct TaskRow: View {
    @Environment(AppModel.self) private var app
    let card: BoardCard

    private var familiar: Familiar? { card.familiarId.flatMap(app.familiar) }
    private var project: ProjectInfo? { card.projectId.flatMap(app.project) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(card.title)
                .font(.callout.weight(.semibold))
                .foregroundStyle(.primary)
                .lineLimit(2)
            HStack(spacing: 7) {
                TaskMetadataPill(text: card.priority.label, color: Theme.color(for: card.priority))
                if let project {
                    TaskMetadataPill(text: project.name, color: .secondary)
                }
                if let familiar {
                    TaskMetadataPill(text: familiar.displayName, color: .secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

private struct TaskMetadataPill: View {
    let text: String
    let color: Color
    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(color.opacity(0.14), in: Capsule())
            .overlay(Capsule().stroke(color.opacity(0.38), lineWidth: 1))
            .foregroundStyle(color)
    }
}

struct NeedsYouBadge: View {
    var body: some View {
        Text("Needs you")
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(Color.orange.opacity(0.18), in: Capsule())
            .foregroundStyle(.orange)
    }
}

struct LabelChip: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.caption2)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(Color(.tertiarySystemFill), in: Capsule())
            .foregroundStyle(.secondary)
            .lineLimit(1)
    }
}

struct StatusPill: View {
    let status: CardStatus
    var body: some View {
        let color = Theme.color(for: status)
        Label(status.label, systemImage: status.systemImage)
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(color.opacity(0.16), in: Capsule())
            .foregroundStyle(color)
    }
}
