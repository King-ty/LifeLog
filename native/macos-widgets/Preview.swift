// Compile with -D WIDGET_PREVIEW alongside LifeLogWidgets.swift and HabitWidgets.swift. Synthetic data
// only; no widget registration, workspace access, App Group or Apple account.
#if WIDGET_PREVIEW
  import AppKit
  import SwiftUI
  import WidgetKit

  @main @MainActor struct Preview {
    static func main() throws {
      let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
      try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
      let fixture = """
        {"scheme":"lifelog-qa","token":"synthetic","view":{
          "labels":{"start":"开始计时","stop":"结束计时","manual":"补记"},
          "statistics":{"totalText":"4:00","labels":{"unit":"投入（时:分）"},"rows":[
            {"name":"工作","color":"#5B5FEF","duration":"1:00","fraction":0.25},
            {"name":"学习","color":"#F3A448","duration":"1:00","fraction":0.25},
            {"name":"生活","color":"#22A699","duration":"1:00","fraction":0.25},
            {"name":"休息","color":"#B16CBD","duration":"1:00","fraction":0.25}]},
          "agenda":{"dateText":"9/28 周一","remaining":"","labels":{"title":"今日日程","calendar":"查看日历","newPlan":"新建日程","newTask":"新建待办"},"rows":[
            {"id":"one","title":"完成 LifeLog 桌面卡片","time":"09:00–10:00","badge":"进行中","color":"#5B5FEF"},
            {"id":"two","title":"读书与随记","time":"14:00–15:00","badge":"下一项","color":"#F3A448"}]},
          "latestNote":{"text":"记下此刻的想法。今天把时间留给重要的人和事，留下值得回看的生活片段。","timestamp":"2026.09.28","labels":{"title":"随记","write":"写一条"}}
        }}
        """
      var payload = try JSONSerialization.jsonObject(with: Data(fixture.utf8)) as! [String: Any]
      var data = payload["view"] as! [String: Any]
      data["workspaceId"] = "synthetic"
      let formatter = DateFormatter()
      formatter.dateFormat = "yyyy-MM-dd"
      let rows: [[String: Any]] = [
        [
          "id": "read", "name": "阅读", "kind": "duration", "color": "#F3A448", "icon": "book",
          "value": 20, "target": 30, "progress": "20 / 30 分钟", "unit": "分钟",
          "action": "habit-start", "actionLabel": "计时",
        ],
        [
          "id": "water", "name": "喝水", "kind": "quantity", "color": "#22A699", "icon": "droplet",
          "value": 1500, "target": 2000, "progress": "1500 / 2000 ml", "unit": "ml",
          "action": "habit-increment", "actionLabel": "+250 ml",
        ],
        [
          "id": "walk", "name": "散步", "kind": "check", "color": "#5B5FEF", "icon": "activity",
          "value": 1, "target": 1, "progress": "1 / 1 次", "unit": "次", "action": "habit-check",
          "actionLabel": "已打卡", "complete": true, "blocked": true, "undoId": "synthetic-undo",
          "undoAt": "2026-09-30T00:00:00Z",
        ],
      ].map { row in
        var r: [String: Any] = [
          "updatedAt": "synthetic", "period": "day", "blocked": false, "complete": false,
          "status": "",
        ]
        r.merge(row) { _, b in b }
        return r
      }
      data["habits"] = [
        "date": formatter.string(from: Date()), "timeZone": TimeZone.current.identifier,
        "rows": rows,
        "labels": [
          "title": "今日习惯", "all": "全部习惯", "empty": "添加习惯，开始积累", "undo": "撤销", "today": "今天",
          "week": "本周",
        ],
      ]
      payload["view"] = data
      let snapshot = try JSONDecoder().decode(
        Snapshot.self, from: JSONSerialization.data(withJSONObject: payload))
      let entry = CardEntry(date: Date(), snapshot: snapshot)
      let now = Date()
      let timerRows: [[String: Any]] = ["阅读与笔记", "项目复盘", "散步", "学习"].enumerated().map { index, title in
        ["command": index, "title": title, "pinned": index == 0, "blocked": index == 3,
         "device": index == 0 ? "平板" : "本机", "color": "#22A699",
         "startedAt": ISO8601DateFormatter().string(from: now.addingTimeInterval(Double(-4200 + index * 1200)))]
      }
      data["timers"] = [
        "rows": timerRows, "remaining": (0...4).map { "另有 \(6 - $0) 项计时" },
        "start": ["command": 4, "title": "运动"],
      ]
      payload["timerTokens"] = ["one", "two", "three", "four", "start"]
      payload["view"] = data
      let timerEntry = CardEntry(date: now, snapshot: try JSONDecoder().decode(
        Snapshot.self, from: JSONSerialization.data(withJSONObject: payload)))
      let cards: [(String, AnyView, CGFloat)] = [
        ("timers", AnyView(TimersCard(entry: timerEntry, previewSize: .systemMedium)), 330),
        ("timers-small", AnyView(TimersCard(entry: timerEntry, previewSize: .systemSmall)), 150),
        ("timers-large", AnyView(TimersCard(entry: timerEntry, previewSize: .systemLarge)), 330),
        ("combined", AnyView(CombinedCard(entry: entry)), 344),
        (
          "habits",
          AnyView(
            HabitListCard(entry: HabitTimelineEntry(date: Date(), snapshot: snapshot, ids: []))),
          344
        ),
        (
          "habits-compact",
          AnyView(
            HabitListCard(
              entry: HabitTimelineEntry(date: Date(), snapshot: snapshot, ids: []), compact: true)),
          164
        ),
        (
          "habit",
          AnyView(
            SingleHabitCard(
              entry: HabitTimelineEntry(date: Date(), snapshot: snapshot, ids: ["water"]))), 164
        ),
        ("agenda", AnyView(AgendaCard(entry: entry)), 360),
        ("note", AnyView(NoteCard(entry: entry)), 170),
        ("empty", AnyView(CombinedCard(entry: CardEntry(date: Date(), snapshot: nil))), 360),
      ]
      for (name, view, width) in cards {
        let renderer = ImageRenderer(
          content: view.frame(width: width, height: name == "timers-large" ? 340 : 150)
            .environment(\.colorScheme, .light).background(Color(red: 0.98, green: 0.98, blue: 1)))
        renderer.scale = 2
        guard let image = renderer.cgImage,
          let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
        else { throw NSError(domain: "WidgetPreview", code: 1) }
        try png.write(to: output.appendingPathComponent("macos-\(name).png"))
      }
      print("Rendered synthetic SwiftUI previews; system registration not tested.")
    }
  }
#endif
