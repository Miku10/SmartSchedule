import UIKit
import WebKit
import EventKit

/// WKWebView host. Mirrors the Android shell: native reminders and the phone's
/// own calendar, both of which a plain browser cannot reach.
final class WebViewController: UIViewController {

    private var webView: WKWebView!
    private let bridge = NativeBridge()
    private let errorView = UIView()
    private let eventStore = EKEventStore()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.957, green: 0.965, blue: 0.984, alpha: 1)

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let controller = WKUserContentController()
        controller.add(bridge, name: "SmartScheduleNative")
        let shim = WKUserScript(source: NativeBridge.shim, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        controller.addUserScript(shim)
        config.userContentController = controller

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = true
        view.addSubview(webView)

        buildErrorView()
        bridge.owner = self
        load()
    }

    func load() {
        let request = URLRequest(url: AppConfig.serverURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 20)
        webView.load(request)
    }

    private func buildErrorView() {
        errorView.frame = view.bounds
        errorView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        errorView.backgroundColor = UIColor(red: 0.957, green: 0.965, blue: 0.984, alpha: 1)
        errorView.isHidden = true

        let stack = UIStackView()
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false

        let title = UILabel()
        title.text = "无法连接服务器"
        title.font = .systemFont(ofSize: 18, weight: .semibold)
        title.textColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 1)

        let hint = UILabel()
        hint.text = "请确认手机与服务器在同一网络，\n或在设置中修改服务器地址。"
        hint.numberOfLines = 0
        hint.textAlignment = .center
        hint.font = .systemFont(ofSize: 13)
        hint.textColor = UIColor(red: 0.302, green: 0.353, blue: 0.439, alpha: 1)

        let retry = UIButton(type: .system)
        retry.setTitle("重试", for: .normal)
        retry.addTarget(self, action: #selector(retryTapped), for: .touchUpInside)

        let settings = UIButton(type: .system)
        settings.setTitle("服务器设置", for: .normal)
        settings.addTarget(self, action: #selector(settingsTapped), for: .touchUpInside)

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(hint)
        stack.addArrangedSubview(retry)
        stack.addArrangedSubview(settings)
        errorView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: errorView.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: errorView.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: errorView.leadingAnchor, constant: 40),
            stack.trailingAnchor.constraint(equalTo: errorView.trailingAnchor, constant: -40),
        ])
        view.addSubview(errorView)
    }

    @objc private func retryTapped() {
        errorView.isHidden = true
        load()
    }

    @objc private func settingsTapped() {
        let controller = SettingsViewController()
        navigationController?.pushViewController(controller, animated: true)
    }

    func showError() {
        errorView.isHidden = false
    }

    // MARK: - Calendar access (EventKit)

    func requestCalendarAccess(_ completion: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            eventStore.requestFullAccessToEvents { granted, _ in
                DispatchQueue.main.async { completion(granted) }
            }
        } else {
            eventStore.requestAccess(to: .event) { granted, _ in
                DispatchQueue.main.async { completion(granted) }
            }
        }
    }

    func hasCalendarAccess() -> Bool {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(iOS 17.0, *) {
            return status == .fullAccess
        }
        return status == .authorized
    }

    func readEvents(from start: Date, to end: Date) -> [[String: Any]] {
        guard hasCalendarAccess() else { return [] }
        let predicate = eventStore.predicateForEvents(withStart: start, end: end, calendars: nil)
        return eventStore.events(matching: predicate).map { event in
            [
                "eventId": event.eventIdentifier ?? UUID().uuidString,
                "title": event.title ?? "",
                "description": event.notes ?? "",
                "location": event.location ?? "",
                "startMillis": Int(event.startDate.timeIntervalSince1970 * 1000),
                "endMillis": Int(event.endDate.timeIntervalSince1970 * 1000),
                "allDay": event.isAllDay,
                "calendarId": event.calendar.calendarIdentifier,
                "calendarName": event.calendar.title,
                "color": 0,
                "rrule": "",
                "timezone": TimeZone.current.identifier,
            ]
        }
    }

    func writeEvent(title: String, notes: String, location: String,
                    start: Date, end: Date, allDay: Bool, reminderMinutes: Int) -> Int {
        guard hasCalendarAccess() else { return -2 }
        guard let calendar = eventStore.defaultCalendarForNewEvents else { return -1 }
        let event = EKEvent(eventStore: eventStore)
        event.calendar = calendar
        event.title = title
        event.notes = notes
        event.location = location
        event.startDate = start
        event.endDate = end
        event.isAllDay = allDay
        if reminderMinutes >= 0 {
            event.addAlarm(EKAlarm(relativeOffset: TimeInterval(-reminderMinutes * 60)))
        }
        do {
            try eventStore.save(event, span: .thisEvent)
            return 1
        } catch {
            return -1
        }
    }

    func deviceCalendars() -> [[String: Any]] {
        guard hasCalendarAccess() else { return [] }
        return eventStore.calendars(for: .event).map { cal in
            [
                "id": cal.calendarIdentifier,
                "name": cal.title,
                "writable": cal.allowsContentModifications,
                "account": cal.source.title,
                "primary": cal == eventStore.defaultCalendarForNewEvents,
            ]
        }
    }

    // MARK: - Local notifications

    func scheduleNotification(at date: Date, title: String, body: String, id: Int) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let interval = date.timeIntervalSinceNow
        guard interval > 0 else { return }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        let request = UNNotificationRequest(identifier: "reminder-\(id)", content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    func cancelNotification(id: Int) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["reminder-\(id)"])
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["reminder-\(id)"])
    }
}

extension WebViewController: WKNavigationDelegate {

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        errorView.isHidden = true
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showError()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.host == AppConfig.serverURL.host || navigationAction.targetFrame == nil {
            decisionHandler(.allow)
            return
        }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
        decisionHandler(.cancel)
    }
}

extension WebViewController: WKUIDelegate {

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "知道了", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }
}
