import Foundation
import WebKit
import EventKit

/// WKWebView has no synchronous JS bridge, so the iOS shell installs a small
/// shim at document start. The shim exposes the same `window.SmartScheduleNative`
/// surface as Android, backed by a cache that is refreshed through
/// `WKScriptMessageHandlerWithReply`.
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {

    weak var owner: WebViewController?

    static let shim = """
    (function () {
      if (window.SmartScheduleNative) { return; }
      var cache = { events: [], calendars: [], permission: false };

      function post(action, payload) {
        try {
          window.webkit.messageHandlers.SmartScheduleNative.postMessage(
            Object.assign({ action: action }, payload || {})
          );
        } catch (e) { /* ignore */ }
      }

      window.SmartScheduleNative = {
        platform: function () { return "ios"; },
        hasCalendarPermission: function () { return !!cache.permission; },
        deviceCalendars: function () { return JSON.stringify(cache.calendars || []); },
        readCalendar: function (startMs, endMs) {
          post("refreshCalendar", { start: startMs, end: endMs });
          return JSON.stringify(cache.events || []);
        },
        writeCalendar: function (title, description, location, startMs, endMs, allDay, reminder) {
          post("writeCalendar", {
            title: title, description: description, location: location,
            start: startMs, end: endMs, allDay: !!allDay, reminder: reminder
          });
          return 1;
        },
        scheduleReminder: function (atMs, title, body, id) {
          post("scheduleReminder", { at: atMs, title: title, body: body, id: id });
          return true;
        },
        cancelReminder: function (id) { post("cancelReminder", { id: id }); }
      };

      window.__smartScheduleCache = function (data) {
        if (data && data.events) { cache.events = data.events; }
        if (data && data.calendars) { cache.calendars = data.calendars; }
        if (data && typeof data.permission === "boolean") { cache.permission = data.permission; }
        if (window.__onDeviceCalendarRefresh) { window.__onDeviceCalendarRefresh(); }
      };
    })();
    """

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let payload = message.body as? [String: Any],
              let action = payload["action"] as? String,
              let owner = owner else {
            replyHandler(nil, "bad payload")
            return
        }

        switch action {
        case "refreshCalendar":
            owner.requestCalendarAccess { granted in
                guard granted else {
                    replyHandler(["permission": false, "events": [], "calendars": []], nil)
                    return
                }
                let start = Date(timeIntervalSince1970: (payload["start"] as? Double ?? 0) / 1000)
                let end = Date(timeIntervalSince1970: (payload["end"] as? Double ?? 0) / 1000)
                let events = owner.readEvents(from: start, to: end)
                let calendars = owner.deviceCalendars()
                replyHandler(["permission": true, "events": events, "calendars": calendars], nil)
            }

        case "writeCalendar":
            owner.requestCalendarAccess { granted in
                guard granted else {
                    replyHandler(["ok": false, "error": "permission_denied"], nil)
                    return
                }
                let start = Date(timeIntervalSince1970: (payload["start"] as? Double ?? 0) / 1000)
                let end = Date(timeIntervalSince1970: (payload["end"] as? Double ?? 0) / 1000)
                let result = owner.writeEvent(
                    title: payload["title"] as? String ?? "",
                    notes: payload["description"] as? String ?? "",
                    location: payload["location"] as? String ?? "",
                    start: start,
                    end: end,
                    allDay: payload["allDay"] as? Bool ?? false,
                    reminderMinutes: payload["reminder"] as? Int ?? 10
                )
                replyHandler(["ok": result > 0], nil)
            }

        case "scheduleReminder":
            let at = Date(timeIntervalSince1970: (payload["at"] as? Double ?? 0) / 1000)
            owner.scheduleNotification(
                at: at,
                title: payload["title"] as? String ?? "日程提醒",
                body: payload["body"] as? String ?? "",
                id: payload["id"] as? Int ?? 0
            )
            replyHandler(["ok": true], nil)

        case "cancelReminder":
            owner.cancelNotification(id: payload["id"] as? Int ?? 0)
            replyHandler(["ok": true], nil)

        default:
            replyHandler(nil, "unknown action")
        }
    }
}
