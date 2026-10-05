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
                var snapshot: [String: Any] = ["view": view, "scheme": "lifelog", "token": UUID().uuidString.lowercased(), "workspaceToken": UUID().uuidString.lowercased()]
                if old["workspaceId"] as? String == workspace {
                    snapshot["workspaceToken"] = previous["workspaceToken"] ?? snapshot["workspaceToken"]
                    if (old["entryId"] as? String) == (view["entryId"] as? String) { snapshot["token"] = previous["token"] ?? snapshot["token"] }
                }
                try IOSWidgetFiles.write(snapshot, file)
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
            try IOSWidgetFiles.locked { root in
                let url = root.appendingPathComponent("widget-open.json")
                let request = try IOSWidgetFiles.dictionary(url)["request"] as? [String: Any]
                if request?["id"] as? String == payload["id"] as? String { try? FileManager.default.removeItem(at: url) }
            }
            return [:]
        case "widgetPin": return ["value": false] // iOS gallery is user-controlled.
        default: throw NSError(domain: "widget.cache", code: 1)
        }
    }
    func open(_ text: String) throws -> Bool {
        guard let url = URLComponents(string: text), url.scheme == "lifelog", url.host == "widget", url.user == nil, url.password == nil, url.port == nil, url.fragment == nil, url.query == nil else { return false }
        let kind = String(url.path.dropFirst())
        guard ["quick", "note", "notes", "statistics", "manual", "calendar", "new-plan", "new-task", "habits"].contains(kind) else { return false }
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        try IOSWidgetFiles.locked { root in
            try IOSWidgetFiles.write(["request": ["id": UUID().uuidString.lowercased(), "kind": kind, "at": formatter.string(from: Date()), "timeZone": TimeZone.current.identifier]], root.appendingPathComponent("widget-open.json"))
        }
        return true
    }
}
