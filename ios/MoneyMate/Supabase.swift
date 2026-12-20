import Foundation
import Security

enum AppError: LocalizedError {
    case configuration, signedOut, invalidResponse, storage, request(Int)

    var errorDescription: String? {
        switch self {
        case .configuration: "Cần cấu hình Supabase trước khi sử dụng."
        case .signedOut: "Phiên đã hết hạn. Vui lòng đăng nhập lại."
        case .invalidResponse: "Máy chủ trả về dữ liệu không hợp lệ."
        case .storage: "Không thể lưu dữ liệu an toàn trên thiết bị."
        case .request(400), .request(422): "Thông tin chưa hợp lệ. Kiểm tra dữ liệu hoặc xác nhận email."
        case .request(401), .request(403): "Bạn chưa có quyền thực hiện thao tác này."
        case .request(409): "Dữ liệu đã thay đổi hoặc bị trùng. Hãy tải lại."
        case .request(429): "Có quá nhiều yêu cầu. Vui lòng thử lại sau."
        case .request: "Máy chủ chưa xử lý được yêu cầu. Vui lòng thử lại."
        }
    }

    var retryable: Bool {
        switch self {
        case .request(let status): status == 408 || status == 429 || status >= 500
        case .signedOut, .invalidResponse, .storage: true
        case .configuration: false
        }
    }
}

enum Parameter: Encodable, Sendable {
    case text(String), bool(Bool), integer(Int), object([String: Parameter]), array([Parameter]), null

    static func id(_ value: UUID?) -> Self { value.map { .text($0.uuidString.lowercased()) } ?? .null }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .text(let string): try value.encode(string)
        case .bool(let bool): try value.encode(bool)
        case .integer(let number): try value.encode(number)
        case .object(let object): try value.encode(object)
        case .array(let array): try value.encode(array)
        case .null: try value.encodeNil()
        }
    }
}

struct Session: Codable, Sendable {
    struct User: Codable, Sendable {
        let id: UUID
        let email: String?
    }

    let accessToken: String
    let refreshToken: String
    let expiresAt: TimeInterval
    let user: User

    enum CodingKeys: String, CodingKey {
        case user
        case accessToken = "access_token"
        case refreshToken = "refresh_token"
        case expiresAt = "expires_at"
    }
}

struct Supabase: Sendable {
    let baseURL: URL
    let key: String
    private let network: URLSession

    init?() {
        guard let rawURL = Bundle.main.object(forInfoDictionaryKey: "SupabaseURL") as? String,
              let url = URL(string: rawURL), url.scheme == "https", url.host != nil,
              let key = Bundle.main.object(forInfoDictionaryKey: "SupabasePublishableKey") as? String,
              key.hasPrefix("sb_publishable_"), !key.hasSuffix("replace_me") else { return nil }
        baseURL = url
        self.key = key
        let options = URLSessionConfiguration.ephemeral
        options.timeoutIntervalForRequest = 20
        options.httpShouldSetCookies = false
        network = URLSession(configuration: options)
    }

    func call(
        _ path: String,
        query: [URLQueryItem] = [],
        method: String = "GET",
        token: String? = nil,
        body: [String: Parameter]? = nil,
        prefer: String? = nil
    ) async throws -> Data {
        var url = URLComponents(url: baseURL.appending(path: path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { url?.queryItems = query }
        guard let endpoint = url?.url else { throw AppError.configuration }
        var request = URLRequest(url: endpoint)
        request.httpMethod = method
        request.setValue(key, forHTTPHeaderField: "apikey")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let prefer { request.setValue(prefer, forHTTPHeaderField: "Prefer") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await network.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw AppError.invalidResponse }
        guard (200...299).contains(response.statusCode) else {
            if let failure = LoanSaveFailure.decode(data, path: path) { throw failure }
            throw AppError.request(response.statusCode)
        }
        return data
    }

    func passwordSession(email: String, password: String) async throws -> Session {
        let data = try await call("auth/v1/token", query: [.init(name: "grant_type", value: "password")],
                                  method: "POST", body: ["email": .text(email), "password": .text(password)])
        return try JSONDecoder().decode(Session.self, from: data)
    }

    func refresh(_ token: String) async throws -> Session {
        let data = try await call("auth/v1/token", query: [.init(name: "grant_type", value: "refresh_token")],
                                  method: "POST", body: ["refresh_token": .text(token)])
        return try JSONDecoder().decode(Session.self, from: data)
    }
}

struct SessionKeychain {
    let namespace: String

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "MoneyMate.Supabase",
         kSecAttrAccount as String: namespace]
    }

    func read() throws -> Session? { try load(Session.self) }

    func load<T: Decodable>(_ type: T.Type) throws -> T? {
        var attributes = query
        attributes[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw AppError.storage }
        return try JSONDecoder().decode(type, from: data)
    }

    func save<T: Encodable>(_ value: T) throws {
        let data = try JSONEncoder().encode(value)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw AppError.storage }
        var attributes = query
        attributes[kSecValueData as String] = data
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess else { throw AppError.storage }
    }

    func remove() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw AppError.storage }
    }
}


func randomToken(byteCount: Int) throws -> String {
    var bytes = [UInt8](repeating: 0, count: byteCount)
    guard SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes) == errSecSuccess else {
        throw AppError.storage
    }
    return Data(bytes).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}
