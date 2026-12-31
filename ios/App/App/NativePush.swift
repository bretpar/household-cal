import Capacitor
import UIKit
import UserNotifications
import WebKit

/// Main queue only. Persist consent and an opaque, per-opt-in device binding,
/// never the APNs token. The binding is a routing fence, not authentication.
final class NativePush: NSObject, NotificationHandlerProtocol, WKScriptMessageHandlerWithReply {
    static let shared = NativePush()
    private weak var webView: WKWebView?
    // Like CalendarCache, keep device-local state out of iCloud restores.
    private static var file: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("OFC/Push/binding.json")
    }
    private lazy var binding: [String: String]? = {
        guard let data = try? Data(contentsOf: Self.file) else { return nil }
        return try? JSONDecoder().decode([String: String].self, from: data)
    }()

    private var environment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    private func bind(_ scope: String) throws {
        var directory = Self.file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let record = ["scope": scope, "id": UUID().uuidString.lowercased(), "environment": environment]
        try JSONEncoder().encode(record).write(to: Self.file, options: [.atomic, .completeFileProtection])
        binding = record
    }

    private var token: String?
    private var activeScope: String?
    private var generation = 0
    private var pending: (id: String, notice: String?, expires: Date)?
    private var wantsBadges = false
    private var lastTap: String?

    func install(_ view: WKWebView?) {
        webView = view
        view?.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ofcPush")
    }

    private func signal() {
        // No payload or token in events, URLs, logs or injected scripts.
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('ofc-push-changed'))", completionHandler: nil)
    }

    func registered(_ data: Data?) {
        guard binding != nil else { return }
        token = data?.map { String(format: "%02x", $0) }.joined()
        signal()
    }

    private func clear() {
        generation += 1
        pending = nil
        token = nil
        let wasBound = binding != nil
        try? FileManager.default.removeItem(at: Self.file)
        if wasBound {
            binding = nil
            UIApplication.shared.unregisterForRemoteNotifications()
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, message.webView === webView,
              origin.protocol == "https", [0, 443].contains(origin.port),
              ["ourfamilycalendar.com", "www.ourfamilycalendar.com"].contains(origin.host),
              let body = message.body as? [String: String], let op = body["op"] else {
            reply(nil, "Unavailable")
            return
        }
        if op == "clear" {
            guard body["scope"] == "" || body["scope"] == activeScope else {
                reply(nil, "Inactive scope")
                return
            }
            let retired = binding?["id"]
            if body["scope"] == "" { activeScope = nil }
            clear()
            reply(retired.map { ["revokedId": $0] } ?? [:], nil)
            return
        }
        guard let scope = body["scope"], !scope.isEmpty, scope.count <= 128,
              ["sync", "enable", "status", "registration", "take"].contains(op) else {
            reply(nil, "Invalid request")
            return
        }
        // Resume can race the permission dialog. Only invalidate the pending
        // answer on a scope change, explicit opt-out or a newer request.
        if op == "sync" {
            wantsBadges = body["badges"] == "1"
            if activeScope != scope { generation += 1 }
            activeScope = scope
            if let previous = binding, previous["scope"] != scope || previous["environment"] != environment { clear() }
        }
        guard scope == activeScope else { reply(nil, "Inactive scope"); return }
        if op == "enable" { generation += 1 }
        if op == "take" {
            defer { pending = nil }
            if let tap = pending, tap.expires > Date(), binding?["scope"] == scope,
               binding?["id"] == tap.id {
                if let notice = tap.notice {
                    reply(["intent": "schedule", "notice": notice], nil)
                } else { reply(["intent": "timesheets"], nil) }
            } else { reply([:], nil) }
            return
        }
        let attempt = generation
        let center = UNUserNotificationCenter.current()
        func check() {
            center.getNotificationSettings { settings in
                DispatchQueue.main.async {
                    guard attempt == self.generation else { reply(nil, "Superseded"); return }
                    let allowed = settings.authorizationStatus == .authorized && settings.alertSetting == .enabled
                    // Never request alert permission for a badge subscription.
                    let badges = self.wantsBadges && settings.authorizationStatus == .authorized && settings.badgeSetting == .enabled
                    if ((op == "enable" && allowed) || (op == "sync" && badges)), self.binding == nil {
                        do { try self.bind(scope) }
                        catch { reply(nil, "Unavailable"); return }
                    }
                    let enabled = self.binding?["scope"] == scope
                    var retired: String?
                    if enabled && !allowed && !badges && (op == "sync" || op == "enable") {
                        retired = self.binding?["id"]
                        self.clear()
                    }
                    if (allowed || badges) && enabled && (op == "sync" || op == "enable") {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                    var result: [String: Any] = ["enabled": enabled && allowed,
                        "scheduleRouting": true, "badgeEnabled": enabled && badges,
                        "permission": allowed ? "granted" : settings.authorizationStatus == .notDetermined ? "prompt" : "denied"]
                    if let retired = retired { result["revokedId"] = retired }
                    if op == "registration", (allowed || badges), enabled, let token = self.token, let id = self.binding?["id"] {
                        result["token"] = token
                        result["bindingId"] = id
                        result["environment"] = self.environment
                    }
                    reply(result, nil)
                }
            }
        }
        if op == "enable" {
            center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in check() }
        } else { check() }
    }

    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        if notification.request.content.badge != nil {
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript("window.dispatchEvent(new Event('ofc-badge-changed'))", completionHandler: nil)
            }
        }
        return []
    }

    func didReceive(response: UNNotificationResponse) {
        let request = response.notification.request
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              request.trigger is UNPushNotificationTrigger,
              let info = request.content.userInfo["ofc"] as? [String: String],
              let id = info["bindingId"] else { return }
        let notice: String?
        switch info["intent"] {
        case "timesheets": notice = nil
        case "schedule":
            guard let value = info["notice"], UUID(uuidString: value)?.uuidString.lowercased() == value else { return }
            notice = value
        default: return
        }
        DispatchQueue.main.async {
            guard id == self.binding?["id"], self.lastTap != request.identifier else { return }
            self.lastTap = request.identifier
            self.pending = (id, notice, Date().addingTimeInterval(300))
            self.signal()
        }
    }
}
