import SwiftUI

@main
struct SteadyWatchApp: App {
  @StateObject private var link = PhoneLink()

  var body: some Scene {
    WindowGroup {
      ContentView()
        .environmentObject(link)
        .tint(Color("ember"))
    }
  }
}
