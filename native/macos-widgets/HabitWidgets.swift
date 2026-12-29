import AppIntents
#if os(macOS)
import AppKit
#endif
import Foundation
import OSLog
import SwiftUI
import WidgetKit

struct HabitCardRow: Decodable, Identifiable {
  let id: String
  let name: String
  let kind: String
  let color: String
  let icon: String
  let updatedAt: String
  let period: String
  let value: Double
  let target: Double
  let progress: String
  let unit: String
  let action: String
  let actionLabel: String
  let entryId: String?
  var expectedStart: String?
  let blocked: Bool
  let complete: Bool
  let status: String
  let undoId: String?
  let undoAt: String?
}
struct HabitCardsData: Decodable {
  struct Texts: Decodable {
    let title: String
    let all: String
    let undo: String
    let today: String
    let week: String
  }
  let date: String
  let timeZone: String
  let rows: [HabitCardRow]
  let labels: Texts
}
struct HabitEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Habit"
  static var defaultQuery = HabitQuery()
  var id: String
  var name: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}
struct HabitQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [HabitEntity] {
    let rows = Snapshot.read()?.view.habits?.rows ?? []
    return identifiers.compactMap { id in
      rows.first { $0.id == id }.map { HabitEntity(id: $0.id, name: $0.name) }
    }
  }
  func suggestedEntities() async throws -> [HabitEntity] {
    (Snapshot.read()?.view.habits?.rows ?? []).map { HabitEntity(id: $0.id, name: $0.name) }
  }
}
struct HabitsConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Today's habits"
  @Parameter(title: "First habit") var first: HabitEntity?
  @Parameter(title: "Second habit") var second: HabitEntity?
  @Parameter(title: "Third habit") var third: HabitEntity?
}
struct SingleHabitConfiguration: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "One habit"
  @Parameter(title: "Habit") var habit: HabitEntity?
}
struct HabitTimelineEntry: TimelineEntry {
  let date: Date
  let snapshot: Snapshot?
  let ids: [String]
}
struct HabitsProvider: AppIntentTimelineProvider {
  typealias Intent = HabitsConfiguration
  func placeholder(in context: Context) -> HabitTimelineEntry {
    HabitTimelineEntry(date: Date(), snapshot: nil, ids: [])
  }
  func snapshot(for configuration: Intent, in context: Context) async -> HabitTimelineEntry {
    make(configuration)
  }
  func timeline(for configuration: Intent, in context: Context) async -> Timeline<
    HabitTimelineEntry
  > {
    Timeline(entries: [make(configuration)], policy: .after(nextHabitDay()))
  }
  private func make(_ c: Intent) -> HabitTimelineEntry {
    HabitTimelineEntry(
      date: Date(), snapshot: Snapshot.read(),
      ids: [c.first?.id, c.second?.id, c.third?.id].compactMap { $0 })
  }
}
struct SingleHabitProvider: AppIntentTimelineProvider {
  typealias Intent = SingleHabitConfiguration
  func placeholder(in context: Context) -> HabitTimelineEntry {
    HabitTimelineEntry(date: Date(), snapshot: nil, ids: [])
  }
  func snapshot(for configuration: Intent, in context: Context) async -> HabitTimelineEntry {
    make(configuration)
  }
  func timeline(for configuration: Intent, in context: Context) async -> Timeline<
    HabitTimelineEntry
  > {
    Timeline(entries: [make(configuration)], policy: .after(nextHabitDay()))
  }
  private func make(_ c: Intent) -> HabitTimelineEntry {
    HabitTimelineEntry(
      date: Date(), snapshot: Snapshot.read(), ids: [c.habit?.id].compactMap { $0 })
  }
}

struct HabitActionIntent: AppIntent {
  static var title: LocalizedStringResource = "Record habit"
  static var isDiscoverable = false
  static var openAppWhenRun = false
  @Parameter(title: "Habit") var habitID: String
  @Parameter(title: "Action") var action: String
  @Parameter(title: "Workspace") var workspaceID: String
  @Parameter(title: "Revision") var revision: String
  @Parameter(title: "Entry") var entryID: String?
  @Parameter(title: "Timer start") var expectedStart: String?
  @Parameter(title: "Undo") var undoID: String?
  @Parameter(title: "Authorization") var token: String
  @Parameter(title: "Time zone") var timeZone: String
  @Parameter(title: "Day") var day: String
  init() {}
  init(row: HabitCardRow, snapshot: Snapshot, undo: Bool = false) {
    habitID = row.id
    action = undo ? "habit-undo" : row.action
    workspaceID = snapshot.view.workspaceId ?? ""
    revision = row.updatedAt
    entryID = row.entryId
    expectedStart = row.expectedStart
    undoID = row.undoId
    token = snapshot.workspaceToken ?? ""
    timeZone = snapshot.view.habits?.timeZone ?? TimeZone.current.identifier
    day = snapshot.view.habits?.date ?? ""
  }
  func perform() async throws -> some IntentResult {
    // A request may already have been committed even if waiting for its receipt
    // fails. Refresh on both paths so a partial failure cannot leave stale buttons.
    defer { WidgetCenter.shared.reloadAllTimelines() }
    let started = ProcessInfo.processInfo.systemUptime
    try await submit()
    let milliseconds = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
    Logger(subsystem: Bundle.main.bundleIdentifier ?? "LifeLogWidgets", category: "habit-action")
      .info("Habit action acknowledged in \(milliseconds, privacy: .public) ms")
    return .result()
  }
  @MainActor private func submit() async throws {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "LifeLogWidgetGroup") as? String,
      let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
      !token.isEmpty
    else { throw HabitActionError(message: copy("请先打开 LifeLog", "Open LifeLog first")) }
    let dateFormatter = DateFormatter()
    dateFormatter.dateFormat = "yyyy-MM-dd"
    dateFormatter.calendar = Calendar(identifier: .gregorian)
    dateFormatter.locale = Locale(identifier: "en_US_POSIX")
    dateFormatter.timeZone = TimeZone(identifier: timeZone)
    guard dateFormatter.string(from: Date()) == day else {
      WidgetCenter.shared.reloadAllTimelines()
      throw HabitActionError(
        message: copy("日期已变化，请打开 LifeLog 刷新", "The date changed. Open LifeLog to refresh"))
    }
#if os(macOS)
    // The extension sandbox can read its own signed metadata, but not reliably
    // the containing app's Info.plist. Resolve the host without opening its Bundle.
    let host = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    guard host.pathExtension == "app",
      let hostID = Bundle.main.object(forInfoDictionaryKey: "LifeLogWidgetHost") as? String,
      !hostID.isEmpty, Bundle.main.bundleIdentifier == hostID + ".widgets"
    else {
      throw HabitActionError(message: copy("请打开 LifeLog 完成保存", "Open LifeLog to finish saving"))
    }
#endif
    let timestamp = ISO8601DateFormatter()
    timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let id = UUID().uuidString.lowercased()
    var request: [String: Any] = [
      "id": id, "kind": action, "habitId": habitID, "workspaceId": workspaceID,
      "habitUpdatedAt": revision, "token": token, "at": timestamp.string(from: Date()),
      "timeZone": timeZone,
    ]
    if let entryID { request["entryId"] = entryID }
    if let expectedStart { request["expectedStart"] = expectedStart }
    if let undoID { request["undoId"] = undoID }
#if os(iOS)
    try await IOSWidgetRuntime.perform(request: request)
#else
    let inbox = root.appendingPathComponent("habit-requests", isDirectory: true)
    try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
    try JSONSerialization.data(withJSONObject: request).write(
      to: inbox.appendingPathComponent(id + ".json"), options: .atomic)
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName(rawValue: (hostID + ".widgets.habit-inbox") as CFString),
      nil, nil, true)
    if NSRunningApplication.runningApplications(withBundleIdentifier: hostID).isEmpty {
      let configuration = NSWorkspace.OpenConfiguration()
      configuration.activates = false
      configuration.arguments = ["--widget-background"]
      // The App Sandbox strips launch arguments and environment variables, so
      // the host detects this wake-up from the fresh inbox request instead.
      _ = try await NSWorkspace.shared.openApplication(at: host, configuration: configuration)
    }
    // A short, bounded wait for the ordinary workspace transaction. No daemon,
    // optimistic success, workspace access or network request in the extension.
    let resultURL = root.appendingPathComponent("habit-results/" + id + ".json")
    for _ in 0..<100 {
      if let data = try? Data(contentsOf: resultURL),
        let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      {
        if result["ok"] as? Bool == true { return }
        throw HabitActionError(
          message: result["error"] as? String ?? copy("请打开 LifeLog 查看", "Open LifeLog to review"))
      }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    throw HabitActionError(
      message: copy("操作已排队，请打开 LifeLog 确认结果", "Action queued. Open LifeLog to check the result"))
#endif
  }
}
struct HabitActionError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

private func nextHabitDay() -> Date {
  var calendar = Calendar(identifier: .gregorian)
  if let zone = Snapshot.read()?.view.habits?.timeZone, let timeZone = TimeZone(identifier: zone) {
    calendar.timeZone = timeZone
  }
  return calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date()))
    ?? Date().addingTimeInterval(3600)
}

private func habitSymbol(_ row: HabitCardRow) -> String {
  switch row.icon {
  case "book", "book-open": return "book"
  case "heart": return "heart"
  case "coffee": return "cup.and.saucer"
  case "droplet": return "drop"
  case "dumbbell", "activity": return "figure.walk"
  case "leaf": return "leaf"
  case "code": return "chevron.left.forwardslash.chevron.right"
  case "briefcase": return "briefcase"
  case "pen": return "pencil"
  case "music": return "music.note"
  case "plane": return "airplane"
  case "bulb": return "lightbulb"
  case "target": return "scope"
  case "folder": return "folder"
  default:
    return row.kind == "quantity"
      ? "plus.circle" : row.kind == "duration" ? "clock" : "checkmark.circle"
  }
}
private func habitRows(_ entry: HabitTimelineEntry, count: Int) -> [HabitCardRow] {
  let rows = entry.snapshot?.view.habits?.rows ?? []
  if entry.ids.isEmpty { return Array(rows.prefix(count)) }
  var seen = Set<String>()
  return entry.ids.filter { seen.insert($0).inserted }.compactMap { id in rows.first { $0.id == id }
  }.prefix(count).map { $0 }
}
private func staleHabits(_ entry: HabitTimelineEntry) -> Bool {
  guard let habits = entry.snapshot?.view.habits else { return true }
  let formatter = DateFormatter()
  formatter.dateFormat = "yyyy-MM-dd"
  formatter.calendar = Calendar(identifier: .gregorian)
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.timeZone = TimeZone(identifier: habits.timeZone)
  return formatter.string(from: entry.date) != habits.date
}
private struct HabitButton: View {
  let row: HabitCardRow
  let snapshot: Snapshot
  var undo = false
  var compact = false
  var body: some View {
    if !undo && snapshot.needsReview(row.entryId, start: row.expectedStart) {
      Link(destination: link(CardEntry(date: Date(), snapshot: snapshot), "timers")) {
        Text(copy("确认", "Review")).font(.system(size: 11, weight: .semibold))
          .foregroundStyle(accent).lineLimit(1).minimumScaleFactor(0.7)
          .frame(maxWidth: .infinity, minHeight: compact ? 28 : 32)
          .background(accent.opacity(0.09), in: RoundedRectangle(cornerRadius: 11))
      }.buttonStyle(.plain)
    } else { actionButton }
  }
  private var actionButton: some View {
    Button(intent: HabitActionIntent(row: row, snapshot: snapshot, undo: undo)) {
      HStack(spacing: 4) {
        if !undo && !row.blocked && !compact {
          Image(
            systemName: row.action == "habit-start"
              ? "play.fill"
              : row.action == "habit-stop"
                ? "stop.fill" : row.action == "habit-check" ? "checkmark" : "plus"
          )
          .font(.system(size: 9, weight: .semibold))
        }
        Text(
          undo
            ? snapshot.view.habits?.labels.undo ?? copy("撤销", "Undo")
            : (row.blocked && !row.complete && !row.status.isEmpty
              ? row.status
              : (compact
                ? row.actionLabel
                : (row.actionLabel.hasPrefix("+")
                  ? String(row.actionLabel.dropFirst()) : row.actionLabel)))
        )
      }
      .lineLimit(1).minimumScaleFactor(0.75).font(
        .system(size: undo ? 10 : compact ? 10 : 12, weight: .semibold)
      )
      .frame(maxWidth: .infinity, minHeight: undo ? 20 : compact ? 28 : 32)
      .foregroundStyle(undo ? ink : row.complete ? color("#239F8E") : accent)
      .background(
        undo ? Color.clear : (row.complete ? color("#239F8E") : accent).opacity(0.09),
        in: RoundedRectangle(cornerRadius: 11))
    }.buttonStyle(.plain).disabled(!undo && row.blocked)
      .invalidatableContent()
  }
}
struct HabitListCard: View {
  let entry: HabitTimelineEntry
  var compact = false
  var body: some View {
    let rows = habitRows(entry, count: 3)
    let card = CardEntry(date: entry.date, snapshot: entry.snapshot)
    VStack(spacing: 4) {
      HStack {
        Text(entry.snapshot?.view.habits?.labels.title ?? copy("今日习惯", "Today's habits")).font(
          .system(size: compact ? 12 : 14, weight: .semibold))
        Spacer()
        if !rows.isEmpty {
          Text(
            "\(rows.filter(\.complete).count)/\(rows.count)"
              + (compact ? "" : " " + copy("已达标", "reached"))
          ).font(
            .system(size: 10)
          ).foregroundStyle(ink)
        }
      }
      if staleHabits(entry) || rows.isEmpty {
        Spacer()
        Link(
          copy("打开 LifeLog，更新习惯", "Open LifeLog to update habits"),
          destination: link(card, "habits")
        ).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(accent)
        Spacer()
      } else if let snapshot = entry.snapshot {
        ForEach(rows) { row in
          HStack(spacing: compact ? 5 : 9) {
            if compact {
              Capsule().fill(color(row.color)).frame(width: 3, height: 25)
            } else {
              Image(systemName: habitSymbol(row)).font(.system(size: 13)).foregroundStyle(
                color(row.color)
              )
              .frame(width: 28, height: 28).background(
                color(row.color).opacity(0.09), in: RoundedRectangle(cornerRadius: 9))
            }
            VStack(alignment: .leading, spacing: 2) {
              Text(row.name).font(.system(size: compact ? 11 : 12, weight: .medium)).lineLimit(1)
              Text(
                (row.period == "week"
                  ? (snapshot.view.habits?.labels.week ?? copy("本周", "This week")) + " · " : "")
                  + row.progress
              )
              .font(.system(size: compact ? 9 : 10)).foregroundStyle(ink).lineLimit(1)
              .minimumScaleFactor(0.75).invalidatableContent()
            }.frame(maxWidth: .infinity, alignment: .leading)
            HabitButton(row: row, snapshot: snapshot, compact: compact).frame(
              width: compact ? 47 : 82)
          }.frame(maxHeight: .infinity)
        }
        HStack {
          Link(
            snapshot.view.habits?.labels.all ?? copy("全部习惯", "All habits"),
            destination: link(card, "habits")
          ).buttonStyle(.plain).font(.system(size: 10)).foregroundStyle(accent)
          Spacer()
          if let last = rows.filter({ $0.undoId != nil }).max(by: {
            ($0.undoAt ?? "") < ($1.undoAt ?? "")
          }) {
            if !compact { Text(last.name).lineLimit(1).font(.system(size: 9)).foregroundStyle(ink) }
            HabitButton(row: last, snapshot: snapshot, undo: true).frame(width: 36)
          }
        }.frame(height: 18)
      }
    }.foregroundStyle(titleInk).padding(
      .horizontal, compact ? 11 : 14
    ).padding(.vertical, 10).containerBackground(
      cardBackground, for: .widget
    ).widgetURL(link(card, "habits"))
  }
}
struct SingleHabitCard: View {
  let entry: HabitTimelineEntry
  var body: some View {
    let card = CardEntry(date: entry.date, snapshot: entry.snapshot)
    VStack(alignment: .leading, spacing: 5) {
      if let row = habitRows(entry, count: 1).first, let snapshot = entry.snapshot,
        !staleHabits(entry)
      {
        HStack(spacing: 5) {
          Image(systemName: habitSymbol(row)).foregroundStyle(color(row.color))
          Text(row.name).lineLimit(1)
          Spacer(minLength: 2)
          Text("LifeLog").font(.system(size: 9)).foregroundStyle(ink)
        }.font(.system(size: 12, weight: .medium))
        Spacer(minLength: 0)
        HStack(alignment: .firstTextBaseline, spacing: 3) {
          Text(row.value.formatted(.number.precision(.fractionLength(0...2)))).font(
            .system(size: 32, weight: .semibold)
          ).foregroundStyle(accent)
          Text(row.unit).font(.system(size: 12)).foregroundStyle(ink)
        }.lineLimit(1).minimumScaleFactor(0.7).invalidatableContent()
        Text(
          (row.period == "week"
            ? snapshot.view.habits!.labels.week : snapshot.view.habits!.labels.today) + " · "
            + copy("目标 ", "Goal ") + row.target.formatted(.number.precision(.fractionLength(0...2)))
            + " " + row.unit
        )
        .font(.system(size: 10)).foregroundStyle(ink).lineLimit(1).minimumScaleFactor(0.8)
        GeometryReader { geometry in
          ZStack(alignment: .leading) {
            Capsule().fill(accent.opacity(0.10))
            Capsule().fill(accent).frame(
              width: geometry.size.width * min(1, max(0, row.value / max(1, row.target))))
          }
        }.frame(height: 5).accessibilityLabel(row.progress).invalidatableContent()
        Spacer(minLength: 0)
        HStack {
          if row.undoId != nil {
            HabitButton(row: row, snapshot: snapshot, undo: true).frame(width: 34)
          }
          HabitButton(row: row, snapshot: snapshot)
        }
      } else {
        Text(copy("习惯", "Habit")).font(.system(size: 14, weight: .medium))
        Spacer()
        Link(
          copy("打开 LifeLog，选择习惯", "Open LifeLog to choose a habit"),
          destination: link(card, "habits")
        ).buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(accent)
        Spacer()
      }
    }.foregroundStyle(titleInk).padding(13).containerBackground(
      cardBackground, for: .widget
    ).widgetURL(link(card, "habits"))
  }
}
private struct HabitListWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: HabitTimelineEntry
  var body: some View { HabitListCard(entry: entry, compact: family == .systemSmall) }
}
struct HabitsWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: "LifeLogHabits", intent: HabitsConfiguration.self, provider: HabitsProvider()
    ) { HabitListWidgetView(entry: $0) }
    .configurationDisplayName(
      LocalizedStringResource("widget.habits.name", defaultValue: "Today's habits")
    ).description(
      LocalizedStringResource(
        "widget.habits.description", defaultValue: "Three habits with check-in, quick add and timers")
    )
    .supportedFamilies([.systemSmall, .systemMedium]).contentMarginsDisabled()
  }
}
struct SingleHabitWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: "LifeLogSingleHabit", intent: SingleHabitConfiguration.self,
      provider: SingleHabitProvider()
    ) { SingleHabitCard(entry: $0) }
    .configurationDisplayName(
      LocalizedStringResource("widget.habit.name", defaultValue: "One habit")
    ).description(
      LocalizedStringResource(
        "widget.habit.description", defaultValue: "Track one habit and record progress")
    )
    .supportedFamilies([.systemSmall]).contentMarginsDisabled()
  }
}
