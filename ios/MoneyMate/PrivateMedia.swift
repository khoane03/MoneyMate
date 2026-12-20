import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum MediaPurpose: String {
    case receipt, avatar
    case checkIn = "bill-checkin"
    case evidence = "transaction-evidence"
}

struct PrivateMedia {
    let store: MoneyMateStore

    private struct Ticket: Decodable {
        let cloud_name: String
        let api_key: String
        let public_id: String
        let timestamp: Int
        let signature: String
        let type: String
        let overwrite: String
    }

    private struct Uploaded: Decodable {
        let asset_id: String
        let public_id: String
        let version: Int
        let format: String
        let bytes: Int
        let resource_type: String
        let signature: String
    }

    static func normalizeJPEG(_ image: Data, maxPixels: Int = 2400) throws -> Data {
        guard let source = CGImageSourceCreateWithData(image as CFData, nil),
              let scaled = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maxPixels
              ] as CFDictionary) else { throw AppError.request(422) }
        let data = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw AppError.request(422) }
        CGImageDestinationAddImage(writer, scaled, [kCGImageDestinationLossyCompressionQuality: 0.84] as CFDictionary)
        guard CGImageDestinationFinalize(writer) else { throw AppError.request(422) }
        return data as Data
    }

    static func checksum(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func call(_ fields: [String: Parameter]) async throws -> Data {
        try await store.request("functions/v1/media", method: "POST", body: fields)
    }

    func upload(_ image: Data, purpose: MediaPurpose) async throws -> String {
        let reserved = try await call([
            "action": .text("prepare_upload"), "purpose": .text(purpose.rawValue),
            "byte_size": .integer(image.count), "checksum": .text(Self.checksum(image))
        ])
        let ticket = try JSONDecoder().decode(Ticket.self, from: reserved)
        do {
            guard ticket.type == "authenticated", ticket.overwrite == "false",
                  ticket.cloud_name.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil,
                  let url = URL(string: "https://api.cloudinary.com/v1_1/" + ticket.cloud_name + "/image/upload")
            else { throw AppError.invalidResponse }
            let boundary = UUID().uuidString
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("multipart/form-data; boundary=" + boundary, forHTTPHeaderField: "Content-Type")
            var body = Data()
            let fields = ["api_key": ticket.api_key, "public_id": ticket.public_id, "type": ticket.type,
                          "overwrite": ticket.overwrite, "signature": ticket.signature, "timestamp": String(ticket.timestamp)]
            for (name, value) in fields {
                body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
            }
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"image.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8))
            body.append(image)
            body.append(Data("\r\n--\(boundary)--\r\n".utf8))
            let session = URLSession(configuration: .ephemeral)
            defer { session.finishTasksAndInvalidate() }
            let (data, response) = try await session.upload(for: request, from: body)
            guard let response = response as? HTTPURLResponse, (200...299).contains(response.statusCode)
            else { throw AppError.invalidResponse }
            let uploaded = try JSONDecoder().decode(Uploaded.self, from: data)
            guard uploaded.public_id == ticket.public_id else { throw AppError.invalidResponse }
            _ = try await call([
                "action": .text("complete_upload"), "public_id": .text(uploaded.public_id),
                "asset_id": .text(uploaded.asset_id), "version": .integer(uploaded.version),
                "format": .text(uploaded.format), "byte_size": .integer(uploaded.bytes),
                "resource_type": .text(uploaded.resource_type), "response_signature": .text(uploaded.signature)
            ])
            return uploaded.public_id
        } catch {
            _ = try? await call(["action": .text("cancel_upload"), "public_id": .text(ticket.public_id)])
            throw error
        }
    }

    func remove(_ asset: String) async throws {
        _ = try await call(["action": .text("delete"), "public_id": .text(asset)])
    }

    func data(_ asset: String) async throws -> Data {
        struct Link: Decodable { let url: URL }
        let result = try await call(["action": .text("view"), "public_id": .text(asset), "expires_in": .integer(60)])
        let url = try JSONDecoder().decode(Link.self, from: result).url
        guard url.scheme == "https" else { throw AppError.invalidResponse }
        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(from: url)
        guard let response = response as? HTTPURLResponse, (200...299).contains(response.statusCode)
        else { throw AppError.invalidResponse }
        return data
    }
}
