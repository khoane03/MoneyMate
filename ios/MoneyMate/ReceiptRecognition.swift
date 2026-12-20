import Foundation
import PhotosUI
import SwiftUI
import Vision

struct ReceiptSuggestion {
    let text: String
    let merchant: String?
    let total: Dong?
    let date: Date?
    let items: [ReceiptDraftLine]

    static func read(_ image: Data) async throws -> Self {
        var request = RecognizeTextRequest()
        request.recognitionLevel = .accurate
        let vietnamese = Locale.Language(identifier: "vi")
        if request.supportedRecognitionLanguages.contains(vietnamese) {
            request.recognitionLanguages = [vietnamese]
        } else {
            request.automaticallyDetectsLanguage = true
        }
        let observations = try await request.perform(on: image)
        let lines = observations.compactMap { $0.topCandidates(1).first?.string }
        guard !lines.isEmpty else { throw AppError.request(422) }
        return parse(lines)
    }

    static func parse(_ lines: [String]) -> Self {
        let pairs = lines.map { line in
            (line, line.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi")))
        }
        let total = pairs.reversed().first { line in
            line.1.range(of: #"\b(tong cong|tong tien|tong thanh toan|total|phai tra)\b"#, options: .regularExpression) != nil
        }.flatMap { terminalAmount($0.0)?.1 }
        let items = pairs.compactMap { (line, folded) -> ReceiptDraftLine? in
            guard folded.range(of: #"\b(tong|total|thanh toan|tien mat|tra lai|giam gia|thue|vat)\b"#,
                               options: .regularExpression) == nil,
                  let (range, money) = terminalAmount(line), money.value >= 100 else { return nil }
            let label = String(line[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard label.count >= 2, label.rangeOfCharacter(from: .letters) != nil else { return nil }
            return ReceiptDraftLine(name: label, price: String(money.value))
        }
        return Self(text: lines.joined(separator: "\n"), merchant: lines.first, total: total,
                    date: lines.lazy.compactMap(parseDate).first, items: Array(items.prefix(30)))
    }

    private static func terminalAmount(_ value: String) -> (Range<String.Index>, Dong)? {
        guard let match = value.range(of: #"(?<![0-9])([0-9]{1,3}(?:[., ][0-9]{3})+|[0-9]+)\s*(?:₫|đ|vnd)?\s*$"#,
                                      options: [.regularExpression, .caseInsensitive]) else { return nil }
        var amount = value[match].lowercased()
        for suffix in ["vnd", "₫", "đ"] { amount = amount.replacingOccurrences(of: suffix, with: "") }
        guard let money = Dong(input: amount.replacingOccurrences(of: ",", with: "")) else { return nil }
        return (match, money)
    }

    private static func parseDate(_ line: String) -> Date? {
        guard let match = line.range(of: #"\b[0-9]{1,2}[/.-][0-9]{1,2}[/.-]20[0-9]{2}\b"#,
                                     options: .regularExpression) else { return nil }
        let pieces = line[match].split { "/.-".contains($0) }.compactMap { Int($0) }
        guard pieces.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        let requested = DateComponents(year: pieces[2], month: pieces[1], day: pieces[0], hour: 12)
        guard let date = calendar.date(from: requested),
              calendar.component(.day, from: date) == pieces[0],
              calendar.component(.month, from: date) == pieces[1] else { return nil }
        return date
    }
}

struct ReceiptOCRPicker: View {
    let onSuggestion: (ReceiptSuggestion) -> Void
    @State private var selection: PhotosPickerItem?
    @State private var request = ScreenRequest()

    var body: some View {
        PhotosPicker(selection: $selection, matching: .images) {
            Label("Đọc thông tin từ ảnh hóa đơn", systemImage: "text.viewfinder")
        }.disabled(request.busy)
        RequestStatus(request: request)
        .task(id: selection) {
            guard let item = selection else { return }
            await request.run {
                guard let original = try await item.loadTransferable(type: Data.self),
                      selection == item, !Task.isCancelled else { return }
                let image = try PrivateMedia.normalizeJPEG(original)
                let result = try await ReceiptSuggestion.read(image)
                if selection == item && !Task.isCancelled { onSuggestion(result) }
            }
        }
    }
}
