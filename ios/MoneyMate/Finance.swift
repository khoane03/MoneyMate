import Foundation

struct Dong: Codable, Hashable, Sendable {
    let value: Int64

    init(_ value: Int64) { self.value = value }

    init?(input: String) {
        let digits = input.filter { !". \u{00a0}\u{202f}".contains($0) }
        guard !digits.isEmpty, digits.utf8.allSatisfy({ (48...57).contains($0) }),
              let value = Int64(digits), value > 0 else { return nil }
        self.value = value
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let string = try? container.decode(String.self), let value = Int64(string) {
            self.value = value
        } else {
            value = try container.decode(Int64.self)
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(String(value))
    }

    var formatted: String { Self.format(Decimal(value)) }

    static func format(_ amount: Decimal) -> String {
        amount.formatted(.number.locale(Locale(identifier: "vi_VN"))) + " ₫"
    }
}

enum AccountingDate {
    static let timeZone = TimeZone(identifier: "Asia/Ho_Chi_Minh") ?? .gmt

    static func string(_ date: Date) -> String {
        date.formatted(
            Date.ISO8601FormatStyle(timeZone: timeZone)
                .year().month().day().dateSeparator(.dash)
        )
    }

    static func noon(on day: String) -> String {
        day + "T12:00:00+07:00"
    }
}

enum EntryKind: String, Codable, CaseIterable, Identifiable {
    case expense, income, adjustment
    case loan = "borrowed_funds"
    case repayment = "loan_principal_payment"
    case lenderCredit = "loan_repayment_received"
    case loanDisbursement = "loan_disbursement"
    case loanReceipt = "loan_repayment"
    case settlement = "settlement_payment"
    case transferIn = "transfer_in"
    case transferOut = "transfer_out"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .expense: "Chi tiêu"
        case .adjustment: "Điều chỉnh"
        case .income: "Thu nhập"
        case .loan: "Vay"
        case .repayment: "Trả nợ"
        case .lenderCredit, .loanReceipt: "Nhận trả nợ"
        case .loanDisbursement: "Cho vay"
        case .settlement: "Thanh toán công nợ"
        case .transferIn: "Chuyển đến"
        case .transferOut: "Chuyển đi"
        }
    }
}

struct Transaction: Codable, Identifiable, Sendable {
    let id: UUID
    let kind: EntryKind
    let amount: Dong
    let day: String
    let note: String
    let categoryID: UUID?
    let includeInIncome: Bool?
    var commandID: UUID? = nil
    var bankOutflow: Bool? = nil
    var projectedIncome: Bool? = nil

    enum CodingKeys: String, CodingKey {
        case id, kind, note
        case amount = "amount_bigint"
        case day = "accounting_date"
        case categoryID = "category_id"
        case bankOutflow, projectedIncome
        case commandID = "idempotency_key"
        case includeInIncome = "include_in_income"
    }

    var requiresLoanAccess: Bool {
        [.loan, .repayment, .lenderCredit].contains(kind) && !(kind == .repayment && bankOutflow == true) && !(kind == .loan && projectedIncome == true && includeInIncome == true)
    }

    var spending: Decimal {
        [.expense, .repayment].contains(kind) ? Decimal(amount.value) : .zero
    }

    var income: Decimal {
        kind == .income || (kind == .loan && includeInIncome == true) ? Decimal(amount.value) : .zero
    }
}

struct Category: Codable, Identifiable, Hashable, Sendable {
    let id: UUID
    let name: String
    let kind: EntryKind
    let ownerID: UUID?

    enum CodingKeys: String, CodingKey {
        case id, name, kind
        case ownerID = "owner_id"
    }
}

struct NewTransaction: Codable, Identifiable, Sendable {
    var id: UUID = UUID()
    let kind: EntryKind
    let amount: Dong
    let day: String
    let note: String
    let categoryID: UUID?

    var optimisticRecord: Transaction {
        Transaction(id: id, kind: kind, amount: amount, day: day, note: note,
                    categoryID: categoryID, includeInIncome: false)
    }
}

extension Dong {
    var amountSuggestions: [Dong] {
        guard value > 0 else { return [] }
        return [Int64(10), 100, 1_000, 10_000, 100_000].compactMap { multiplier in
            let product = value.multipliedReportingOverflow(by: multiplier)
            return product.overflow ? nil : Dong(product.partialValue)
        }
    }

    var vietnameseWords: String {
        let digits = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"]
        let units = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ", "tỷ tỷ"]
        var remaining = value.magnitude
        var groups = [Int]()
        repeat {
            groups.append(Int(remaining % 1_000))
            remaining /= 1_000
        } while remaining > 0
        var words = value < 0 ? ["âm"] : []
        if value == 0 { words.append(digits[0]) }
        for index in groups.indices.reversed() where groups[index] != 0 {
            let part = groups[index]
            let hundreds = part / 100, tens = part / 10 % 10, ones = part % 10
            if hundreds > 0 || index < groups.count - 1 {
                words += [digits[hundreds], "trăm"]
                if tens == 0 && ones != 0 { words.append("lẻ") }
            }
            if tens > 1 { words += [digits[tens], "mươi"] }
            if tens == 1 { words.append("mười") }
            if ones != 0 {
                if ones == 1 && tens > 1 { words.append("mốt") }
                else if ones == 5 && tens > 0 { words.append("lăm") }
                else { words.append(digits[ones]) }
            }
            if index > 0 { words.append(units[index]) }
        }
        words.append("đồng")
        let result = words.joined(separator: " ")
        return result.prefix(1).uppercased() + result.dropFirst()
    }
}

enum MonthLedger {
    static func rows(month: String, confirmed: [Transaction], pending: [Transaction]) -> [Transaction] {
        let prefix = month + "-"
        var ids = Set<UUID>()
        let saved = confirmed.filter { $0.day.hasPrefix(prefix) && ids.insert($0.id).inserted }
        let commands = Set(saved.compactMap(\.commandID))
        let waiting = pending.filter {
            $0.day.hasPrefix(prefix) && !commands.contains($0.id) && ids.insert($0.id).inserted
        }
        return (waiting + saved).sorted { $0.day > $1.day }
    }

    static func spending(_ rows: [Transaction]) -> Decimal {
        rows.reduce(.zero) { $0 + $1.spending }
    }
}

/// Only bank fields already visible to the owner. No loan notes, names or origin IDs.
struct ApprovedBankDebit: Decodable, Sendable {
    struct Link: Decodable, Sendable { let kind: EntryKind }
    let matched_transaction_id: UUID
    let amount_bigint: Dong
    let occurred_at: String
    let linked: Link?

    static func reconcile(_ ledger: [Transaction], debits: [ApprovedBankDebit]) throws -> [Transaction] {
        var seen = Set<UUID>()
        var result: [Transaction] = []
        let byID = Dictionary(ledger.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        for debit in debits {
            let id = debit.matched_transaction_id
            // The loan gate can hide the joined transaction. A visible ordinary expense
            // always keeps its own accounting date and edited amount, even across months.
            if let kind = debit.linked?.kind ?? byID[id]?.kind, kind != .repayment { continue }
            if let row = byID[id], row.kind != .repayment { continue }
            guard seen.insert(id).inserted else { continue }
            guard let date = formatter.date(from: debit.occurred_at) ?? ISO8601DateFormatter().date(from: debit.occurred_at)
                else { throw AppError.invalidResponse }
            result.append(Transaction(id: id, kind: .repayment, amount: debit.amount_bigint,
                                      day: AccountingDate.string(date), note: "Trả nợ qua ngân hàng",
                                      categoryID: nil, includeInIncome: false, bankOutflow: true))
        }
        result.append(contentsOf: ledger.filter { seen.insert($0.id).inserted })
        return result.sorted { $0.day > $1.day }
    }
}

struct TransactionTotals {
    struct Total {
        let title: String
        let amount: Decimal
        let count: Int
        let kind: EntryKind
    }

    let lines: [Total]
    let repaid: Decimal

    static func matches(_ row: Transaction, filter: EntryKind?) -> Bool {
        guard let filter else { return true }
        return filter == .income ? row.income > 0 : row.kind == filter
    }

    // Input is the same set of visible rows used by the list, including any search.
    init(visible rows: [Transaction], filter: EntryKind?) {
        let income = rows.filter { $0.income > 0 }
        let expenses = rows.filter { $0.spending > 0 }
        let received = Total(title: "Thu", amount: income.reduce(.zero) { $0 + $1.income },
                             count: income.count, kind: .income)
        let spent = Total(title: "Chi", amount: MonthLedger.spending(expenses),
                          count: expenses.count, kind: .expense)
        repaid = MonthLedger.spending(rows.filter { $0.kind == .repayment })
        switch filter {
        case nil: lines = [received, spent]
        case .income: lines = [received]
        case .expense: lines = [spent]
        case let kind?:
            lines = [Total(title: kind.title, amount: rows.reduce(.zero) { $0 + Decimal($1.amount.value) },
                           count: rows.count, kind: kind)]
        }
    }
}

enum SpendingAxis {
    /// Distribute ticks evenly across categorical bars, including both endpoints.
    static func labels(_ days: [String], capacity: Int) -> [String] {
        guard !days.isEmpty else { return [] }
        let count = min(days.count, max(1, capacity))
        guard count > 1 else { return [days[days.count - 1]] }
        return (0..<count).map { days[$0 * (days.count - 1) / (count - 1)] }
    }
}

enum LenderNames {
    static func unique(_ names: [String?]) -> [String] {
        let values = names.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
        return Set(values.filter { !$0.isEmpty }).sorted {
            $0.compare($1, options: [.numeric], locale: Locale(identifier: "vi_VN")) == .orderedAscending
        }
    }
}

/// Only allowlisted server reasons reach the UI. Never display raw database errors.
enum LoanSaveFailure: LocalizedError, Equatable {
    case credentials, stale, linked, device, locked, sharing, invalid, conflict

    static func decode(_ data: Data, path: String) -> Self? {
        // GoTrue may send a numeric HTTP code, while PostgREST uses a string SQLSTATE.
        if path == "auth/v1/token" {
            struct AuthFailure: Decodable { let error_code: String?; let msg: String?; let error_description: String? }
            guard let auth = try? JSONDecoder().decode(AuthFailure.self, from: data) else { return nil }
            return auth.error_code == "invalid_credentials" || auth.msg == "Invalid login credentials"
                || auth.error_description == "Invalid login credentials" ? .credentials : nil
        }
        struct Failure: Decodable { let code: String?; let message: String? }
        guard path == "rest/v1/rpc/correct_loan",
              let detail = try? JSONDecoder().decode(Failure.self, from: data) else { return nil }
        switch detail.code {
        case "40001": return .stale
        case "23514" where detail.message == "linked loan": return .linked
        case "23505": return .conflict
        case "22023": return .invalid
        case "42501":
            switch detail.message {
            case "inactive sharing": return .sharing
            case "device authentication required": return .device
            default: return .locked
            }
        default: return nil
        }
    }

    var errorDescription: String? {
        switch self {
        case .credentials: "Mật khẩu không khớp với tài khoản này. Hãy dùng mật khẩu đăng nhập MoneyMate."
        case .stale: "Khoản vay đã thay đổi. Đóng màn này và mở lại khoản vay để xem bản mới."
        case .linked: "Khoản vay đã liên kết với ngân hàng hoặc có đề nghị trả nợ nên không thể sửa hay xóa."
        case .device: "Đăng ký Face ID đã hết hạn. Dùng mật khẩu để đăng ký lại."
        case .locked: "Phiên xác thực đã hết hạn. Hãy mở lại sổ vay và thử lại."
        case .sharing: "Kết nối chia sẻ không còn hoạt động. Kiểm tra lại trong Chia tiền."
        case .invalid: "Kiểm tra số tiền, ngày vay, tên và mục đích."
        case .conflict: "Yêu cầu đã được sử dụng. Tải lại sổ vay để kiểm tra trước khi tiếp tục."
        }
    }
}
