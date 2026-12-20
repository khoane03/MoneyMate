import Foundation
import Testing
@testable import MoneyMate

struct FinanceTests {
    @Test func validAmountsStayExactAcrossJSON() throws {
        let amount = try #require(Dong(input: "9.223.372.036.854.775.807"))
        #expect(amount.value == Int64.max)
        #expect(String(decoding: try JSONEncoder().encode(amount), as: UTF8.self) == "\"9223372036854775807\"")
        #expect(try JSONDecoder().decode(Dong.self, from: Data("9007199254740993".utf8)).value == 9_007_199_254_740_993)
        #expect(Dong(input: "9.223.372.036.854.775.808") == nil)
        #expect(Dong(input: "-1000") == nil)
        #expect(Dong(input: "1,5") == nil)
    }

    @Test func accountingDateUsesVietnamMidnight() throws {
        let instant = try #require(ISO8601DateFormatter().date(from: "2026-12-07T17:00:00Z"))
        #expect(AccountingDate.string(instant) == "2026-12-08")
    }

    @Test func protectedQueuePersistsIdentityAndSeparatesAccounts() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let a = UUID()
        let b = UUID()
        let command = NewTransaction(kind: .expense, amount: Dong(125_000), day: "2026-12-08", note: "", categoryID: nil)
        let disk = LedgerDisk(environment: "staging", root: folder)
        try disk.save(LedgerSnapshot(pending: [PendingTransaction(command: command)]), owner: a)
        #expect(try disk.read(a).pending.map(\.id) == [command.id])
        #expect(try disk.read(b).pending.isEmpty)
        try disk.remove(a)
        #expect(try disk.read(a).pending.isEmpty)
    }
}

extension FinanceTests {
    @Test func splitRemaindersRemainExactAndDeterministic() throws {
        let a = try #require(UUID(uuidString: "4BD004A7-E69B-40E4-A495-1156D0CFB0CE"))
        let b = try #require(UUID(uuidString: "51176F09-5740-4A7A-8A70-A12B624FFE8D"))
        var line = BillLine(selected: [b, a])
        #expect(try line.allocate(3).map(\.amount) == [2, 1])
        line.mode = .percentage
        line.shares = [a: "50,00", b: "50.00"]
        let max = try line.allocate(Int64.max)
        #expect(max.map(\.amount).reduce(0, +) == Int64.max)
        #expect(max.first?.id == a)
        line.shares[b] = "0"
        #expect(throws: SplitError.self) { try line.allocate(3) }
    }

    @Test func billQuantityRoundsTheSameWayAsWeb() throws {
        var line = BillLine(selected: [UUID()])
        line.name = "Rau"
        line.quantity = "1,005"
        line.price = "100"
        let (_, total) = try line.payload()
        #expect(total == 101)
        line.quantity = "9999999,999"
        line.price = String(Int64.max)
        #expect(throws: SplitError.self) { try line.payload() }
    }

    @Test func repaymentCountsOnlyInSpendingAndLoansNeedAnExplicitOptIn() {
        let id = UUID()
        let loan = Transaction(id: id, kind: .loan, amount: Dong(1000), day: "2026-12-08",
                               note: "", categoryID: nil, includeInIncome: false)
        let repayment = Transaction(id: id, kind: .repayment, amount: Dong(500), day: "2026-12-08",
                                    note: "", categoryID: nil, includeInIncome: false)
        #expect(loan.income == 0)
        #expect(loan.spending == 0)
        #expect(repayment.income == 0)
        #expect(repayment.spending == 500)
    }
}

extension FinanceTests {
    @Test func plannedExpenseKeepsItsIdempotencyKeyAfterRestart() throws {
        let owner = UUID()
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let plan = PendingPlan(id: UUID(), commandID: UUID(), amount: Dong(100_000), date: "2026-12-09",
                               categoryID: nil, note: "Tiền điện", reminderDays: 1)
        let disk = LedgerDisk(environment: "staging", root: dir)
        try disk.save(LedgerSnapshot(pendingPlans: [plan]), owner: owner)
        let restored = try #require(disk.read(owner).pendingPlans.first)
        let payload = try JSONEncoder().encode(restored.payload)
        let fields = try #require(JSONSerialization.jsonObject(with: payload) as? [String: Any])
        #expect(restored.id == plan.id)
        #expect(fields["p_idempotency_key"] as? String == plan.commandID.uuidString.lowercased())
        #expect(fields["p_amount_bigint"] as? String == "100000")
    }

    @Test func emailCallbackUsesPKCEAndRejectsTheWrongRoute() throws {
        let flow = EmailAuthFlow(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", passwordRecovery: true)
        #expect(flow.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        #expect(EmailAuthFlow.code(from: try #require(URL(string: EmailAuthFlow.callback + "?code=abc"))) == "abc")
        #expect(EmailAuthFlow.code(from: try #require(URL(string: "https://example.com/callback?code=abc"))) == nil)
        #expect(EmailAuthFlow.code(from: try #require(URL(string: EmailAuthFlow.callback + "?code=abc&code=second"))) == nil)
    }
}

extension FinanceTests {
    @Test func categoryIconAndFormattingHelpersWorkCorrectly() {
        #expect(CategoryIcon.symbol(for: "Ăn uống", kind: .expense) == "fork.knife")
        #expect(CategoryIcon.symbol(for: "Lương tháng", kind: .income) == "banknote.fill")
        #expect(CategoryIcon.symbol(for: "Di chuyển", kind: .expense) == "car.fill")
        #expect(CategoryIcon.symbol(for: nil, kind: .expense) == EntryKind.expense.systemImage)

        #expect(Dong.formatSigned(150_000, kind: .expense).hasPrefix("-"))
        #expect(Dong.formatSigned(150_000, kind: .income).hasPrefix("+"))
        #expect(Dong.formatCompact(1_500_000) == "1.5 Tr")
        #expect(Dong.formatCompact(2_000_000) == "2 Tr")
        #expect(Dong.formatCompact(500_000) == "500 N")
    }

    @Test func snapshotCachePreservesMonthlySummariesAndProfile() throws {
        let owner = UUID()
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let tx = Transaction(id: UUID(), kind: .expense, amount: Dong(75_000), day: "2026-12-08",
                             note: "Cà phê", categoryID: nil, includeInIncome: nil)
        let snapshot = LedgerSnapshot(
            cachedEntries: [tx],
            cachedMonthlySummaries: ["2026-12": [tx]],
            cachedProfileName: "Khoa",
            cachedAvatarPath: "avatars/khoa.jpg"
        )
        let disk = LedgerDisk(environment: "staging", root: dir)
        try disk.save(snapshot, owner: owner)
        let restored = try disk.read(owner)
        #expect(restored.cachedMonthlySummaries["2026-12"]?.count == 1)
        #expect(restored.cachedMonthlySummaries["2026-12"]?.first?.amount.value == 75_000)
        #expect(restored.cachedProfileName == "Khoa")
        #expect(restored.cachedAvatarPath == "avatars/khoa.jpg")
    }
}

extension FinanceTests {
    @Test func amountHintsAreExactAndBounded() {
        #expect(Dong(50).amountSuggestions.map(\.value) == [500, 5_000, 50_000, 500_000, 5_000_000])
        #expect(Dong(Int64.max).amountSuggestions.isEmpty)
        #expect(Dong(0).vietnameseWords == "Không đồng")
        #expect(Dong(50_000).vietnameseWords == "Năm mươi nghìn đồng")
        #expect(Dong(21_015).vietnameseWords == "Hai mươi mốt nghìn không trăm mười lăm đồng")
        #expect(Dong(1_000_000_005).vietnameseWords == "Một tỷ không trăm lẻ năm đồng")
    }
}

extension FinanceTests {
    @Test func monthRowsUseAccountingDateAndDeduplicateSyncedCommands() {
        let command = NewTransaction(kind: .expense, amount: Dong(70_000), day: "2026-12-31", note: "", categoryID: nil)
        let saved = Transaction(id: UUID(), kind: .expense, amount: command.amount, day: command.day,
                                note: "", categoryID: nil, includeInIncome: false, commandID: command.id)
        let next = NewTransaction(kind: .expense, amount: Dong(40_000), day: "2027-01-01", note: "", categoryID: nil)
        let payment = NewTransaction(kind: .repayment, amount: Dong(30_000), day: "2026-12-01", note: "", categoryID: nil)
        let rows = MonthLedger.rows(month: "2026-12", confirmed: [saved, saved, next.optimisticRecord],
                                    pending: [command.optimisticRecord, payment.optimisticRecord])
        #expect(rows.map(\.id) == [saved.id, payment.id])
        #expect(MonthLedger.spending(rows) == 100_000)
        #expect(MonthLedger.spending(rows.filter { !$0.requiresLoanAccess }) == 70_000)
    }

    @Test func dailySubtotalsEqualMonthlySpendingAcrossPages() {
        let entries = (0...105).map { index in
            NewTransaction(kind: index == 105 ? .income : .expense, amount: Dong(1_000),
                           day: index % 2 == 0 ? "2026-12-01" : "2026-12-02", note: "", categoryID: nil).optimisticRecord
        }
        let month = MonthLedger.rows(month: "2026-12", confirmed: entries, pending: [])
        let daily = Dictionary(grouping: month, by: \.day).values.map(MonthLedger.spending)
        #expect(daily.reduce(Decimal.zero, +) == MonthLedger.spending(month))
        #expect(MonthLedger.spending(month) == 105_000)
    }
}

extension FinanceTests {
    @Test func bankRepaymentSurvivesLockAndCountsOnce() throws {
        let id = UUID()
        let debit = ApprovedBankDebit(matched_transaction_id: id, amount_bigint: Dong(249_023),
                                        occurred_at: "2026-12-09T17:01:00Z", linked: nil)
        let expense = NewTransaction(kind: .expense, amount: Dong(3_070_000), day: "2026-12-10", note: "", categoryID: nil).optimisticRecord
        let payment = Transaction(id: id, kind: .repayment, amount: debit.amount_bigint, day: expense.day,
                                  note: "private", categoryID: nil, includeInIncome: false)
        for ledger in [[expense], [expense, payment]] {
            let rows = try ApprovedBankDebit.reconcile(ledger, debits: [debit, debit])
            #expect(rows.count == 2)
            #expect(MonthLedger.spending(rows) == 3_319_023)
            #expect(rows.allSatisfy { !$0.requiresLoanAccess && $0.day == expense.day && $0.note != "private" })
        }
        let moved = ApprovedBankDebit(matched_transaction_id: id, amount_bigint: debit.amount_bigint,
                                       occurred_at: debit.occurred_at, linked: .init(kind: .expense))
        #expect(try ApprovedBankDebit.reconcile([], debits: [moved]).isEmpty)
    }
}

extension FinanceTests {
    @Test func filterTotalsMatchVisibleRows() {
        func item(_ kind: EntryKind, _ amount: Int64, countAsIncome: Bool = false) -> Transaction {
            Transaction(id: UUID(), kind: kind, amount: Dong(amount), day: "2026-12-01", note: "",
                        categoryID: nil, includeInIncome: countAsIncome)
        }
        let rows = [item(.income, 120), item(.income, 240), item(.loan, 30, countAsIncome: true),
                    item(.loan, 400), item(.expense, 80), item(.repayment, 20), item(.settlement, 15)]
        func totals(_ kind: EntryKind?) -> TransactionTotals {
            TransactionTotals(visible: rows.filter { TransactionTotals.matches($0, filter: kind) }, filter: kind)
        }
        #expect(totals(.income).lines.map(\.amount) == [390])
        #expect(totals(.income).lines.first?.count == 3)
        #expect(totals(.expense).lines.first?.amount == 80)
        #expect(totals(.loan).lines.first?.amount == 430)
        #expect(totals(.settlement).lines.first?.amount == 15)
        #expect(totals(.repayment).lines.first?.count == 1)
        #expect(totals(nil).lines.map(\.amount) == [390, 100])
        #expect(totals(nil).lines.map(\.count) == [3, 2])
        #expect(TransactionTotals(visible: [], filter: .income).lines.first?.count == 0)
        #expect(TransactionTotals(visible: [rows[0]], filter: .income).lines.first?.amount == 120)
    }
}

extension FinanceTests {
    @Test func chartTicksStayWithinCapacityAndPreserveEdges() {
        let days = (1...14).map { String($0) }
        for width in 2...14 {
            let ticks = SpendingAxis.labels(days, capacity: width)
            #expect(Set(ticks).count == width)
            #expect(ticks.first == days.first)
            #expect(ticks.last == days.last)
        }
        #expect(SpendingAxis.labels([], capacity: 4).isEmpty)
        #expect(SpendingAxis.labels(days, capacity: 1) == ["14"])
        #expect(SpendingAxis.labels(["01"], capacity: 7) == ["01"])
    }

    @Test func lenderSuggestionsKeepDistinctNamesAndSkipBlanks() {
        let names = LenderNames.unique([nil, " ", " An ", "An", "Ân", "An Bình"])
        #expect(names.count == 3)
        #expect(Set(names) == ["An", "Ân", "An Bình"])
    }
}

extension FinanceTests {
    @Test func loanErrorsKeepAuthenticationSeparateFromFinancialChecks() {
        let login = Data(#"{"code":400,"error_code":"invalid_credentials","msg":"Invalid login credentials"}"#.utf8)
        #expect(LoanSaveFailure.decode(login, path: "auth/v1/token") == .credentials)
        #expect(LoanSaveFailure.decode(login, path: "rest/v1/rpc/correct_loan") == nil)
        let other = Data(#"{"code":400,"error_code":"email_not_confirmed"}"#.utf8)
        #expect(LoanSaveFailure.decode(other, path: "auth/v1/token") == nil)
        for (code, message, failure) in [
            ("40001", "stale loan", LoanSaveFailure.stale),
            ("23514", "linked loan", .linked),
            ("42501", "device authentication required", .device),
            ("42501", "inactive sharing", .sharing),
            ("42501", "locked", .locked),
            ("23505", "conflicting command", .conflict)
        ] {
            let response = Data("{\"code\":\"\(code)\",\"message\":\"\(message)\"}".utf8)
            #expect(LoanSaveFailure.decode(response, path: "rest/v1/rpc/correct_loan") == failure)
            #expect(LoanSaveFailure.decode(response, path: "rest/v1/rpc/other") == nil)
        }
    }
}
