import SwiftUI
import WidgetKit

// Reads what the app writes in lib/widget.ts (shape: lib/widget-data.ts). Seven days are
// written ahead, so the widget turns over at midnight on its own.

private let appGroup = "group.com.example.steady"
private let dataKey = "steady.widget"

private let ember = Color(red: 1.0, green: 0.357, blue: 0.141)   // #FF5B24
private let sage = Color(red: 0.62, green: 0.83, blue: 0.62)
private let chalk = Color(red: 0.953, green: 0.941, blue: 0.918) // #F3F0EA
private let muted = Color(red: 0.553, green: 0.541, blue: 0.518) // #8D8A84
private let night = Color(red: 0.039, green: 0.039, blue: 0.043) // #0A0A0B
private let line = Color.white.opacity(0.14)

struct WidgetDay: Codable {
  let date: String
  let kind: String
  let name: String
  let minutes: Int
  let exercises: [String]
  let count: Int
}

struct WidgetData: Codable {
  let v: Int
  let mode: String
  let planName: String
  let weekStart: String
  let planned: Int
  let done: Int
  let doneDates: [String]
  let days: [WidgetDay]
  let next: WidgetDay?
}

private func readData() -> WidgetData? {
  guard let text = UserDefaults(suiteName: appGroup)?.string(forKey: dataKey), let raw = text.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(WidgetData.self, from: raw)
}

private func key(_ date: Date) -> String {
  let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
  return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
}

/// What one moment of the widget shows.
struct TodayEntry: TimelineEntry {
  enum State { case train(WidgetDay, label: String), rest, done(WidgetDay), empty }
  let date: Date
  let state: State
  let planned: Int
  let doneThisWeek: Int

  static func at(_ date: Date, _ data: WidgetData?) -> TodayEntry {
    guard let data else { return TodayEntry(date: date, state: .empty, planned: 0, doneThisWeek: 0) }
    let today = key(date)
    let inWeek: Bool = {
      guard let start = DateFormatter.ymd.date(from: data.weekStart) else { return false }
      let end = Calendar.current.date(byAdding: .day, value: 7, to: start) ?? start
      return date >= start && date < end
    }()
    let done = inWeek ? data.done : 0
    let day = data.days.first { $0.date == today }
    let state: State
    if data.doneDates.contains(today), let d = day ?? data.next {
      state = .done(d)
    } else if data.mode == "FIXED", let d = day, d.kind == "TRAINING" {
      state = .train(d, label: "Today")
    } else if data.mode == "FIXED", day?.kind == "REST" {
      state = .rest
    } else if let n = data.next {
      state = .train(n, label: "Next")
    } else {
      state = .rest
    }
    return TodayEntry(date: date, state: state, planned: data.planned, doneThisWeek: done)
  }
}

extension DateFormatter {
  static let ymd: DateFormatter = {
    let f = DateFormatter()
    f.calendar = Calendar.current
    f.timeZone = .current
    f.dateFormat = "yyyy-MM-dd"
    return f
  }()
}

struct TodayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TodayEntry {
    TodayEntry(date: Date(), state: .train(WidgetDay(date: "", kind: "TRAINING", name: "Pull", minutes: 60, exercises: ["Chin-Up", "Lat Pulldown", "Dumbbell Row"], count: 7), label: "Today"), planned: 5, doneThisWeek: 2)
  }

  func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
    completion(context.isPreview && readData() == nil ? placeholder(in: context) : TodayEntry.at(Date(), readData()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
    let data = readData()
    let now = Date()
    var entries = [TodayEntry.at(now, data)]
    let midnight = Calendar.current.startOfDay(for: now)
    for i in 1...7 {
      if let d = Calendar.current.date(byAdding: .day, value: i, to: midnight) { entries.append(TodayEntry.at(d, data)) }
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

// MARK: Views

private struct WeekDots: View {
  let planned: Int
  let done: Int
  var size: CGFloat = 9
  var body: some View {
    HStack(spacing: 5) {
      ForEach(0..<max(planned, 0), id: \.self) { i in
        Circle()
          .fill(i < done ? sage : Color.clear)
          .overlay(Circle().stroke(i < done ? sage : (i == done ? ember : line), lineWidth: 1.5))
          .frame(width: size, height: size)
      }
    }
  }
}

private struct Headline: View {
  let entry: TodayEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      switch entry.state {
      case let .train(day, label):
        Text(label.uppercased()).font(.caption2.weight(.semibold)).kerning(1.2).foregroundStyle(ember)
        Text(day.name).font(.title3.weight(.bold)).foregroundStyle(chalk).lineLimit(1).minimumScaleFactor(0.7)
        Text(detail(day)).font(.caption).foregroundStyle(muted).lineLimit(1)
      case let .done(day):
        Text("DONE").font(.caption2.weight(.semibold)).kerning(1.2).foregroundStyle(sage)
        Text(day.name).font(.title3.weight(.bold)).foregroundStyle(chalk).lineLimit(1).minimumScaleFactor(0.7)
        Text("Nice work. Rest up.").font(.caption).foregroundStyle(muted).lineLimit(1)
      case .rest:
        Text("TODAY").font(.caption2.weight(.semibold)).kerning(1.2).foregroundStyle(muted)
        Text("Rest day").font(.title3.weight(.bold)).foregroundStyle(chalk)
        Text("Walk, stretch, sleep.").font(.caption).foregroundStyle(muted).lineLimit(1)
      case .empty:
        Text("STEADY").font(.caption2.weight(.semibold)).kerning(1.2).foregroundStyle(ember)
        Text("Open Steady").font(.title3.weight(.bold)).foregroundStyle(chalk)
        Text("to see today's session").font(.caption).foregroundStyle(muted).lineLimit(1)
      }
    }
  }

  private func detail(_ d: WidgetDay) -> String {
    let n = "\(d.count) exercise\(d.count == 1 ? "" : "s")"
    return d.minutes > 0 ? "\(n) · \(d.minutes) min" : n
  }
}

private struct SmallView: View {
  let entry: TodayEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Headline(entry: entry)
      Spacer(minLength: 6)
      if entry.planned > 0 {
        WeekDots(planned: entry.planned, done: entry.doneThisWeek)
        Text("\(entry.doneThisWeek) of \(entry.planned) this week").font(.caption2).foregroundStyle(muted).padding(.top, 4)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct MediumView: View {
  let entry: TodayEntry
  var body: some View {
    HStack(alignment: .top, spacing: 16) {
      SmallView(entry: entry)
      if case let .train(day, _) = entry.state, !day.exercises.isEmpty {
        VStack(alignment: .leading, spacing: 6) {
          ForEach(Array(day.exercises.enumerated()), id: \.offset) { i, name in
            HStack(spacing: 6) {
              Text(String(format: "%02d", i + 1)).font(.caption2.monospacedDigit()).foregroundStyle(muted)
              Text(name).font(.caption.weight(.medium)).foregroundStyle(chalk).lineLimit(1)
            }
          }
          if day.count > day.exercises.count {
            Text("+ \(day.count - day.exercises.count) more").font(.caption2).foregroundStyle(muted)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
}

private struct RectangularView: View {
  let entry: TodayEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      switch entry.state {
      case let .train(day, label): Text("\(label): \(day.name)").font(.headline).lineLimit(1)
      case let .done(day): Text("\(day.name) done").font(.headline).lineLimit(1)
      case .rest: Text("Rest day").font(.headline)
      case .empty: Text("Steady").font(.headline)
      }
      if entry.planned > 0 {
        Text("\(entry.doneThisWeek) of \(entry.planned) this week").font(.caption)
      }
    }
  }
}

private struct CircularView: View {
  let entry: TodayEntry
  var body: some View {
    Gauge(value: Double(min(entry.doneThisWeek, max(entry.planned, 1))), in: 0...Double(max(entry.planned, 1))) {
      Text("Week")
    } currentValueLabel: {
      Text("\(entry.doneThisWeek)/\(entry.planned)")
    }
    .gaugeStyle(.accessoryCircularCapacity)
  }
}

private struct InlineView: View {
  let entry: TodayEntry
  var body: some View {
    switch entry.state {
    case let .train(day, label): Text("\(label): \(day.name)")
    case let .done(day): Text("\(day.name) done")
    case .rest: Text("Rest day")
    case .empty: Text("Open Steady")
    }
  }
}

struct TodayWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: TodayEntry

  var body: some View {
    switch family {
    case .systemMedium: MediumView(entry: entry).widgetBackground(night)
    case .accessoryRectangular: RectangularView(entry: entry).widgetBackground(.clear)
    case .accessoryCircular: CircularView(entry: entry).widgetBackground(.clear)
    case .accessoryInline: InlineView(entry: entry)
    default: SmallView(entry: entry).widgetBackground(night)
    }
  }
}

extension View {
  /// iOS 17 asks widgets for a container background; earlier versions draw their own.
  @ViewBuilder func widgetBackground(_ color: Color) -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(for: .widget) { color }
    } else {
      padding().background(color)
    }
  }
}

struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "SteadyToday", provider: TodayProvider()) { entry in
      TodayWidgetView(entry: entry).widgetURL(URL(string: "steady://"))
    }
    .configurationDisplayName("Today")
    .description("Today's session and your week.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline])
  }
}
