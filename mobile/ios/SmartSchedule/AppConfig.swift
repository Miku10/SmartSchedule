import Foundation

/// Server address storage shared by the WebView shell and settings screen.
enum AppConfig {

    static let defaultServer = "http://192.168.66.130/"
    private static let key = "server_url"

    static var serverURL: URL {
        let raw = UserDefaults.standard.string(forKey: key) ?? defaultServer
        let normalised = normalize(raw)
        return URL(string: normalised) ?? URL(string: defaultServer)!
    }

    static var serverString: String {
        normalize(UserDefaults.standard.string(forKey: key) ?? defaultServer)
    }

    static func setServer(_ value: String) {
        UserDefaults.standard.set(normalize(value), forKey: key)
    }

    static func reset() {
        UserDefaults.standard.removeObject(forKey: key)
    }

    private static func normalize(_ value: String) -> String {
        var text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty {
            return defaultServer
        }
        if !text.hasPrefix("http://") && !text.hasPrefix("https://") {
            text = "http://" + text
        }
        if !text.hasSuffix("/") {
            text += "/"
        }
        return text
    }
}
