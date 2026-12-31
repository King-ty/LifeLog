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

  private func enterNote(_ note: String, in app: XCUIApplication) {
    let field = app.textFields["正在做什么"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 8), "未出现计时描述输入框")
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "首次点击输入框未显示键盘")
    attach("editing-timer")
    // In WKWebView the native content view owns the keyboard, while
    // accessibility exposes a separate element for the HTML input.
    app.typeText(note)
    XCTAssertEqual(field.value as? String, note)
    app.staticTexts["常用分类"].firstMatch.tap()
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
    enterNote(note, in: app)
    start.tap()
    sleep(3)
    let stop = app.buttons["结束计时"].firstMatch
    XCTAssertTrue(stop.waitForExistence(timeout: 10), "未出现结束计时")
    stop.tap()

    let keepElapsed = app.buttons["保留实际时长"].firstMatch
    XCTAssertTrue(keepElapsed.waitForExistence(timeout: 6), "短计时没有显示确认")
    keepElapsed.tap()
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

    // Keep the suspension test independent of the simulator input method.
    let category = app.switches["工作"].firstMatch
    XCTAssertTrue(category.waitForExistence(timeout: 5))
    category.tap()
    let selected = NSPredicate(format: "value == '1'")
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: selected, object: category)], timeout: 4)
    attach("selected-category")
    XCTAssertEqual(category.value as? String, "1")
    start.tap()
    XCTAssertTrue(app.buttons["结束计时"].firstMatch.waitForExistence(timeout: 10))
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
    let keepElapsed = app.buttons["保留实际时长"].firstMatch
    XCTAssertFalse(
      keepElapsed.waitForExistence(timeout: 4),
      "切后台 70 秒后仍被判定为不足 1 分钟，说明计时在挂起期间冻结"
    )
    let save = app.buttons["保存记录"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 8), "空描述结束后未出现补充入口")
    save.tap()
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
    let more = app.buttons["更多"].firstMatch
    XCTAssertTrue(more.waitForExistence(timeout: 40))
    let settings = app.buttons.matching(
      NSPredicate(format: "label BEGINSWITH %@", "同步与数据")
    ).firstMatch
    more.tap()
    // The first launch can finish loading the workspace after navigation.
    if !settings.waitForExistence(timeout: 4) && app.buttons["开始计时"].exists {
      more.tap()
    }
    XCTAssertTrue(settings.waitForExistence(timeout: 10), "更多页未找到同步与数据")
    settings.tap()
    sleep(3)

    let importButton = app.buttons["恢复备份"].firstMatch
    for _ in 0..<5 {
      if importButton.exists && importButton.isHittable { break }
      app.swipeUp()
      sleep(1)
    }
    sleep(2)
    XCTAssertTrue(
      importButton.exists && importButton.isHittable,
      "设置页未找到可点击的恢复备份"
    )
    importButton.tap()

    // Cloud providers, folders and the previously exported safety backup
    // can all precede the actual fixture. Never tap an arbitrary first row.
    let fixture = app.cells.matching(
      NSPredicate(format: "label MATCHES %@", "^LifeLog-UI-QA([.]zip)?(,.*)?$")
    ).firstMatch
    let browse = app.buttons["浏览"].firstMatch
    let local = app.cells.containing(.staticText, identifier: "我的 iPhone").firstMatch
    // The picker can appear long after the tap, initially on empty Recents.
    // Navigate once per location, allowing the provider to populate each view.
    var openedBrowse = false
    let deadline = ProcessInfo.processInfo.systemUptime + 30
    while ProcessInfo.processInfo.systemUptime < deadline {
      if fixture.exists && fixture.isHittable { break }
      if local.exists && local.isHittable {
        local.tap()
        break
      }
      if !openedBrowse && browse.exists && browse.isHittable {
        attach("document-picker")
        browse.tap()
        openedBrowse = true
      }
      Thread.sleep(forTimeInterval: 0.3)
    }
    attach("document-location")
    XCTAssertTrue(
      fixture.waitForExistence(timeout: 8) && fixture.isHittable,
      "请选择本机的 LifeLog-UI-QA.zip 合成备份"
    )
    fixture.tap()
    let confirm = app.buttons["导出备份并恢复"].firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 15), "未出现恢复前导出按钮")
    XCTAssertTrue(app.buttons["直接恢复"].exists, "未提供直接恢复选项")
    attach("preview-import")
    confirm.tap()
    // Exercise the optional export before restoring the isolated workspace.
    let save = app.buttons["保存"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 20), "未出现安全备份保存面板")
    save.tap()
    let offline = app.staticTexts.matching(
      NSPredicate(format: "label CONTAINS %@", "已恢复备份，当前处于离线状态")
    ).firstMatch
    XCTAssertTrue(offline.waitForExistence(timeout: 15), "未确认备份已在本机离线恢复")
    attach("after-import")
    XCTAssertFalse(
      confirm.exists,
      "确认后仍停留在导入确认弹窗"
    )
  }
}
