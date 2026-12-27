import XCTest

/// Drives an already-installed LifeLog build inside a dedicated simulator via
/// accessibility, so host cursor focus is never taken. Intentionally has no
/// dependency on the Tauri app target: `Build Rust Code` needs the local
/// options server that only runs during `tauri ios build`.
final class LifeLogUITests: XCTestCase {
  private static let bundleId = "app.timeflow.mobile"

  private func launchApp() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: Self.bundleId)
    app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    return app
  }

  private func attach(_ name: String) {
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  func testFiveTabsRender() throws {
    continueAfterFailure = false
    let app = launchApp()
    XCTAssertTrue(
      app.buttons["记录"].firstMatch.waitForExistence(timeout: 40),
      "首页底部导航未出现"
    )
    attach("tab-记录")
    for tab in ["计划", "随记", "统计", "更多", "记录"] {
      let button = app.buttons[tab].firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 10), "缺少标签：\(tab)")
      button.tap()
      sleep(2)
      XCTAssertGreaterThan(app.staticTexts.count, 3, "标签页 \(tab) 内容为空")
      attach("tab-\(tab)")
    }
  }

  /// Creates one timer record through the real UI. Works offline: pair with a
  /// host network cut to verify local save and automatic backfill.
  func testCreateTimerRecord() throws {
    continueAfterFailure = false
    let app = launchApp()
    let start = app.buttons["开始计时"].firstMatch
    XCTAssertTrue(start.waitForExistence(timeout: 40), "首页未出现开始计时")

    let note = ProcessInfo.processInfo.environment["LIFELOG_UITEST_NOTE"]
      ?? "iOS XCUITest 合成记录"
    let field = app.textFields["正在做什么？也可以稍后填写"].firstMatch
    if field.waitForExistence(timeout: 3) {
      field.tap()
      field.typeText(note)
    }

    start.tap()
    sleep(3)
    let stop = app.buttons["结束计时"].firstMatch
    XCTAssertTrue(stop.waitForExistence(timeout: 10), "未出现结束计时")
    stop.tap()

    let roundUp = app.buttons["补足到 1 分钟"].firstMatch
    if roundUp.waitForExistence(timeout: 6) {
      roundUp.tap()
    }
    XCTAssertTrue(
      app.buttons["开始计时"].firstMatch.waitForExistence(timeout: 15),
      "结束后未回到待开始状态"
    )
  }
}
