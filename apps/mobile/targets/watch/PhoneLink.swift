import Foundation
import WatchConnectivity

/// The watch side of the link: holds the latest state from the phone and sends actions back.
@MainActor
final class PhoneLink: NSObject, ObservableObject {
  @Published private(set) var state: WatchState = .empty
  @Published private(set) var reachable = false
  /// Set while an action waits for the phone, so a button can't be pressed twice.
  @Published private(set) var sending = false
  @Published var error: String?

  private let saved = "steady.watch.state"

  override init() {
    super.init()
    if let data = UserDefaults.standard.data(forKey: saved), let last = try? JSONDecoder().decode(WatchState.self, from: data) {
      state = last
    }
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func start(_ sessionId: String) {
    send(["action": "start", "sessionId": sessionId])
  }

  func logSet(weight: Double, reps: Int) {
    send(["action": "logSet", "weight": weight, "reps": reps])
  }

  func skipRest() {
    send(["action": "skipRest"])
  }

  private func send(_ message: [String: Any]) {
    let session = WCSession.default
    guard session.activationState == .activated, session.isReachable else {
      error = "Open Steady on your iPhone."
      return
    }
    error = nil
    sending = true
    session.sendMessage(message, replyHandler: { _ in
      Task { @MainActor in self.sending = false }
    }, errorHandler: { err in
      Task { @MainActor in
        self.sending = false
        self.error = "Couldn't reach your iPhone. Try again."
        NSLog("Steady watch: send failed: \(err.localizedDescription)")
      }
    })
  }

  fileprivate func apply(_ payload: [String: Any]) {
    guard let json = payload["state"] as? String, let data = json.data(using: .utf8) else { return }
    do {
      let next = try JSONDecoder().decode(WatchState.self, from: data)
      if next != state { state = next }
      UserDefaults.standard.set(data, forKey: saved)
    } catch {
      NSLog("Steady watch: unreadable state from the phone: \(error.localizedDescription)")
    }
  }

  fileprivate func setReachable(_ value: Bool) {
    reachable = value
    if value { error = nil }
  }
}

extension PhoneLink: WCSessionDelegate {
  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    let context = session.receivedApplicationContext
    let reachable = session.isReachable
    Task { @MainActor in
      self.apply(context)
      self.setReachable(reachable)
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    Task { @MainActor in self.apply(applicationContext) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    Task { @MainActor in self.apply(message) }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    Task { @MainActor in self.setReachable(reachable) }
  }
}
