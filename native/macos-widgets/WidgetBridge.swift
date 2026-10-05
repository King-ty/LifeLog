import Foundation
import WidgetKit

// Loaded into the signed containing app. A separate helper executable has a
// different process identity and WidgetKit rejects its refresh requests.
@_cdecl("lifelog_reload_widgets")
public func lifelogReloadWidgets() {
  DispatchQueue.main.async {
    WidgetCenter.shared.reloadAllTimelines()
  }
}
