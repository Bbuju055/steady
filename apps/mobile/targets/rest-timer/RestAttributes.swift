import ActivityKit
import Foundation

// Must match modules/rest-activity/ios/RestAttributes.swift field for field.
struct RestAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var startedAt: Date
    var endsAt: Date
    var next: String
  }

  var title: String
}
