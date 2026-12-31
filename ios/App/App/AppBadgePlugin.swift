import SwiftUI
import UIKit
import UserNotifications
import Capacitor
import WebKit
import Network

/// In-tree, badge-only plugin. No APNs, remote registration, banners or sounds:
/// it only asks for `.badge` authorization and sets the absolute app icon count.
@objc(AppBadgePlugin)
public class AppBadgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppBadgePlugin"
    public let jsName = "AppBadge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCount", returnType: CAPPluginReturnPromise),
    ]

    @objc func checkPermission(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let state: String
            if settings.authorizationStatus == .notDetermined { state = "prompt" }
            else if settings.badgeSetting == .enabled { state = "granted" }
            else { state = "denied" }
            call.resolve(["badge": state])
        }
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        // Older hosted builds used to request automatically during startup.
        guard call.getBool("userInitiated") == true else { checkPermission(call); return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.badge]) { granted, _ in
            call.resolve(["badge": granted ? "granted" : "denied"])
        }
    }

    @objc func setCount(_ call: CAPPluginCall) {
        let count = max(0, call.getInt("count") ?? 0)
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(count) { error in
                if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
            }
        } else {
            DispatchQueue.main.async {
                UIApplication.shared.applicationIconBadgeNumber = count
                call.resolve()
            }
        }
    }
}

/// Storyboard bridge controller that registers in-tree plugins alongside the
/// npm-linked ones (Filesystem, Share, etc. are still auto-registered).
class AppBridgeViewController: CAPBridgeViewController, WKScriptMessageHandler {
    private let startupTimeout: TimeInterval = 15
    private let recoveryHandler = "ofcStartupRecovery"
    private let recoveryScriptPrefix = "/* OFC native startup recovery */"
    private let startupCream = UIColor(red: 0xFA / 255.0, green: 0xF8 / 255.0, blue: 0xF4 / 255.0, alpha: 1)
    private let startupNavy = UIColor(red: 0x17 / 255.0, green: 0x4E / 255.0, blue: 0x78 / 255.0, alpha: 1)
    private var startupAttempt = ""
    private var awaitingStartup = false
    private var startupWatchdog: DispatchWorkItem?
    private var recoveryView: UIView?
    private var recoveryMessage: UILabel?
    private var retryButton: UIButton?
    private var retryURL: URL?
    private let startupGrace: TimeInterval = 3
    private var startupGraceCheck: DispatchWorkItem?
    // Attempt rotated away by a document reload whose page may still report it.
    private var handoffAttempt: String?
    // One automatic reload per foreground activation; manual Retry is unbounded.
    private var autoRetryAvailable = true
    private var networkSatisfied = true
    private let pathMonitor = NWPathMonitor()
    private let calendarCache = CalendarCachePlugin()
    private var offlineHost: UIHostingController<OfflineCalendarView>?
    private var offlineTimer: Timer?
    private var offlineRetry: Timer?
    // A Wi-Fi path does not guarantee that the hosted document is reachable.
    private var transportFailure = false
    private var disconnected: Bool { !networkSatisfied || transportFailure }
    private var offlineAttempt = 0
    private var navigationProxy: StartupNavigationProxy?

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppBadgePlugin())
        bridge?.notificationRouter.pushNotificationHandler = NativePush.shared
        NativePush.shared.install(webView)
        bridge?.registerPluginInstance(AppleSignInPlugin())
        bridge?.registerPluginInstance(calendarCache)
        calendarCache.offlineChanged = { [weak self] in self?.hideOffline() }
        NotificationCenter.default.addObserver(self, selector: #selector(hideOffline), name: UIApplication.willResignActiveNotification, object: nil)
        // Install before the first navigation: neither this timer nor recovery
        // controls depend on HTML, the entry script, React, or network access.
        webView?.configuration.userContentController.add(self, name: recoveryHandler)
        retryURL = bridge?.config.appStartServerURL
        // Observe WebKit failures without replacing Capacitor's delegate:
        // every callback is forwarded to it first, unchanged.
        if let webView = webView, let original = webView.navigationDelegate {
            let proxy = StartupNavigationProxy(original: original, owner: self)
            navigationProxy = proxy
            webView.navigationDelegate = proxy
        }
        armStartupWatchdog()
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        pathMonitor.pathUpdateHandler = { [weak self] path in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let restored = !self.networkSatisfied && path.status == .satisfied
                self.networkSatisfied = path.status == .satisfied
                if restored { self.autoRetryAvailable = true }
                if self.networkSatisfied { self.attemptAutomaticRetry() }
                else if self.canCoverCalendar && UIApplication.shared.applicationState == .active {
                    self.showStartupRecovery()
                }
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "ofc.startup.path"))
    }

    private func armStartupWatchdog() {
        startupWatchdog?.cancel()
        startupGraceCheck?.cancel()
        startupGraceCheck = nil
        startupAttempt = UUID().uuidString
        awaitingStartup = true
        armWatchdogTimer()
        let attempt = startupAttempt
        if let content = webView?.configuration.userContentController {
            // Preserve Capacitor and all unrelated scripts; replace only ours
            // so retries remain bounded and obsolete documents cannot win.
            let retained = content.userScripts.filter { !$0.source.hasPrefix(recoveryScriptPrefix) }
            content.removeAllUserScripts()
            retained.forEach { content.addUserScript($0) }
            let script = """
            \(recoveryScriptPrefix)
            window.__ofcNativeStartupAttempt = '\(attempt)';
            (() => {
              const post = status => window.webkit.messageHandlers.\(recoveryHandler).postMessage({attempt: window.__ofcNativeStartupAttempt || '\(attempt)', status});
              const failed = () => post('failed');
              post('started');
              window.addEventListener('error', event => {
                if (event.target instanceof HTMLScriptElement && event.target.type === 'module') failed();
              }, true);
              window.addEventListener('offline', failed);
            })();
            """
            content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    private func armWatchdogTimer() {
        startupWatchdog?.cancel()
        let attempt = startupAttempt
        let watchdog = DispatchWorkItem { [weak self] in
            guard let self = self, self.awaitingStartup, self.startupAttempt == attempt else { return }
            // Suspended launches are re-timed on activation instead of failing.
            guard UIApplication.shared.applicationState == .active else { return }
            self.showStartupRecovery()
        }
        startupWatchdog = watchdog
        DispatchQueue.main.asyncAfter(deadline: .now() + startupTimeout, execute: watchdog)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == recoveryHandler, message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, isAppURL(url),
              let body = message.body as? [String: String],
              let attempt = body["attempt"] else { return }
        let current = attempt == startupAttempt
        if body["status"] == "started" {
            // A new document for an attempt that already finished: WebView
            // content-process restart or reload. Rotate the attempt and watchdog.
            guard current, !awaitingStartup else { return }
            handoffAttempt = attempt
            armStartupWatchdog()
            webView?.evaluateJavaScript("window.__ofcNativeStartupAttempt = '\(startupAttempt)';", completionHandler: nil)
            return
        }
        guard current || attempt == handoffAttempt, awaitingStartup else { return }
        if body["status"] == "failed" {
            // Grace period for transient offline / module-loading interruptions;
            // a ready signal inside the window cancels it.
            guard current, recoveryView == nil, startupGraceCheck == nil else { return }
            let check = DispatchWorkItem { [weak self] in
                guard let self = self else { return }
                self.startupGraceCheck = nil
                guard self.awaitingStartup, self.startupAttempt == attempt,
                      UIApplication.shared.applicationState == .active else { return }
                self.showStartupRecovery()
            }
            startupGraceCheck = check
            DispatchQueue.main.asyncAfter(deadline: .now() + startupGrace, execute: check)
        } else if body["status"] == "ready" {
            // Sent only after the existing painted-splash handoff succeeds;
            // accepted while recovery is visible for the same attempt.
            guard networkSatisfied else { showStartupRecovery(); return }
            transportFailure = false
            hideOffline()
            awaitingStartup = false
            handoffAttempt = nil
            autoRetryAvailable = true
            startupWatchdog?.cancel()
            startupWatchdog = nil
            startupGraceCheck?.cancel()
            startupGraceCheck = nil
            guard let recovery = recoveryView else { return }
            recoveryView = nil
            recoveryMessage = nil
            retryButton = nil
            UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.18, animations: {
                recovery.alpha = 0
            }, completion: { _ in
                recovery.removeFromSuperview()
                UIAccessibility.post(notification: .screenChanged, argument: self.webView)
            })
        }
    }

    private func isAppURL(_ url: URL) -> Bool {
        url.scheme == "https" && ["ourfamilycalendar.com", "www.ourfamilycalendar.com", "our-fam-cal.lovable.app"].contains(url.host ?? "")
    }

    private var canCoverCalendar: Bool {
        if awaitingStartup { return true }
        guard let url = webView?.url, isAppURL(url) else { return false }
        return ["/today", "/calendar", "/caregiver/today", "/caregiver/calendar"].contains(url.path)
    }

    private func showStartupRecovery() {
        // Keep awaitingStartup so a late ready from this attempt dismisses recovery.
        startupWatchdog?.cancel()
        startupWatchdog = nil
        startupGraceCheck?.cancel()
        startupGraceCheck = nil
        defer { attemptAutomaticRetry() }
        if let url = webView?.url, isAppURL(url) { retryURL = url }
        if awaitingStartup { webView?.stopLoading() }
        if recoveryView == nil {
            let recovery = UIView(frame: view.bounds)
            recovery.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            recovery.backgroundColor = startupCream
            recovery.accessibilityViewIsModal = true
            let logo = UIImageView(image: UIImage(named: "LaunchLogo"))
            logo.contentMode = .scaleAspectFit
            logo.translatesAutoresizingMaskIntoConstraints = false
            logo.isAccessibilityElement = true
            logo.accessibilityLabel = "Our Family Calendar"
            let heading = UILabel()
            heading.text = "Our Family Calendar"
            let headingDescriptor = UIFont.preferredFont(forTextStyle: .title2).fontDescriptor
            heading.font = UIFont(descriptor: headingDescriptor.withDesign(.serif) ?? headingDescriptor, size: 0)
            heading.textColor = startupNavy
            heading.textAlignment = .center
            heading.numberOfLines = 0
            heading.adjustsFontForContentSizeCategory = true
            heading.accessibilityTraits = .header
            let message = UILabel()
            message.text = "Can't reach the calendar right now. Check your connection, then try again."
            message.font = UIFont.preferredFont(forTextStyle: .body)
            message.textColor = startupNavy
            message.textAlignment = .center
            message.numberOfLines = 0
            message.adjustsFontForContentSizeCategory = true
            let retry = UIButton(type: .system)
            var configuration = UIButton.Configuration.filled()
            configuration.title = "Retry"
            configuration.baseBackgroundColor = startupNavy
            configuration.baseForegroundColor = startupCream
            configuration.cornerStyle = .capsule
            configuration.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 24, bottom: 14, trailing: 24)
            retry.configuration = configuration
            retry.addTarget(self, action: #selector(retryStartup), for: .touchUpInside)
            let copy = UIStackView(arrangedSubviews: [heading, message, retry])
            copy.axis = .vertical
            copy.spacing = 16
            copy.translatesAutoresizingMaskIntoConstraints = false
            recovery.addSubview(logo)
            recovery.addSubview(copy)
            view.addSubview(recovery)
            let centered = logo.centerYAnchor.constraint(equalTo: recovery.centerYAnchor)
            centered.priority = .defaultHigh
            NSLayoutConstraint.activate([
                logo.widthAnchor.constraint(equalToConstant: 144),
                logo.heightAnchor.constraint(equalToConstant: 144),
                logo.centerXAnchor.constraint(equalTo: recovery.centerXAnchor), centered,
                logo.topAnchor.constraint(greaterThanOrEqualTo: recovery.safeAreaLayoutGuide.topAnchor, constant: 16),
                copy.topAnchor.constraint(equalTo: logo.bottomAnchor, constant: 20),
                copy.centerXAnchor.constraint(equalTo: recovery.centerXAnchor),
                copy.widthAnchor.constraint(lessThanOrEqualToConstant: 340),
                copy.leadingAnchor.constraint(greaterThanOrEqualTo: recovery.safeAreaLayoutGuide.leadingAnchor, constant: 24),
                copy.trailingAnchor.constraint(lessThanOrEqualTo: recovery.safeAreaLayoutGuide.trailingAnchor, constant: -24),
                copy.bottomAnchor.constraint(lessThanOrEqualTo: recovery.safeAreaLayoutGuide.bottomAnchor, constant: -24),
                retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
            ])
            recoveryView = recovery
            recoveryMessage = message
            retryButton = retry
        }
        recoveryMessage?.text = "Can't reach the calendar right now. Check your connection, then try again."
        retryButton?.isEnabled = true
        if let recovery = recoveryView { view.bringSubviewToFront(recovery) }
        if disconnected && offlineHost == nil { showOffline() }
        if transportFailure { scheduleOfflineRetry() }
        // Call the installed native plugin directly, even if no JavaScript ran.
        if let plugin = bridge?.plugin(withName: "SplashScreen"), plugin.responds(to: NSSelectorFromString("hide:")) {
            let call = CAPPluginCall(callbackId: "ofc-startup-recovery", methodName: "hide", options: ["fadeOutDuration": 180], success: { _, _ in }, error: { _ in })
            _ = plugin.perform(NSSelectorFromString("hide:"), with: call)
        }
        view.isUserInteractionEnabled = true
        UIAccessibility.post(notification: .screenChanged, argument: recoveryMessage)
    }

    private func scheduleOfflineRetry() {
        offlineRetry?.invalidate()
        guard networkSatisfied, awaitingStartup, recoveryView != nil else { return }
        offlineRetry = Timer.scheduledTimer(withTimeInterval: 45, repeats: false) { [weak self] _ in
            guard let self = self, self.transportFailure, self.networkSatisfied,
                  self.offlineHost != nil, UIApplication.shared.applicationState == .active else { return }
            self.retryStartup()
        }
    }

    @objc private func hideOffline() {
        offlineRetry?.invalidate()
        offlineRetry = nil
        offlineAttempt += 1
        offlineTimer?.invalidate()
        offlineTimer = nil
        offlineHost?.willMove(toParent: nil)
        offlineHost?.view.removeFromSuperview()
        offlineHost?.removeFromParent()
        offlineHost = nil
    }

    private func showOffline() {
        hideOffline()
        let attempt = offlineAttempt
        calendarCache.loadOffline { [weak self] book in
            guard let self = self, self.offlineAttempt == attempt, self.canCoverCalendar,
                  self.disconnected, let recovery = self.recoveryView,
                  UIApplication.shared.applicationState == .active,
                  let book = book, let expiry = book.expiry, expiry > Date() else { return }
            let host = UIHostingController(rootView: OfflineCalendarView(book: book) { [weak self] in
                self?.retryStartup()
            })
            self.offlineHost = host
            self.addChild(host)
            host.view.frame = recovery.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            recovery.addSubview(host.view)
            host.didMove(toParent: self)
            host.view.accessibilityViewIsModal = true
            UIAccessibility.post(notification: .screenChanged, argument: host.view)
            if self.transportFailure { self.scheduleOfflineRetry() }
            self.offlineTimer = Timer.scheduledTimer(withTimeInterval: expiry.timeIntervalSinceNow + 0.1, repeats: false) { [weak self] _ in
                self?.showOffline()
            }
        }
    }

    @objc private func appDidBecomeActive() {
        autoRetryAvailable = true
        if disconnected && canCoverCalendar { showStartupRecovery() }
        else if awaitingStartup && recoveryView == nil { armWatchdogTimer() }
        else { attemptAutomaticRetry() }
    }

    private func attemptAutomaticRetry() {
        guard autoRetryAvailable, recoveryView != nil, retryButton?.isEnabled == true,
              networkSatisfied, UIApplication.shared.applicationState == .active else { return }
        if !awaitingStartup {
            // A warm outage covers the live document without discarding drafts.
            hideOffline()
            recoveryView?.removeFromSuperview()
            recoveryView = nil
            recoveryMessage = nil
            retryButton = nil
            webView?.evaluateJavaScript("window.dispatchEvent(new Event('ofc-calendar-reconnected'))", completionHandler: nil)
            return
        }
        autoRetryAvailable = false
        retryStartup()
    }

    /// WebKit content process died; Capacitor reloads the page itself.
    fileprivate func contentProcessTerminated() {
        if !awaitingStartup { handoffAttempt = startupAttempt }
        armStartupWatchdog()
    }

    /// Main-frame document load failed (not a cancellation from our own reloads).
    fileprivate func mainFrameNavigationFailed(_ error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return } // frame load interrupted by policy
        transportFailure = nsError.domain == NSURLErrorDomain && [
            NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut,
            NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed
        ].contains(nsError.code)
        if !transportFailure { hideOffline() }
        if !awaitingStartup {
            handoffAttempt = nil
            armStartupWatchdog()
        }
        guard UIApplication.shared.applicationState == .active else { return }
        showStartupRecovery()
    }

    @objc private func retryStartup() {
        if !awaitingStartup {
            if networkSatisfied { attemptAutomaticRetry() } else { showOffline() }
            return
        }
        guard let url = retryURL, isAppURL(url), let webView = webView else { return }
        guard networkSatisfied, retryButton?.isEnabled == true else { return }
        offlineRetry?.invalidate()
        retryButton?.isEnabled = false
        recoveryMessage?.text = "Trying again…"
        // The replaced document's readiness must never dismiss recovery.
        handoffAttempt = nil
        // Keep recovery visible while retrying; a fresh painted handoff alone
        // removes it. Do not clear sessions, destinations, or private caches.
        armStartupWatchdog()
        webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: startupTimeout))
    }
}

/// Forwards every navigation callback to Capacitor's handler and reports
/// main-frame failures and content-process termination to startup recovery.
private final class StartupNavigationProxy: NSObject, WKNavigationDelegate {
    private weak var original: WKNavigationDelegate?
    private weak var owner: AppBridgeViewController?

    init(original: WKNavigationDelegate, owner: AppBridgeViewController) {
        self.original = original
        self.owner = owner
    }

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (original?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        original?.responds(to: aSelector) == true ? original : super.forwardingTarget(for: aSelector)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        original?.webView?(webView, didFail: navigation, withError: error)
        owner?.mainFrameNavigationFailed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        original?.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        owner?.mainFrameNavigationFailed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        owner?.contentProcessTerminated()
        original?.webViewWebContentProcessDidTerminate?(webView)
    }
}
