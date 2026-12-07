import ActivityKit
import ExpoModulesCore
import UIKit
import UserNotifications

/// The rest timer outside the app: a Live Activity on the lock screen and Dynamic Island,
/// and a local alert when rest ends, so a locked phone still buzzes.
public class RestActivityModule: Module {
  private static let alertId = "steady.rest.done"
  /// Tells JS about a push token that arrives late or changes, so the server can still end the
  /// countdown at 0:00.
  private static var onToken: ((String) -> Void)?
  private static var tokenWatch: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("RestActivity")

    // A phone locked with Steady open still counts as "in the app", where iOS hides alerts unless
    // the app says to show them. Show the rest-done alert unless Steady is on screen.
    Events("onPushToken")

    OnCreate {
      RestAlertPresenter.shared.start()
      Self.onToken = { [weak self] token in
        self?.sendEvent("onPushToken", ["token": token])
      }
    }

    /// Shows (or moves) the rest countdown. endsAtMs and startedAtMs are Unix times in milliseconds.
    /// Returns whether it shows, and the activity's push token (hex, or "") so the server can end
    /// it at 0:00 while the phone is locked and Steady is paused.
    AsyncFunction("start") { (startedAtMs: Double, endsAtMs: Double, title: String, next: String) async -> [String: Any] in
      let startedAt = Date(timeIntervalSince1970: startedAtMs / 1000)
      let endsAt = Date(timeIntervalSince1970: endsAtMs / 1000)
      // The countdown goes up first, so nothing about the alert can hold it back.
      var shown = false
      var token = ""
      if #available(iOS 16.2, *) {
        (shown, token) = await Self.showActivity(title: title, state: RestAttributes.ContentState(startedAt: startedAt, endsAt: endsAt, next: next))
      }
      await Self.scheduleAlert(endsAt: endsAt, next: next)
      return ["shown": shown, "pushToken": token]
    }

    /// Asks for permission to show the rest-done alert, before the first rest rather than during it.
    AsyncFunction("prepare") { () async -> Bool in
      let center = UNUserNotificationCenter.current()
      let settings = await center.notificationSettings()
      guard settings.authorizationStatus == .notDetermined else { return settings.authorizationStatus != .denied }
      return (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Whether iOS lets Steady show the lock-screen timer and the rest-done alert.
    AsyncFunction("status") { () async -> [String: Any] in
      let settings = await UNUserNotificationCenter.current().notificationSettings()
      let notifications: String
      switch settings.authorizationStatus {
      case .denied: notifications = "denied"
      case .notDetermined: notifications = "notDetermined"
      default: notifications = "granted"
      }
      var liveActivities = false
      if #available(iOS 16.1, *) { liveActivities = ActivityAuthorizationInfo().areActivitiesEnabled }
      return ["liveActivities": liveActivities, "notifications": notifications]
    }

    /// Rest is over or skipped: remove the countdown. A skipped rest also cancels its alert;
    /// a rest that ran out keeps it, so the buzz still lands.
    AsyncFunction("end") { (cancelAlert: Bool) async in
      if cancelAlert {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.alertId])
      }
      guard #available(iOS 16.2, *) else { return }
      for activity in Activity<RestAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }

  @available(iOS 16.2, *)
  private static func showActivity(title: String, state: RestAttributes.ContentState) async -> (Bool, String) {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return (false, "") }
    // Stale at 0:00: if the end push never comes, the card switches to "Rest's over" by itself.
    let content = ActivityContent(state: state, staleDate: state.endsAt)
    // One the server already ended at 0 can't be moved; start a new one instead.
    if let current = Activity<RestAttributes>.activities.first(where: { $0.activityState == .active }) {
      await current.update(content)
      return (true, await pushToken(of: current))
    }
    for old in Activity<RestAttributes>.activities {
      await old.end(nil, dismissalPolicy: .immediate)
    }
    do {
      let activity = try Activity.request(attributes: RestAttributes(title: title), content: content, pushType: .token)
      watchToken(of: activity)
      return (true, await pushToken(of: activity))
    } catch {
      NSLog("Steady rest Live Activity with push could not start: \(error.localizedDescription)")
    }
    // Without push the countdown still shows; it just can't be removed at 0 while locked.
    do {
      _ = try Activity.request(attributes: RestAttributes(title: title), content: content, pushType: nil)
      return (true, "")
    } catch {
      NSLog("Steady rest Live Activity could not start: \(error.localizedDescription)")
      return (false, "")
    }
  }

  /// Reports every token the activity gets, including one that lands after start returned.
  @available(iOS 16.2, *)
  private static func watchToken(of activity: Activity<RestAttributes>) {
    tokenWatch?.cancel()
    tokenWatch = Task {
      for await data in activity.pushTokenUpdates {
        if Task.isCancelled { return }
        onToken?(data.map { String(format: "%02x", $0) }.joined())
      }
    }
  }

  /// The activity's push token as hex. It arrives shortly after the activity starts, so wait up to 3 s.
  @available(iOS 16.2, *)
  private static func pushToken(of activity: Activity<RestAttributes>) async -> String {
    for _ in 0..<30 {
      if let data = activity.pushToken {
        return data.map { String(format: "%02x", $0) }.joined()
      }
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
    return ""
  }

  /// Schedules the rest-done alert when notifications are allowed (permission is asked in prepare).
  private static func scheduleAlert(endsAt: Date, next: String) async {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [alertId])
    let wait = endsAt.timeIntervalSinceNow
    guard wait > 1 else { return }
    let settings = await center.notificationSettings()
    guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional || settings.authorizationStatus == .ephemeral else { return }
    let content = UNMutableNotificationContent()
    content.title = "Rest's over"
    content.body = next.isEmpty ? "Time for your next set." : "Up next: \(next)"
    content.sound = .default
    content.interruptionLevel = .timeSensitive
    let request = UNNotificationRequest(identifier: alertId, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false))
    do {
      try await center.add(request)
    } catch {
      NSLog("Steady rest alert could not be scheduled: \(error.localizedDescription)")
    }
  }
}

/// Decides how the rest-done alert shows while Steady is still running. It answers at once from
/// a flag kept up to date on the main thread, so it never has to wait on the main thread.
final class RestAlertPresenter: NSObject, UNUserNotificationCenterDelegate {
  static let shared = RestAlertPresenter()
  private let lock = NSLock()
  private var onScreen = false

  func start() {
    UNUserNotificationCenter.current().delegate = self
    DispatchQueue.main.async {
      self.setOnScreen(UIApplication.shared.applicationState == .active)
      let center = NotificationCenter.default
      center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in self.setOnScreen(true) }
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in self.setOnScreen(false) }
    }
  }

  private func setOnScreen(_ value: Bool) {
    lock.lock()
    onScreen = value
    lock.unlock()
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    lock.lock()
    let visible = onScreen
    lock.unlock()
    // On screen, the in-app timer already buzzes; locked or in the background, show and sound it.
    completionHandler(visible ? [] : [.banner, .list, .sound])
  }
}
