import AppIntents
import Foundation
import WidgetKit
struct TimerActionIntent: AppIntent {
    static var title: LocalizedStringResource = "Record time"
    static var isDiscoverable = false
    static var openAppWhenRun = false
    @Parameter(title: "Authorization") var token: String
    init() {}
    init(snapshot: Snapshot, token: String? = nil) { self.token = token ?? snapshot.token }
    func perform() async throws -> some IntentResult {
        defer { WidgetCenter.shared.reloadAllTimelines() }
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        try await IOSWidgetRuntime.perform(request: ["id": token, "kind": "toggle", "token": token, "at": formatter.string(from: Date()), "timeZone": TimeZone.current.identifier])
        return .result()
    }
}
