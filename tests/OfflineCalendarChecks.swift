import Foundation

// Compile alongside OfflineCalendar.swift, without UIKit or a simulator.
@main struct OfflineCalendarChecks {
    static func main() throws {
        let now = Date()
        let row = OfflineCalendar.Row(title: "Shift", source: "Home", time: "9a–3p", start: 0, shift: true)
        let first = "2027-01-01", second = "2027-01-02"
        var book = OfflineCalendar(grant: "active", scope: "user/household", household: false, zone: "UTC")
        func save(_ seq: Int, _ signature: String, _ days: [String: [OfflineCalendar.Row]], at: Date = now) {
            book.merge(grant: "active", stream: "connected", signature: signature, request: seq, days: days, now: at)
        }
        book.merge(grant: "other", stream: "connected", signature: "one", request: 1, days: [first:[row]], now: now)
        book.merge(grant: "active", stream: "household", signature: "one", request: 1, days: [first:[row]], now: now)
        precondition(book.dates.isEmpty)
        save(1, "one", [first:[row],second:[row]])
        save(3, "one", [first:[]])
        save(2, "one", [first:[row]])
        precondition(book.rows(first).isEmpty && book.dates.count == 2)
        save(4, "new", [first:[row]])
        save(2, "one", [second:[row]])
        precondition(!book.dates.contains(second))
        let coldData = try JSONEncoder().encode(book)
        var cold = try JSONDecoder().decode(OfflineCalendar.self, from: coldData)
        precondition(cold.rows(first).count == 1 && cold.scope == book.scope)
        cold.prune(at: now.addingTimeInterval(4 * 3600 + 1))
        precondition(cold.dates.isEmpty)
        book.prune(at: now.addingTimeInterval(-1))
        precondition(book.dates.isEmpty)
        var owner = OfflineCalendar(grant: "a", scope: "family", household: true, zone: "UTC")
        owner.merge(grant: "a", stream: "household", signature: "x", request: 1, days: [first:[row]], now: now)
        owner.merge(grant: "a", stream: "household", signature: "x", request: 2, days: [second:[]], now: now.addingTimeInterval(100))
        owner.prune(at: now.addingTimeInterval(86401))
        precondition(owner.dates == [second])
        print("Offline calendar model checks passed")
    }
}
