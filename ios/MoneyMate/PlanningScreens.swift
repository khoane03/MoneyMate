import SwiftUI

struct PlannedExpense: Decodable, Identifiable {
    let id: UUID
    let amount_bigint: Dong
    let expected_date: String
    let category_id: UUID?
    let note: String
    let reminder_days: Int
    let status: String
    let version: Int

    var statusLabel: String {
        switch status {
        case "planned":
            expected_date < AccountingDate.string(Date()) ? "Quá hạn" : "Đang dự kiến"
        case "converted": "Đã chi"
        case "cancelled": "Đã hủy"
        case "skipped": "Đã bỏ qua"
        default: status
        }
    }

    var statusColor: Color {
        switch status {
        case "planned":
            expected_date < AccountingDate.string(Date()) ? AppTheme.expense : AppTheme.info
        case "converted": AppTheme.income
        case "cancelled", "skipped": AppTheme.neutral
        default: AppTheme.neutral
        }
    }

    var statusIcon: String {
        switch status {
        case "planned":
            expected_date < AccountingDate.string(Date()) ? "exclamationmark.circle.fill" : "clock.fill"
        case "converted": "checkmark.circle.fill"
        case "cancelled": "xmark.circle.fill"
        case "skipped": "forward.circle.fill"
        default: "circle"
        }
    }

    static let fields = "id,amount_bigint::text,expected_date,category_id,note,reminder_days,status,version"
}

struct PlannedScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var plans: [PlannedExpense] = []
    @State private var form: PlanFormMode?
    @State private var statusChange: (PlannedExpense, String)?

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            if !store.snapshot.pendingPlans.isEmpty {
                Section("Đang chờ đồng bộ") {
                    ForEach(store.snapshot.pendingPlans) { plan in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 12) {
                                CategoryBadge(icon: "clock.arrow.circlepath", color: AppTheme.warning, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(plan.note.isEmpty ? "Khoản chi dự kiến" : plan.note).fontWeight(.medium)
                                    Label(plan.blocked ? "Cần xử lý đồng bộ" : "Chờ đồng bộ", systemImage: "icloud.and.arrow.up")
                                        .font(.caption).foregroundStyle(AppTheme.warning)
                                }
                                Spacer()
                                Text(plan.amount.formatted).font(.subheadline.weight(.semibold).monospacedDigit())
                            }
                            Button("Thử đồng bộ lại") { Task { await request.run {
                                try store.retryPlan(plan.id)
                                await store.reload()
                                try await load()
                            } } }.disabled(store.syncing || !store.online || request.busy)
                        }
                    }
                }
            }
            if plans.isEmpty && store.snapshot.pendingPlans.isEmpty && !request.busy && request.message == nil {
                ContentUnavailableView("Chưa có khoản chi dự kiến", systemImage: "calendar.badge.clock")
            }
            ForEach(plans) { plan in
                let cat = store.categories.first { $0.id == plan.category_id }
                HStack(spacing: 12) {
                    CategoryBadge(
                        icon: CategoryIcon.symbol(for: cat?.name, kind: .expense),
                        color: plan.statusColor,
                        size: 36
                    )
                    VStack(alignment: .leading, spacing: 4) {
                        Text(plan.note.isEmpty ? (cat?.name ?? "Khác") : plan.note)
                            .font(.body.weight(.medium))
                        HStack(spacing: 6) {
                            Label(plan.statusLabel, systemImage: plan.statusIcon)
                                .foregroundStyle(plan.statusColor)
                            Text("· \(plan.expected_date)")
                                .foregroundStyle(.secondary)
                        }
                        .font(.caption)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 4) {
                        Text(plan.amount_bigint.formatted)
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                        Menu {
                            if plan.status == "planned" {
                                Button("Ghi nhận đã chi", systemImage: "checkmark.circle") { form = .convert(plan) }
                                Button("Sửa hoặc dời ngày", systemImage: "pencil") { form = .edit(plan) }
                                Button("Bỏ qua", systemImage: "forward") { statusChange = (plan, "skipped") }
                                Button("Hủy khoản dự kiến", systemImage: "xmark.circle", role: .destructive) { statusChange = (plan, "cancelled") }
                            } else if ["skipped", "cancelled"].contains(plan.status) {
                                Button("Khôi phục", systemImage: "arrow.uturn.backward") { statusChange = (plan, "planned") }
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle.fill")
                                .font(.title3)
                                .foregroundStyle(AppTheme.accent)
                                .frame(minWidth: 44, minHeight: 44)
                                .accessibilityLabel("Tùy chọn khoản dự kiến")
                        }
                        .disabled(request.busy || plan.status == "converted")
                    }
                }
                .padding(.vertical, 2)
            }
        }
        .moneyList()
        .navigationTitle("Khoản chi dự kiến")
        .fullScreenLoading(request.busy && plans.isEmpty && store.snapshot.pendingPlans.isEmpty, message: "Đang tải khoản dự kiến…")
        .toolbar {
            Button("Thêm khoản dự kiến", systemImage: "plus") { form = .create }
                .labelStyle(.iconOnly).buttonStyle(.glassProminent)
        }
        .sheet(item: $form, onDismiss: { Task { await refresh() } }) { mode in
            NavigationStack { PlanForm(mode: mode) }
        }
        .confirmationDialog("Cập nhật trạng thái khoản dự kiến?", isPresented: Binding(
            get: { statusChange != nil }, set: { if !$0 { statusChange = nil } }
        ), presenting: statusChange) { selection in
            Button("Xác nhận") {
                Task { await request.run {
                    _ = try await store.rpc("set_planned_expense_status", [
                        "p_id": .id(selection.0.id), "p_expected_version": .integer(selection.0.version),
                        "p_status": .text(selection.1)
                    ])
                    try await load()
                } }
            }
        }
        .task(id: store.snapshot.pendingPlans.map(\.id)) {
            if plans.isEmpty, let cached = store.cachedPlannedExpenses {
                plans = cached
            }
            if store.online { await refresh() }
        }
        .refreshable {
            await store.reload()
            if store.online { await refresh() }
        }
    }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        let fetched: [PlannedExpense] = try await store.allRows("planned_expenses", [
            ("select", PlannedExpense.fields), ("order", "expected_date.asc,id.asc")
        ])
        plans = fetched
        store.cachedPlannedExpenses = fetched
    }
}

enum PlanFormMode: Identifiable {
    case create, edit(PlannedExpense), convert(PlannedExpense)

    var id: String {
        switch self {
        case .create: "create"
        case .edit(let item): "edit-" + item.id.uuidString
        case .convert(let item): "convert-" + item.id.uuidString
        }
    }

    var title: String {
        switch self {
        case .create: "Thêm khoản dự kiến"
        case .edit: "Sửa khoản dự kiến"
        case .convert: "Ghi nhận đã chi"
        }
    }

    var plan: PlannedExpense? {
        switch self {
        case .create: nil
        case .edit(let item), .convert(let item): item
        }
    }

    var converting: Bool {
        if case .convert = self { return true }
        return false
    }
}

struct PlanForm: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var amount: String
    @State private var note: String
    @State private var day: Date
    @State private var category: UUID?
    @State private var reminder: Int
    @State private var id = UUID()
    @State private var commandID = UUID()
    @State private var locked = false
    let mode: PlanFormMode

    init(mode: PlanFormMode) {
        self.mode = mode
        let plan = mode.plan
        _amount = State(initialValue: plan.map { String($0.amount_bigint.value) } ?? "")
        _note = State(initialValue: plan?.note ?? "")
        let initialDate = plan.flatMap { ISO8601DateFormatter().date(from: AccountingDate.noon(on: $0.expected_date)) }
        _day = State(initialValue: mode.converting ? Date() : initialDate ?? Date())
        _category = State(initialValue: plan?.category_id)
        _reminder = State(initialValue: plan?.reminder_days ?? 0)
    }

    var body: some View {
        Form {
            Group {
                TextField("Nội dung", text: $note)
                HStack {
                    Image(systemName: "dongsign.circle.fill").foregroundStyle(AppTheme.accent)
                    TextField("Số tiền (₫)", text: $amount).keyboardType(.numberPad)
                        .font(.title3.bold().monospacedDigit())
                }
                if let value = Dong(input: amount) {
                    Text(value.formatted).font(.subheadline.bold().monospacedDigit()).foregroundStyle(AppTheme.accent)
                }
                DatePicker(mode.converting ? "Ngày ghi sổ" : "Ngày dự kiến", selection: $day, displayedComponents: .date)
                Picker("Danh mục", selection: $category) {
                    Label("Khác", systemImage: "square.grid.2x2.fill").tag(UUID?.none)
                    ForEach(store.categories.filter { $0.kind == .expense }) { item in
                        Label(item.name, systemImage: CategoryIcon.symbol(for: item.name, kind: .expense)).tag(Optional(item.id))
                    }
                }
                if !mode.converting {
                    Stepper("Nhắc trước \(reminder) ngày", value: $reminder, in: 0...30)
                }
            }.disabled(locked || request.busy)
            if !store.online {
                Label(mode.plan == nil ? "Khoản dự kiến sẽ đồng bộ khi có mạng." : "Cần mạng để cập nhật khoản dự kiến.",
                      systemImage: "wifi.slash")
            }
            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle(mode.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            ToolbarItem(placement: .confirmationAction) {
                Button(locked ? "Thử lại" : "Lưu") { Task { await request.run { try await save() } } }
                    .buttonStyle(.glassProminent).disabled(request.busy || Dong(input: amount) == nil || (mode.plan != nil && !store.online))
            }
        }
        .interactiveDismissDisabled(request.busy)
    }

    private func save() async throws {
        guard let value = Dong(input: amount) else { return }
        let date = AccountingDate.string(day)
        var payload: [String: Parameter] = [
            "p_amount_bigint": .text(String(value.value)), "p_category_id": .id(category),
            "p_wallet_id": .null, "p_note": .text(note.trimmingCharacters(in: .whitespacesAndNewlines))
        ]
        let operation: String
        switch mode {
        case .create:
            let plan = PendingPlan(id: id, commandID: commandID, amount: value, date: date, categoryID: category,
                                   note: note.trimmingCharacters(in: .whitespacesAndNewlines), reminderDays: reminder)
            try store.recordPlan(plan)
            dismiss()
            await store.reload()
            return
        case .edit(let plan):
            operation = "update_planned_expense"
            payload["p_id"] = .id(plan.id)
            payload["p_expected_version"] = .integer(plan.version)
            payload["p_expected_date"] = .text(date)
            payload["p_reminder_days"] = .integer(reminder)
        case .convert(let plan):
            operation = "convert_planned_expense"
            payload["p_id"] = .id(plan.id)
            payload["p_expected_version"] = .integer(plan.version)
            payload["p_accounting_date"] = .text(date)
            payload["p_occurred_at"] = .text(AccountingDate.noon(on: date))
            payload["p_idempotency_key"] = .id(commandID)
        }
        locked = true
        do {
            _ = try await store.rpc(operation, payload)
        } catch let error as AppError {
            if !error.retryable { locked = false }
            throw error
        }
        dismiss()
        await store.reload()
    }
}

struct MonthlyBudget: Decodable, Identifiable {
    let id: UUID
    let category_id: UUID?
    let limit_bigint: Dong
}

/// Each saved envelope contributes once to the total. Principal is a separate cash outflow.
struct MonthlyAllocation {
    struct Amounts {
        var limit: Decimal = 0
        var actual: Decimal = 0
        var planned: Decimal = 0
        var projected: Decimal { actual + planned }
    }

    private(set) var total = Amounts()
    private(set) var categories: [UUID?: Amounts] = [:]
    private(set) var principal: Decimal = 0

    init(budgets: [MonthlyBudget], entries: [Transaction], plans: [PlannedExpense]) {
        for budget in budgets {
            let amount = Decimal(budget.limit_bigint.value)
            categories[budget.category_id, default: Amounts()].limit += amount
            total.limit += amount
        }
        for item in entries {
            total.actual += item.spending
            switch item.kind {
            case .repayment: principal += item.spending
            case .expense: categories[item.categoryID, default: Amounts()].actual += item.spending
            default: break
            }
        }
        for plan in plans where plan.status == "planned" {
            let amount = Decimal(plan.amount_bigint.value)
            categories[plan.category_id, default: Amounts()].planned += amount
            total.planned += amount
        }
    }
}

private struct BudgetMeter: View {
    let title: String
    let icon: String
    let amounts: MonthlyAllocation.Amounts
    var summary = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func progress(_ value: Decimal) -> Double {
        guard amounts.limit > 0 else { return 0 }
        return NSDecimalNumber(decimal: min(value, amounts.limit) / amounts.limit).doubleValue
    }

    var body: some View {
        let remaining = amounts.limit - amounts.projected
        let tint = remaining < 0 ? AppTheme.expense : AppTheme.accent
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                CategoryBadge(icon: icon, color: tint, size: summary ? 46 : 36)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(summary ? .headline : .subheadline.bold())
                    Text(Dong.format(amounts.limit))
                        .font(summary ? .title2.bold() : .body.weight(.semibold))
                        .monospacedDigit()
                        .minimumScaleFactor(0.72)
                        .contentTransition(.numericText())
                }
                Spacer()
                if amounts.limit > 0 {
                    Text((amounts.projected / amounts.limit).formatted(.percent.precision(.fractionLength(0))))
                        .font(.caption.bold().monospacedDigit())
                        .padding(.horizontal, 9).padding(.vertical, 5)
                        .foregroundStyle(tint).background(tint.opacity(0.12), in: Capsule())
                        .accessibilityLabel("Tỷ lệ dự phóng")
                        .accessibilityValue((amounts.projected / amounts.limit).formatted(.percent.precision(.fractionLength(0))))
                }
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(AppTheme.surfaceMuted)
                    Capsule().fill(tint.opacity(0.35)).frame(width: proxy.size.width * progress(amounts.projected))
                    Capsule().fill(tint).frame(width: proxy.size.width * progress(amounts.actual))
                }
            }
            .frame(height: summary ? 10 : 7)
            .accessibilityHidden(true)

            LabeledContent("Đã chi", value: Dong.format(amounts.actual))
            if amounts.planned > 0 {
                LabeledContent("Dự kiến", value: Dong.format(amounts.planned))
                LabeledContent("Tổng dự phóng", value: Dong.format(amounts.projected))
            }
            LabeledContent {
                Text(Dong.format(abs(remaining))).bold().foregroundStyle(tint)
            } label: {
                Label(remaining < 0 ? "Vượt mức" : "Còn lại",
                      systemImage: remaining < 0 ? "exclamationmark.triangle.fill" : "wallet.bifold.fill")
            }
        }
        .font(.subheadline.monospacedDigit())
        .padding(.vertical, 6)
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: amounts.projected)
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: amounts.limit)
    }
}

struct BudgetScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var date = Date()
    @State private var budgets: [MonthlyBudget] = []
    @State private var plans: [PlannedExpense] = []
    @State private var entries: [Transaction] = []
    @State private var limit = ""
    @State private var category: UUID?

    private var month: String { String(AccountingDate.string(date).prefix(7)) }

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            Section {
                DatePicker("Tháng ngân sách", selection: $date, displayedComponents: .date)
            }
            if budgets.isEmpty && !request.busy && request.message == nil {
                ContentUnavailableView("Chưa đặt ngân sách", systemImage: "gauge.with.dots.needle.50percent")
            }
            if !budgets.isEmpty {
                let allocation = MonthlyAllocation(budgets: budgets, entries: entries, plans: plans)
                Section {
                    BudgetMeter(title: "Ngân sách chung", icon: "chart.pie.fill", amounts: allocation.total, summary: true)
                    if allocation.principal > 0 {
                        LabeledContent("Trong đó trả nợ", value: Dong.format(allocation.principal))
                            .font(.subheadline.monospacedDigit())
                    }
                } footer: {
                    Text("Tổng hạn mức của các danh mục và mục Khác. Đã chi bao gồm cả trả nợ.")
                }
                Section("Theo danh mục") {
                    ForEach(budgets) { budget in
                        let name = store.categories.first { $0.id == budget.category_id }?.name ?? "Khác"
                        if let amounts = allocation.categories[budget.category_id] {
                            BudgetMeter(title: name, icon: CategoryIcon.symbol(for: name, kind: .expense), amounts: amounts)
                        }
                    }
                }
                let unallocated = allocation.categories.filter { $0.value.limit == 0 }
                if !unallocated.isEmpty {
                    Section("Chưa đặt hạn mức · Đã chi và dự kiến") {
                        ForEach(unallocated.keys.sorted { ($0?.uuidString ?? "") < ($1?.uuidString ?? "") }, id: \.self) { key in
                            let title = store.categories.first { $0.id == key }?.name ?? "Khác"
                            LabeledContent(title, value: Dong.format(unallocated[key]?.projected ?? 0))
                                .monospacedDigit()
                        }
                    }
                }
            }
            Section("Đặt hạn mức") {
                Picker("Danh mục", selection: $category) {
                    Label("Khác", systemImage: "square.grid.2x2.fill").tag(UUID?.none)
                    ForEach(store.categories.filter { $0.kind == .expense }) { item in
                        Label(item.name, systemImage: CategoryIcon.symbol(for: item.name, kind: .expense))
                            .tag(Optional(item.id))
                    }
                }
                if let existing = budgets.first(where: { $0.category_id == category }) {
                    LabeledContent("Hạn mức hiện tại", value: existing.limit_bigint.formatted)
                        .font(.subheadline.monospacedDigit())
                }
                HStack {
                    Image(systemName: "dongsign.circle.fill").foregroundStyle(AppTheme.accent)
                    TextField("Hạn mức (₫)", text: $limit).keyboardType(.numberPad)
                        .font(.title3.bold().monospacedDigit())
                }
                Button("Lưu hạn mức", systemImage: "checkmark.circle.fill") { Task { await request.run { try await save() } } }
                    .buttonStyle(MoneyActionStyle())
                    .disabled(!store.online || request.busy || Dong(input: limit) == nil)
            }
        }
        .moneyList()
        .navigationTitle("Ngân sách")
        .fullScreenLoading(request.busy && budgets.isEmpty, message: "Đang tải ngân sách…")
        .task(id: month) {
            if let cached = store.cachedBudgets[month] {
                budgets = cached.budgets
                plans = cached.plans
                entries = cached.entries
            } else {
                budgets = []
                entries = []
                plans = []
            }
            await refresh()
        }
        .refreshable { await refresh() }
    }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        let requested = month
        async let limits: [MonthlyBudget] = store.allRows("budgets", [
            ("order", "limit_bigint.desc,id.asc"),
            ("select", "id,category_id,limit_bigint::text"), ("period_start", "eq." + requested + "-01")
        ])
        async let planRows: [PlannedExpense] = store.allRows("planned_expenses", [
            ("select", PlannedExpense.fields), ("status", "eq.planned"), ("order", "expected_date.asc,id.asc"),
            ("expected_date", "gte." + requested + "-01"), ("expected_date", "lt." + nextMonth(requested))
        ])
        async let ledger = store.reportEntries(month: requested)
        let result = try await (limits, planRows, ledger)
        guard requested == month, !Task.isCancelled else { return }
        (budgets, plans, entries) = result
        store.cachedBudgets[requested] = result
    }

    private func nextMonth(_ value: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        let first = ISO8601DateFormatter().date(from: AccountingDate.noon(on: value + "-01")) ?? date
        return AccountingDate.string(calendar.date(byAdding: .month, value: 1, to: first) ?? first)
    }

    private func save() async throws {
        guard let owner = store.session?.user.id, let amount = Dong(input: limit) else { return }
        _ = try await store.request("rest/v1/budgets",
                                    query: [.init(name: "on_conflict", value: "owner_id,period_start,category_id")],
                                    method: "POST", body: [
                                        "owner_id": .id(owner), "category_id": .id(category),
                                        "period_start": .text(month + "-01"), "limit_bigint": .text(String(amount.value))
                                    ], prefer: "resolution=merge-duplicates")
        limit = ""
        try await load()
    }
}
