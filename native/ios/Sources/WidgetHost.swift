import Foundation
import WidgetKit
import Darwin

// Only signed members of this App Group can reach the portable workspace.
// The Keychain credential stays outside it and is never copied to the extension.
enum IOSWidgetFiles {
    #if WIDGET_RUNTIME_CHECK
    // Set only by the isolated native harness; never compiled into the app.
    static var testRoot: URL?
    #endif
    static var root: URL? {
        #if WIDGET_RUNTIME_CHECK
        return testRoot
        #else
        guard let group = Bundle.main.object(forInfoDictionaryKey: "LifeLogWidgetGroup") as? String else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        #endif
    }
    static func locked<T>(_ work: (URL) throws -> T) throws -> T {
        guard let root else { throw NSError(domain: "widget.unavailable", code: 1) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let fd = open(root.appendingPathComponent("widgets.lock").path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else { throw NSError(domain: "widget.cache", code: 1) }
        defer { close(fd) }
        guard flock(fd, LOCK_EX) == 0 else { throw NSError(domain: "widget.cache", code: 1) }
        defer { flock(fd, LOCK_UN) }
        return try work(root)
    }
    static func dictionary(_ url: URL) throws -> [String: Any] {
        guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: 65537) ?? Data()
        guard data.count <= 65536, let value = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw NSError(domain: "widget.cache", code: 1) }
        return value
    }
    static func write(_ value: [String: Any], _ url: URL) throws {
        try JSONSerialization.data(withJSONObject: value).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    // Caller holds widgets.lock for updates. Timeline readers use the same
    // atomic file, including the legacy format with only a front request.
    static func requests(in root: URL) throws -> [[String: Any]] {
        let mailbox = try dictionary(root.appendingPathComponent("widget-open.json"))
        guard let head = mailbox["request"] as? [String: Any],
              let kind = head["kind"] as? String,
              ["start", "stop", "habit-stop"].contains(kind) else { return [] }
        return [head] + (mailbox["pending"] as? [[String: Any]] ?? [])
    }
    static func pendingStops(_ root: URL, workspace: String) throws -> [String: String] {
        var stops = [String: String]()
        for request in try requests(in: root) where request["workspaceId"] as? String == workspace {
            if let entry = request["entryId"] as? String, let start = request["expectedStart"] as? String {
                stops[entry] = start
            }
        }
        return stops
    }
    static func enqueueReview(_ request: [String: Any], in root: URL) throws {
        let url = root.appendingPathComponent("widget-open.json")
        var queue = try requests(in: root)
        let entry = request["entryId"] as? String
        if queue.contains(where: { row in
            row["id"] as? String == request["id"] as? String ||
            (entry != nil && row["entryId"] as? String == entry &&
             row["workspaceId"] as? String == request["workspaceId"] as? String &&
             row["expectedStart"] as? String == request["expectedStart"] as? String)
        }) { return }
        guard queue.count < 8 else { return }
        queue.append(request)
        let next: [String: Any] = ["request": queue[0], "pending": Array(queue.dropFirst())]
        guard try JSONSerialization.data(withJSONObject: next).count <= 65536 else { return }
        try write(next, url)
    }

    static func commands(_ view: [String: Any]) -> [[String: Any]] {
        let rows = (view["timers"] as? [String: Any])?["commands"] as? [[String: Any]]
        return Array((rows ?? []).prefix(5))
    }

    // Retain the operation only for the same target and original start.
    // Reordering the visible rows cannot retarget an older button.
    static func snapshot(_ view: [String: Any], previous: [String: Any]) throws -> [String: Any] {
        let old = previous["view"] as? [String: Any] ?? [:]
        let same = old["workspaceId"] as? String == view["workspaceId"] as? String
        let prior = same ? commands(old) : []
        let keys = previous["timerTokens"] as? [String] ?? []
        func fresh() -> String { UUID().uuidString.lowercased() }
        let tokens = commands(view).map { row -> String in
            if let i = prior.firstIndex(where: { NSDictionary(dictionary: $0).isEqual(to: row) }),
               keys.indices.contains(i), UUID(uuidString: keys[i]) != nil { return keys[i] }
            return fresh()
        }
        let legacy = same && old["entryId"] as? String == view["entryId"] as? String &&
            old["startedAt"] as? String == view["startedAt"] as? String && prior.isEmpty
        let primary = tokens.first ?? (legacy ? previous["token"] as? String : nil) ?? fresh()
        let workspaceToken = (same ? previous["workspaceToken"] as? String : nil) ?? fresh()
        let result: [String: Any] = ["view": view, "scheme": "lifelog", "token": primary, "timerTokens": tokens, "workspaceToken": workspaceToken]
        guard try JSONSerialization.data(withJSONObject: result).count <= 65536 else { throw NSError(domain: "widget.cache", code: 1) }
        return result
    }
    static func containsView(_ snapshot: [String: Any], _ view: [String: Any]) -> Bool {
        guard snapshot["scheme"] as? String == "lifelog",
              let token = snapshot["token"] as? String, UUID(uuidString: token) != nil,
              let workspaceToken = snapshot["workspaceToken"] as? String, UUID(uuidString: workspaceToken) != nil,
              let old = snapshot["view"] as? [String: Any] else { return false }
        return NSDictionary(dictionary: old).isEqual(to: view)
    }
}
// Runs before the Rust Store opens. Copy-once into a staging directory then
// rename; preserve the old private directory as a recovery copy. Never merge
// two workspaces or fall back to stale private data after migration.
@_cdecl("lifelog_ios_workspace_root")
func lifelogIOSWorkspaceRoot(_ oldPath: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    do {
        let path = try IOSWidgetFiles.locked { root in
            let old = URL(fileURLWithPath: String(cString: oldPath), isDirectory: true)
            let destination = root.appendingPathComponent("workspace", isDirectory: true)
            let manager = FileManager.default
            if !manager.fileExists(atPath: destination.path) {
                let stage = root.appendingPathComponent("workspace-migration-" + UUID().uuidString, isDirectory: true)
                if manager.fileExists(atPath: old.path) { try manager.copyItem(at: old, to: stage) }
                else { try manager.createDirectory(at: stage, withIntermediateDirectories: true) }
                try manager.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: stage.path)
                try manager.moveItem(at: stage, to: destination)
            }
            return destination.path
        }
        return strdup(path)
    } catch { return nil }
}

final class IOSWidgetHost {
    func perform(_ operation: String, _ payload: [String: Any]) throws -> [String: Any?] {
        switch operation {
        case "widgetPublish":
            guard let view = payload["view"] as? [String: Any], let workspace = view["workspaceId"] as? String,
                  let revision = view["revision"] as? Int,
                  try JSONSerialization.data(withJSONObject: view).count < 60000 else { throw NSError(domain: "widget.cache", code: 1) }
            let changed = try IOSWidgetFiles.locked { root -> Bool in
                let file = root.appendingPathComponent("lifelog-widget-snapshot.json")
                let previous = try IOSWidgetFiles.dictionary(file)
                let old = previous["view"] as? [String: Any] ?? [:]
                if old["workspaceId"] as? String == workspace, let oldRevision = old["revision"] as? Int, oldRevision > revision { return false }
                if IOSWidgetFiles.containsView(previous, view) { return false }
                try IOSWidgetFiles.write(IOSWidgetFiles.snapshot(view, previous: previous), file)
                return true
            }
            #if !WIDGET_RUNTIME_CHECK
            if changed { WidgetCenter.shared.reloadAllTimelines() }
            #else
            _ = changed
            #endif
            return [:]
        case "widgetPeek":
            return try IOSWidgetFiles.locked { root in
                ["value": try IOSWidgetFiles.dictionary(root.appendingPathComponent("widget-open.json"))["request"]]
            }
        case "widgetAck":
            let refresh = try IOSWidgetFiles.locked { root -> Bool in
                let url = root.appendingPathComponent("widget-open.json")
                let mailbox = try IOSWidgetFiles.dictionary(url)
                guard let id = payload["id"] as? String,
                      let request = mailbox["request"] as? [String: Any],
                      request["id"] as? String == id else { return false }
                let pending = mailbox["pending"] as? [[String: Any]] ?? []
                if let next = pending.first {
                    try IOSWidgetFiles.write(["request": next, "pending": Array(pending.dropFirst())], url)
                } else {
                    try FileManager.default.removeItem(at: url)
                }
                return request["entryId"] is String
            }
            #if !WIDGET_RUNTIME_CHECK
            // Continuing a timer does not change the workspace revision. Still
            // remove the review affordance on the card after the decision.
            if refresh { WidgetCenter.shared.reloadAllTimelines() }
            #else
            _ = refresh
            #endif
            return [:]
        case "widgetPin": return ["value": false] // iOS gallery is user-controlled.
        default: throw NSError(domain: "widget.cache", code: 1)
        }
    }
    func open(_ text: String) throws -> Bool {
        guard let url = URLComponents(string: text), url.scheme == "lifelog", url.host == "widget", url.user == nil, url.password == nil, url.port == nil, url.fragment == nil, url.query == nil else { return false }
        let kind = String(url.path.dropFirst())
        guard ["quick", "timers", "note", "notes", "statistics", "manual", "calendar", "new-plan", "new-task", "habits"].contains(kind) else { return false }
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        try IOSWidgetFiles.locked { root in
            let pending = try IOSWidgetFiles.dictionary(root.appendingPathComponent("widget-open.json"))["request"] as? [String: Any]
            if let kind = pending?["kind"] as? String, kind == "stop" || kind == "start" || kind == "habit-stop" { return }
            try IOSWidgetFiles.write(["request": ["id": UUID().uuidString.lowercased(), "kind": kind, "at": formatter.string(from: Date()), "timeZone": TimeZone.current.identifier]], root.appendingPathComponent("widget-open.json"))
        }
        return true
    }
}
