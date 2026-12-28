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
    static func main() async throws {
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[1], isDirectory: true)
        IOSWidgetFiles.testRoot = root.appendingPathComponent("shared")
        IOSWidgetRuntime.testScript = URL(fileURLWithPath: args[2])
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
        try await IOSWidgetRuntime.perform(request: ["kind": "toggle", "token": running["token"]!, "at": formatter.string(from: Date()), "timeZone": "Asia/Shanghai"])
        let stopped = try snapshot()
        try require(!((stopped["view"] as? [String: Any])?["entryId"] is String), "timer did not stop")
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
        print("PASS: migration, JavaScriptCore rendering, background start/stop, short guard, stale button, private refresh, quantity/replay/undo, persisted refresh, migration re-entry, identical snapshot suppression, bounded cache, durable editor navigation")
    }
}
