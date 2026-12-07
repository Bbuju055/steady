import SwiftUI
import WatchKit

/// Today, a set to log, or rest: whichever the phone says is happening now.
struct ContentView: View {
  @EnvironmentObject private var link: PhoneLink

  var body: some View {
    Group {
      if let workout = link.state.workout {
        if let end = workout.restEnd, end > Date() {
          RestView(workout: workout, end: end)
        } else if workout.complete {
          MessageView(title: "All sets done", detail: "Finish on your iPhone to save it.")
        } else {
          SetView(workout: workout)
        }
      } else if let today = link.state.today {
        TodayView(today: today)
      } else {
        MessageView(title: "Steady", detail: "Open Steady on your iPhone to get started.")
      }
    }
    .overlay(alignment: .bottom) {
      if let error = link.error {
        Text(error)
          .font(.footnote)
          .padding(6)
          .background(.ultraThinMaterial, in: Capsule())
          .transition(.opacity)
      }
    }
  }
}

struct TodayView: View {
  @EnvironmentObject private var link: PhoneLink
  let today: WatchToday

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(today.inProgress ? "IN PROGRESS" : "TODAY")
        .font(.caption2.weight(.semibold))
        .foregroundStyle(Color("ember"))
      Text(today.name)
        .font(.title3.weight(.bold))
        .lineLimit(2)
        .minimumScaleFactor(0.8)
      Text(today.detail)
        .font(.footnote)
        .foregroundStyle(.secondary)
      Spacer(minLength: 4)
      Button {
        link.start(today.sessionId)
      } label: {
        Label(today.inProgress ? "Resume" : "Start", systemImage: "play.fill")
          .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .disabled(link.sending)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .padding(.horizontal, 4)
  }
}

struct SetView: View {
  @EnvironmentObject private var link: PhoneLink
  let workout: WatchWorkout
  @State private var weight: Double = 0
  @State private var reps: Double = 0
  @State private var editingReps = false

  var body: some View {
    VStack(spacing: 4) {
      Text(workout.exercise)
        .font(.footnote.weight(.semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.7)
      Text("Set \(workout.setNumber) of \(workout.setCount)")
        .font(.caption2)
        .foregroundStyle(.secondary)

      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(format(weight))
          .font(.system(size: 34, weight: .bold, design: .rounded))
          .monospacedDigit()
          .foregroundStyle(editingReps ? .secondary : .primary)
          .onTapGesture { editingReps = false }
        Text(workout.unit)
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      HStack(spacing: 4) {
        Text("× \(Int(reps)) reps")
          .font(.title3.weight(.semibold))
          .monospacedDigit()
          .foregroundStyle(editingReps ? .primary : .secondary)
          .onTapGesture { editingReps = true }
      }
      Text(editingReps ? "Turn the crown for reps" : "Turn the crown for weight")
        .font(.caption2)
        .foregroundStyle(.tertiary)

      Button {
        WKInterfaceDevice.current().play(.success)
        link.logSet(weight: weight, reps: Int(reps))
      } label: {
        Label("Done", systemImage: "checkmark")
          .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .disabled(link.sending)
    }
    .focusable()
    .digitalCrownRotation(
      editingReps ? $reps : $weight,
      from: 0,
      through: editingReps ? 200 : 2000,
      by: editingReps ? 1 : workout.step,
      sensitivity: .medium,
      isContinuous: false,
      isHapticFeedbackEnabled: true
    )
    .onAppear(perform: sync)
    .onChange(of: workout) { _, _ in sync() }
  }

  /// The phone's numbers win whenever the set changes, so both screens agree.
  private func sync() {
    weight = workout.weight
    reps = Double(workout.reps)
  }

  private func format(_ value: Double) -> String {
    value.rounded() == value ? String(Int(value)) : String(format: "%.1f", value)
  }
}

struct RestView: View {
  @EnvironmentObject private var link: PhoneLink
  let workout: WatchWorkout
  let end: Date
  @State private var buzzed = false
  private var total: TimeInterval { max(1, workout.restSeconds ?? end.timeIntervalSinceNow) }

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let left = max(0, end.timeIntervalSince(context.date))
      VStack(spacing: 6) {
        Text("REST")
          .font(.caption2.weight(.semibold))
          .foregroundStyle(.secondary)
        ZStack {
          Circle().stroke(Color.white.opacity(0.12), lineWidth: 6)
          Circle()
            .trim(from: 0, to: total > 0 ? left / total : 0)
            .stroke(Color("ember"), style: StrokeStyle(lineWidth: 6, lineCap: .round))
            .rotationEffect(.degrees(-90))
            .animation(.linear(duration: 1), value: left)
          Text(clock(left))
            .font(.system(size: 30, weight: .bold, design: .rounded))
            .monospacedDigit()
        }
        .frame(width: 104, height: 104)
        if let next = workout.next {
          Text("Next: \(next)")
            .font(.caption2)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        }
        Button("Skip rest") { link.skipRest() }
          .font(.footnote)
          .disabled(link.sending)
      }
      .onChange(of: left == 0) { _, done in
        // A wrist tap when rest runs out while the app is open; the phone's alert covers the rest.
        if done && !buzzed {
          buzzed = true
          WKInterfaceDevice.current().play(.notification)
        }
      }
    }
    .onAppear { buzzed = false }
  }

  private func clock(_ seconds: TimeInterval) -> String {
    let s = Int(seconds.rounded(.up))
    return String(format: "%d:%02d", s / 60, s % 60)
  }
}

struct MessageView: View {
  let title: String
  let detail: String

  var body: some View {
    VStack(spacing: 6) {
      Text(title).font(.headline)
      Text(detail)
        .font(.footnote)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
    .padding(.horizontal, 6)
  }
}
