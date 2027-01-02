import Tauri
import UIKit
import WebKit
import Security
import Network
import UniformTypeIdentifiers
import UserNotifications
import CryptoKit

private struct OperationArgs: Decodable { let operation: String; let payload: String }
private enum HostFailure: Error { case invalid, keychain(OSStatus), file }

// All document/notification delegates and WebView events run on the main queue.
// Keep Keychain reads and writes in order. Notification scheduling can wait
// for system callbacks, so give it a separate serial queue.
final class TimeFlowPlugin: Plugin, UIDocumentPickerDelegate, UNUserNotificationCenterDelegate {
    private weak var webview: WKWebView?
    private let credentialWork = DispatchQueue(label: "app.timeflow.mobile.credentials")
    private let notificationWork = DispatchQueue(label: "app.timeflow.mobile.notifications")
    private let fileWork = DispatchQueue(label: "app.timeflow.mobile.files")
    private let monitor = NWPathMonitor()
    private var observers: [NSObjectProtocol] = []
    private var fileInvoke: Invoke?
    private var exportURL: URL?
    private var archiveSpool: URL?
    private var openRequested = false
    private let widgets = IOSWidgetHost()
    private let center = UNUserNotificationCenter.current()
    private let keyQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.timeflow.mobile.github",
        kSecAttrAccount as String: "primary"
    ]

    // On a cold scene WKWebView can consume the first tap solely to gain
    // focus. Acquire it once when the window becomes active, never on resume
    // over a keyboard, document picker or another presentation.
    private var initializedFocus = false
    private func focusOnLaunch() {
        guard !initializedFocus, let webview, let window = webview.window,
              window.windowScene?.activationState == .foregroundActive,
              window.isKeyWindow, window.rootViewController?.presentedViewController == nil else { return }
        initializedFocus = webview.becomeFirstResponder()
    }

    override func load(webview: WKWebView) {
        self.webview = webview
        DispatchQueue.main.async { [weak self] in self?.focusOnLaunch() }
        center.delegate = self
        monitor.pathUpdateHandler = { [weak self] path in
            self?.emit("timeflow-network", path.status == .satisfied ? "true" : "false")
        }
        monitor.start(queue: DispatchQueue(label: "app.timeflow.mobile.network"))
        // With the UIScene lifecycle, foreground/background belong to the
        // window's scene. Observe our own scene to resume sync and flush drafts.
        observers.append(NotificationCenter.default.addObserver(forName: UIScene.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, let scene = note.object as? UIScene, scene === self.webview?.window?.windowScene else { return }
            self.emit("pagehide")
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, let scene = note.object as? UIScene, scene === self.webview?.window?.windowScene else { return }
            self.focusOnLaunch()
            self.emit("pageshow")
            self.emit("timeflow-changed")
        })
    }
    deinit {
        monitor.cancel()
        observers.forEach { NotificationCenter.default.removeObserver($0) }
    }
    private func emit(_ name: String, _ detail: String = "null") {
        DispatchQueue.main.async { [weak self] in
            self?.webview?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(name)',{detail:\(detail)}))", completionHandler: nil)
        }
    }
    private func resolve(_ invoke: Invoke, _ value: [String: Any?] = [:]) { invoke.resolve(value) }
    @objc func perform(_ invoke: Invoke) {
        do {
            let args = try invoke.parseArgs(OperationArgs.self)
            guard let data = args.payload.data(using: .utf8),
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw HostFailure.invalid }
            switch args.operation {
            case "widgetPublish", "widgetPeek", "widgetAck", "widgetPin":
                do { resolve(invoke, try widgets.perform(args.operation, payload)) }
                catch { invoke.reject("widget.cache", code: "widget.cache") }
            case "widgetOpen":
                if let url = payload["url"] as? String, try widgets.open(url) { emit("timeflow-quick-entry") }
                resolve(invoke)
            case "credentialRead", "credentialWrite":
                credentialWork.async { [self] in
                    do {
                        if args.operation == "credentialRead" { resolve(invoke, ["value": try readCredential()]) }
                        else {
                            guard let value = payload["value"] as? [String: Any] else { throw HostFailure.invalid }
                            try writeCredential(value); resolve(invoke)
                        }
                    } catch HostFailure.keychain(let status) {
                        invoke.reject("mobile.credential.\(status)", code: "mobile.credential")
                    } catch { invoke.reject("mobile.credential", code: "mobile.credential") }
                }
            case "network": resolve(invoke, ["value": monitor.currentPath.status == .satisfied])
            case "background": resolve(invoke) // iOS owns app dismissal; no private exit API.
            case "takeOpen":
                DispatchQueue.main.async { [self] in let opened = openRequested; openRequested = false; resolve(invoke, ["value": opened]) }
            case "status": status { [self] allowed in resolve(invoke, ["supported": true, "authorized": allowed]) }
            case "authorize":
                center.requestAuthorization(options: [.alert, .sound, .badge]) { [self] allowed, error in
                    if error != nil { invoke.reject("notification.unavailable") }
                    else { resolve(invoke, ["supported": true, "authorized": allowed]) }
                }
            case "send":
                guard let title = payload["title"] as? String, let body = payload["body"] as? String else { throw HostFailure.invalid }
                let content = notification(title, body)
                center.add(UNNotificationRequest(identifier: "timeflow.test", content: content, trigger: nil)) { [self] error in
                    if error != nil { invoke.reject("notification.unavailable") } else { resolve(invoke) }
                }
            case "reconcile": notificationWork.async { [self] in reconcile(invoke, payload) }
            case "exportFile", "importFile":
                DispatchQueue.main.async { [self] in presentDocument(invoke, payload, saving: args.operation == "exportFile") }
            default: invoke.reject("mobile.operation")
            }
        } catch { invoke.reject("mobile.operation") }
    }
    private func readCredential() throws -> Any? {
        var query = keyQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw HostFailure.keychain(status) }
        return try JSONSerialization.jsonObject(with: data)
    }
    private func writeCredential(_ value: [String: Any]) throws {
        if (value["remembered"] as? Bool) != true || (value["token"] as? String ?? "").isEmpty {
            let status = SecItemDelete(keyQuery as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw HostFailure.keychain(status) }
            return
        }
        let data = try JSONSerialization.data(withJSONObject: value)
        let attributes: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(keyQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(keyQuery.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw HostFailure.keychain(status) }
    }
    private func presentDocument(_ invoke: Invoke, _ payload: [String: Any], saving: Bool) {
        guard fileInvoke == nil, webview?.window != nil else { invoke.reject("file.operation"); return }
        // Reserve the operation before doing file work so a second picker cannot
        // replace the first promise while a large backup is being prepared.
        fileInvoke = invoke
        var spool: URL?
        if let path = payload["archivePath"] as? String {
            let candidate = URL(fileURLWithPath: path).resolvingSymlinksInPath()
            let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.resolvingSymlinksInPath()
            guard let cache = cache, candidate.path.hasPrefix(cache.path + "/"),
                  candidate.deletingLastPathComponent().lastPathComponent == "zip-staging" else {
                cleanupFile(); invoke.reject("file.operation"); return
            }
            spool = candidate
        }
        archiveSpool = spool
        if saving {
            guard let name = payload["name"] as? String, let text = payload["contents"] as? String,
                  !name.isEmpty, !name.contains("/"), !name.contains("\\"), name != ".", name != ".." else {
                cleanupFile(); invoke.reject("file.operation"); return
            }
            let archive = spool
            fileWork.async { [self] in
                let directory = FileManager.default.temporaryDirectory.appendingPathComponent("timeflow-export-\(UUID().uuidString)", isDirectory: true)
                do {
                    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                    let url = directory.appendingPathComponent(name)
                    if let archive = archive {
                        try FileManager.default.copyItem(at: archive, to: url)
                    } else {
                        try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                    }
                    DispatchQueue.main.async { [self] in
                        exportURL = url
                        showDocumentPicker(UIDocumentPickerViewController(forExporting: [url], asCopy: true), invoke)
                    }
                } catch {
                    try? FileManager.default.removeItem(at: directory)
                    DispatchQueue.main.async { [self] in cleanupFile(); invoke.reject("file.operation") }
                }
            }
        } else {
            showDocumentPicker(UIDocumentPickerViewController(forOpeningContentTypes: spool == nil ? [.json, .plainText, .data] : [.zip, .data], asCopy: false), invoke)
        }
    }
    private func showDocumentPicker(_ picker: UIDocumentPickerViewController, _ invoke: Invoke) {
        guard let root = webview?.window?.rootViewController else { cleanupFile(); invoke.reject("file.operation"); return }
        var presenter = root
        while let presented = presenter.presentedViewController { presenter = presented }
        picker.delegate = self; picker.allowsMultipleSelection = false
        presenter.present(picker, animated: true)
    }
    private func cleanupFile() {
        if let url = exportURL { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        exportURL = nil; archiveSpool = nil; fileInvoke = nil
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let invoke = fileInvoke else { return }
        let saving = exportURL != nil
        cleanupFile()
        if saving { invoke.reject("file.cancelled", code: "file.cancelled") }
        else { resolve(invoke, ["value": nil]) }
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let invoke = fileInvoke else { return }
        if exportURL != nil { cleanupFile(); resolve(invoke); return }
        guard let url = urls.first else { cleanupFile(); invoke.reject("file.operation"); return }
        let spool = archiveSpool
        fileWork.async { [self] in
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                if let spool = spool {
                    try FileManager.default.removeItem(at: spool)
                    try FileManager.default.copyItem(at: url, to: spool)
                    DispatchQueue.main.async { [self] in cleanupFile(); resolve(invoke, ["value": "zip"]) }
                    return
                }
                // Stream with a bound even when a file provider omits or changes its size.
                guard let stream = InputStream(url: url) else { throw HostFailure.file }
                stream.open(); defer { stream.close() }
                var data = Data(); var buffer = [UInt8](repeating: 0, count: 8192)
                while true {
                    let count = stream.read(&buffer, maxLength: buffer.count)
                    if count < 0 { throw HostFailure.file }
                    if count == 0 { break }
                    if data.count + count > 64 * 1024 * 1024 { throw HostFailure.file }
                    data.append(buffer, count: count)
                }
                guard let text = String(data: data, encoding: .utf8) else { throw HostFailure.file }
                DispatchQueue.main.async { [self] in cleanupFile(); resolve(invoke, ["value": text]) }
            } catch {
                DispatchQueue.main.async { [self] in cleanupFile(); invoke.reject("file.operation") }
            }
        }
    }
    private func status(_ completion: @escaping (Bool) -> Void) {
        center.getNotificationSettings { settings in
            completion(settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional || settings.authorizationStatus == .ephemeral)
        }
    }
    private func notification(_ title: String, _ body: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = title; content.body = body; content.sound = .default
        content.userInfo = ["timeflow": true]
        return content
    }
    private func identifier(_ item: [String: Any]) throws -> String {
        guard let key = item["key"] as? String, !key.isEmpty, let due = item["due"] as? NSNumber,
              due.doubleValue.isFinite, due.doubleValue > 0 else { throw HostFailure.invalid }
        return "timeflow." + SHA256.hash(data: Data("\(key):\(due.int64Value)".utf8)).map { String(format: "%02x", $0) }.joined()
    }
    private func reconcile(_ invoke: Invoke, _ payload: [String: Any]) {
        do {
            guard let items = payload["items"] as? [[String: Any]], items.count <= 60,
                  let retained = payload["retain"] as? [[String: Any]], retained.count <= 10000 else { throw HostFailure.invalid }
            // This queue is intentionally serial; callbacks below are system background callbacks.
            let permission = DispatchSemaphore(value: 0); var allowed = false
            status { value in allowed = value; permission.signal() }; permission.wait()
            let pending = DispatchSemaphore(value: 0); var existing: [UNNotificationRequest] = []
            center.getPendingNotificationRequests { value in existing = value; pending.signal() }; pending.wait()
            let now = Date().timeIntervalSince1970 * 1000
            var wanted: [String: [String: Any]] = [:]
            var keys = Set<String>()
            for item in items {
                let id = try identifier(item)
                guard let key = item["key"] as? String, keys.insert(key).inserted,
                      item["title"] is String, item["body"] is String else { throw HostFailure.invalid }
                if (item["due"] as! NSNumber).doubleValue > now { wanted[id] = item }
            }
            let keep = Set(try retained.map { try identifier($0) })
            let deliveredWait = DispatchSemaphore(value: 0); var delivered: [UNNotification] = []
            center.getDeliveredNotifications { value in delivered = value; deliveredWait.signal() }; deliveredWait.wait()
            let staleDelivered = delivered.map { $0.request.identifier }.filter {
                $0.hasPrefix("timeflow.") && $0 != "timeflow.test" && (!allowed || (wanted[$0] == nil && !keep.contains($0)))
            }
            center.removeDeliveredNotifications(withIdentifiers: staleDelivered)
            let remove = existing.filter { $0.identifier.hasPrefix("timeflow.") && (!allowed || (wanted[$0.identifier] == nil && !keep.contains($0.identifier))) }.map { $0.identifier }
            center.removePendingNotificationRequests(withIdentifiers: remove)
            center.removeDeliveredNotifications(withIdentifiers: remove)
            guard allowed else { resolve(invoke, ["supported": true, "authorized": false, "accepted": [] as [String]]); return }
            var accepted: [String] = []; var failed = false
            for (id, item) in wanted {
                let content = notification(item["title"] as! String, item["body"] as! String)
                let date = Date(timeIntervalSince1970: (item["due"] as! NSNumber).doubleValue / 1000)
                var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
                var parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
                parts.calendar = calendar; parts.timeZone = calendar.timeZone
                let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
                let done = DispatchSemaphore(value: 0); var error: Error?
                center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger)) { value in error = value; done.signal() }; done.wait()
                if error == nil { accepted.append(item["key"] as! String) } else { failed = true }
            }
            var result: [String: Any?] = ["supported": true, "authorized": true, "accepted": accepted]
            if failed { result["error"] = "notification.unavailable" }
            resolve(invoke, result)
        } catch { invoke.reject("notification.unavailable") }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async { [self] in
            openRequested = true; emit("timeflow-open-reminders"); completionHandler()
        }
    }
}

@_cdecl("init_plugin_timeflow_mobile")
func initPlugin() -> Plugin { TimeFlowPlugin() }
