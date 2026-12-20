import CryptoKit
import SwiftUI
import UniformTypeIdentifiers

struct BankEntry: Decodable, Identifiable {
    let id: UUID
    let bank_code: String?
    let account_number_hint: String?
    let amount_bigint: Dong
    let kind: EntryKind
    let description: String
    let occurred_at: String
    let suggested_category_id: UUID?

    var eventDate: Date? {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format.date(from: occurred_at) ?? ISO8601DateFormatter().date(from: occurred_at)
    }
}

struct BankInboxScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var entries: [BankEntry] = []
    @State private var selected: Set<UUID> = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var bankingLoan: BankEntry?
    @State private var editing: BankEntry?
    @State private var decision: Decision?

    private struct Decision {
        let entries: [BankEntry]
        let approve: Bool
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 18) {
                if !store.online || request.message != nil {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                if entries.isEmpty && !request.busy && request.message == nil {
                    ContentUnavailableView("Chưa có biến động chờ duyệt", systemImage: "tray")
                }
                ForEach(dayGroups, id: \.day) { group in
                    let ids = Set(group.items.map(\.id))
                    let all = ids.isSubset(of: selected)
                    VStack(spacing: 0) {
                        Button {
                            if all { selected.subtract(ids) } else { selected.formUnion(ids) }
                        } label: {
                            HStack {
                                Text(AccountingDate.friendlySectionTitle(group.day)).font(.headline).foregroundStyle(.primary)
                                Spacer()
                                Text("\(ids.count) mục").font(.subheadline)
                                Image(systemName: all ? "checkmark.circle.fill" : "circle")
                            }.frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .accessibilityHint(all ? "Bỏ chọn cả ngày" : "Chọn cả ngày")
                        .disabled(request.busy)
                        GroupedRows(items: group.items) { entry in bankRow(entry) }
                    }
                }
                NavigationLink { BankWebhookScreen() } label: {
                    Label("Cấu hình Webhook", systemImage: "link").frame(minHeight: 44)
                }
            }.padding(.horizontal).padding(.bottom, 24)
        }
        .background(AppTheme.background.ignoresSafeArea())
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: selected.count)
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: entries.map(\.id))
        .sheet(item: $bankingLoan, onDismiss: { Task { await refresh() } }) { entry in
            NavigationStack { LoansScreen(bank: entry) }
        }
        .navigationTitle("Biến động ngân hàng")
        .safeAreaInset(edge: .bottom) {
            if !selected.isEmpty {
                HStack {
                    Button("Bỏ qua", role: .destructive) { decideSelected(false) }
                        .buttonStyle(.bordered)
                    Spacer()
                    Button("Duyệt \(selected.count) mục", systemImage: "checkmark") { decideSelected(true) }
                        .buttonStyle(MoneyActionStyle())
                }.padding().background(.regularMaterial)
                    .disabled(request.busy || !store.online)
            }
        }
        .fullScreenLoading(request.busy && entries.isEmpty, message: "Đang tải biến động…")
        .task {
            if entries.isEmpty, let cached = store.cachedBankEntries {
                entries = cached
            }
            await refresh()
        }
        .refreshable { await refresh() }
        .sheet(item: $editing, onDismiss: { Task { await refresh() } }) { entry in
            NavigationStack { BankReviewForm(entry: entry) }
        }
        .confirmationDialog("Xác nhận xử lý biến động?", isPresented: Binding(
            get: { decision != nil }, set: { if !$0 { decision = nil } }
        ), presenting: decision) { value in
            Button(value.approve ? "Duyệt vào sổ" : "Bỏ qua", role: value.approve ? nil : .destructive) {
                Task { await request.run { try await handle(value) } }
            }
        }
    }

    private var dayGroups: [(day: String, items: [BankEntry])] {
        Dictionary(grouping: entries) { row in
            row.eventDate.map { AccountingDate.string($0) } ?? String(row.occurred_at.prefix(10))
        }.map { (day: $0.key, items: $0.value) }.sorted { $0.day > $1.day }
    }

    private func bankRow(_ entry: BankEntry) -> some View {
        let marked = selected.contains(entry.id)
        return HStack(spacing: 8) {
            Button {
                if marked { selected.remove(entry.id) } else { selected.insert(entry.id) }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: marked ? "checkmark.circle.fill" : "circle")
                        .font(.title2).foregroundStyle(marked ? AppTheme.accent : AppTheme.neutral)
                        .contentTransition(.symbolEffect(.replace))
                    VStack(alignment: .leading, spacing: 5) {
                        Label(Dong.formatSigned(entry.amount_bigint.value, kind: entry.kind),
                              systemImage: entry.kind.systemImage)
                            .font(.headline.monospacedDigit()).foregroundStyle(entry.kind.tintColor)
                        Text(entry.description.isEmpty ? entry.kind.title : entry.description)
                            .font(.subheadline).foregroundStyle(.primary).multilineTextAlignment(.leading)
                        Text([entry.bank_code, entry.account_number_hint, entry.eventDate?.formatted(date: .omitted, time: .shortened)]
                            .compactMap { $0 }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityAddTraits(marked ? .isSelected : [])
            Menu {
                Button(entry.kind == .income ? "Ghi khoản vay mới" : "Trả nợ theo khoản vay", systemImage: "creditcard.fill") { bankingLoan = entry }
                Button("Sửa rồi duyệt", systemImage: "pencil") { editing = entry }
                Button("Duyệt", systemImage: "checkmark.circle") { decision = Decision(entries: [entry], approve: true) }
                Button("Bỏ qua", systemImage: "xmark.circle", role: .destructive) { decision = Decision(entries: [entry], approve: false) }
            } label: {
                Image(systemName: "ellipsis.circle").font(.title2).frame(width: 44, height: 44)
            }.buttonStyle(.borderless).accessibilityLabel("Xử lý biến động").disabled(!store.online)
        }
        .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 16)
        .background(marked ? AppTheme.accent.opacity(0.12) : Color.clear)
        .disabled(request.busy)
    }

    private func decideSelected(_ approve: Bool) {
        decision = Decision(entries: entries.filter { selected.contains($0.id) }, approve: approve)
    }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        let fetched: [BankEntry] = try await store.allRows("inbound_bank_transactions", [
            ("select", "id,bank_code,account_number_hint,amount_bigint::text,kind,description,occurred_at,suggested_category_id"),
            ("status", "eq.pending"), ("order", "created_at.desc,id.desc")
        ])
        entries = fetched
        store.cachedBankEntries = fetched
        selected.formIntersection(entries.map(\.id))
    }

    private func handle(_ decision: Decision) async throws {
        var failures = 0
        for row in decision.entries {
            do {
                if decision.approve {
                    guard let date = row.eventDate else { throw AppError.invalidResponse }
                    try await approveBankEntry(store, row: row, amount: row.amount_bigint,
                                               category: row.suggested_category_id, date: date, note: row.description)
                } else {
                    _ = try await store.rpc("reject_inbound_bank_transaction", [
                        "p_inbound_id": .id(row.id), "p_reason": .text("Người dùng bỏ qua")
                    ])
                }
                selected.remove(row.id)
            } catch is CancellationError { throw CancellationError() }
            catch { failures += 1 }
        }
        try await load()
        if decision.approve { await store.reload() }
        if failures > 0 { request.message = "Có \(failures) biến động chưa xử lý được. Kiểm tra danh sách và thử lại." }
    }
}

@MainActor private func approveBankEntry(
    _ store: MoneyMateStore, row: BankEntry, amount: Dong, category: UUID?, date: Date, note: String
) async throws {
    _ = try await store.rpc("approve_inbound_bank_transaction", [
        "p_inbound_id": .id(row.id), "p_wallet_id": .null, "p_category_id": .id(category),
        "p_accounting_date": .text(AccountingDate.string(date)), "p_amount_bigint": .text(String(amount.value)),
        "p_note": .text(note), "p_idempotency_key": .id(row.id)
    ])
}

struct BankReviewForm: View {
    let entry: BankEntry
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var amount: String
    @State private var note: String
    @State private var date: Date
    @State private var category: UUID?

    init(entry: BankEntry) {
        self.entry = entry
        _amount = State(initialValue: String(entry.amount_bigint.value))
        _note = State(initialValue: entry.description)
        _date = State(initialValue: entry.eventDate ?? Date())
        _category = State(initialValue: entry.suggested_category_id)
    }

    var body: some View {
        Form {
            TextField("Số tiền (₫)", text: $amount).keyboardType(.numberPad)
            DatePicker("Ngày ghi sổ", selection: $date, displayedComponents: .date)
            TextField("Nội dung", text: $note)
            Picker("Danh mục", selection: $category) {
                Text("Không chọn").tag(UUID?.none)
                ForEach(store.categories.filter { $0.kind == entry.kind }) { Text($0.name).tag(Optional($0.id)) }
            }
            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle("Sửa rồi duyệt")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            ToolbarItem(placement: .confirmationAction) {
                Button("Duyệt") {
                    Task { await request.run {
                        guard let value = Dong(input: amount) else { return }
                        try await approveBankEntry(store, row: entry, amount: value, category: category,
                                                   date: date, note: note)
                        dismiss()
                        await store.reload()
                    } }
                }.buttonStyle(MoneyActionStyle()).disabled(Dong(input: amount) == nil || request.busy)
            }
        }
        .interactiveDismissDisabled(request.busy)
    }
}

struct BankWebhookScreen: View {
    struct KeyInfo: Decodable {
        let key_prefix: String
        let is_active: Bool
    }

    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var request = ScreenRequest()
    @State private var keyInfo: KeyInfo?
    @State private var token: String?
    @State private var confirm = false
    @State private var copied = false

    var body: some View {
        List {
            RequestStatus(request: request)
            Section("Mã Webhook") {
                if let keyInfo {
                    LabeledContent(keyInfo.is_active ? "Đang hoạt động" : "Đã tắt", value: keyInfo.key_prefix + "…")
                }
                Button(keyInfo == nil ? "Tạo mã" : "Đổi mã") { confirm = true }.disabled(request.busy)
                if let token {
                    Button(copied ? "Đã sao chép" : "Sao chép mã mới") {
                        UIPasteboard.general.setItems([[UTType.plainText.identifier: token]], options: [
                            .localOnly: true, .expirationDate: Date().addingTimeInterval(120)
                        ])
                        copied = true
                    }
                    Text("Mã mới chỉ có thể sao chép trong lần hiển thị này.").font(.caption)
                }
            }
            Section("Phím tắt iPhone") {
                if let url = store.bankWebhookURL {
                    Text(url.absoluteString).textSelection(.enabled)
                    Text("Dùng tác vụ Lấy nội dung của URL với phương thức POST.")
                    Text("Đặt header x-webhook-token bằng mã vừa tạo. Gửi JSON với trường message chứa nội dung biến động.")
                    Text("Mở Biến động ngân hàng để kiểm tra và duyệt vào sổ.")
                }
            }
        }
        .moneyList()
        .navigationTitle("Cấu hình Webhook")
        .task { await request.run { try await load() } }
        .onChange(of: phase) { _, step in if step != .active { token = nil } }
        .confirmationDialog("Tạo mã Webhook mới?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Tạo mã mới") { Task { await request.run { try await rotate() } } }
        } message: { Text("Mã cũ sẽ mất hiệu lực. Cập nhật Phím tắt sau khi tạo mã.") }
    }

    private func load() async throws {
        let keys: [KeyInfo] = try await store.rows("user_bank_webhook_keys", [
            ("select", "key_prefix,is_active"), ("limit", "1")
        ])
        keyInfo = keys.first
    }

    private func rotate() async throws {
        let newToken = "mm_" + (try randomToken(byteCount: 21))
        let hash = SHA256.hash(data: Data(newToken.utf8)).map { String(format: "%02x", $0) }.joined()
        _ = try await store.rpc("rotate_bank_webhook_key", [
            "p_token_hash": .text(hash), "p_key_prefix": .text(String(newToken.prefix(8)))
        ])
        if phase == .active { token = newToken }
        copied = false
        try await load()
    }
}

struct BankLoanApproval: View {
    let entry: BankEntry
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var lender = ""
    @State private var purpose = ""
    @State private var origin: UUID?
    @State private var rows: [LoanEntry] = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func bankField(_ title: String, icon: String, text: Binding<String>) -> some View {
        HStack {
            Image(systemName: icon).foregroundStyle(AppTheme.accent)
            TextField(title, text: text)
        }.frame(minHeight: 44)
    }

    private var borrowing: Bool { entry.kind == .income }
    private var eligible: [LoanEntry] {
        rows.filter { $0.kind == .loan && $0.affects_outstanding && $0.loan_connection_id == nil &&
            remaining($0) >= Decimal(entry.amount_bigint.value) }
    }
    private func remaining(_ loan: LoanEntry) -> Decimal {
        rows.filter { $0.affects_outstanding && $0.loan_origin_transaction_id == loan.id }
            .reduce(Decimal(loan.amount_bigint.value)) { $0 - Decimal($1.amount_bigint.value) }
    }
    private var ready: Bool {
        borrowing ? ![lender,purpose].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                  : eligible.contains { $0.id == origin }
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                SurfaceCard(padding: 20) {
                    VStack(alignment: .leading, spacing: 12) {
                        Label(borrowing ? "Nhận tiền vay" : "Thanh toán nợ gốc",
                              systemImage: borrowing ? "arrow.down.left.circle.fill" : "arrow.up.right.circle.fill")
                            .font(.headline).foregroundStyle(entry.kind.tintColor)
                        Text(entry.amount_bigint.formatted)
                            .font(.system(.largeTitle, design: .rounded, weight: .bold).monospacedDigit())
                            .lineLimit(1).minimumScaleFactor(0.5)
                        Text(entry.description).font(.subheadline).foregroundStyle(.secondary)
                        Label(borrowing ? "Tăng dư nợ và cộng vào tổng thu" : "Giảm dư nợ và cộng vào tổng chi",
                              systemImage: "chart.bar.fill")
                            .font(.footnote.bold()).padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(entry.kind.tintColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
                    }
                }
                if borrowing {
                    SurfaceCard {
                        VStack(alignment: .leading, spacing: 14) {
                            Label("Khoản vay cá nhân", systemImage: "person.crop.circle.fill").font(.headline)
                            LenderField(name: $lender, loans: rows)
                            Divider()
                            bankField("Mục đích vay", icon: "text.alignleft", text: $purpose)
                        }
                    }
                } else {
                    Text("Chọn khoản vay cá nhân").font(.headline)
                    if eligible.isEmpty && !request.busy && request.message == nil {
                        ContentUnavailableView("Không có khoản vay phù hợp", systemImage: "creditcard",
                            description: Text("Dư nợ của khoản vay riêng tư phải đủ cho lần trả này."))
                    }
                    GroupedRows(items: eligible) { loan in
                        Button { origin = loan.id } label: {
                            SurfaceCard {
                                HStack(spacing: 12) {
                                    CategoryBadge(icon: "person.fill", color: AppTheme.accent)
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(loan.loan_lender_name ?? "Khoản vay").font(.headline)
                                        Text(loan.accounting_date + " · " + (loan.loan_purpose ?? ""))
                                            .font(.caption).foregroundStyle(.secondary)
                                        Text("Còn " + Dong.format(remaining(loan))).monospacedDigit()
                                        if origin == loan.id {
                                            Text("Sau khi trả còn " + Dong.format(remaining(loan) - Decimal(entry.amount_bigint.value)))
                                                .font(.footnote.bold()).foregroundStyle(AppTheme.income)
                                        }
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: origin == loan.id ? "checkmark.circle.fill" : "circle")
                                        .font(.title2).foregroundStyle(AppTheme.accent)
                                }
                            }
                        }
                        .buttonStyle(.plain).multilineTextAlignment(.leading)
                        .accessibilityAddTraits(origin == loan.id ? .isSelected : [])
                    }
                }
                RequestStatus(request: request, showSpinner: true)
            }.padding()
        }
        .background(AppTheme.background.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        .animation(reduceMotion ? nil : .smooth(duration: 0.22), value: origin)
        .safeAreaInset(edge: .bottom) {
            Button {
                Task { await request.run {
                    _ = try await store.rpc("approve_bank_loan_cashflow", [
                        "p_inbound": .id(entry.id), "p_origin": .id(origin),
                        "p_lender": .text(lender), "p_purpose": .text(purpose)
                    ])
                    store.cachedLoanData = nil
                    store.cachedBankEntries?.removeAll { $0.id == entry.id }
                    store.cachedBudgets.removeAll()
                    dismiss()
                    await store.reload()
                } }
            } label: {
                Label(borrowing ? "Duyệt vay và cộng vào thu" : "Duyệt trả nợ và cộng vào chi", systemImage: "checkmark")
                    .frame(maxWidth: .infinity)
            }.buttonStyle(MoneyActionStyle()).disabled(!ready || !store.online)
                .padding().background(.regularMaterial)
        }
        .disabled(request.busy)
        .interactiveDismissDisabled(request.busy)
        .task {
            if borrowing {
                rows = store.cachedLoanData?.rows ?? []
                do {
                    let names: [LoanEntry] = try await store.allRows("transactions", [
                        ("select", "id,kind,amount_bigint::text,accounting_date,affects_outstanding,loan_lender_name"),
                        ("kind", "eq.borrowed_funds"), ("order", "created_at.desc,id.desc")
                    ])
                    rows = names
                } catch is CancellationError {
                } catch {
                    request.message = "Không tải được danh sách người cho vay. Bạn có thể nhập tên."
                }
            } else {
                await request.run {
                    rows = try await store.allRows("transactions", [
                        ("select", "id,kind,amount_bigint::text,accounting_date,affects_outstanding,loan_lender_name,loan_purpose,loan_origin_transaction_id,loan_connection_id,loan_counterparty_id"),
                        ("kind", "in.(borrowed_funds,loan_principal_payment)"), ("order", "created_at.desc,id.desc")
                    ])
                }
            }
        }
    }
}
