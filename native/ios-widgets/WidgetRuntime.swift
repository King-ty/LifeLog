import Foundation
import JavaScriptCore
import WidgetKit
import Darwin

@_silgen_name("lifelog_widget_store") private func storeCall(_ root: UnsafePointer<CChar>, _ input: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
@_silgen_name("lifelog_widget_free") private func storeFree(_ value: UnsafeMutablePointer<CChar>)

enum IOSWidgetRuntime {
    #if WIDGET_RUNTIME_CHECK
    static var testScript: URL?
    #endif
    private static func failure(_ message: String) -> NSError { NSError(domain: "LifeLogWidgets", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
    private static func json(_ value: Any) throws -> String { String(data: try JSONSerialization.data(withJSONObject: value), encoding: .utf8)! }
    private static func storage(_ root: URL, _ request: [String: Any]) throws -> Any {
        let input = try json(request)
        let pointer = root.appendingPathComponent("workspace").path.withCString { path in input.withCString { storeCall(path, $0) } }
        guard let pointer else { throw failure(copy("保存失败，请打开 LifeLog", "Unable to save. Open LifeLog")) }
        defer { storeFree(pointer) }
        // Native preflight rejects oversized commits before writing. Bound the
        // Swift copy as well, without allocating an intermediate UTF-16 String.
        let limit = 12 * 1024 * 1024
        let count = strnlen(pointer, limit + 1)
        guard count <= limit else { throw failure(copy("请在 LifeLog 中操作", "Continue in LifeLog")) }
        let data = Data(bytes: pointer, count: count)
        guard let reply = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw failure(copy("请在 LifeLog 中操作", "Continue in LifeLog")) }
        if reply["error"] != nil { throw failure(copy("保存暂未完成，请打开 LifeLog 查看", "Save is not complete. Open LifeLog to review")) }
        return reply["value"] ?? NSNull()
    }
    private static func context() throws -> JSContext {
        #if WIDGET_RUNTIME_CHECK
        let script = testScript
        #else
        let script = Bundle.main.url(forResource: "widget-runtime", withExtension: "js")
        #endif
        guard let url = script, let context = JSContext() else { throw failure("Widget runtime unavailable") }
        let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
        let parse: @convention(block) (String) -> String = { text in
            guard let url = URLComponents(string: text) else { return "{}" }
            return (try? json(["hostname": url.host ?? "", "search": url.percentEncodedQuery.map { "?" + $0 } ?? "", "hash": url.fragment.map { "#" + $0 } ?? "", "username": url.user ?? "", "password": url.password ?? "", "protocol": (url.scheme ?? "") + ":", "port": url.port.map(String.init) ?? "", "pathname": url.path])) ?? "{}"
        }
        context.setObject(uuid, forKeyedSubscript: "nativeUUID" as NSString)
        context.setObject(parse, forKeyedSubscript: "nativeURL" as NSString)
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        context.evaluateScript("LifeLogWidgetRuntime.initialize(nativeUUID, nativeURL)")
        guard context.exception == nil else { throw failure("Widget runtime unavailable") }
        return context
    }
    private static func call(_ context: JSContext, _ method: String, _ arguments: [String]) throws -> String {
        context.exception = nil
        let result = context.objectForKeyedSubscript("LifeLogWidgetRuntime")?.invokeMethod(method, withArguments: arguments)
        guard context.exception == nil, let text = result?.toString(), !text.isEmpty else {
            throw failure(copy("操作未完成，可能日期、记录或同步状态已变化，请打开 LifeLog 查看", "Action not completed. The date, record or sync state may have changed. Open LifeLog to review"))
        }
        return text
    }
    private static func publish(_ root: URL, _ snapshot: Any, _ previous: [String: Any], _ context: JSContext) throws {
        let oldView = previous["view"] as? [String: Any] ?? [:]
        let locale = oldView["locale"] as? String ?? (zh ? "zh-CN" : "en")
        let text = try call(context, "view", [json(snapshot), locale, TimeZone.current.identifier])
        guard let view = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { throw failure("Widget snapshot unavailable") }
        if IOSWidgetFiles.containsView(previous, view) { return }
        var result: [String: Any] = ["view": view, "scheme": "lifelog", "token": UUID().uuidString.lowercased(), "workspaceToken": UUID().uuidString.lowercased()]
        if oldView["workspaceId"] as? String == view["workspaceId"] as? String {
            result["workspaceToken"] = previous["workspaceToken"] ?? result["workspaceToken"]
            if oldView["entryId"] as? String == view["entryId"] as? String { result["token"] = previous["token"] ?? result["token"] }
        }
        try IOSWidgetFiles.write(result, root.appendingPathComponent("lifelog-widget-snapshot.json"))
    }
    // Called for a system timeline refresh, including at the next local day.
    // It reads the actual CAS store, so UI snapshots cannot hide an extension save.
    static func refresh() {
        try? IOSWidgetFiles.locked { root in
            guard FileManager.default.fileExists(atPath: root.appendingPathComponent("workspace/manifest.json").path) else { return }
            let previous = try IOSWidgetFiles.dictionary(root.appendingPathComponent("lifelog-widget-snapshot.json"))
            let context = try context()
            try publish(root, storage(root, ["operation": "read"]), previous, context)
        }
    }
    static func perform(request input: [String: Any]) async throws {
        try await Task.detached(priority: .userInitiated) {
            try IOSWidgetFiles.locked { root in
                let cacheURL = root.appendingPathComponent("lifelog-widget-snapshot.json")
                let previous = try IOSWidgetFiles.dictionary(cacheURL)
                let view = previous["view"] as? [String: Any] ?? [:]
                var request = input
                let isTimer = request["kind"] as? String == "toggle"
                let expected = previous[isTimer ? "token" : "workspaceToken"] as? String
                guard let token = request.removeValue(forKey: "token") as? String, !token.isEmpty, token == expected,
                      let workspace = view["workspaceId"] as? String else { throw failure(copy("卡片已过期，请刷新后再操作", "This card is outdated. Refresh it first")) }
                if isTimer {
                    request["kind"] = view["entryId"] is String ? "stop" : "start"
                    request["entryId"] = view["entryId"]
                    request["workspaceId"] = workspace
                    request["id"] = token // the same rendered button cannot start/stop twice
                } else if request["workspaceId"] as? String != workspace { throw failure("Workspace changed") }
                let context = try context()
                for _ in 0..<8 {
                    let snapshot = try storage(root, ["operation": "read"])
                    guard let current = snapshot as? [String: Any], let version = current["version"] as? String else { throw failure("Workspace unavailable") }
                    let prepared = try call(context, "prepare", [json(snapshot), json(request)])
                    guard var commit = try JSONSerialization.jsonObject(with: Data(prepared.utf8)) as? [String: Any] else { throw failure("Workspace unavailable") }
                    commit["operation"] = "commit"; commit["expected"] = version
                    let saved = try storage(root, commit)
                    if saved is NSNull { continue }
                    try publish(root, saved, previous, context)
                    return
                }
                throw failure(copy("记录正在更新，请稍后重试", "Records are changing. Try again shortly"))
            }
        }.value
        #if !WIDGET_RUNTIME_CHECK
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }
}
