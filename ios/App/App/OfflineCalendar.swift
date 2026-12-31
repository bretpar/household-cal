import Foundation

// A bounded display projection, with no record IDs, contacts, notes, edit
// metadata or credentials. Only the native recovery controller can read it.
struct OfflineCalendar: Codable {
    struct Row: Codable {
        let title: String
        let source: String
        let time: String
        let start: Double
        let shift: Bool
    }
    struct Day: Codable {
        let saved: Date
        let request: Int
        let rows: [Row]
    }
    struct Window: Codable {
        let signature: String
        var days: [String: Day]
    }
    let grant: String
    let scope: String
    let household: Bool
    let zone: String
    var windows: [String: Window] = [:]

    var lifetime: TimeInterval { household ? 24 * 3600 : 4 * 3600 }
    var dates: Set<String> { Set(windows.values.flatMap { $0.days.keys }) }
    var refreshed: Date? { windows.values.flatMap { $0.days.values.map(\.saved) }.max() }
    var expiry: Date? { windows.values.flatMap { $0.days.values.map(\.saved) }.min()?.addingTimeInterval(lifetime) }

    func rows(_ key: String) -> [Row] {
        windows.values.flatMap { $0.days[key]?.rows ?? [] }.sorted { $0.start < $1.start }
    }

    mutating func prune(at now: Date) {
        for (key, window) in windows {
            let live = window.days.filter { $0.value.saved <= now && now.timeIntervalSince($0.value.saved) < lifetime }
            windows[key] = live.isEmpty ? nil : Window(signature: window.signature, days: live)
        }
    }

    mutating func merge(grant: String, stream: String, signature: String, request: Int,
                        days: [String: [Row]], now: Date) {
        guard grant == self.grant, request > 0, !signature.isEmpty,
              household ? stream == "household" : ["private", "connected"].contains(stream),
              !days.isEmpty, days.count <= 125 else { return }
        prune(at: now)
        var window = windows[stream] ?? Window(signature: signature, days: [:])
        if signature != window.signature {
            guard window.days.values.allSatisfy({ $0.request < request }) else { return }
            window = Window(signature: signature, days: [:])
        }
        for (key, rows) in days where request > (window.days[key]?.request ?? 0) {
            window.days[key] = Day(saved: now, request: request, rows: rows)
        }
        // Limit retained navigation history independently of the number of fetches.
        if window.days.count > 240 {
            window.days = Dictionary(uniqueKeysWithValues: window.days.sorted {
                $0.value.request > $1.value.request
            }.prefix(240).map { ($0.key, $0.value) })
        }
        windows[stream] = window
    }
}
