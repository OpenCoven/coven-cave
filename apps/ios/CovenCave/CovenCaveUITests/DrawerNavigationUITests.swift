import XCTest

/// Chats may have multiple visible columns. Settings has one drawer control,
/// either its own toolbar button or the persistent rail on a wide display.
@MainActor
func openSettingsDrawer(_ app: XCUIApplication) {
    let menus = app.buttons.matching(NSPredicate(format: "label == %@", "Open navigation"))
    XCTAssertEqual(menus.count, 1, "only Settings may expose navigation")
    XCTAssertFalse(app.buttons["Session controls"].exists)
    XCTAssertTrue(menus.element.isHittable)
    menus.element.tap()
    XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
}

final class DrawerNavigationUITests: XCTestCase {

    @MainActor
    func testSettingsRoundTripPreservesSelectedConversation() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-preview-second-thread"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        let launchThreadTitle = "Chat with Nyx on Jul 26"
        XCTAssertTrue(app.navigationBars[launchThreadTitle].waitForExistence(timeout: 10),
                      "the launch thread opens on the first Chats mount")

        for _ in 0..<2 {
            roundTripThroughSettings(app, returningTo: launchThreadTitle)
        }
    }

    @MainActor
    private func roundTripThroughSettings(_ app: XCUIApplication, returningTo title: String) {
        // The folded Duo moves the leading buttons outside the title bar.
        // Without a persistent rail, Chat must expose exactly one menu.
        let chatBar = app.navigationBars[title]
        let railMenu = app.buttons["Navigation rail menu"]
        let menus = app.buttons.matching(NSPredicate(format: "label == %@", "Open navigation"))
        let hasRail = railMenu.exists
        let chatMenu = hasRail ? railMenu : menus.element
        XCTAssertTrue(chatMenu.waitForExistence(timeout: 10))
        if !hasRail { XCTAssertEqual(menus.count, 1) }
        XCTAssertTrue(chatMenu.isHittable)
        chatMenu.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        let settings = app.buttons["Profile and settings"]
        XCTAssertTrue(settings.isHittable)
        settings.tap()

        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "Settings accessibility hierarchy"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
        let screen = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screen.lifetime = .keepAlways
        add(screen)
        openSettingsDrawer(app)
        app.buttons["Chats"].tap()

        // On folded Duo the menu can return separately from the title bar.
        let deadline = ProcessInfo.processInfo.systemUptime + 10
        let chatRemaining = max(0, deadline - ProcessInfo.processInfo.systemUptime)
        XCTAssertTrue(chatBar.waitForExistence(timeout: chatRemaining),
                      "Settings does not remount Chats or select a different conversation")
        XCTAssertFalse(app.navigationBars["Settings"].exists)
        let menuRemaining = max(0, deadline - ProcessInfo.processInfo.systemUptime)
        XCTAssertTrue(chatMenu.waitForExistence(timeout: menuRemaining))
        if !hasRail { XCTAssertEqual(menus.count, 1) }
        XCTAssertTrue(chatMenu.isHittable)
        XCTAssertTrue(chatBar.buttons["Session controls"].isHittable)
        let restored = XCTAttachment(string: app.debugDescription)
        restored.name = "Restored conversation accessibility hierarchy"
        restored.lifetime = .keepAlways
        add(restored)
    }

    @MainActor
    func testDrawerRecentThreadOpensAfterChatsIsMounted() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-tab", "settings"]
        app.launch()

        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
        openSettingsDrawer(app)

        let recentThread = app.buttons["Chat with Nyx on Jul 26"]
        XCTAssertTrue(recentThread.waitForExistence(timeout: 5),
                      "the fixture thread is available from drawer recents")
        recentThread.tap()

        XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10),
                      "a pending thread handoff opens after Chats mounts")
    }

    @MainActor
    func testDrawerRoutesBetweenPrimaryDestinationsWithoutATabBar() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-preview-chats-home"]
        app.launch()

        XCTAssertFalse(app.tabBars.firstMatch.exists, "the app has no native tab bar")

        let openNavigation = app.buttons["Open navigation"].firstMatch
        XCTAssertTrue(openNavigation.waitForExistence(timeout: 10),
                      "a primary destination exposes the navigation drawer")
        openNavigation.tap()

        for destination in ["Chats", "Search chats"] {
            XCTAssertTrue(app.buttons[destination].waitForExistence(timeout: 5),
                          "drawer includes primary destination \(destination)")
        }
        for retired in ["Tasks", "Projects", "Familiars", "Automations", "Terminal", "Project context button"] {
            XCTAssertFalse(app.buttons[retired].exists,
                           "chat-only navigation must not expose \(retired)")
        }
        XCTAssertFalse(app.staticTexts["Workspace"].exists)
        XCTAssertTrue(app.buttons["Profile and settings"].waitForExistence(timeout: 5),
                      "the profile avatar is the Settings entry point")
        XCTAssertFalse(app.buttons["Settings"].exists,
                       "Settings is not duplicated as a primary drawer row")
        XCTAssertFalse(app.buttons["Terminal"].exists, "the retired iOS terminal stays out of the drawer")

        app.buttons["Profile and settings"].tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10),
                      "the profile avatar opens Settings")

        openSettingsDrawer(app)
        app.buttons["Chats"].tap()
        XCTAssertTrue(openNavigation.waitForExistence(timeout: 10),
                      "Chats is mounted after drawer routing")

        XCTAssertFalse(app.tabBars.firstMatch.exists, "routing does not introduce a native tab bar")
    }

    @MainActor
    func testChatsKeepsItsHeaderAfterSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat", "--ui-preview-chats-home"]
        app.launch()
        // Once is enough: the list must come back by itself after every visit.
        openListIfClosed(app)
        visitSettingsRepeatedly(app, controls: [
            app.buttons["Status filter menu"],
            app.textFields["Search chats…"],
        ])
    }

    /// A portrait iPad mini starts with the chat list closed.
    @MainActor
    private func openListIfClosed(_ app: XCUIApplication) {
        let filter = app.buttons["Status filter menu"]
        let showList = app.buttons["Show Sidebar"]
        let listReady = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in filter.exists || showList.exists },
            object: nil
        )
        XCTAssertEqual(XCTWaiter.wait(for: [listReady], timeout: 10), .completed)
        if !filter.exists { showList.tap() }
    }

    @MainActor
    func testOpenChatKeepsItsTitleAfterSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()
        visitSettingsRepeatedly(app, controls: [app.buttons["Session controls"]])
    }

    /// A missed switch shows only now and then, so go back and forth.
    /// `controls` must be in reach in Chats and gone from Settings.
    @MainActor
    private func visitSettingsRepeatedly(_ app: XCUIApplication, controls: [XCUIElement]) {
        let menus = app.buttons.matching(NSPredicate(format: "label == %@", "Open navigation"))
        for control in controls {
            XCTAssertTrue(control.waitForExistence(timeout: 10))
            XCTAssertTrue(control.isHittable)
        }
        // A wide display keeps the rail and its own menu button beside Chats.
        // Everywhere else Chats must offer exactly one menu.
        let railMenu = app.buttons["Navigation rail menu"]
        let hasRail = railMenu.exists
        let chatMenu = hasRail ? railMenu : menus.element
        let menuReady = { (hasRail || menus.count == 1) && chatMenu.exists && chatMenu.isHittable }
        XCTAssertTrue(chatMenu.waitForExistence(timeout: 10))
        XCTAssertTrue(menuReady(), "Chats offers one menu before the first visit")
        for visit in 1...6 {
            chatMenu.tap()
            XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
            app.buttons["Profile and settings"].tap()
            XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10))
            // The drawer may still be closing. A control left behind stays.
            let settled = XCTNSPredicateExpectation(
                predicate: NSPredicate { _, _ in menus.count == 1 && controls.allSatisfy { !$0.exists } },
                object: nil
            )
            guard XCTWaiter.wait(for: [settled], timeout: 5) == .completed else {
                attachScreen(app, name: "Settings with Chats controls")
                let left = controls.filter(\.exists).count
                return XCTFail("visit \(visit): Settings lists \(menus.count) menu buttons and \(left) controls from Chats")
            }
            openSettingsDrawer(app)
            app.buttons["Chats"].tap()
            guard controls.allSatisfy({ $0.waitForExistence(timeout: 10) && $0.isHittable }) else {
                attachScreen(app, name: "Chats without its controls")
                return XCTFail("visit \(visit): Chats came back without its controls")
            }
            // On a closed Duo the menu can return a moment after the filters.
            let menuBack = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in menuReady() }, object: nil)
            guard XCTWaiter.wait(for: [menuBack], timeout: 5) == .completed else {
                attachScreen(app, name: "Chats without its one menu")
                return XCTFail("visit \(visit): Chats came back with \(menus.count) menu buttons")
            }
        }
    }

    @MainActor
    private func attachScreen(_ app: XCUIApplication, name: String) {
        let screen = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screen.name = name
        screen.lifetime = .keepAlways
        add(screen)
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "\(name), hierarchy"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
    }

    @MainActor
    func testChatsIncludesBothProjectsWithoutAGlobalFilter() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-design-closeout", "--ui-preview-chats-home"]
        app.launch()
        openListIfClosed(app)

        let nyx = app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].firstMatch
        let lyra = app.descendants(matching: .any)["Chat row local:ui-preview-lyra-chat"].firstMatch
        XCTAssertTrue(nyx.waitForExistence(timeout: 10))
        XCTAssertTrue(lyra.waitForExistence(timeout: 10),
                      "a different project's chat is visible without switching global context")
        lyra.tap()
        XCTAssertTrue(app.navigationBars["Lyra design review"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testDrawerSearchSearchesChatsOnly() {
        let app = XCUIApplication()
        app.launchArguments = [
            "--ui-preview-design-closeout",
            "--ui-preview-chats-home",
            "--ui-open-drawer",
        ]
        app.launch()

        let search = app.buttons["Search chats"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        let field = app.textFields["Search chats…"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("Lyra")
        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-lyra-chat"].firstMatch
            .waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Tasks"].exists)
        XCTAssertFalse(app.buttons["Projects"].exists)
    }

    /// A portrait iPad mini keeps the chat list closed. Search must open it and
    /// put the cursor in the box, wherever it is asked for.
    @MainActor
    func testSearchOpensTheListReadyToTypeFromEveryScreen() {
        for start in ["empty screen", "open chat", "Settings"] {
            let app = XCUIApplication()
            app.launchArguments = ["--ui-preview-design-closeout"]
            switch start {
            case "empty screen": app.launchArguments.append("--ui-preview-chats-home")
            case "Settings": app.launchArguments += ["--ui-tab", "settings"]
            default: app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
            }
            app.launch()

            let menus = app.buttons.matching(NSPredicate(format: "label == %@", "Open navigation"))
            XCTAssertTrue(menus.firstMatch.waitForExistence(timeout: 10))
            if start == "open chat" {
                XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10))
            }
            // An iPad has Search in the rail and in the menu. Settings uses the
            // rail; the other two use the menu.
            let railSearch = app.buttons["Navigation rail search"]
            if start == "Settings", railSearch.exists {
                railSearch.tap()
            } else {
                let railMenu = app.buttons["Navigation rail menu"]
                if !railMenu.exists { XCTAssertEqual(menus.count, 1) }
                (railMenu.exists ? railMenu : menus.element).tap()
                XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
                app.buttons["Search chats"].tap()
            }

            let field = app.textFields["Search chats…"]
            let ready = XCTNSPredicateExpectation(
                predicate: NSPredicate { _, _ in
                    field.exists && field.isHittable
                        && field.value(forKey: "hasKeyboardFocus") as? Bool == true
                },
                object: nil
            )
            guard XCTWaiter.wait(for: [ready], timeout: 10) == .completed else {
                attachScreen(app, name: "Search from \(start)")
                XCTFail("\(start): the search box is \(field.exists ? "shown without the cursor" : "not shown")")
                continue
            }
            // No tap on the box first: the cursor must already be there.
            app.typeText("Lyra")
            XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-lyra-chat"]
                .firstMatch.waitForExistence(timeout: 5), start)
            XCTAssertFalse(app.descendants(matching: .any)["Chat row local:ui-preview-empty-chat"]
                .firstMatch.exists, start)
        }
    }

    @MainActor
    func testDrawerSearchRevealsTheListFromAnOpenConversation() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-design-closeout"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10))
        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Search chats"].tap()

        let field = app.textFields["Search chats…"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        let visible = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hittable == true"), object: field
        )
        XCTAssertEqual(XCTWaiter.wait(for: [visible], timeout: 5), .completed,
                       "search must leave the collapsed conversation detail")
        field.tap()
        field.typeText("Lyra")
        XCTAssertTrue(app.descendants(matching: .any)["Chat row local:ui-preview-lyra-chat"]
            .firstMatch.waitForExistence(timeout: 5))
    }

    @MainActor
    func testRecentChatReopensTheSameConversationAfterDrawerSearch() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-empty-chat"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10))
        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Search chats"].tap()
        XCTAssertTrue(app.textFields["Search chats…"].waitForExistence(timeout: 10))

        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Chat with Nyx on Jul 26"].tap()
        let composer = app.descendants(matching: .any)["Message"].firstMatch
        let visible = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hittable == true"), object: composer
        )
        XCTAssertEqual(XCTWaiter.wait(for: [visible], timeout: 5), .completed,
                       "an explicit same-chat open must reveal detail without resetting its state")
    }

    @MainActor
    func testSwitchingProjectsKeepsEachConversationsDraftSeparate() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-design-closeout"]
        app.launchEnvironment["CAVE_OPEN_THREAD"] = "ui-preview-empty-chat"
        app.launch()

        XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10))
        let composer = app.descendants(matching: .any)["Message"].firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 5))
        composer.tap()
        composer.typeText("Draft only for Nyx")

        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Lyra design review"].tap()
        XCTAssertTrue(app.navigationBars["Lyra design review"].waitForExistence(timeout: 10))
        XCTAssertFalse((composer.value as? String ?? "").contains("Draft only for Nyx"))
        composer.tap()
        composer.typeText("Draft only for Lyra")
        let draft = composer.value as? String
        roundTripThroughSettings(app, returningTo: "Lyra design review")
        XCTAssertEqual(composer.value as? String, draft)

        app.buttons["Open navigation"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Chat with Nyx on Jul 26"].tap()
        XCTAssertTrue(app.navigationBars["Chat with Nyx on Jul 26"].waitForExistence(timeout: 10))
        XCTAssertTrue((composer.value as? String ?? "").contains("Draft only for Nyx"))
        XCTAssertFalse((composer.value as? String ?? "").contains("Draft only for Lyra"),
                       "a different project's composer must never overwrite or inherit this draft")
    }

    @MainActor
    func testMissingProjectCatalogDoesNotHideChatOrSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-preview-project-context-gate"]
        app.launch()

        let navigation = app.buttons["Open navigation"].firstMatch
        XCTAssertTrue(navigation.waitForExistence(timeout: 10),
                      "access failure must not replace the chat shell with a global project gate")
        navigation.tap()
        // The rail has a Settings button with the same name. Wait for the
        // drawer to replace it, or the tap can land on New chat instead.
        XCTAssertTrue(app.buttons["Close menu"].waitForExistence(timeout: 5))
        app.buttons["Profile and settings"].tap()

        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 10),
                      "Settings remains reachable for permission and connection recovery")
        XCTAssertFalse(app.staticTexts["Community"].exists)
    }
}
