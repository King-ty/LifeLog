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

  /// Starts a timer, backgrounds the app for ~70s (the same suspension path
  /// iOS uses when the screen locks), returns, and verifies the timer kept
  /// counting and saves without the short-timer prompt.
  func testTimerSurvivesBackgroundSuspension() throws {
    continueAfterFailure = false
    let app = launchApp()
    let start = app.buttons["开始计时"].firstMatch
    XCTAssertTrue(start.waitForExistence(timeout: 40), "首页未出现开始计时")

    let field = app.textFields["正在做什么？也可以稍后填写"].firstMatch
    if field.waitForExistence(timeout: 3) {
      field.tap()
      field.typeText("iOS 后台挂起计时验证")
    }
    start.tap()
    sleep(5)
    attach("before-background")

    XCUIDevice.shared.press(.home)
    sleep(70)
    app.activate()
    sleep(3)
    attach("after-resume")

    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15), "回前台失败")
    let stop = app.buttons["结束计时"].firstMatch
    XCTAssertTrue(stop.waitForExistence(timeout: 15), "切后台后计时状态丢失")
    stop.tap()
    let roundUp = app.buttons["补足到 1 分钟"].firstMatch
    XCTAssertFalse(
      roundUp.waitForExistence(timeout: 4),
      "切后台 70 秒后仍被判定为不足 1 分钟，说明计时在挂起期间冻结"
    )
    XCTAssertTrue(
      app.buttons["开始计时"].firstMatch.waitForExistence(timeout: 15),
      "结束后未回到待开始状态"
    )
    attach("after-stop")
  }

  /// Restores the workspace from a LifeLog backup stored in Files ("On My
  /// iPhone"). Destructive by design: run only on a disposable QA simulator,
  /// and only via `--only testImportBackupFromFiles`.
  func testImportBackupFromFiles() throws {
    continueAfterFailure = false
    let app = launchApp()
    XCTAssertTrue(app.buttons["更多"].firstMatch.waitForExistence(timeout: 40))
    app.buttons["更多"].firstMatch.tap()
    sleep(2)
    let settings = app.buttons["同步与数据 仓库连接、导出与备份恢复"].firstMatch
    XCTAssertTrue(settings.waitForExistence(timeout: 10), "更多页未找到同步与数据")
    settings.tap()
    sleep(3)

    let importButton = app.buttons["导入备份"].firstMatch
    for _ in 0..<5 {
      if importButton.exists && importButton.isHittable { break }
      app.swipeUp()
      sleep(1)
    }
    sleep(2)
    XCTAssertTrue(
      importButton.exists && importButton.isHittable,
      "设置页未找到可点击的导入备份"
    )
    importButton.tap()
    sleep(6)
    attach("document-picker")

    let cell = app.cells.firstMatch
    XCTAssertTrue(cell.waitForExistence(timeout: 10), "文档选择器里未找到备份文件")
    cell.tap()
    sleep(6)

    let confirm = app.buttons["备份并继续"].firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 10), "未出现导入确认按钮")
    confirm.tap()
    sleep(8)
    // Import first exports a safety backup of current data through the system
    // save sheet; confirm it so the restore itself can run.
    let save = app.buttons["保存"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 10), "未出现安全备份保存面板")
    save.tap()
    sleep(10)
    attach("after-import")
    XCTAssertFalse(
      app.buttons["备份并继续"].exists,
      "确认后仍停留在导入确认弹窗"
    )
  }
}
