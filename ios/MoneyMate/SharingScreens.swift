import SwiftUI

struct SharedGroup: Decodable, Identifiable, Sendable {
    let id: UUID
    let created_at: String
}

struct GroupMember: Decodable, Identifiable, Sendable {
    let user_id: UUID
    let display_name: String
    let role: String
    var id: UUID { user_id }
}

struct GroupBalance: Decodable, Identifiable, Sendable {
    let partner_id: UUID
    let amount_owed_by_me_bigint: Dong
    var id: UUID { partner_id }
}

struct GroupExpense: Decodable, Identifiable, Sendable {
    let id: UUID
    let created_by: UUID
    let payer_user_id: UUID
    let description: String
    let total_bigint: Dong
    let status: String
    let version: Int
}

struct GroupSettlement: Decodable, Identifiable, Sendable {
    let id: UUID
    let payer_id: UUID
    let receiver_id: UUID
    let amount_bigint: Dong
    let status: String
    let version: Int
}

struct PaymentRequest: Decodable, Identifiable, Sendable {
    let id: UUID
    let requester_id: UUID
    let payer_id: UUID
    let amount_bigint: Dong
    let note: String
    let due_date: String?
    let status: String
    let version: Int
}

struct SharingScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var groups: [SharedGroup] = []
    @State private var invite = ""
    @State private var createdInvite: String?

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            Section {
                NavigationLink { LoansScreen() } label: {
                    Label("Khoản vay được chia sẻ", systemImage: "person.2.fill")
                }
            }
            Section("Nhóm đang hoạt động") {
                if groups.isEmpty && !request.busy {
                    ContentUnavailableView(
                        "Chưa có nhóm chia tiền",
                        systemImage: "person.2.slash",
                        description: Text("Tạo lời mời hoặc dán mã mời để kết nối.")
                    )
                }
                ForEach(Array(groups.enumerated()), id: \.element.id) { index, group in
                    NavigationLink {
                        GroupScreen(group: group)
                    } label: {
                        HStack(spacing: 12) {
                            CategoryBadge(icon: "person.2.fill", color: AppTheme.accent, size: 36)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Nhóm \(index + 1)").font(.body.weight(.medium))
                                Text("Tạo ngày \(group.created_at.prefix(10))")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            Section("Lời mời") {
                Button {
                    Task { await request.run { createdInvite = try await makeInvite(store: store, group: nil) } }
                } label: {
                    Label("Tạo lời mời nhóm mới", systemImage: "person.badge.plus")
                }
                .disabled(request.busy)
                if let createdInvite {
                    ShareLink(item: createdInvite) {
                        Label("Chia sẻ mã mời", systemImage: "square.and.arrow.up")
                    }
                }
                TextField("Dán mã hoặc liên kết mời", text: $invite)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button {
                    Task { await request.run { try await redeem() } }
                } label: {
                    Label("Tham gia nhóm", systemImage: "link.badge.plus")
                }
                .buttonStyle(MoneyActionStyle())
                .disabled(request.busy || invite.trimmingCharacters(in: .whitespacesAndNewlines).count < 40)
            }
        }
        .moneyList()
        .navigationTitle("Chia tiền")
        .fullScreenLoading(request.busy && groups.isEmpty, message: "Đang tải nhóm…")
        .task {
            if groups.isEmpty, let cached = store.cachedGroups {
                groups = cached
            }
            await refresh()
        }
        .refreshable { await refresh() }
    }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        let fetched: [SharedGroup] = try await store.rows("connections", [
            ("select", "id,created_at"), ("status", "eq.active"), ("order", "created_at.desc,id.desc")
        ])
        groups = fetched
        store.cachedGroups = fetched
    }

    private func redeem() async throws {
        let raw = invite.trimmingCharacters(in: .whitespacesAndNewlines)
        let token = URLComponents(string: raw)?.queryItems?.first { $0.name == "invite" }?.value ?? raw
        _ = try await store.rpc("redeem_connection_invite", ["p_token": .text(token)])
        invite = ""
        try await load()
    }
}

private func makeInvite(store: MoneyMateStore, group: UUID?) async throws -> String {
    let token = try randomToken(byteCount: 32)
    var body: [String: Parameter] = ["p_token": .text(token)]
    if let group { body["p_connection_id"] = .id(group) }
    _ = try await store.rpc(group == nil ? "create_connection_invite" : "create_connection_member_invite", body)
    return token
}

struct GroupScreen: View {
    let group: SharedGroup
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var members: [GroupMember] = []
    @State private var balances: [GroupBalance] = []
    @State private var expenses: [GroupExpense] = []
    @State private var settlements: [GroupSettlement] = []
    @State private var paymentRequests: [PaymentRequest] = []
    @State private var invite: String?
    @State private var form: GroupForm?
    @State private var leaving = false

    private var owner: UUID? { store.session?.user.id }

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            Section("Thành viên") {
                ForEach(members) { member in
                    HStack(spacing: 10) {
                        CategoryBadge(
                            icon: member.id == owner ? "person.crop.circle.fill.badge.checkmark" : "person.fill",
                            color: member.id == owner ? AppTheme.accent : AppTheme.info,
                            size: 32
                        )
                        Text(member.display_name).font(.body.weight(.medium))
                        Spacer()
                        if member.id == owner {
                            Text("Bạn")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AppTheme.accent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(AppTheme.accent.opacity(0.14), in: Capsule())
                        }
                    }
                }
                Button {
                    Task { await request.run { invite = try await makeInvite(store: store, group: group.id) } }
                } label: {
                    Label("Mời thêm thành viên", systemImage: "person.badge.plus")
                }
                .disabled(request.busy || members.count >= 20)
                if let invite { ShareLink(item: invite) { Label("Chia sẻ mã mời", systemImage: "square.and.arrow.up") } }
            }
            Section("Công nợ đã xác nhận") {
                if balances.isEmpty { Text("Chưa có công nợ.").foregroundStyle(.secondary) }
                ForEach(balances) { balance in
                    let owed = balance.amount_owed_by_me_bigint.value > 0
                    HStack(spacing: 10) {
                        CategoryBadge(
                            icon: owed ? "arrow.up.right.circle.fill" : "arrow.down.left.circle.fill",
                            color: owed ? AppTheme.expense : AppTheme.income,
                            size: 32
                        )
                        Text(memberName(balance.id)).font(.body.weight(.medium))
                        Spacer()
                        Text(balance.amount_owed_by_me_bigint.formatted)
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                            .foregroundStyle(owed ? AppTheme.expense : AppTheme.income)
                    }
                    if owed {
                        Button {
                            form = .settlement(balance)
                        } label: {
                            Label("Đề xuất thanh toán cho \(memberName(balance.id))", systemImage: "paperplane.fill")
                        }
                    }
                }
            }
            Section("Khoản chi chung") {
                Button("Ghi khoản chi chung", systemImage: "plus.circle.fill") { form = .expense }
                    .disabled(members.count < 2)
                ForEach(expenses) { expense in
                    NavigationLink {
                        ExpenseDetail(expense: expense, members: members)
                    } label: {
                        HStack(spacing: 10) {
                            CategoryBadge(icon: "receipt.fill", color: AppTheme.accent, size: 32)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(expense.description).font(.body.weight(.medium))
                                Text(statusLabel(expense.status)).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(expense.total_bigint.formatted)
                                .font(.subheadline.weight(.semibold).monospacedDigit())
                        }
                    }
                }
            }
            Section("Thanh toán công nợ") {
                ForEach(settlements) { item in
                    VStack(alignment: .leading, spacing: 8) {
                        LabeledContent("\(memberName(item.payer_id)) → \(memberName(item.receiver_id))",
                                       value: item.amount_bigint.formatted)
                        Text(statusLabel(item.status)).font(.caption)
                        if item.status == "pending" && item.receiver_id == owner {
                            Button("Xác nhận đã nhận") { resolveSettlement(item, approve: true) }
                            Button("Từ chối") { resolveSettlement(item, approve: false) }
                        }
                    }
                }
            }
            Section("Yêu cầu thanh toán") {
                Button("Gửi yêu cầu thanh toán", systemImage: "plus") { form = .request }.disabled(members.count < 2)
                ForEach(paymentRequests) { item in
                    VStack(alignment: .leading, spacing: 8) {
                        LabeledContent(item.note, value: item.amount_bigint.formatted)
                        Text("\(memberName(item.requester_id)) → \(memberName(item.payer_id)) · \(statusLabel(item.status))")
                            .font(.caption).foregroundStyle(.secondary)
                        if let due = item.due_date { Text("Hạn \(due)").font(.caption) }
                        if item.status == "pending" && item.payer_id == owner {
                            Button("Chấp nhận yêu cầu") { resolvePayment(item, action: "accept") }
                            Button("Từ chối yêu cầu") { resolvePayment(item, action: "decline") }
                        }
                        if item.status == "pending" && item.requester_id == owner {
                            Button("Hủy yêu cầu", role: .destructive) { resolvePayment(item, action: "cancel") }
                        }
                    }
                }
            }
            Button("Rời hoặc đóng nhóm", role: .destructive) { leaving = true }.disabled(request.busy)
        }
        .moneyList()
        .navigationTitle("Nhóm chia tiền")
        .fullScreenLoading(request.busy && members.isEmpty, message: "Đang tải thông tin nhóm…")
        .task {
            if members.isEmpty, let cached = store.cachedGroupDetails[group.id] {
                members = cached.members
                balances = cached.balances
                expenses = cached.expenses
                settlements = cached.settlements
                paymentRequests = cached.requests
            }
            await refresh()
        }
        .refreshable { await refresh() }
        .sheet(item: $form, onDismiss: { Task { await refresh() } }) { form in
            NavigationStack {
                switch form {
                case .expense: GroupExpenseForm(group: group, members: members)
                case .settlement, .request: GroupPaymentForm(group: group, members: members, mode: form)
                }
            }
        }
        .confirmationDialog("Rời hoặc đóng nhóm chia tiền?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Xác nhận", role: .destructive) {
                Task { await request.run {
                    _ = try await store.rpc("leave_connection", ["p_connection_id": .id(group.id)])
                    dismiss()
                } }
            }
        }
    }

    private func memberName(_ id: UUID) -> String {
        members.first { $0.id == id }?.display_name ?? "Thành viên"
    }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        let filter = ("connection_id", "eq." + group.id.uuidString)
        let order = ("order", "created_at.desc,id.desc")
        async let roster: [GroupMember] = store.rows("connection_members", [
            ("select", "user_id,display_name,role"), filter, ("order", "joined_at.asc,user_id.asc")
        ])
        async let debt: [GroupBalance] = store.rows("connection_balances", [
            ("select", "partner_id,amount_owed_by_me_bigint::text"), filter
        ])
        async let bills: [GroupExpense] = store.rows("shared_expenses", [
            ("select", "id,created_by,payer_user_id,description,total_bigint::text,status,version"), filter, order
        ])
        async let payments: [GroupSettlement] = store.rows("settlements", [
            ("select", "id,payer_id,receiver_id,amount_bigint::text,status,version"), filter, order
        ])
        async let requests: [PaymentRequest] = store.rows("payment_requests", [
            ("select", "id,requester_id,payer_id,amount_bigint::text,note,due_date,status,version"), filter, order
        ])
        (members, balances, expenses, settlements, paymentRequests) = try await (roster, debt, bills, payments, requests)
        store.cachedGroupDetails[group.id] = (members, balances, expenses, settlements, paymentRequests)
    }

    private func resolveSettlement(_ item: GroupSettlement, approve: Bool) {
        Task { await request.run {
            _ = try await store.rpc("resolve_group_settlement", [
                "p_settlement_id": .id(item.id), "p_expected_version": .integer(item.version),
                "p_approve": .bool(approve)
            ])
            try await load()
        } }
    }

    private func resolvePayment(_ item: PaymentRequest, action: String) {
        Task { await request.run {
            _ = try await store.rpc("resolve_payment_request", [
                "p_request_id": .id(item.id), "p_expected_version": .integer(item.version), "p_action": .text(action)
            ])
            try await load()
        } }
    }
}

func statusLabel(_ status: String) -> String {
    switch status {
    case "pending": "Chờ xác nhận"
    case "approved", "confirmed": "Đã xác nhận"
    case "accepted": "Đã chấp nhận"
    case "rejected", "declined": "Đã từ chối"
    case "disputed": "Cần trao đổi"
    case "cancelled": "Đã hủy"
    default: status
    }
}

enum GroupForm: Identifiable {
    case expense, settlement(GroupBalance), request

    var id: String {
        switch self {
        case .expense: "expense"
        case .settlement(let balance): balance.id.uuidString
        case .request: "request"
        }
    }
}

struct ExpenseDetail: View {
    struct Allocation: Decodable, Identifiable {
        let id: UUID
        let participant_id: UUID
        let amount_bigint: Dong
    }

    struct Item: Decodable, Identifiable {
        let id: UUID
        let name: String
        let final_total_bigint: Dong
    }

    struct Approval: Decodable { let participant_id: UUID }

    let expense: GroupExpense
    let members: [GroupMember]
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var allocations: [Allocation] = []
    @State private var items: [Item] = []
    @State private var approvals: [Approval] = []
    @State private var action: String?

    var body: some View {
        List {
            MoneyDetailHeader(title: "Chi chung", amount: expense.total_bigint.formatted,
                              subtitle: statusLabel(expense.status), icon: "person.2.fill")
            RequestStatus(request: request)
            Section("Từng món") {
                ForEach(items) { item in LabeledContent(item.name, value: item.final_total_bigint.formatted) }
            }
            Section("Phần chia") {
                ForEach(allocations) { allocation in
                    LabeledContent(members.first { $0.id == allocation.participant_id }?.display_name ?? "Thành viên",
                                   value: allocation.amount_bigint.formatted)
                }
            }
            if expense.status == "pending", let owner = store.session?.user.id {
                if owner == expense.created_by {
                    Button("Hủy đề nghị chia", role: .destructive) { action = "cancel" }
                } else if allocations.contains(where: { $0.participant_id == owner }),
                          !approvals.contains(where: { $0.participant_id == owner }) {
                    Button("Xác nhận phần chia", systemImage: "checkmark.circle.fill") { action = "approve" }
                    Button("Yêu cầu trao đổi", systemImage: "bubble.left.and.bubble.right") { action = "dispute" }
                }
            }
        }
        .moneyList()
        .navigationTitle(expense.description)
        .task { await request.run { try await load() } }
        .refreshable { await request.run { try await load() } }
        .confirmationDialog("Xác nhận thao tác với khoản chi?", isPresented: Binding(
            get: { action != nil }, set: { if !$0 { action = nil } }
        ), presenting: action) { value in
            Button("Xác nhận") { Task { await request.run { try await resolve(value) } } }
        }
    }

    private func load() async throws {
        let key = "eq." + expense.id.uuidString
        let filter = ("shared_expense_id", key)
        async let itemRows: [Item] = store.rows("shared_expense_items", [
            ("select", "id,name,final_total_bigint::text"), filter
        ])
        async let allocationRows: [Allocation] = store.rows("expense_allocations", [
            ("select", "id,participant_id,amount_bigint::text"), filter
        ])
        async let approvalRows: [Approval] = store.rows("shared_expense_approvals", [
            ("select", "participant_id"), ("expense_id", key)
        ])
        (items, allocations, approvals) = try await (itemRows, allocationRows, approvalRows)
    }

    private func resolve(_ action: String) async throws {
        var body: [String: Parameter] = ["p_expense_id": .id(expense.id), "p_expected_version": .integer(expense.version)]
        if action == "dispute" { body["p_note"] = .text("") }
        _ = try await store.rpc(action + "_shared_expense", body)
        dismiss()
    }
}

struct GroupExpenseForm: View {
    let group: SharedGroup
    let members: [GroupMember]
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var description = ""
    @State private var day = Date()
    @State private var category: UUID?
    @State private var lines: [BillLine]
    @State private var commandID = UUID()
    @State private var locked = false

    init(group: SharedGroup, members: [GroupMember]) {
        self.group = group
        self.members = members
        _lines = State(initialValue: [BillLine(selected: Set(members.map(\.id)))])
    }

    var body: some View {
        Form {
            Section("Thông tin") {
                TextField("Nội dung", text: $description)
                ReceiptOCRPicker { suggestion in
                    if description.isEmpty, let merchant = suggestion.merchant { description = merchant }
                    if let date = suggestion.date { day = date }
                    if lines.count == 1, lines[0].name.isEmpty, lines[0].price.isEmpty, !suggestion.items.isEmpty {
                        lines = suggestion.items.map { draft in
                            BillLine(name: draft.name, quantity: draft.quantity, price: draft.price,
                                     selected: Set(members.map(\.id)))
                        }
                    }
                }
                DatePicker("Ngày ghi sổ", selection: $day, displayedComponents: .date)
                Picker("Danh mục", selection: $category) {
                    Text("Không chọn").tag(UUID?.none)
                    ForEach(store.categories.filter { $0.kind == .expense }) { Text($0.name).tag(Optional($0.id)) }
                }
            }.disabled(locked || request.busy)
            Section("Món hoặc khoản chi") {
                ForEach($lines) { $line in
                    TextField("Tên món", text: $line.name).font(.headline)
                    TextField("Số lượng", text: $line.quantity).keyboardType(.decimalPad)
                    TextField("Đơn giá (₫)", text: $line.price).keyboardType(.numberPad)
                    Picker("Cách chia", selection: $line.mode) {
                        ForEach(SplitMode.allCases) { Text($0.rawValue).tag($0) }
                    }
                    ForEach(members) { member in
                        Toggle(member.display_name, isOn: Binding(
                            get: { line.selected.contains(member.id) },
                            set: { selected in
                                if selected { line.selected.insert(member.id) }
                                else { line.selected.remove(member.id) }
                            }
                        ))
                        if line.mode != .equal && line.selected.contains(member.id) {
                            TextField(line.mode == .percentage ? "Tỷ lệ (%)" : "Phần chia (₫)", text: Binding(
                                get: { line.shares[member.id, default: ""] },
                                set: { line.shares[member.id] = $0 }
                            )).keyboardType(line.mode == .percentage ? .decimalPad : .numberPad)
                        }
                    }
                    if let (_, amount) = try? line.payload(), let shares = try? line.allocate(amount) {
                        LabeledContent("Tổng món", value: Dong(amount).formatted)
                        ForEach(shares, id: \.id) { share in
                            LabeledContent(members.first { $0.id == share.id }?.display_name ?? "Thành viên",
                                           value: Dong(share.amount).formatted)
                        }
                    }
                    if lines.count > 1 {
                        Button("Bỏ món", role: .destructive) { lines.removeAll { $0.id == line.id } }
                    }
                }.disabled(locked || request.busy)
            }
            Button("Thêm món") { lines.append(BillLine(selected: Set(members.map(\.id)))) }
                .disabled(locked || request.busy)
            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle("Ghi khoản chi chung")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            ToolbarItem(placement: .confirmationAction) {
                Button(locked ? "Thử lại" : "Lưu") { Task { await request.run { try await save() } } }
                    .buttonStyle(.glassProminent).disabled(request.busy)
            }
        }
        .interactiveDismissDisabled(request.busy)
    }

    private func save() async throws {
        let title = description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw SplitError.input }
        let itemRows = try lines.map { try $0.payload() }
        var total: Int64 = 0
        for (_, amount) in itemRows {
            let result = total.addingReportingOverflow(amount)
            guard !result.overflow else { throw SplitError.total }
            total = result.partialValue
        }
        let date = AccountingDate.string(day)
        locked = true
        do {
            _ = try await store.rpc("create_shared_group_expense", [
                "p_connection_id": .id(group.id), "p_wallet_id": .null, "p_description": .text(title),
                "p_occurred_at": .text(AccountingDate.noon(on: date)), "p_accounting_date": .text(date),
                "p_category_id": .id(category), "p_items": .array(itemRows.map { $0.0 }),
                "p_idempotency_key": .id(commandID)
            ])
        } catch let error as AppError {
            if !error.retryable { locked = false }
            throw error
        }
        dismiss()
        await store.reload()
    }
}

struct GroupPaymentForm: View {
    let group: SharedGroup
    let members: [GroupMember]
    let mode: GroupForm
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var recipient: UUID?
    @State private var amount = ""
    @State private var note = ""
    @State private var hasDue = false
    @State private var due = Date()
    @State private var initiatedAt = Date()
    @State private var commandID = UUID()
    @State private var locked = false

    private var settlement: GroupBalance? {
        if case .settlement(let value) = mode { return value }
        return nil
    }

    var body: some View {
        Form {
            Group {
                if let settlement {
                    LabeledContent("Người nhận", value: members.first { $0.id == settlement.id }?.display_name ?? "Thành viên")
                    LabeledContent("Còn nợ", value: settlement.amount_owed_by_me_bigint.formatted)
                } else {
                    Picker("Người được yêu cầu", selection: $recipient) {
                        Text("Chọn thành viên").tag(UUID?.none)
                        ForEach(members.filter { $0.id != store.session?.user.id }) {
                            Text($0.display_name).tag(Optional($0.id))
                        }
                    }
                    TextField("Nội dung", text: $note)
                    Toggle("Có hạn thanh toán", isOn: $hasDue)
                    if hasDue { DatePicker("Hạn thanh toán", selection: $due, displayedComponents: .date) }
                }
                TextField("Số tiền (₫)", text: $amount).keyboardType(.numberPad)
            }.disabled(locked || request.busy)
            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle(settlement == nil ? "Yêu cầu thanh toán" : "Đề xuất thanh toán")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            ToolbarItem(placement: .confirmationAction) {
                Button(locked ? "Thử lại" : "Gửi") { Task { await request.run { try await send() } } }
                    .buttonStyle(.glassProminent)
                    .disabled(request.busy || Dong(input: amount) == nil)
            }
        }
        .interactiveDismissDisabled(request.busy)
    }

    private func send() async throws {
        guard let value = Dong(input: amount) else { return }
        let operation: String
        var payload: [String: Parameter] = ["p_connection_id": .id(group.id), "p_idempotency_key": .id(commandID)]
        if let settlement {
            guard value.value <= settlement.amount_owed_by_me_bigint.value else { throw AppError.request(422) }
            operation = "create_group_settlement"
            let now = initiatedAt
            payload["p_receiver_id"] = .id(settlement.id)
            payload["p_wallet_id"] = .null
            payload["p_amount_bigint"] = .text(String(value.value))
            payload["p_occurred_at"] = .text(now.ISO8601Format())
            payload["p_accounting_date"] = .text(AccountingDate.string(now))
        } else {
            let content = note.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let recipient, !content.isEmpty else { throw AppError.request(422) }
            operation = "create_payment_request"
            payload["p_payer_id"] = .id(recipient)
            payload["p_amount"] = .text(String(value.value))
            payload["p_note"] = .text(content)
            payload["p_due_date"] = hasDue ? .text(AccountingDate.string(due)) : .null
        }
        locked = true
        do { _ = try await store.rpc(operation, payload) }
        catch let error as AppError {
            if !error.retryable { locked = false }
            throw error
        }
        dismiss()
    }
}
