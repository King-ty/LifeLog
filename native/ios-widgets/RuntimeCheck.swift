// Host-side integration check of the real JavaScriptCore + Rust store bridge.
// Compiled separately with WIDGET_RUNTIME_CHECK; not an extension source.
import Foundation

var zh: Bool { false }
func copy(_ cn: String, _ en: String) -> String { en }
@_silgen_name("lifelog_widget_store") private func storeCall(_ root: UnsafePointer<CChar>, _ input: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
@_silgen_name("lifelog_widget_free") private func storeFree(_ value: UnsafeMutablePointer<CChar>)

@main struct RuntimeCheck {
    static func require(_ value: Bool, _ message: String) throws {
        if !value { throw NSError(domain: message, code: 1) }
    }
    static func store(_ path: URL, _ request: [String: Any]) throws -> Any {
        let input = String(data: try JSONSerialization.data(withJSONObject: request), encoding: .utf8)!
        guard let pointer = path.path.withCString({ root in input.withCString { storeCall(root, $0) } }) else { throw NSError(domain: "null store response", code: 1) }
        defer { storeFree(pointer) }
        let reply = try JSONSerialization.jsonObject(with: Data(String(cString: pointer).utf8)) as! [String: Any]
        try require(reply["error"] == nil, String(describing: reply["error"]))
        return reply["value"]!
    }
    /// Times the real JavaScriptCore → native store → next snapshot path.
    /// The host benchmark is independent of a simulator or App Group.
    static func measureTimers(root: URL, samples: Int) async throws {
        let manifest = try IOSWidgetFiles.dictionary(root.appendingPathComponent("workspace/manifest.json"))
        try require((1...25).contains(samples)
            && root.lastPathComponent.hasPrefix("lifelog-recording-bench-")
            && root.resolvingSymlinksInPath().deletingLastPathComponent().path == FileManager.default.temporaryDirectory.resolvingSymlinksInPath().path
            && manifest["workspaceId"] as? String == "bench-workspace-0001", "Expected isolated benchmark")
        IOSWidgetFiles.testRoot = root
        let snapshot = root.appendingPathComponent("lifelog-widget-snapshot.json")
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }
        func elapsed(_ start: TimeInterval) -> Int { Int(((now() - start) * 1000).rounded()) }
        let start = now()
        IOSWidgetRuntime.refresh()
        let refresh = elapsed(start)
        var view = try IOSWidgetFiles.dictionary(snapshot)
        var starts = [Int](), stops = [Int]()
        // Disjoint, finished synthetic intervals. Never advance the system clock.
        for i in 0..<samples {
            let began = Date().addingTimeInterval(-90 * Double(samples - i))
            let ends = began.addingTimeInterval(65)
            var id = ""
            for starting in [true, false] {
                guard let token = view["token"] as? String else { throw NSError(domain: "Missing timer", code: 1) }
                let action: [String: Any] = [
                    "kind": "toggle", "token": token, "timeZone": "UTC",
                    "at": formatter.string(from: starting ? began : ends)
                ]
                let beganOperation = now()
                try await IOSWidgetRuntime.perform(request: action)
                let ms = elapsed(beganOperation)
                view = try IOSWidgetFiles.dictionary(snapshot)
                let item = (view["view"] as? [String: Any])?["entryId"]
                if starting {
                    id = item as? String ?? ""
                    try require(!id.isEmpty, "Missing running timer")
                    starts.append(ms)
                } else {
                    try require(item is NSNull, "Timer did not stop")
                    stops.append(ms)
                }
            }
            let day = formatter.string(from: began).prefix(10).replacingOccurrences(of: "-", with: "/")
            let data = try Data(contentsOf: root.appendingPathComponent("workspace/entries/\(day).json"))
            let records = try JSONSerialization.jsonObject(with: data) as! [[String: Any]]
            let saved = records.first(where: { $0["id"] as? String == id })!
            try require(saved["id"] as? String == id && saved["startedAt"] as? String == formatter.string(from: began)
                && saved["endedAt"] as? String == formatter.string(from: ends), "Saved timer differs from the intended interval")
        }
        let output: [String: Any] = ["refreshMs": refresh, "start": starts, "stop": stops]
        let data = try JSONSerialization.data(withJSONObject: output)
        FileHandle.standardOutput.write(data)
    }

    static func main() async throws {
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[1], isDirectory: true)
        IOSWidgetRuntime.testScript = URL(fileURLWithPath: args[2])
        if args.count == 5, args[3] == "--benchmark", let samples = Int(args[4]) {
            try await measureTimers(root: root, samples: samples)
            return
        }
        IOSWidgetFiles.testRoot = root.appendingPathComponent("shared")
        let fixture = try IOSWidgetFiles.dictionary(URL(fileURLWithPath: args[3]))
        let old = root.appendingPathComponent("private/workspace")
        let empty = try store(old, ["operation": "read"]) as! [String: Any]
        var initial = fixture["snapshot"] as! [String: Any]
        initial["operation"] = "commit"; initial["expected"] = empty["version"]!
        _ = try store(old, initial)
        guard let migrated = old.path.withCString({ lifelogIOSWorkspaceRoot($0) }) else { throw NSError(domain: "migration failed", code: 1) }
        let path = URL(fileURLWithPath: String(cString: migrated)); free(migrated)
        let before = try store(old, ["operation": "read"]) as! [String: Any]
        let after = try store(path, ["operation": "read"]) as! [String: Any]
        try require(before["version"] as? String == after["version"] as? String, "migration changed data")
        func snapshot() throws -> [String: Any] {
            try IOSWidgetFiles.dictionary(IOSWidgetFiles.testRoot!.appendingPathComponent("lifelog-widget-snapshot.json"))
        }
        IOSWidgetRuntime.refresh()
        let first = try snapshot()
        try require(first["view"] != nil, "JavaScriptCore failed to render the native store")
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let started = Date().addingTimeInterval(-75)
        let start: [String: Any] = ["kind": "toggle", "token": first["token"]!, "at": formatter.string(from: started), "timeZone": "Asia/Shanghai"]
        try await IOSWidgetRuntime.perform(request: start)
        let running = try snapshot()
        try require((running["view"] as? [String: Any])?["entryId"] is String, "timer did not start")
        let firstView = running["view"] as! [String: Any]
        try require(firstView["title"] as? String == "Synthetic activity", "bound template did not start")
        var rejected = false
        do { try await IOSWidgetRuntime.perform(request: start) } catch { rejected = true }
        try require(rejected, "stale timer button was accepted")
        // The widget cannot choose on behalf of a user for a short interval.
        var shortRejected = false
        do {
            try await IOSWidgetRuntime.perform(request: ["kind": "toggle", "token": running["token"]!, "at": formatter.string(from: started.addingTimeInterval(3)), "timeZone": "Asia/Shanghai"])
        } catch { shortRejected = true }
        let afterShort = try snapshot()
        try require(shortRejected && afterShort["token"] as? String == running["token"] as? String, "short interval was silently stopped")
        let reviewHost = IOSWidgetHost()
        try require(try reviewHost.open("lifelog://widget/timers"), "timers link was rejected")
        let short = try reviewHost.perform("widgetPeek", [:])["value"]!! as! [String: Any]
        try require(short["entryId"] as? String == firstView["entryId"] as? String &&
            short["expectedStart"] as? String == firstView["startedAt"] as? String &&
            short["at"] as? String == formatter.string(from: started.addingTimeInterval(3)), "short tap did not retain target and instant")
        _ = try reviewHost.perform("widgetAck", ["id": short["id"]!])
        // With a warm catalog and backup, a malformed unrelated month must
        // never reach the widget worker. Only touch this disposable fixture.
        let archive = path.appendingPathComponent(fixture["archive"] as! String)
        let archiveBody = try Data(contentsOf: archive)
        try Data("unreadable historical JSON".utf8).write(to: archive)
        try await IOSWidgetRuntime.perform(request: ["kind": "toggle", "token": running["token"]!, "at": formatter.string(from: Date()), "timeZone": "Asia/Shanghai"])
        try require(try Data(contentsOf: archive) == Data("unreadable historical JSON".utf8), "cold file was changed")
        try archiveBody.write(to: archive)
        let stopped = try snapshot()
        try require(!((stopped["view"] as? [String: Any])?["entryId"] is String), "timer did not stop")
        var both = try store(path, ["operation": "read"]) as! [String: Any]
        var files = both["files"] as! [String: String]
        let firstId = firstView["entryId"] as! String
        func dayName(_ instant: Date) -> String {
            "entries/" + formatter.string(from: instant).prefix(10).replacingOccurrences(of: "-", with: "/") + ".json"
        }
        let name = dayName(started)
        let initialRows = try JSONSerialization.jsonObject(with: Data(files[name]!.utf8)) as! [[String: Any]]
        var row = initialRows.first(where: { $0["id"] as? String == firstId })!
        let remoteId = UUID().uuidString.lowercased()
        let remotePrefix = String(repeating: "活", count: 119)
        func timerFile(_ id: String, _ remote: Bool) throws {
            let at = started.addingTimeInterval(remote ? 0 : -30)
            let path = dayName(at)
            let previous = try JSONSerialization.jsonObject(with: Data((files[path] ?? "[]").utf8)) as! [[String: Any]]
            var records = previous.filter { $0["id"] as? String != id }
            row["id"] = id
            row["description"] = remote ? remotePrefix + "🌅" : "Local"
            if remote { row["createdOnDeviceId"] = "another-device" }
            row["startedAt"] = formatter.string(from: started.addingTimeInterval(remote ? 0 : -30))
            row["endedAt"] = NSNull()
            row["endTimeZone"] = NSNull()
            row["extensions"] = [String: String]()
            records.append(row)
            files[path] = String(data: try JSONSerialization.data(withJSONObject: records), encoding: .utf8)!
        }
        files[name] = nil
        try timerFile(firstId, false)
        try timerFile(remoteId, true)
        var twoMeta = both["meta"] as! [String: Any]
        var settings = twoMeta["widgetSettings"] as! [String: Any]
        var shortcuts = settings["shortcuts"] as! [String: Any]
        shortcuts["pinnedTimers"] = [firstId]
        settings["shortcuts"] = shortcuts
        twoMeta["widgetSettings"] = settings
        twoMeta["revision"] = (twoMeta["revision"] as! Int) + 1
        both["meta"] = twoMeta
        both["files"] = files
        both["operation"] = "commit"
        both["expected"] = both["version"]!
        _ = try store(path, both)
        IOSWidgetRuntime.refresh()
        let multi = try snapshot()
        let rows = ((multi["view"] as! [String: Any])["timers"] as! [String: Any])["rows"] as! [[String: Any]]
        let tokens = multi["timerTokens"] as! [String]
        try require(rows.count == 2 && tokens.count == 3 && rows[0]["title"] as? String == "Local" && rows[1]["remote"] as? Bool == true, "pin order or template action missing")
        try require(rows[1]["title"] as? String == remotePrefix, "timer title split a Unicode character")
        try require(tokens[0] != running["token"] as? String, "edited start reused a token")
        // Navigation must never displace either pending stop. A duplicate
        // action and an acknowledgement arriving out of order leave the head intact.
        try require(try reviewHost.open("lifelog://widget/timers"), "navigation failed")
        for (slot, offset) in [(0, -25.0), (1, 2.0), (0, -23.0)] {
            var review = false
            do {
                try await IOSWidgetRuntime.perform(request: ["kind": "toggle", "token": tokens[slot],
                    "at": formatter.string(from: started.addingTimeInterval(offset)), "timeZone": "UTC"])
            } catch { review = true }
            try require(review, "short stop silently succeeded")
        }
        let shared = IOSWidgetFiles.testRoot!
        let workspace = (multi["view"] as! [String: Any])["workspaceId"] as! String
        try require(try IOSWidgetFiles.pendingStops(shared, workspace: workspace).count == 2, "pending reviews not visible to widget")
        try require(try IOSWidgetFiles.pendingStops(shared, workspace: "foreign").isEmpty, "review crossed workspace boundary")
        var repeatedLater = false
        do {
            try await IOSWidgetRuntime.perform(request: ["kind": "toggle", "token": tokens[1],
                "at": formatter.string(from: Date()), "timeZone": "UTC"])
        } catch { repeatedLater = true }
        try require(repeatedLater, "later tap bypassed unfinished short confirmation")
        _ = try reviewHost.perform("widgetAck", ["id": tokens[1]])
        try require(try reviewHost.open("lifelog://widget/timers"), "timers link rejected")
        let head = try reviewHost.perform("widgetPeek", [:])["value"]!! as! [String: Any]
        try require(head["id"] as? String == tokens[0] && head["at"] as? String == formatter.string(from: started.addingTimeInterval(-25)), "incorrect first stop")
        _ = try reviewHost.perform("widgetAck", ["id": tokens[0]])
        let next = try reviewHost.perform("widgetPeek", [:])["value"]!! as! [String: Any]
        try require(next["id"] as? String == tokens[1] && next["entryId"] as? String == remoteId, "second stop lost")
        _ = try reviewHost.perform("widgetAck", ["id": tokens[1]])
        try require(try IOSWidgetFiles.dictionary(shared.appendingPathComponent("widget-open.json")).isEmpty, "duplicate pending stop")
        let stopOther: [String: Any] = ["kind":"toggle","token":tokens[1],"at":formatter.string(from: Date()),"timeZone":"UTC"]
        try await IOSWidgetRuntime.perform(request: stopOther)
        var duplicateRejected = false
        do { try await IOSWidgetRuntime.perform(request: stopOther) } catch { duplicateRejected = true }
        let remaining = try snapshot()["view"] as! [String: Any]
        try require(duplicateRejected && remaining["entryId"] as? String == firstId &&
            (remaining["timers"] as? [String: Any])?["total"] as? Int == 1, "remote stop changed its sibling or accepted a duplicate")
        var request = fixture["request"] as! [String: Any]
        request["token"] = stopped["workspaceToken"]!
        try await IOSWidgetRuntime.perform(request: request)
        func value() throws -> Int {
            let view = try snapshot()["view"] as! [String: Any]
            let rows = (view["habits"] as! [String: Any])["rows"] as! [[String: Any]]
            return rows[0]["value"] as! Int
        }
        try require(try value() == 250, "quantity did not save")
        try await IOSWidgetRuntime.perform(request: request)
        try require(try value() == 250, "duplicate quantity applied twice")
        var undo = request
        undo["id"] = UUID().uuidString.lowercased(); undo["kind"] = "habit-undo"; undo["undoId"] = request["id"]
        try await IOSWidgetRuntime.perform(request: undo)
        try require(try value() == 0, "undo did not save")
        IOSWidgetRuntime.refresh()
        try require(try value() == 0, "refresh lost saved data")
        let latest = try store(path, ["operation": "read"]) as! [String: Any]
        if let second = old.path.withCString({ lifelogIOSWorkspaceRoot($0) }) { free(second) }
        let repeated = try store(path, ["operation": "read"]) as! [String: Any]
        try require(latest["version"] as? String == repeated["version"] as? String, "second migration restored stale data")
        let host = IOSWidgetHost()
        let cacheURL = IOSWidgetFiles.testRoot!.appendingPathComponent("lifelog-widget-snapshot.json")
        let cached = try snapshot()
        let preservedDate = Date(timeIntervalSince1970: 1234)
        try FileManager.default.setAttributes([.modificationDate: preservedDate], ofItemAtPath: cacheURL.path)
        _ = try host.perform("widgetPublish", ["view": cached["view"]!])
        let untouched = try FileManager.default.attributesOfItem(atPath: cacheURL.path)[.modificationDate] as? Date
        try require(untouched == preservedDate, "identical publication rewrote the snapshot")
        // Foreground privacy changes are kept in local metadata. A later
        // JavaScriptCore refresh and an older UI publication cannot undo one.
        var changed = latest
        var meta = latest["meta"] as! [String: Any]
        meta["widgetSettings"] = ["privacy": "private"]
        meta["revision"] = (meta["revision"] as! Int) + 1
        changed["meta"] = meta
        changed["operation"] = "commit"
        changed["expected"] = latest["version"]!
        _ = try store(path, changed)
        IOSWidgetRuntime.refresh()
        _ = try host.perform("widgetPublish", ["view": cached["view"]!])
        let privateView = try snapshot()["view"] as! [String: Any]
        try require(privateView["privacy"] as? String == "private" && privateView["habits"] == nil && privateView["statistics"] == nil && privateView["latestNote"] == nil && privateView["agenda"] == nil, "background refresh restored private details")
        let oversized = root.appendingPathComponent("oversized-cache.json")
        try Data(repeating: 32, count: 70000).write(to: oversized)
        var oversizedRejected = false
        do { _ = try IOSWidgetFiles.dictionary(oversized) } catch { oversizedRejected = true }
        try require(oversizedRejected, "oversized cache accepted")
        try require(try host.open("lifelog://widget/new-task"), "editor link rejected")
        try require(!(try host.open("lifelog://widget/new-task?token=untrusted")), "invalid editor link accepted")
        let peek = try host.perform("widgetPeek", [:])["value"]!! as! [String: Any]
        try require(peek["kind"] as? String == "new-task", "cold navigation lost")
        _ = try host.perform("widgetAck", ["id": peek["id"]!])
        print("PASS: migration, JavaScriptCore rendering, template start, bounded stop, queued short handoffs, pinned multi-timer, targeted remote stop, stale button, private refresh, quantity/replay/undo, persisted refresh, migration re-entry, identical snapshot suppression, bounded cache, durable editor navigation")
    }
}
