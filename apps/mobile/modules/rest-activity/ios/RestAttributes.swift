import ActivityKit
import Foundation

// Must match targets/rest-timer/RestAttributes.swift field for field: the app starts the
// activity with this type and the widget extension draws it.
@available(iOS 16.1, *)
struct RestAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var startedAt: Date
    var endsAt: Date
    var next: String
  }

  var title: String
}
