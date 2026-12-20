import Foundation

enum SplitMode: String, CaseIterable, Identifiable {
    case equal = "Chia đều", percentage = "Theo tỷ lệ", fixed = "Số tiền cố định"
    var id: String { rawValue }
}

enum SplitError: LocalizedError {
    case input, total

    var errorDescription: String? {
        switch self {
        case .input: "Kiểm tra tên món, số lượng, đơn giá và người được chia."
        case .total: "Tổng phần chia phải bằng số tiền món hoặc 100%."
        }
    }
}

struct BillLine: Identifiable {
    let id = UUID()
    var name = ""
    var quantity = "1"
    var price = ""
    var selected: Set<UUID>
    var mode = SplitMode.equal
    var shares: [UUID: String] = [:]

    func payload() throws -> (Parameter, Int64) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let quantity = quantity.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard !name.isEmpty, let price = Dong(input: price), !selected.isEmpty,
              let milli = Self.decimalDigits(quantity, decimals: 3, maxWholeDigits: 7), milli > 0
        else { throw SplitError.input }
        let product = UInt64(price.value).multipliedFullWidth(by: UInt64(milli))
        // Reject products that cannot round to a positive signed 64-bit VND amount.
        guard product.high < 1_000 else { throw SplitError.input }
        let parts = UInt64(1_000).dividingFullWidth(product)
        guard parts.quotient <= UInt64(Int64.max),
              let total = Int64(exactly: parts.quotient + (parts.remainder >= 500 ? 1 : 0)),
              total > 0 else { throw SplitError.input }
        let allocations = try allocate(total)
        return (.object([
            "name": .text(name), "quantity": .text(quantity), "unit_price": .text(String(price.value)),
            "allocations": .array(allocations.map {
                .object(["participant_id": .id($0.id), "amount": .text(String($0.amount))])
            })
        ]), total)
    }

    func allocate(_ total: Int64) throws -> [(id: UUID, amount: Int64)] {
        let ids = selected.sorted { $0.uuidString < $1.uuidString }
        guard !ids.isEmpty, total > 0 else { throw SplitError.input }
        switch mode {
        case .equal:
            let count = Int64(ids.count)
            return ids.enumerated().map { (id: $0.element, amount: total / count + ($0.offset < total % count ? 1 : 0)) }
                .filter { $0.amount > 0 }
        case .fixed:
            var remaining = total
            var allocations: [(id: UUID, amount: Int64)] = []
            for id in ids {
                let raw = shares[id, default: "0"]
                if raw == "0" { continue }
                guard let amount = Dong(input: raw), amount.value <= remaining else { throw SplitError.total }
                remaining -= amount.value
                allocations.append((id, amount.value))
            }
            guard remaining == 0 else { throw SplitError.total }
            return allocations
        case .percentage:
            var sum = 0
            var remainder = total
            var ranked: [(id: UUID, amount: Int64, residue: Int64)] = []
            for id in ids {
                let raw = shares[id, default: "0"].trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
                guard let bp = Self.decimalDigits(raw, decimals: 2, maxWholeDigits: 3), bp <= 10_000 else {
                    throw SplitError.total
                }
                sum += bp
                guard sum <= 10_000 else { throw SplitError.total }
                let partial = (total % 10_000) * Int64(bp)
                let amount = (total / 10_000) * Int64(bp) + partial / 10_000
                remainder -= amount
                ranked.append((id, amount, partial % 10_000))
            }
            guard sum == 10_000 else { throw SplitError.total }
            ranked.sort {
                $0.residue == $1.residue ? $0.id.uuidString < $1.id.uuidString : $0.residue > $1.residue
            }
            return ranked.enumerated().map { (id: $0.element.id, amount: $0.element.amount + ($0.offset < remainder ? 1 : 0)) }
                .filter { $0.amount > 0 }.sorted { $0.id.uuidString < $1.id.uuidString }
        }
    }

    private static func decimalDigits(_ text: String, decimals: Int, maxWholeDigits: Int) -> Int? {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard let whole = parts.first, !whole.isEmpty, whole.count <= maxWholeDigits, parts.count < 3,
              whole.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        guard (parts.count == 1 || !fraction.isEmpty), fraction.count <= decimals,
              fraction.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        return Int(String(whole) + fraction + String(repeating: "0", count: decimals - fraction.count))
    }
}
