import Foundation

extension Supabase {
    func watchNotifications(
        session: Session,
        onChange: @escaping @Sendable () async -> Void
    ) async throws {
        var endpoint = URLComponents(url: baseURL.appending(path: "realtime/v1/websocket"),
                                     resolvingAgainstBaseURL: false)
        endpoint?.scheme = "wss"
        endpoint?.queryItems = [.init(name: "apikey", value: key), .init(name: "vsn", value: "1.0.0")]
        guard let url = endpoint?.url else { throw AppError.configuration }
        let network = URLSession(configuration: .ephemeral)
        let socket = network.webSocketTask(with: url)
        socket.maximumMessageSize = 256 * 1024
        let topic = "realtime:money-mate-inbox"
        socket.resume()
        defer { network.invalidateAndCancel() }

        try await withTaskCancellationHandler {
            try await Self.send(socket, event: "phx_join", topic: topic, reference: "1", payload: [
                "access_token": .text(session.accessToken),
                "config": .object([
                    "postgres_changes": .array(["INSERT", "UPDATE"].map { event in
                        .object([
                            "event": .text(event), "schema": .text("public"), "table": .text("notifications"),
                            "filter": .text("recipient_id=eq." + session.user.id.uuidString.lowercased())
                        ])
                    })
                ])
            ])
            let heartbeat = Task {
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(22))
                        if session.expiresAt - Date().timeIntervalSince1970 < 60 {
                            socket.cancel(with: .goingAway, reason: nil)
                            return
                        }
                        try await Self.send(socket, event: "heartbeat", topic: "phoenix", reference: UUID().uuidString)
                    } catch {
                        socket.cancel(with: .goingAway, reason: nil)
                        return
                    }
                }
            }
            defer { heartbeat.cancel() }

            var joined = false
            while !Task.isCancelled {
                let message = try await socket.receive()
                guard case .string(let text) = message, !Task.isCancelled else { continue }
                let frame = try JSONDecoder().decode(RealtimeFrame.self, from: Data(text.utf8))
                guard frame.topic == topic else { continue }
                switch frame.event {
                case "phx_reply" where frame.ref == "1":
                    guard frame.payload?.status == "ok" else { throw AppError.invalidResponse }
                    joined = true
                    await onChange()
                case "postgres_changes" where joined:
                    await onChange()
                case "phx_close", "phx_error":
                    throw AppError.invalidResponse
                default: break
                }
            }
        } onCancel: {
            socket.cancel(with: .goingAway, reason: nil)
        }
    }

    private struct RealtimeFrame: Decodable {
        struct Payload: Decodable { let status: String? }
        let topic: String
        let event: String
        let ref: String?
        let payload: Payload?
    }

    private static func send(
        _ socket: URLSessionWebSocketTask, event: String, topic: String, reference: String,
        payload: [String: Parameter] = [:]
    ) async throws {
        let fields: [String: Parameter] = [
            "topic": .text(topic), "event": .text(event), "ref": .text(reference), "payload": .object(payload)
        ]
        let data = try JSONEncoder().encode(fields)
        try await socket.send(.string(String(decoding: data, as: UTF8.self)))
    }
}
