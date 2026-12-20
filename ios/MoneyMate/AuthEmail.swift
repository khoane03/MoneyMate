import CryptoKit
import Foundation

struct EmailAuthFlow: Codable {
    static let callback = "com.moneymate.ios://auth/callback"
    let verifier: String
    let passwordRecovery: Bool

    var challenge: String {
        Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static var enabled: Bool {
        Bundle.main.object(forInfoDictionaryKey: "NativeEmailLinks") as? String == "YES"
    }

    static func code(from url: URL) -> String? {
        guard url.scheme == "com.moneymate.ios", url.host == "auth", url.path == "/callback",
              let fields = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              fields.filter({ $0.name == "code" }).count == 1 else { return nil }
        return fields.first(where: { $0.name == "code" })?.value
    }
}

extension Supabase {
    func exchangeEmailCode(_ code: String, verifier: String) async throws -> Session {
        let data = try await call("auth/v1/token", query: [.init(name: "grant_type", value: "pkce")],
                                  method: "POST", body: ["auth_code": .text(code), "code_verifier": .text(verifier)])
        return try JSONDecoder().decode(Session.self, from: data)
    }
}
