import Foundation
import SwiftUI
import WidgetKit

struct Labels: Decodable {
  var manual: String?
  var start: String?
  var stop: String?
  var title: String?
  var empty: String?
  var unit: String?
  var calendar: String?
  var newPlan: String?
  var newTask: String?
  var write: String?
}
struct CategoryRow: Decodable {
  let name: String
  let color: String
  let duration: String
  let fraction: Double
}
struct Statistics: Decodable {
  let totalText: String
  let rows: [CategoryRow]
  let labels: Labels
  var updated: String?
}
struct AgendaRow: Decodable, Identifiable {
  let id: String
  let title: String
  let color: String
  let time: String
  let badge: String
}
struct Agenda: Decodable {
  let dateText: String
  let rows: [AgendaRow]
  let remaining: String
  let labels: Labels
}
struct Note: Decodable {
  let text: String
  let timestamp: String
  let labels: Labels
}
struct TimerCardRow: Decodable {
  var id: String?
  let startedAt: String
  let command: Int
  let pinned: Bool
  let blocked: Bool
  let title: String
  let device: String
  let color: String
}
struct TimerCardStart: Decodable {
  let title: String
  let command: Int
}
struct TimerCards: Decodable {
  let rows: [TimerCardRow]
  let remaining: [String]
  var start: TimerCardStart?
}
struct WidgetView: Decodable {
  var timers: TimerCards?
  var workspaceId: String?
  var habits: HabitCardsData?
  var entryId: String?
  var statistics: Statistics?
  var agenda: Agenda?
  var latestNote: Note?
  var labels: Labels?
}
struct Snapshot: Decodable {
  var view: WidgetView
  var token: String
  var scheme: String
  var workspaceToken: String?
  var timerTokens: [String]?
  var pendingStops: [String: String]?
  func needsReview(_ id: String?, start: String?) -> Bool {
    guard let id, let start else { return false }
    return pendingStops?[id] == start
  }
  static func read() -> Snapshot? {
#if os(iOS)
    IOSWidgetRuntime.refresh()
#endif
    guard let group = Bundle.main.object(forInfoDictionaryKey: "LifeLogWidgetGroup") as? String,
      let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
      let data = try? Data(contentsOf: root.appendingPathComponent("lifelog-widget-snapshot.json")),
      data.count <= 65536
    else { return nil }
    guard var snapshot = try? JSONDecoder().decode(Snapshot.self, from: data) else { return nil }
#if os(iOS)
    if let workspace = snapshot.view.workspaceId {
      snapshot.pendingStops = try? IOSWidgetFiles.pendingStops(root, workspace: workspace)
    }
#endif
    return snapshot
  }
}
struct CardEntry: TimelineEntry {
  let date: Date
  let snapshot: Snapshot?
}
struct CardsProvider: TimelineProvider {
  func placeholder(in context: Context) -> CardEntry { CardEntry(date: Date(), snapshot: nil) }
  func getSnapshot(in context: Context, completion: @escaping (CardEntry) -> Void) {
    completion(CardEntry(date: Date(), snapshot: Snapshot.read()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<CardEntry>) -> Void) {
    let snapshot = Snapshot.read()
    #if os(iOS)
    let policy = TimelineReloadPolicy.after(nextCardRefresh(snapshot))
    #else
    let policy = TimelineReloadPolicy.never
    #endif
    completion(Timeline(entries: [CardEntry(date: Date(), snapshot: snapshot)], policy: policy))
  }
}
func nextCardRefresh(_ snapshot: Snapshot?) -> Date {
  var calendar = Calendar(identifier: .gregorian)
  if let zone = snapshot?.view.habits?.timeZone, let tz = TimeZone(identifier: zone) { calendar.timeZone = tz }
  return min(calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date().addingTimeInterval(3600), Date().addingTimeInterval(1800))
}
#if os(iOS)
import UIKit
private func adaptiveColor(
  _ lr: Double, _ lg: Double, _ lb: Double,
  _ dr: Double, _ dg: Double, _ db: Double
) -> Color {
  Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: dr, green: dg, blue: db, alpha: 1)
      : UIColor(red: lr, green: lg, blue: lb, alpha: 1)
  })
}
#else
import AppKit
private func adaptiveColor(
  _ lr: Double, _ lg: Double, _ lb: Double,
  _ dr: Double, _ dg: Double, _ db: Double
) -> Color {
  Color(nsColor: NSColor(name: nil) { appearance in
    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      ? NSColor(srgbRed: dr, green: dg, blue: db, alpha: 1)
      : NSColor(srgbRed: lr, green: lg, blue: lb, alpha: 1)
  })
}
#endif
let accent = adaptiveColor(0.37, 0.35, 0.93, 0.60, 0.63, 1.00)
// Button fills keep white labels legible in both appearances.
let accentFill = Color(red: 0.37, green: 0.35, blue: 0.93)
let ink = adaptiveColor(0.43, 0.45, 0.55, 0.67, 0.71, 0.82)
let titleInk = adaptiveColor(0.23, 0.24, 0.34, 0.95, 0.96, 0.99)
let cardBackground = adaptiveColor(0.98, 0.98, 1.00, 0.11, 0.13, 0.21)
var zh: Bool { Locale.current.language.languageCode?.identifier == "zh" }
func copy(_ cn: String, _ en: String) -> String { zh ? cn : en }
func color(_ hex: String) -> Color {
  guard hex.count == 7, hex.first == "#", let n = UInt32(hex.dropFirst(), radix: 16) else {
    return accent
  }
  return Color(
    red: Double((n >> 16) & 255) / 255, green: Double((n >> 8) & 255) / 255,
    blue: Double(n & 255) / 255)
}
func link(_ entry: CardEntry, _ action: String, token: String? = nil) -> URL {
  var url = URLComponents()
  url.scheme =
    entry.snapshot?.scheme
    ?? (Bundle.main.object(forInfoDictionaryKey: "LifeLogWidgetScheme") as? String) ?? "lifelog"
  url.host = "widget"
  // Before the first snapshot, open the host instead of issuing an untargeted timer action.
  url.path = "/" + (action == "toggle" && entry.snapshot == nil ? "quick" : action)
  if action == "toggle", let snapshot = entry.snapshot {
    url.queryItems = [URLQueryItem(name: "token", value: token ?? snapshot.token)]
  }
  return url.url!
}
struct Action: View {
  let entry: CardEntry
  let action: String
  let title: String
  let icon: String
  var primary = false
  var token: String?
  var height: CGFloat = 44
  private var content: some View {
    HStack(spacing: 4) {
      Image(systemName: icon)
      if !title.isEmpty { Text(title).lineLimit(1).minimumScaleFactor(0.8) }
    }
    .font(.system(size: 13, weight: .medium)).frame(maxWidth: .infinity, minHeight: height)
    .foregroundStyle(primary ? .white : accent)
    .background(primary ? accentFill : accent.opacity(0.09), in: RoundedRectangle(cornerRadius: 13))
  }
  @ViewBuilder var body: some View {
#if os(iOS)
    if action == "toggle", let snapshot = entry.snapshot {
      Button(intent: TimerActionIntent(snapshot: snapshot, token: token)) { content }.buttonStyle(.plain)
    } else { Link(destination: link(entry, action, token: token)) { content }.buttonStyle(.plain) }
#else
    Link(destination: link(entry, action, token: token)) { content }.buttonStyle(.plain)
#endif
  }
}

struct Ring: View {
  let stats: Statistics?
  var body: some View {
    ZStack {
      Circle().stroke(accent.opacity(0.09), lineWidth: 9)
      ForEach(Array((stats?.rows.prefix(4) ?? []).enumerated()), id: \.offset) { i, row in
        let start = (stats?.rows.prefix(i).reduce(0) { $0 + min(1, max(0, $1.fraction)) } ?? 0)
        Circle().trim(from: start, to: min(1, start + max(0, row.fraction))).stroke(
          color(row.color), lineWidth: 9
        ).rotationEffect(.degrees(-90))
      }
      VStack(spacing: 3) {
        Text(stats?.totalText ?? "—").font(.system(size: 23, weight: .semibold)).minimumScaleFactor(
          0.5
        ).lineLimit(1).foregroundStyle(accent)
        Text(stats?.labels.unit ?? copy("累计投入", "Recorded")).font(.system(size: 7)).foregroundStyle(
          ink
        ).lineLimit(1)
      }.padding(8)
    }.frame(width: 108, height: 108).padding(5)
  }
}
struct CombinedCard: View {
  let entry: CardEntry
  var body: some View {
    let data = entry.snapshot?.view
    let stats = data?.statistics
    if let cards = data?.timers, !cards.rows.isEmpty {
      TimersCard(entry: entry)
    } else {
      combined(data, stats)
    }
  }

  private func combined(_ data: WidgetView?, _ stats: Statistics?) -> some View {
    HStack(spacing: 8) {
      Link(destination: link(entry, "statistics")) {
        HStack(spacing: 7) {
          Ring(stats: stats)
          VStack(alignment: .leading, spacing: 7) {
            if let rows = stats?.rows, !rows.isEmpty {
              ForEach(Array(rows.prefix(4).enumerated()), id: \.offset) { _, row in
                HStack(spacing: 3) {
                  Circle().fill(color(row.color)).frame(width: 5, height: 5)
                  Text(row.name).lineLimit(1).truncationMode(.tail).frame(
                    maxWidth: .infinity, alignment: .leading)
                }.font(.system(size: 11)).foregroundStyle(ink)
              }
            } else {
              Text(stats?.labels.empty ?? copy("打开 LifeLog 开始记录", "Open LifeLog to begin")).font(
                .system(size: 10)
              ).foregroundStyle(ink)
            }
          }
        }.frame(maxWidth: .infinity)
      }.buttonStyle(.plain)
      VStack(spacing: 7) {
        Action(
          entry: entry, action: "toggle",
          title: data?.entryId == nil
            ? (data?.timers?.start?.title ?? data?.labels?.start ?? copy("开始计时", "Start timer"))
            : (data?.labels?.stop ?? copy("结束计时", "Stop timer")),
          icon: data?.entryId == nil ? "play.fill" : "stop.fill", primary: true)
        Action(
          entry: entry, action: "manual", title: data?.labels?.manual ?? copy("补记", "Add time"),
          icon: "clock")
      }.frame(width: 102)
    }.padding(12).containerBackground(cardBackground, for: .widget)
  }
}
struct AgendaCard: View {
  let entry: CardEntry
  var body: some View {
    let agenda = entry.snapshot?.view.agenda
    VStack(spacing: 5) {
      HStack {
        Text(agenda?.labels.title ?? copy("今日日程", "Today’s agenda")).foregroundStyle(accent)
          .fontWeight(.medium)
        Text(agenda?.dateText ?? "").font(.system(size: 10)).foregroundStyle(ink)
        Spacer()
      }.font(.system(size: 12)).lineLimit(1)
      Link(destination: link(entry, "calendar")) {
        VStack(spacing: 7) {
          if let rows = agenda?.rows, !rows.isEmpty {
            ForEach(Array(rows.prefix(2))) { row in
              HStack(spacing: 6) {
                Circle().fill(color(row.color)).frame(width: 5, height: 5)
                Text(row.time).font(.system(size: 10)).monospacedDigit().frame(
                  width: 75, alignment: .leading)
                Text(row.title).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Text(row.badge).font(.system(size: 9)).foregroundStyle(accent)
              }
            }
          } else {
            Text(agenda?.labels.empty ?? copy("今天暂无后续安排", "No more plans today")).frame(
              maxWidth: .infinity, alignment: .leading)
          }
        }.font(.system(size: 11)).foregroundStyle(ink).frame(
          maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
      }.buttonStyle(.plain)
      HStack {
        Text(agenda?.remaining ?? "").foregroundStyle(ink)
        Spacer()
        Link(
          agenda?.labels.calendar ?? copy("查看日历", "Calendar"), destination: link(entry, "calendar")
        ).buttonStyle(.plain).foregroundStyle(accent)
      }.font(.system(size: 9))
      HStack(spacing: 8) {
        Action(
          entry: entry, action: "new-plan",
          title: agenda?.labels.newPlan ?? copy("新建日程", "New event"), icon: "calendar.badge.plus")
        Action(
          entry: entry, action: "new-task",
          title: agenda?.labels.newTask ?? copy("新建待办", "New to-do"), icon: "checkmark.circle")
      }
    }.padding(12).containerBackground(cardBackground, for: .widget)
  }
}
struct NoteCard: View {
  let entry: CardEntry
  var body: some View {
    let note = entry.snapshot?.view.latestNote
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(note?.labels.title ?? copy("随记", "Notes")).foregroundStyle(accent)
        Spacer()
        Text("LifeLog").foregroundStyle(ink.opacity(0.7)).font(.system(size: 10))
      }.font(.system(size: 12, weight: .medium))
      Link(destination: link(entry, "notes")) {
        Text(
          note?.text.isEmpty == false
            ? note!.text : (note?.labels.empty ?? copy("记下此刻的想法", "Capture a thought"))
        ).lineLimit(3).font(.system(size: 12)).foregroundStyle(ink).frame(
          maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }.buttonStyle(.plain)
      Text(note?.timestamp ?? "").font(.system(size: 9)).foregroundStyle(ink.opacity(0.7))
      Action(
        entry: entry, action: "note", title: note?.labels.write ?? copy("写一条", "Write a note"),
        icon: "square.and.pencil")
    }.padding(12).containerBackground(cardBackground, for: .widget)
  }
}
struct TimersCard: View {
  let entry: CardEntry
  var previewSize: WidgetFamily?
  @Environment(\.widgetFamily) private var family
  private var cards: TimerCards? { entry.snapshot?.view.timers }
  private var small: Bool { (previewSize ?? family) == .systemSmall }
  private var limit: Int { small ? 1 : (previewSize ?? family) == .systemLarge ? 4 : 2 }
  private var rows: [TimerCardRow] { Array((cards?.rows ?? []).prefix(limit)) }

  private func token(_ index: Int) -> String? {
    guard let keys = entry.snapshot?.timerTokens, keys.indices.contains(index), !keys[index].isEmpty
    else { return nil }
    return keys[index]
  }

  private func clock(_ row: TimerCardRow) -> some View {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let date = formatter.date(from: row.startedAt) ?? ISO8601DateFormatter().date(from: row.startedAt)
    return Group {
      if let date, date <= entry.date {
        Text(date, style: .timer)
      } else {
        Text("—")
      }
    }.monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
  }

  private func timer(_ row: TimerCardRow) -> some View {
    let review = entry.snapshot?.needsReview(row.id, start: row.startedAt) == true
    return HStack(spacing: 6) {
      Link(destination: link(entry, "timers")) {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 4) {
            if row.pinned { Image(systemName: "pin.fill").font(.system(size: 10)).foregroundStyle(accent) }
            else { Circle().fill(color(row.color)).frame(width: 7, height: 7) }
            Text(row.title).lineLimit(1).foregroundStyle(titleInk).font(.system(size: 14, weight: .medium))
          }
          Text(review ? copy("打开确认", "Open to review") : row.device)
            .foregroundStyle(review ? accent : ink).font(.system(size: 11, weight: review ? .semibold : .regular)).lineLimit(1)
          if small { clock(row).font(.system(size: 15, weight: .medium)).foregroundStyle(accent) }
        }.frame(maxWidth: .infinity, alignment: .leading)
      }.buttonStyle(.plain)
      if !small {
        clock(row).frame(width: 80, alignment: .trailing).multilineTextAlignment(.trailing)
          .font(.system(size: 15, weight: .medium)).foregroundStyle(accent)
      }
      let key = token(row.command)
      let stop = key != nil && !row.blocked && !review
      Action(
        entry: entry, action: stop ? "toggle" : "timers", title: "",
        icon: stop ? "stop.fill" : "arrow.up.forward", primary: stop, token: key
      ).frame(width: 44).accessibilityLabel(
        (stop ? copy("结束计时", "Stop timer") : review ? copy("打开确认", "Open to review") : copy("打开查看", "Open")) + " · " + row.title + " · " + row.device
      )
    }
  }

  var body: some View {
    let remaining = cards.flatMap { $0.remaining.indices.contains(rows.count) ? $0.remaining[rows.count] : nil } ?? ""
    let start = cards?.start
    let key = start.flatMap { token($0.command) }
    VStack(spacing: small ? 6 : 4) {
      HStack(spacing: 5) {
        Link(destination: link(entry, "timers")) {
          HStack(spacing: 4) {
            Image(systemName: "timer")
            Text(remaining.isEmpty ? copy("计时", "Timers") : remaining)
              .lineLimit(1).minimumScaleFactor(0.72)
          }.font(.system(size: 12, weight: .semibold)).foregroundStyle(accent)
        }.buttonStyle(.plain)
        Spacer(minLength: 0)
        if !small {
          if let start, let key, limit == 2, !rows.isEmpty {
            Action(entry: entry, action: "toggle", title: start.title, icon: "plus", token: key, height: 29)
              .frame(maxWidth: 96)
          }
          Link(destination: link(entry, "statistics")) {
            Image(systemName: "chart.pie.fill").frame(width: 27, height: 28)
          }.buttonStyle(.plain).accessibilityLabel(copy("统计", "Statistics"))
          Link(destination: link(entry, "manual")) {
            Label(entry.snapshot?.view.labels?.manual ?? copy("补记", "Add time"), systemImage: "clock.badge.plus")
              .font(.system(size: 12)).lineLimit(1)
          }.buttonStyle(.plain)
        }
      }.foregroundStyle(ink)
      if rows.isEmpty {
        Spacer(minLength: 0)
        Image(systemName: "timer").font(.system(size: 30, weight: .light)).foregroundStyle(accent)
        Spacer(minLength: 0)
      } else {
        ForEach(rows, id: \.command) { row in
          timer(row).frame(maxHeight: .infinity)
        }
      }
      if rows.isEmpty || small || limit > 2 {
        if rows.isEmpty || key != nil {
          Action(
            entry: entry, action: key == nil ? "timers" : "toggle",
            title: start?.title ?? copy("打开 LifeLog", "Open LifeLog"),
            icon: rows.isEmpty ? "play.fill" : "plus", primary: rows.isEmpty, token: key)
        }
      }
    }.padding(small ? 10 : 12).containerBackground(cardBackground, for: .widget)
  }

  init(entry: CardEntry, previewSize: WidgetFamily? = nil) {
    self.entry = entry
    self.previewSize = previewSize
  }
}

struct TimersWidget: Widget {
  let kind = "LifeLogTimers"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CardsProvider()) { TimersCard(entry: $0) }
      .configurationDisplayName(
        LocalizedStringResource("widget.timers.name", defaultValue: "Running timers")
      ).description(
        LocalizedStringResource(
          "widget.timers.description", defaultValue: "See pinned and synced timers and stop one at a time")
      ).supportedFamilies([.systemSmall, .systemMedium, .systemLarge]).contentMarginsDisabled()
  }
}

struct StatisticsWidget: Widget {
  let kind = "LifeLogStatisticsRecord"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CardsProvider()) { CombinedCard(entry: $0) }
      .configurationDisplayName(
        LocalizedStringResource("widget.stats.name", defaultValue: "Statistics & record")
      ).description(
        LocalizedStringResource(
          "widget.stats.description", defaultValue: "Time distribution, timer and manual entry")
      ).supportedFamilies([.systemMedium]).contentMarginsDisabled()
  }
}
struct AgendaWidget: Widget {
  let kind = "LifeLogAgenda"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CardsProvider()) { AgendaCard(entry: $0) }
      .configurationDisplayName(
        LocalizedStringResource("widget.agenda.name", defaultValue: "Agenda")
      ).description(
        LocalizedStringResource(
          "widget.agenda.description", defaultValue: "View plans, add an event or a to-do")
      ).supportedFamilies([.systemMedium]).contentMarginsDisabled()
  }
}
struct NoteWidget: Widget {
  let kind = "LifeLogNotes"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CardsProvider()) { NoteCard(entry: $0) }
      .configurationDisplayName(
        LocalizedStringResource("widget.notes.name", defaultValue: "Notes")
      ).description(
        LocalizedStringResource(
          "widget.notes.description", defaultValue: "Your latest note and a quick way to write")
      ).supportedFamilies([.systemSmall]).contentMarginsDisabled()
  }
}
#if !WIDGET_PREVIEW
  @main struct LifeLogWidgetBundle: WidgetBundle {
    var body: some Widget {
      StatisticsWidget()
      TimersWidget()
      AgendaWidget()
      NoteWidget()
      HabitsWidget()
      SingleHabitWidget()
    }
  }

#endif
