import ActivityKit
import SwiftUI
import WidgetKit

private let ember = Color(red: 1.0, green: 0.357, blue: 0.141)   // #FF5B24
private let chalk = Color(red: 0.953, green: 0.941, blue: 0.918) // #F3F0EA
private let muted = Color(red: 0.553, green: 0.541, blue: 0.518) // #8D8A84
private let night = Color(red: 0.039, green: 0.039, blue: 0.043) // #0A0A0B

@main
struct RestTimerBundle: WidgetBundle {
  var body: some Widget {
    RestTimerActivity()
    TodayWidget()
  }
}

/// The countdown runs on the system clock, so it keeps time with the app closed. Past 0:00 the
/// activity is stale (the server's end push didn't land, e.g. offline): say so instead of 0:00.
@ViewBuilder
private func countdown(_ state: RestAttributes.ContentState, stale: Bool) -> some View {
  if stale {
    Text("Go")
  } else {
    let start = min(state.startedAt, state.endsAt)
    Text(timerInterval: start...state.endsAt, countsDown: true)
      .monospacedDigit()
  }
}

struct RestTimerActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RestAttributes.self) { context in
      HStack(alignment: .center, spacing: 16) {
        VStack(alignment: .leading, spacing: 4) {
          Text(context.isStale ? "REST'S OVER" : "REST")
            .font(.caption2.weight(.semibold))
            .kerning(1.4)
            .foregroundStyle(ember)
          Text(context.state.next.isEmpty ? context.attributes.title : "Up next: \(context.state.next)")
            .font(.subheadline)
            .foregroundStyle(muted)
            .lineLimit(2)
        }
        Spacer(minLength: 8)
        countdown(context.state, stale: context.isStale)
          .font(.system(size: 40, weight: .bold, design: .monospaced))
          .foregroundStyle(chalk)
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: 140, alignment: .trailing)
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 16)
      .activityBackgroundTint(night)
      .activitySystemActionForegroundColor(chalk)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Text(context.isStale ? "Rest's over" : "Rest")
            .font(.headline)
            .foregroundStyle(ember)
        }
        DynamicIslandExpandedRegion(.trailing) {
          countdown(context.state, stale: context.isStale)
            .font(.system(.title2, design: .monospaced).weight(.bold))
            .foregroundStyle(chalk)
            .frame(maxWidth: 90, alignment: .trailing)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Text(context.state.next.isEmpty ? context.attributes.title : "Up next: \(context.state.next)")
            .font(.subheadline)
            .foregroundStyle(muted)
            .lineLimit(1)
        }
      } compactLeading: {
        Image(systemName: "timer").foregroundStyle(ember)
      } compactTrailing: {
        countdown(context.state, stale: context.isStale)
          .foregroundStyle(chalk)
          .frame(maxWidth: 44)
      } minimal: {
        Image(systemName: "timer").foregroundStyle(ember)
      }
      .keylineTint(ember)
    }
  }
}
