import XCTest
@testable import CovenCave

final class MarketplaceWithdrawalTests: XCTestCase {
    private func plugin(installed: Bool, available: Bool, withdrawn: String = "") throws -> MarketplacePlugin {
        let json = """
        {"id":"old","displayName":"Old","description":"","category":"Other","author":"OpenCoven",
         "capabilities":[],"kind":"mcp","version":"0.1.1","installed":\(installed),"updateAvailable":false,
         "requiresSetup":false,"available":\(available),"requiredConfig":[],"configured":true\(withdrawn)}
        """
        return try JSONDecoder().decode(MarketplacePlugin.self, from: Data(json.utf8))
    }

    func testWithdrawnEntryCarriesItsReasonAndStaysRemovable() throws {
        let marker = #","withdrawn":{"reason":"Its publisher archived it.","replacement":"new"}"#
        let owned = try plugin(installed: true, available: false, withdrawn: marker)
        XCTAssertEqual(owned.withdrawn?.reason, "Its publisher archived it.")
        XCTAssertTrue(owned.canChangeInstallation)
        XCTAssertFalse(try plugin(installed: false, available: false, withdrawn: marker).canChangeInstallation)
    }

    func testEntriesFromAnOlderDesktopStillDecode() throws {
        let entry = try plugin(installed: false, available: true)
        XCTAssertNil(entry.withdrawn)
        XCTAssertTrue(entry.canChangeInstallation)
    }
}
