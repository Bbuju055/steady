import Foundation

/// What the phone sends (apps/mobile/lib/watch.ts writes this exact shape).
struct WatchState: Codable, Equatable {
  var v: Int
  var today: WatchToday?
  var workout: WatchWorkout?

  static let empty = WatchState(v: 1, today: nil, workout: nil)
}

struct WatchToday: Codable, Equatable {
  var sessionId: String
  var name: String
  var detail: String
  var inProgress: Bool
}

struct WatchWorkout: Codable, Equatable {
  var sessionId: String
  var exercise: String
  var setNumber: Int
  var setCount: Int
  var weight: Double
  var reps: Int
  var unit: String
  var step: Double
  /// Epoch milliseconds, or nil when not resting.
  var restEndsAt: Double?
  /// Length of this rest in seconds, for the ring.
  var restSeconds: Double?
  var next: String?
  var complete: Bool

  var restEnd: Date? {
    guard let ms = restEndsAt else { return nil }
    return Date(timeIntervalSince1970: ms / 1000)
  }
}
