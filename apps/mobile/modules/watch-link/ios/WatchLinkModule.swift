import ExpoModulesCore
import WatchConnectivity

/// The phone side of the Steady watch app. The app sends one JSON state (today and the workout
/// in progress); the watch sends back small actions, which reach JS as `onAction` events.
public class WatchLinkModule: Module {
  private let link = WatchLink()

  public func definition() -> ModuleDefinition {
    Name("WatchLink")
    Events("onAction")

    OnCreate {
      self.link.onAction = { [weak self] action in
        self?.sendEvent("onAction", action)
      }
      self.link.activate()
    }

    /// The latest state for the watch. Kept as the application context, so the watch has it
    /// when it opens, and also sent straight away when the watch app is open.
    Function("update") { (json: String) in
      self.link.update(json)
    }

    /// Whether a paired watch has the Steady app installed.
    Function("isAvailable") { () -> Bool in
      guard WCSession.isSupported() else { return false }
      let session = WCSession.default
      return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
    }
  }
}

final class WatchLink: NSObject, WCSessionDelegate {
  var onAction: (([String: Any]) -> Void)?
  private var pending: String?

  func activate() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func update(_ json: String) {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    guard session.activationState == .activated else {
      pending = json
      return
    }
    guard session.isPaired, session.isWatchAppInstalled else { return }
    do {
      try session.updateApplicationContext(["state": json])
    } catch {
      NSLog("Steady watch: could not update the watch state: \(error.localizedDescription)")
    }
    if session.isReachable {
      session.sendMessage(["state": json], replyHandler: nil) { error in
        NSLog("Steady watch: could not send the state: \(error.localizedDescription)")
      }
    }
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if let error {
      NSLog("Steady watch: activation failed: \(error.localizedDescription)")
      return
    }
    if activationState == .activated, let json = pending {
      pending = nil
      DispatchQueue.main.async { self.update(json) }
    }
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    guard message["action"] is String else { return }
    DispatchQueue.main.async { self.onAction?(message) }
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    self.session(session, didReceiveMessage: message)
    replyHandler(["ok": true])
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // A different watch was paired: start again with it.
    WCSession.default.activate()
  }
}
