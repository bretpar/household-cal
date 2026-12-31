import SwiftUI

struct OfflineCalendarView: View {
    let book: OfflineCalendar
    let retry: () -> Void
    @State private var page = 0
    @State private var selected = Date()
    @State private var quickStart = Date()
    private let navy = Color(red: 23/255, green: 78/255, blue: 120/255)
    private let cream = Color(red: 250/255, green: 248/255, blue: 244/255)
    private var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: book.zone) ?? .current
        return c
    }
    private func day(_ date: Date, _ step: Int) -> Date {
        calendar.date(byAdding: .day, value: step, to: calendar.startOfDay(for: date)) ?? date
    }
    private func key(_ date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    private func label(_ date: Date, _ pattern: String) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = pattern
        return f.string(from: date)
    }
    private var ranges: String {
        let keys = book.dates.sorted()
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withFullDate]
        parser.timeZone = calendar.timeZone
        var spans: [(Date, Date)] = []
        for k in keys {
            guard let d = parser.date(from: k) else { continue }
            if let last = spans.last, key(day(last.1, 1)) == k {
                spans[spans.count - 1].1 = d
            } else { spans.append((d, d)) }
        }
        return spans.map { label($0.0, "MMM d, yyyy") + ($0.0 == $0.1 ? "" : " – " + label($0.1, "MMM d, yyyy")) }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Offline · Read only", systemImage: "wifi.slash").font(.subheadline.bold())
                Spacer()
                Button("Retry", action: retry).buttonStyle(.bordered)
            }
            Text("Our Family Calendar").font(.system(.title2, design: .serif).bold())
            Picker("Calendar view", selection: $page) {
                Text("Today").tag(0)
                Text("Month").tag(1)
                Text("Quick Look").tag(2)
            }.pickerStyle(.segmented)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let refreshed = book.refreshed {
                        Text("Last refreshed \(label(refreshed, "MMM d, h:mm a")) · \(book.zone)").font(.footnote.bold())
                    }
                    Text("Cached dates · \(ranges)").font(.caption)
                    if page == 0 {
                        agenda(Date())
                    } else if page == 1 {
                        month
                        agenda(selected)
                    } else {
                        navigation(label(quickStart, "MMM d") + " – " + label(day(quickStart, 4), "MMM d")) {
                            quickStart = day(quickStart, 5 * $0)
                        }
                        ForEach(0..<5, id: \.self) { i in agenda(day(quickStart, i)) }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.id(page)
        }
        .font(.system(.body, design: .rounded))
        .foregroundColor(navy).tint(navy).padding()
        .background(cream.ignoresSafeArea()).environment(\.colorScheme, .light)
    }

    private func navigation(_ title: String, move: @escaping (Int) -> Void) -> some View {
        HStack {
            Button { move(-1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }.accessibilityLabel("Previous")
            Spacer()
            Text(title).font(.headline)
            Spacer()
            Button { move(1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }.accessibilityLabel("Next")
        }
    }

    private var month: some View {
        let start = calendar.dateInterval(of: .month, for: selected)!.start
        let offset = calendar.component(.weekday, from: start) - 1
        let length = calendar.range(of: .day, in: .month, for: start)!.count
        return VStack {
            navigation(label(start, "MMMM yyyy")) { step in
                selected = calendar.date(byAdding: .month, value: step, to: start) ?? start
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 4) {
                ForEach(0..<7, id: \.self) { i in Text(calendar.shortWeekdaySymbols[i]).font(.caption.bold()) }
                ForEach(0..<(offset + length), id: \.self) { i in
                    if i < offset { Color.clear } else { cell(day(start, i - offset)) }
                }
            }
        }
    }

    private func cell(_ date: Date) -> some View {
        let k = key(date)
        let count = book.rows(k).count
        let available = book.dates.contains(k)
        let picked = key(selected) == k
        return Button { selected = date } label: {
            VStack(spacing: 3) {
                Text(String(calendar.component(.day, from: date))).font(.subheadline.bold())
                Circle().fill(count == 0 ? Color.clear : (picked ? .white : navy)).frame(width: 5, height: 5)
            }.frame(maxWidth: .infinity, minHeight: 42)
             .foregroundColor(picked ? .white : navy)
             .background(picked ? navy : .white, in: RoundedRectangle(cornerRadius: 10))
        }.opacity(available ? 1 : 0.4)
         .accessibilityLabel(label(date, "MMMM d") + (available ? ", \(count) events" : ", not cached"))
    }

    private func agenda(_ date: Date) -> some View {
        let k = key(date)
        let rows = book.rows(k)
        return VStack(alignment: .leading, spacing: 8) {
            Text(label(date, "EEEE, MMMM d")).font(.headline)
            if !book.dates.contains(k) {
                Text("Date unavailable offline").font(.subheadline)
            } else {
                if let oldest = book.windows.values.compactMap({ $0.days[k]?.saved }).min() {
                    Text("Saved " + label(oldest, "MMM d, h:mm a")).font(.caption)
                }
                if rows.isEmpty { Text("No saved events").font(.subheadline) }
                ForEach(rows.indices, id: \.self) { i in
                    let row = rows[i]
                    HStack {
                        Capsule().fill(row.shift ? Color.teal : navy).frame(width: 4)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(row.title).font(.body.bold())
                            Text(row.time + (row.source == row.title ? "" : " · " + row.source)).font(.subheadline)
                        }
                        Spacer()
                    }.padding(12).background(.white, in: RoundedRectangle(cornerRadius: 14))
                }
            }
        }.padding(.vertical, 4)
    }
}
