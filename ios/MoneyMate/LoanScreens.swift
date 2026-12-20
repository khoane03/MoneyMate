import LocalAuthentication
import SwiftUI

struct LoanSecurityStatus: Decodable {
    let enabled: Bool
    let pinConfigured: Bool
    let pinLocked: Bool
}

struct LoanEntry: Decodable, Identifiable {
    let id: UUID
    let kind: EntryKind
    let amount_bigint: Dong
    let accounting_date: String
    let affects_outstanding: Bool
    let loan_lender_name: String?
    let loan_purpose: String?
    let loan_origin_transaction_id: UUID?
    let loan_connection_id: UUID?
    let loan_counterparty_id: UUID?
    var updated_at: String? = nil
    var include_in_income: Bool? = nil
}

struct SharedLoan: Decodable, Identifiable {
    let id: UUID
    let borrower_user_id: UUID
    let counterparty_user_id: UUID
    let lender_name: String
    let purpose: String
    let principal_bigint: Dong
}

struct SharedLoanRepayment: Decodable, Identifiable {
    let id: UUID
    let shared_loan_id: UUID
    let amount_bigint: Dong
    let accounting_date: String
    let reduces_balance: Bool
    let status: String
    let created_by: UUID
}

// MARK: - Biometric Helper

enum BiometricAuth {
    enum Kind {
        case faceID, touchID, passcode

        var title: String {
            switch self {
            case .faceID: "Mở bằng Face ID"
            case .touchID: "Mở bằng Touch ID"
            case .passcode: "Mở bằng mật mã iPhone"
            }
        }

        var systemImage: String {
            switch self {
            case .faceID: "faceid"
            case .touchID: "touchid"
            case .passcode: "lock.open.fill"
            }
        }
    }

    static var availableKind: Kind {
        let context = LAContext()
        var error: NSError?
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        switch context.biometryType {
        case .faceID: return .faceID
        case .touchID: return .touchID
        default: return .passcode
        }
    }

    static var canAuthenticate: Bool {
        let context = LAContext()
        var error: NSError?
        return context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    }

    static func authenticate(reason: String) async throws -> Bool {
        let context = LAContext()
        context.localizedCancelTitle = "Dùng cách khác"
        return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
    }
}

// MARK: - Loans Lock Gate & Screen

struct LoansScreen: View {
    var bank: BankEntry? = nil
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var request = ScreenRequest()
    @State private var security: LoanSecurityStatus?
    @State private var grant = false
    @State private var pin = ""
    @State private var password = ""
    @State private var rememberPinForBiometric = true

    var body: some View {
        ZStack {
            AppTheme.background.ignoresSafeArea()

            if let security, !security.enabled || grant, store.online, phase != .background {
                if let bank {
                    BankLoanApproval(entry: bank)
                } else {
                    LoanLedger(canLock: security.enabled, onLock: lock)
                }
            } else {
                ScrollView {
                    VStack(spacing: 16) {
                        SyncStatusPill(
                            online: store.online,
                            problem: request.message
                        )

                        if !store.online {
                            SurfaceCard {
                                ContentUnavailableView(
                                    "Đang ngoại tuyến",
                                    systemImage: "wifi.slash",
                                    description: Text("Cần kết nối mạng để xác thực và mở sổ vay.")
                                )
                            }
                        } else if let security, security.enabled {
                            SurfaceCard(padding: 18) {
                                VStack(spacing: 14) {
                                    CategoryBadge(icon: "lock.shield.fill", color: AppTheme.accent, size: 52)
                                    Text("Sổ Vay & Trả nợ đang khóa")
                                        .font(.title3.bold())
                                    Text("Xác thực để xem dư nợ và lịch sử vay cá nhân.")
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.center)

                                    if BiometricAuth.canAuthenticate {
                                        let kind = BiometricAuth.availableKind
                                        Button {
                                            Task { await request.run { try await unlockBiometric() } }
                                        } label: {
                                            Label(kind.title, systemImage: kind.systemImage)
                                                .fontWeight(.semibold)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 6)
                                        }
                                        .buttonStyle(MoneyActionStyle())
                                        .disabled(request.busy)
                                    }
                                }
                                .frame(maxWidth: .infinity)
                            }

                            if security.pinConfigured && !security.pinLocked {
                                SurfaceCard(padding: 16) {
                                    VStack(alignment: .leading, spacing: 12) {
                                        Label("Mở bằng PIN 6 số", systemImage: "number.square.fill")
                                            .font(.headline)
                                        SecureField("Nhập PIN 6 chữ số", text: $pin)
                                            .keyboardType(.numberPad)
                                            .padding(12)
                                            .background(AppTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                        Toggle("Lưu cho Face ID / Touch ID lần sau", isOn: $rememberPinForBiometric)
                                            .font(.footnote)
                                        Button {
                                            Task { await request.run { try await unlockPIN() } }
                                        } label: {
                                            Label("Xác nhận PIN", systemImage: "checkmark.circle")
                                                .frame(maxWidth: .infinity)
                                        }
                                        .buttonStyle(.glass)
                                        .disabled(request.busy || pin.count != 6)
                                    }
                                }
                            }

                            SurfaceCard(padding: 16) {
                                VStack(alignment: .leading, spacing: 12) {
                                    Label("Mở bằng mật khẩu tài khoản", systemImage: "key.fill")
                                        .font(.headline)
                                    SecureField("Mật khẩu tài khoản", text: $password)
                                        .textContentType(.password)
                                        .padding(12)
                                        .background(AppTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    Button {
                                        Task { await request.run { try await unlockPassword() } }
                                    } label: {
                                        Label("Mở bằng mật khẩu", systemImage: "lock.open")
                                            .frame(maxWidth: .infinity)
                                    }
                                    .buttonStyle(.glass)
                                    .disabled(request.busy || password.isEmpty)
                                }
                            }
                        } else if !request.busy {
                            SurfaceCard {
                                VStack(spacing: 12) {
                                    CategoryBadge(icon: "lock.shield", color: AppTheme.info, size: 44)
                                    Text("Chưa kiểm tra trạng thái khóa")
                                        .font(.headline)
                                    Button("Kiểm tra quyền mở sổ vay") {
                                        Task { await load() }
                                    }
                                    .buttonStyle(MoneyActionStyle())
                                }
                                .frame(maxWidth: .infinity)
                            }
                        }
                    }
                    .padding()
                    .frame(maxWidth: .infinity)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .fullScreenLoading(request.busy, message: security == nil ? "Đang kiểm tra bảo mật…" : "Đang xác thực…")
            }
        }
        .navigationTitle("Vay & Trả nợ")
        .task(id: store.online) { if store.online { await load() } else { lock() } }
        .task(id: grant) {
            if grant {
                try? await Task.sleep(for: .seconds(105))
                if !Task.isCancelled { lock() }
            }
        }
        .privacySensitive()
        .blur(radius: phase == .active ? 0 : 25)
        .onChange(of: phase) { _, phase in if phase == .background { lock() } }
        .onDisappear { lock() }
    }

    private func load() async {
        await request.run {
            let result = try await store.rpc("loan_security_status")
            security = try JSONDecoder().decode(LoanSecurityStatus.self, from: result)
        }
    }

    private func unlockBiometric() async throws {
        let passed = try await BiometricAuth.authenticate(reason: "Xác thực để mở khóa sổ Vay & Trả nợ")
        guard passed else { return }

        if let savedPIN = store.loadLoanBiometricPIN(), security?.pinConfigured == true, security?.pinLocked == false {
            do {
                try await submitPIN(savedPIN)
                return
            } catch {
                store.clearLoanBiometricPIN()
                throw error
            }
        }

        do {
            _ = try await store.rpc("unlock_loans_with_password")
            grant = phase == .active && store.online
            if !grant { _ = try? await store.rpc("lock_loans_now") }
        } catch {
            request.message = "Nhập PIN hoặc mật khẩu một lần để kích hoạt mở nhanh bằng Face ID."
        }
    }

    private func unlockPIN() async throws {
        let enteredPIN = pin
        pin = ""
        try await submitPIN(enteredPIN)
        if rememberPinForBiometric {
            store.saveLoanBiometricPIN(enteredPIN)
        }
    }

    private func submitPIN(_ enteredPIN: String) async throws {
        struct Result: Decodable { let unlocked: Bool; let locked: Bool }
        let body = try await store.rpc("unlock_loans_with_pin", ["p_pin": .text(enteredPIN)])
        let result = try JSONDecoder().decode(Result.self, from: body)
        if !result.unlocked {
            if result.locked {
                let data = try await store.rpc("loan_security_status")
                security = try JSONDecoder().decode(LoanSecurityStatus.self, from: data)
            }
            throw AppError.request(403)
        }
        grant = phase == .active && store.online
        if !grant { _ = try? await store.rpc("lock_loans_now") }
    }

    private func unlockPassword() async throws {
        let entered = password
        password = ""
        try await store.reauthenticate(password: entered)
        _ = try await store.rpc("unlock_loans_with_password")
        grant = phase == .active && store.online
        if !grant { _ = try? await store.rpc("lock_loans_now") }
    }

    private func lock() {
        if grant {
            grant = false
            store.hideLoanHistory()
            Task { _ = try? await store.rpc("lock_loans_now") }
        }
        pin = ""
        password = ""
    }
}

// MARK: - Loan Ledger

struct LoanLedger: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var activeOnly = false
    @State private var batch: LenderGroup?
    @State private var collapsed: Set<String> = []
    var canLock: Bool = false
    var onLock: () -> Void = {}

    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var rows: [LoanEntry] = []
    @State private var shared: [SharedLoan] = []
    @State private var payments: [SharedLoanRepayment] = []
    @State private var expandedLoans: Set<UUID> = []
    @State private var expandedShared: Set<UUID> = []
    @State private var correction: LoanEntry?
    @State private var loanForm: LoanFormMode?
    @State private var decision: (SharedLoanRepayment, String)?

    @State private var showSharedHistory = false
    private var visibleShared: [SharedLoan] {
        let pending = Set(payments.filter { $0.status == "pending" }.map(\.shared_loan_id))
        return shared.filter { loan in
            loan.counterparty_user_id == store.session?.user.id || pending.contains(loan.id) ||
                (showSharedHistory && payments.contains { $0.shared_loan_id == loan.id })
        }
    }

    private var loans: [LoanEntry] { rows.filter { $0.kind == .loan } }

    private var totalPrincipal: Decimal {
        loans.filter(\.affects_outstanding).reduce(.zero) { $0 + Decimal($1.amount_bigint.value) }
    }

    private var totalRemaining: Decimal {
        loans.filter(\.affects_outstanding).reduce(.zero) { $0 + remaining($1) }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                SyncStatusPill(online: store.online, problem: request.message)

                if shared.contains(where: { loan in
                    loan.borrower_user_id == store.session?.user.id &&
                    payments.contains { $0.shared_loan_id == loan.id && $0.status != "pending" }
                }) {
                    Toggle("Lịch sử đề nghị trả nợ", isOn: $showSharedHistory).font(.subheadline)
                }
                if !visibleShared.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Khoản vay chia sẻ")
                            .font(.headline)
                            .padding(.horizontal, 4)

                        GroupedRows(items: visibleShared) { loan in
                            let isExpanded = expandedShared.contains(loan.id)
                            SurfaceCard(padding: 16) {
                                VStack(alignment: .leading, spacing: 12) {
                                    Button {
                                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) {
                                            if isExpanded { expandedShared.remove(loan.id) }
                                            else { expandedShared.insert(loan.id) }
                                        }
                                    } label: {
                                        HStack(spacing: 12) {
                                            CategoryBadge(icon: "person.2.fill", color: AppTheme.info, size: 36)
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(loan.counterparty_user_id == store.session?.user.id ? "Bạn cho vay" : loan.lender_name)
                                                    .font(.body.weight(.semibold))
                                                    .foregroundStyle(.primary)
                                                Text(loan.purpose)
                                                    .font(.caption)
                                                    .foregroundStyle(.secondary)
                                            }
                                            Spacer()
                                            Text(loan.principal_bigint.formatted)
                                                .font(.subheadline.weight(.bold).monospacedDigit())
                                            Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                    .buttonStyle(.plain)

                                    if isExpanded {
                                        Divider().overlay(AppTheme.border)
                                        ForEach(payments.filter { $0.shared_loan_id == loan.id }) { payment in
                                            VStack(alignment: .leading, spacing: 8) {
                                                HStack {
                                                    Text("\(payment.accounting_date) · \(statusLabel(payment.status))")
                                                        .font(.caption)
                                                        .foregroundStyle(.secondary)
                                                    Spacer()
                                                    Text(payment.amount_bigint.formatted)
                                                        .font(.caption.weight(.semibold).monospacedDigit())
                                                }
                                                if payment.status == "pending" {
                                                    if loan.counterparty_user_id == store.session?.user.id {
                                                        HStack(spacing: 10) {
                                                            Button("Xác nhận đã nhận") { decision = (payment, "approve") }
                                                                .buttonStyle(.borderedProminent)
                                                            Button("Từ chối", role: .destructive) { decision = (payment, "reject") }
                                                                .buttonStyle(.bordered)
                                                        }
                                                        .font(.caption)
                                                    } else if payment.created_by == store.session?.user.id {
                                                        Button("Hủy đề nghị", role: .destructive) { decision = (payment, "cancel") }
                                                            .font(.caption)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if !loans.isEmpty {
                    HStack(spacing: 12) {
                        MetricCard(
                            title: "Tổng gốc vay",
                            value: Dong.format(totalPrincipal),
                            icon: "arrow.down.doc.fill",
                            color: AppTheme.info
                        )
                        Divider()
                        MetricCard(
                            title: "Còn lại",
                            value: Dong.format(totalRemaining),
                            icon: "hourglass.bottomhalf.filled",
                            color: totalRemaining > 0 ? AppTheme.warning : AppTheme.income
                        )
                    }.padding(14).moneyGroup()
                }

                VStack(alignment: .leading, spacing: 12) {
                    if !loans.isEmpty || shared.isEmpty {
                        Text("Khoản vay cá nhân").font(.headline).padding(.horizontal, 4)
                    }

                    if loans.isEmpty && shared.isEmpty && !request.busy {
                        SurfaceCard {
                            ContentUnavailableView(
                                "Chưa có khoản vay",
                                systemImage: "creditcard",
                                description: Text("Chạm nút + để ghi khoản vay mới.")
                            )
                        }
                    }

                    if !loans.isEmpty {
                        Picker("Lọc khoản vay", selection: $activeOnly) {
                            Text("Tất cả").tag(false)
                            Text("Còn nợ").tag(true)
                        }.pickerStyle(.segmented)
                        if activeOnly && totalRemaining == 0 {
                            Label("Không còn dư nợ", systemImage: "checkmark.seal.fill").foregroundStyle(AppTheme.income)
                        }
                    }
                    ForEach(lenders) { lender in
                        lenderCard(lender)
                    }
                }


            }
            .padding(.horizontal)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppTheme.background.ignoresSafeArea())
        .fullScreenLoading(request.busy && rows.isEmpty && shared.isEmpty, message: "Đang tải sổ vay…")
        .toolbar {
            if canLock {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Khóa sổ vay", systemImage: "lock.fill") { onLock() }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Thêm khoản vay", systemImage: "plus") { loanForm = .borrow }
                    .labelStyle(.iconOnly).buttonStyle(.glassProminent)
            }
        }
        .sheet(item: $correction, onDismiss: { Task { await refresh(); await store.reload() } }) { loan in
            NavigationStack { LoanCorrectionScreen(loan: loan, locked: canLock) }
        }
        .sheet(item: $batch, onDismiss: { Task { await refresh() } }) { group in
            NavigationStack { GroupRepaymentForm(group: group) }
        }
        .sheet(item: $loanForm, onDismiss: { Task { await refresh(); await store.reload() } }) { mode in
            NavigationStack { LoanForm(mode: mode, existingLoans: loans) }
        }
        .confirmationDialog("Cập nhật đề nghị trả nợ?", isPresented: Binding(
            get: { decision != nil }, set: { if !$0 { decision = nil } }
        ), presenting: decision) { item in
            Button("Xác nhận") { Task { await request.run { try await resolve(item.0, action: item.1) } } }
        }
        .task {
            if rows.isEmpty, let cached = store.cachedLoanData {
                rows = cached.rows
                shared = cached.shared
                payments = cached.payments
            }
            await refresh()
        }
        .refreshable { await refresh() }
        .task {
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
                if loanForm == nil && batch == nil && correction == nil { await refresh() }
            }
        }
    }

    private var lenders: [LenderGroup] {
        let visible = loans.filter { !activeOnly || ($0.affects_outstanding && remaining($0) > 0) }
        return Dictionary(grouping: visible) { loan in
            return loan.loan_lender_name ?? loan.id.uuidString
        }.compactMap { key, entries -> LenderGroup? in
            guard let first = entries.first else { return nil }
            let items = entries.sorted {
                ($0.accounting_date, $0.id.uuidString) < ($1.accounting_date, $1.id.uuidString)
            }
            let balances = Dictionary(uniqueKeysWithValues: items.map {
                ($0.id, $0.affects_outstanding ? remaining($0) : Decimal.zero)
            })
            return LenderGroup(id: key, name: first.loan_lender_name ?? "Chưa rõ tên",
                               loans: items, balances: balances)
        }.sorted { $0.total == $1.total ? $0.name < $1.name : $0.total > $1.total }
    }

    private func lenderCard(_ lender: LenderGroup) -> some View {
        let hidden = collapsed.contains(lender.id)
        let shared = lender.loans.contains { $0.loan_counterparty_id != nil }
        return VStack(spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) {
                    if hidden { collapsed.remove(lender.id) } else { collapsed.insert(lender.id) }
                }
            } label: {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 12) {
                        CategoryBadge(icon: shared ? "person.2.fill" : "person.fill", color: AppTheme.accent, size: 42)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(lender.name).font(.title3.bold())
                            Text("\(lender.loans.count) khoản vay · " + (shared ? "Có chia sẻ" : "Riêng tư"))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.down")
                            .font(.footnote.bold()).rotationEffect(.degrees(hidden ? -90 : 0))
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack {
                            Text("Tổng dư nợ").font(.subheadline)
                            Spacer()
                            Text(Dong.format(lender.total)).font(.title3.bold().monospacedDigit()).fixedSize()
                        }
                        VStack(alignment: .leading) {
                            Text("Tổng dư nợ").font(.subheadline)
                            Text(Dong.format(lender.total)).font(.headline.monospacedDigit())
                        }
                    }.foregroundStyle(AppTheme.accent)
                }.padding(16).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(hidden ? "Mở danh sách khoản vay" : "Thu gọn danh sách")
            .background(AppTheme.accent.opacity(0.09))
            if !hidden {
                GroupedRows(items: lender.loans) { loan in loanCard(loan) }
            }
            if lender.payable.count > 1 {
                Divider()
                Button { batch = lender } label: {
                    Label("Trả chung khoản riêng · \(lender.payable.count) khoản", systemImage: "arrow.triangle.merge")
                        .frame(maxWidth: .infinity)
                }.buttonStyle(MoneyActionStyle()).padding(12)
            }
        }.moneyGroup()
    }

    @ViewBuilder private func loanCard(_ loan: LoanEntry) -> some View {
        let rem = remaining(loan)
        let paidAmt = paid(loan)
        let totalDec = Decimal(loan.amount_bigint.value)
        let progress = totalDec > 0 ? NSDecimalNumber(decimal: paidAmt / totalDec).doubleValue : 0
        let isExpanded = expandedLoans.contains(loan.id)

        SurfaceCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                Button {
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) {
                        if isExpanded { expandedLoans.remove(loan.id) }
                        else { expandedLoans.insert(loan.id) }
                    }
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: rem <= 0 && loan.affects_outstanding ? "checkmark.circle.fill" : "arrow.turn.down.right")
                            .font(.subheadline.bold()).foregroundStyle(rem <= 0 ? AppTheme.income : AppTheme.neutral)
                            .frame(width: 18, height: 24)
                        VStack(alignment: .leading, spacing: 7) {
                            Text(loan.loan_purpose ?? "Khoản vay").font(.body.weight(.semibold))
                            Text((loan.loan_counterparty_id == nil ? "Riêng tư" : "Đã chia sẻ") + (loan.include_in_income == true ? " · Tính vào thu" : ""))
                                .font(.caption.weight(.medium)).foregroundStyle(AppTheme.accent)
                            Text(loan.accounting_date.split(separator: "-").reversed().joined(separator: "/") +
                                 " · \(groups[loan.id]?.count ?? 0) lần trả")
                                .font(.caption).foregroundStyle(.secondary)
                            if loan.affects_outstanding {
                                Text(rem > 0 ? "Còn " + Dong.format(rem) : "Đã trả hết")
                                    .font(.headline.monospacedDigit())
                                    .foregroundStyle(rem > 0 ? Color.primary : AppTheme.income)
                            }
                            Text("Gốc " + loan.amount_bigint.formatted)
                                .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.down").font(.caption.bold())
                            .rotationEffect(.degrees(isExpanded ? 180 : 0)).foregroundStyle(.secondary)
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(isExpanded ? "Thu gọn khoản vay" : "Xem lịch sử và trả khoản này")
                if loan.affects_outstanding {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(AppTheme.surfaceMuted)
                            Capsule()
                                .fill(rem <= 0 ? AppTheme.income : AppTheme.accent)
                                .frame(width: geo.size.width * min(1, max(0, progress)))
                        }
                    }
                    .frame(height: 5).padding(.leading, 30)
                }

                if isExpanded {
                    Divider().overlay(AppTheme.border)

                    HStack {
                        Text("Đã trả vào dư nợ")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(Dong.format(paidAmt))
                            .font(.caption.weight(.semibold).monospacedDigit())
                    }

                    if loan.affects_outstanding {
                        Button {
                            loanForm = .repay(loan, rem)
                        } label: {
                            Label("Trả khoản này", systemImage: "arrow.uturn.up.circle.fill")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(MoneyActionStyle())
                        .disabled(rem <= 0)
                    }

                    if (groups[loan.id] ?? []).isEmpty {
                        Button("Sửa khoản vay", systemImage: "square.and.pencil") { correction = loan }
                            .frame(minHeight: 44)
                    } else {
                        Text("Khoản đã trả nợ được giữ nguyên để bảo toàn lịch sử.").font(.caption).foregroundStyle(.secondary)
                    }
                    let historyRows = groups[loan.id] ?? []
                    if !historyRows.isEmpty {
                        VStack(spacing: 8) {
                            ForEach(historyRows) { row in
                                HStack {
                                    Label(row.accounting_date, systemImage: "checkmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(AppTheme.income)
                                    Spacer()
                                    Text(row.amount_bigint.formatted)
                                        .font(.caption.weight(.semibold).monospacedDigit())
                                }
                            }
                        }
                        .padding(.top, 4)
                    }
                }
            }
        }
    }

    private var groups: [UUID: [LoanEntry]] {
        Dictionary(grouping: rows.filter { $0.kind == .repayment && $0.loan_origin_transaction_id != nil },
                   by: { $0.loan_origin_transaction_id! })
    }

    private func paid(_ loan: LoanEntry) -> Decimal {
        (groups[loan.id] ?? []).filter(\.affects_outstanding)
            .reduce(.zero) { $0 + Decimal($1.amount_bigint.value) }
    }

    private func remaining(_ loan: LoanEntry) -> Decimal { max(.zero, Decimal(loan.amount_bigint.value) - paid(loan)) }

    private func refresh() async { await request.run { try await load() } }

    private func load() async throws {
        async let privateRows: [LoanEntry] = store.allRows("transactions", [
            ("select", "id,kind,amount_bigint::text,accounting_date,affects_outstanding,loan_lender_name,loan_purpose,loan_origin_transaction_id,loan_connection_id,loan_counterparty_id,include_in_income,updated_at"),
            ("kind", "in.(borrowed_funds,loan_principal_payment)"), ("order", "created_at.desc,id.desc")
        ])
        async let sharedRows: [SharedLoan] = store.allRows("shared_personal_loans", [
            ("select", "id,borrower_user_id,counterparty_user_id,lender_name,purpose,principal_bigint::text"),
            ("order", "created_at.desc,id.desc")
        ])
        async let paymentRows: [SharedLoanRepayment] = store.allRows("shared_personal_loan_payments", [
            ("select", "id,shared_loan_id,amount_bigint::text,accounting_date,reduces_balance,status,created_by"),
            ("order", "accounting_date.desc,id.desc")
        ])
        (rows, shared, payments) = try await (privateRows, sharedRows, paymentRows)
        store.cachedLoanData = (rows, shared, payments)
    }

    private func resolve(_ row: SharedLoanRepayment, action: String) async throws {
        var payload: [String: Parameter] = ["p_shared_payment_id": .id(row.id)]
        if action == "cancel" {
            _ = try await store.rpc("cancel_shared_loan_repayment", payload)
        } else {
            payload["p_receiver_wallet_id"] = .null
            payload["p_approve"] = .bool(action == "approve")
            _ = try await store.rpc("resolve_shared_loan_repayment", payload)
        }
        try await load()
    }
}

enum LoanFormMode: Identifiable {
    case borrow, repay(LoanEntry, Decimal)

    var id: String {
        switch self {
        case .borrow: "borrow"
        case .repay(let loan, _): loan.id.uuidString
        }
    }

    var origin: LoanEntry? {
        if case .repay(let loan, _) = self { return loan }
        return nil
    }
}

struct LenderField: View {
    @Binding var name: String
    let loans: [LoanEntry]
    @FocusState private var editing: Bool

    var body: some View {
        let names = LenderNames.unique(loans.filter { $0.kind == .loan }.map(\.loan_lender_name))
        HStack(spacing: 10) {
            Image(systemName: "person").foregroundStyle(AppTheme.accent)
            TextField("Người cho vay", text: $name)
                .textInputAutocapitalization(.words).autocorrectionDisabled().focused($editing)
            if !names.isEmpty {
                Menu {
                    Button("Nhập tên mới", systemImage: "plus") {
                        name = ""
                        editing = true
                    }
                    Section("Người đã cho vay") {
                        ForEach(names, id: \.self) { existing in
                            Button {
                                name = existing
                                editing = false
                            } label: {
                                if existing == name { Label(existing, systemImage: "checkmark") }
                                else { Text(existing) }
                            }
                        }
                    }
                } label: {
                    Label("Chọn", systemImage: "person.crop.circle.badge.checkmark")
                        .font(.subheadline.bold()).frame(minHeight: 44)
                }.accessibilityLabel("Chọn người cho vay đã có")
            }
        }.frame(minHeight: 44)
    }
}

struct LoanForm: View {
    let mode: LoanFormMode
    let existingLoans: [LoanEntry]
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var amount = ""
    @State private var name = ""
    @State private var purpose = ""
    @State private var date = Date()
    @State private var tracked = true
    @State private var countAsIncome = false
    @State private var command = UUID()
    @State private var locked = false
    @State private var shareWith: LoanContact?
    @State private var contacts: [LoanContact] = []

    struct LoanContact: Decodable, Hashable, Identifiable {
        let connection_id: UUID
        let user_id: UUID
        let display_name: String
        var id: String { connection_id.uuidString + user_id.uuidString }
    }

    private let quickAmounts: [(label: String, value: Int64)] = [
        ("500K", 500_000), ("1 Tr", 1_000_000), ("2 Tr", 2_000_000), ("5 Tr", 5_000_000)
    ]

    var body: some View {
        Form {
            Section("Số tiền") {
                TextField("Số tiền (₫)", text: $amount)
                    .keyboardType(.numberPad)
                    .font(.title3.bold().monospacedDigit())
                if let parsed = Dong(input: amount) {
                    Text(parsed.formatted)
                        .font(.footnote.weight(.medium).monospacedDigit())
                        .foregroundStyle(AppTheme.accent)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(quickAmounts, id: \.value) { preset in
                            Button(preset.label) {
                                amount = String(preset.value)
                            }
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(AppTheme.surfaceMuted, in: Capsule())
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .disabled(request.busy || locked)

            Section("Chi tiết") {
                DatePicker("Ngày ghi sổ", selection: $date, displayedComponents: .date)
                if let loan = mode.origin {
                    LabeledContent("Người cho vay", value: loan.loan_lender_name ?? "")
                    LabeledContent("Mục đích", value: loan.loan_purpose ?? "")
                    Toggle("Trừ khỏi tổng dư nợ", isOn: $tracked)
                } else {
                    LenderField(name: $name, loans: existingLoans)
                    TextField("Mục đích", text: $purpose)
                    Toggle("Cộng vào tổng dư nợ", isOn: $tracked)
                    Toggle("Tính vào thu nhập", isOn: $countAsIncome)
                    Picker("Chia sẻ khoản vay", selection: $shareWith) {
                        Text("Riêng tư").tag(LoanContact?.none)
                        ForEach(contacts) { Text($0.display_name).tag(Optional($0)) }
                    }
                }
            }.disabled(request.busy || locked)

            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle(mode.origin == nil ? "Ghi khoản vay" : "Ghi trả nợ")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            ToolbarItem(placement: .confirmationAction) {
                Button(locked ? "Thử lại" : "Lưu") { Task { await request.run { try await save() } } }
                    .buttonStyle(.glassProminent).disabled(request.busy || Dong(input: amount) == nil)
            }
        }
        .task {
            if mode.origin == nil {
                await request.run {
                    let groups: [SharedGroup] = try await store.rows("connections", [
                        ("select", "id,created_at"), ("status", "eq.active")
                    ])
                    guard !groups.isEmpty else { return }
                    let ids = groups.map { $0.id.uuidString }.joined(separator: ",")
                    let rows: [LoanContact] = try await store.allRows("connection_members", [
                        ("select", "connection_id,user_id,display_name"),
                        ("connection_id", "in.(" + ids + ")"), ("order", "connection_id.asc,user_id.asc")
                    ])
                    contacts = rows.filter { $0.user_id != store.session?.user.id }
                }
            }
        }
        .interactiveDismissDisabled(request.busy)
    }

    private func save() async throws {
        guard let amount = Dong(input: amount) else { return }
        if case .repay(_, let maximum) = mode, tracked && Decimal(amount.value) > maximum { throw AppError.request(422) }
        let origin = mode.origin
        let lender = origin?.loan_lender_name ?? name.trimmingCharacters(in: .whitespacesAndNewlines)
        let use = origin?.loan_purpose ?? purpose.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !lender.isEmpty, !use.isEmpty else { throw AppError.request(422) }
        let day = AccountingDate.string(date)
        let connection = origin?.loan_connection_id ?? shareWith?.connection_id
        let participant = origin?.loan_counterparty_id ?? shareWith?.user_id
        locked = true
        do {
            _ = try await store.rpc("create_personal_transaction", [
                "p_wallet_id": .null, "p_kind": .text((origin == nil ? EntryKind.loan : EntryKind.repayment).rawValue),
                "p_amount_bigint": .text(String(amount.value)), "p_occurred_at": .text(AccountingDate.noon(on: day)),
                "p_accounting_date": .text(day), "p_category_id": .null, "p_note": .text(use),
                "p_idempotency_key": .id(command), "p_affects_outstanding": .bool(tracked),
                "p_loan_connection_id": .id(connection), "p_loan_counterparty_id": .id(participant),
                "p_loan_lender_name": .text(lender), "p_loan_purpose": .text(use), "p_affects_wallet": .bool(false),
                "p_loan_origin_transaction_id": .id(origin?.id), "p_share_with_counterparty": .bool(connection != nil),
                "p_include_in_income": .bool(origin == nil && countAsIncome)
            ])
        } catch let error as AppError {
            if !error.retryable { locked = false }
            throw error
        }
        dismiss()
    }
}

struct LoanLockSettings: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var enabled: Bool?
    @State private var pin = ""
    @State private var password = ""
    @State private var enableBiometric = true

    var body: some View {
        Form {
            RequestStatus(request: request)
            if let enabled {
                Section("Trạng thái") {
                    LabeledContent("Khóa sổ vay", value: enabled ? "Đang bật" : "Đang tắt")
                    if enabled && BiometricAuth.canAuthenticate {
                        Toggle("Dùng Face ID / Touch ID", isOn: $enableBiometric)
                            .onChange(of: enableBiometric) { _, isOn in
                                if !isOn { store.clearLoanBiometricPIN() }
                            }
                    }
                }
                Section("Cập nhật khóa") {
                    SecureField("Mật khẩu hiện tại", text: $password).textContentType(.password)
                    SecureField("PIN 6 chữ số", text: $pin).keyboardType(.numberPad)
                    Button(enabled ? "Đổi PIN" : "Bật khóa") { Task { await request.run { try await update(disable: false) } } }
                        .buttonStyle(MoneyActionStyle())
                        .disabled(request.busy || password.isEmpty || pin.utf8.count != 6 || !pin.utf8.allSatisfy { (48...57).contains($0) })
                    if enabled {
                        Button("Tắt khóa", role: .destructive) { Task { await request.run { try await update(disable: true) } } }
                            .disabled(request.busy || password.isEmpty)
                    }
                }
            }
        }
        .moneyList()
        .navigationTitle("Khóa sổ vay")
        .task {
            enableBiometric = store.loadLoanBiometricPIN() != nil
            await request.run { try await load() }
        }
    }

    private func load() async throws {
        let result = try await store.rpc("loan_security_status")
        enabled = try JSONDecoder().decode(LoanSecurityStatus.self, from: result).enabled
    }

    private func update(disable: Bool) async throws {
        let credential = password
        let newPIN = pin
        password = ""
        pin = ""
        try await store.reauthenticate(password: credential)
        if disable {
            _ = try await store.rpc("disable_loan_security")
            store.clearLoanBiometricPIN()
        } else {
            _ = try await store.rpc("set_loan_security_pin", ["p_pin": .text(newPIN)])
            if enableBiometric {
                store.saveLoanBiometricPIN(newPIN)
            } else {
                store.clearLoanBiometricPIN()
            }
            _ = try? await store.rpc("lock_loans_now")
            store.hideLoanHistory()
        }
        try await load()
    }
}


private struct LenderGroup: Identifiable {
    let id: String
    let name: String
    let loans: [LoanEntry]
    let balances: [UUID: Decimal]
    var total: Decimal { balances.values.reduce(.zero, +) }
    var payableTotal: Decimal { payable.reduce(.zero) { $0 + balances[$1.id, default: 0] } }
    var payable: [LoanEntry] {
        loans.filter { $0.loan_connection_id == nil && $0.loan_counterparty_id == nil &&
            balances[$0.id, default: 0] > 0 }
    }
}

private struct GroupRepaymentForm: View {
    let group: LenderGroup
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var amount = ""
    @State private var date = Date()
    @State private var request = ScreenRequest()
    @State private var command = UUID()
    @State private var locked = false

    private struct Portion: Identifiable {
        let loan: LoanEntry
        let amount: Int64
        var id: UUID { loan.id }
    }

    private var portions: [Portion] {
        guard let value = Dong(input: amount), Decimal(value.value) <= group.payableTotal else { return [] }
        var left = value.value
        var result: [Portion] = []
        for loan in group.payable where left > 0 {
            let balance = group.balances[loan.id, default: 0]
            let part = min(left, NSDecimalNumber(decimal: balance).int64Value)
            result.append(Portion(loan: loan, amount: part))
            left -= part
        }
        return left == 0 ? result : []
    }

    var body: some View {
        Form {
            Section {
                LabeledContent(group.name, value: Dong.format(group.payableTotal))
                TextField("Số tiền trả (₫)", text: $amount).keyboardType(.numberPad)
                    .font(.title2.bold().monospacedDigit())
                if group.payableTotal <= Decimal(Int64.max) {
                    Button("Trả hết", systemImage: "checkmark.circle") {
                        amount = NSDecimalNumber(decimal: group.payableTotal).stringValue
                    }
                }
                DatePicker("Ngày trả", selection: $date, displayedComponents: .date)
            }.disabled(request.busy || locked)

            if !portions.isEmpty {
                Section("Phân bổ từ khoản vay cũ nhất") {
                    ForEach(portions) { part in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(part.loan.loan_purpose ?? "Khoản vay")
                                Text(part.loan.accounting_date).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(Dong(part.amount).formatted).monospacedDigit()
                        }
                    }
                    if let value = Dong(input: amount) {
                        LabeledContent("Tổng trả", value: value.formatted).bold()
                        LabeledContent("Còn lại", value: Dong.format(group.payableTotal - Decimal(value.value)))
                    }
                }
            }
            if portions.count > 100 {
                Text("Mỗi lần trả tối đa 100 khoản. Hãy giảm số tiền.").foregroundStyle(AppTheme.warning)
            } else if !amount.isEmpty && portions.isEmpty {
                Text("Nhập số tiền dương không vượt quá dư nợ.").foregroundStyle(AppTheme.warning)
            }
            RequestStatus(request: request)
            Button(locked ? "Thử lại" : "Xác nhận trả nợ") {
                Task { await request.run { try await save() } }
            }.buttonStyle(MoneyActionStyle())
                .disabled(!store.online || request.busy || portions.isEmpty || portions.count > 100)
        }
        .moneyList()
        .navigationTitle("Trả nợ chung")
        .navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(request.busy)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
        }
    }

    private func save() async throws {
        let items: [Parameter] = portions.map {
            .object(["id": .id($0.id), "amount": .text(String($0.amount))])
        }
        locked = true
        do {
            _ = try await store.rpc("repay_private_loans", [
                "p_command": .id(command), "p_day": .text(AccountingDate.string(date)),
                "p_allocations": .array(items)
            ])
        } catch let error as AppError {
            if !error.retryable { locked = false }
            throw error
        }
        store.cachedLoanData = nil
        dismiss()
        await store.reload()
    }
}

// One-use credential, restricted to the current biometric enrollment on this device.
private struct LoanDeviceKey {
    let owner: UUID
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "MoneyMate.LoanCorrection",
         kSecAttrAccount as String: owner.uuidString]
    }
    var registered: Bool {
        let context = LAContext()
        context.interactionNotAllowed = true
        var q = query
        q[kSecUseAuthenticationContext as String] = context
        q[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    func read() async throws -> String {
        let context = LAContext()
        context.localizedFallbackTitle = ""
        guard try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
            localizedReason: "Xác nhận thay đổi khoản vay") else { throw CancellationError() }
        var q = query
        q[kSecUseAuthenticationContext as String] = context
        q[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data, let value = String(data: data, encoding: .utf8) else { throw AppError.storage }
        return value
    }
    func write(_ key: String) throws {
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                            .biometryCurrentSet, nil) else { throw AppError.storage }
        var q = query
        q[kSecAttrAccessControl as String] = access
        q[kSecValueData as String] = Data(key.utf8)
        SecItemDelete(query as CFDictionary)
        guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw AppError.storage }
    }
}

private struct LoanCorrectionScreen: View {
    let loan: LoanEntry
    let locked: Bool
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var amount = ""
    @State private var lender = ""
    @State private var purpose = ""
    @State private var date = Date()
    @State private var income = false
    @State private var password = ""
    @State private var remember = false
    @State private var deleting = false
    @State private var useFace = false
    @State private var confirm = false
    @State private var request = ScreenRequest()
    @State private var command = UUID()
    @State private var finished = false
    private var face: Bool { BiometricAuth.availableKind == .faceID }
    @State private var checking = false
    @State private var enrolled = false
    @State private var showPassword = false
    @State private var initialized = false
    @FocusState private var field: Field?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private enum Field { case amount, lender, purpose, password }

    private var name: String { lender.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var reason: String { purpose.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var parsed: Dong? { Dong(input: amount) }
    private func displayAmount(_ value: Dong) -> String {
        value.value.formatted(.number.locale(Locale(identifier: "vi_VN")))
    }

    private var changed: Bool {
        parsed != loan.amount_bigint || name != loan.loan_lender_name || reason != loan.loan_purpose ||
        AccountingDate.string(date) != loan.accounting_date || income != (loan.include_in_income == true)
    }
    private var problem: String? {
        if parsed == nil { return "Nhập số tiền lớn hơn 0, theo đơn vị đồng." }
        if !(1...120).contains(name.count) { return "Tên người cho vay cần từ 1 đến 120 ký tự." }
        if !(1...240).contains(reason.count) { return "Mục đích vay cần từ 1 đến 240 ký tự." }
        return nil
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                if checking {
                    review
                    authentication
                } else {
                    amountCard
                    details
                    Button(role: .destructive) {
                        field = nil
                        confirm = true
                    } label: {
                        Label("Xóa khoản vay", systemImage: "trash").frame(minHeight: 44)
                    }
                    .font(.subheadline.weight(.medium))
                }
            }
            .padding()
        }
        .scrollDismissesKeyboard(.interactively)
        .background(AppTheme.background.ignoresSafeArea())
        .navigationTitle(checking ? (deleting ? "Xác nhận xóa" : "Xác nhận thay đổi") : "Sửa khoản vay")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(checking && !finished ? "Quay lại" : "Đóng") {
                    if checking && !finished {
                        field = nil
                        password = ""
                        request.message = nil
                        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.18)) {
                            checking = false
                            deleting = false
                        }
                    } else { dismiss() }
                }
            }
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Xong") { field = nil }
            }
        }
        .safeAreaInset(edge: .bottom) { actions }
        .disabled(request.busy)
        .interactiveDismissDisabled(request.busy)
        .onAppear {
            guard !initialized else { return }
            initialized = true
            lender = loan.loan_lender_name ?? ""
            purpose = loan.loan_purpose ?? ""
            amount = displayAmount(loan.amount_bigint)
            income = loan.include_in_income == true
            date = ISO8601DateFormatter().date(from: AccountingDate.noon(on: loan.accounting_date)) ?? Date()
            if face, let owner = store.session?.user.id { enrolled = LoanDeviceKey(owner: owner).registered }
        }
        .onChange(of: field) { previous, current in
            guard let parsed else { return }
            if current == .amount { amount = String(parsed.value) }
            else if previous == .amount { amount = displayAmount(parsed) }
        }
        .confirmationDialog("Xóa khoản vay " + loan.amount_bigint.formatted + "?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Tiếp tục xác thực để xóa", role: .destructive) { beginReview(remove: true) }
            Button("Hủy", role: .cancel) {}
        } message: {
            Text("Khoản vay sẽ được gỡ khỏi sổ và tổng thu liên quan. Lịch sử thay đổi vẫn được giữ.")
        }
    }

    private var amountCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Số tiền vay", systemImage: "banknote").font(.subheadline.bold())
                Spacer()
                Text("VND").font(.caption.bold()).foregroundStyle(.secondary)
            }
            HStack {
                TextField("0", text: $amount).keyboardType(.numberPad)
                    .focused($field, equals: .amount).accessibilityLabel("Số tiền vay")
                    .font(.largeTitle.bold().monospacedDigit()).minimumScaleFactor(0.5)
                Text("₫").font(.title.bold())
            }.foregroundStyle(AppTheme.accent)
            if let parsed {
                Text(parsed.vietnameseWords).font(.footnote).foregroundStyle(.secondary)
                if field == .amount && !parsed.amountSuggestions.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(parsed.amountSuggestions, id: \.value) { suggestion in
                                Button(suggestion.formatted) { amount = String(suggestion.value) }
                                    .buttonStyle(.bordered).font(.caption.bold()).frame(minHeight: 44)
                            }
                        }
                    }
                }
            }
            if parsed != loan.amount_bigint {
                Text("Ban đầu · " + loan.amount_bigint.formatted).font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(18)
        .background(AppTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 22))
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 13) {
                    Label("Người cho vay", systemImage: "person").font(.caption.bold()).foregroundStyle(.secondary)
                    TextField("Nhập tên", text: $lender).focused($field, equals: .lender)
                        .accessibilityLabel("Người cho vay").submitLabel(.next).onSubmit { field = .purpose }
                    Divider()
                    Label("Mục đích vay", systemImage: "text.alignleft").font(.caption.bold()).foregroundStyle(.secondary)
                    TextField("Nhập mục đích vay", text: $purpose, axis: .vertical)
                        .lineLimit(1...4).focused($field, equals: .purpose).accessibilityLabel("Mục đích vay")
                    Divider()
                    DatePicker(selection: $date, displayedComponents: .date) {
                        Label("Ngày vay", systemImage: "calendar")
                    }.environment(\.timeZone, AccountingDate.timeZone)
                    Divider()
                    Toggle(isOn: $income) { Label("Cộng vào thu", systemImage: "arrow.down.left.circle") }
                }
            }
            if loan.loan_connection_id != nil {
                Label("Người được chia sẻ sẽ thấy nội dung mới. Đổi tên không thay đổi người nhận.", systemImage: "person.2")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func beginReview(remove: Bool) {
        field = nil
        deleting = remove
        useFace = enrolled
        showPassword = false
        request.message = nil
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.18)) { checking = true }
    }

    private var review: some View {
        SurfaceCard {
            VStack(alignment: .leading, spacing: 12) {
                Label(deleting ? "Khoản sẽ xóa" : "Thông tin sau khi lưu", systemImage: deleting ? "trash" : "checkmark.circle")
                    .font(.subheadline.bold())
                Text(deleting ? loan.amount_bigint.formatted : (parsed?.formatted ?? ""))
                    .font(.title.bold().monospacedDigit()).foregroundStyle(deleting ? AppTheme.expense : AppTheme.accent)
                Divider()
                LabeledContent("Người cho vay", value: deleting ? loan.loan_lender_name ?? "" : name)
                LabeledContent("Mục đích", value: deleting ? loan.loan_purpose ?? "" : reason)
                let day = deleting ? loan.accounting_date : AccountingDate.string(date)
                LabeledContent("Ngày vay", value: day.split(separator: "-").reversed().joined(separator: "/"))
                if !deleting { LabeledContent("Cộng vào thu", value: income ? "Có" : "Không") }
                if loan.loan_connection_id != nil {
                    Label(deleting ? "Khoản này cũng sẽ bị gỡ khỏi sổ chia sẻ." : "Cập nhật cả bản chia sẻ.", systemImage: "person.2")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }.font(.subheadline)
        }
    }

    private var authentication: some View {
        SurfaceCard {
            VStack(alignment: .leading, spacing: 14) {
                Label("Xác thực tài khoản", systemImage: "lock.shield").font(.headline)
                if enrolled {
                    Picker("Phương thức xác thực", selection: $useFace) {
                        Text("Face ID").tag(true)
                        Text("Mật khẩu").tag(false)
                    }.pickerStyle(.segmented)
                        .onChange(of: useFace) { _, _ in
                            field = nil
                            password = ""
                            showPassword = false
                            request.message = nil
                        }
                }
                if useFace {
                    Label("Dùng Face ID đã đăng ký trên iPhone này.", systemImage: "faceid")
                        .font(.subheadline).foregroundStyle(.secondary)
                } else {
                    Text(store.session?.user.email ?? "Tài khoản MoneyMate").font(.subheadline.bold()).privacySensitive()
                    HStack {
                        Group {
                            if showPassword {
                                TextField("Mật khẩu đăng nhập", text: $password)
                            } else {
                                SecureField("Mật khẩu đăng nhập", text: $password)
                            }
                        }.textContentType(.password).autocorrectionDisabled().textInputAutocapitalization(.never)
                            .focused($field, equals: .password).submitLabel(.done).privacySensitive()
                        Button { showPassword.toggle() } label: {
                            Image(systemName: showPassword ? "eye.slash" : "eye").frame(width: 44, height: 44)
                        }.accessibilityLabel(showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu")
                    }
                    .padding(.leading, 12).background(AppTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 12))
                    Text("Nhập mật khẩu đăng nhập MoneyMate. PIN mở sổ vay chỉ dùng để xem sổ.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if face && !enrolled {
                        Divider()
                        Toggle("Bật Face ID cho lần sau", isOn: $remember).font(.subheadline.weight(.medium))
                        Text("Đăng ký riêng cho sửa và xóa trên một iPhone. Đăng ký mới sẽ thay thế thiết bị trước.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .disabled(finished)
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if let message = request.message ?? (checking ? nil : problem) {
                Label(message, systemImage: "exclamationmark.circle.fill").font(.footnote)
                    .foregroundStyle(AppTheme.expense).frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if finished {
                Button("Đóng") { dismiss() }
            } else if checking {
                Button(role: deleting ? .destructive : nil) {
                    field = nil
                    showPassword = false
                    Task { await request.run { try await save() } }
                } label: {
                    HStack {
                        if request.busy { ProgressView() }
                        else { Image(systemName: useFace ? "faceid" : "lock.fill") }
                        Text(request.busy ? "Đang xử lý…" : (deleting ? "Xác thực và xóa" : "Xác thực và lưu"))
                    }.frame(maxWidth: .infinity)
                }.buttonStyle(MoneyActionStyle()).disabled(!useFace && password.isEmpty)
            } else {
                Button { beginReview(remove: false) } label: {
                    Label(changed ? "Kiểm tra thay đổi" : "Chưa có thay đổi", systemImage: "arrow.right")
                        .frame(maxWidth: .infinity)
                }.buttonStyle(MoneyActionStyle()).disabled(!changed || problem != nil)
            }
        }
        .padding(.horizontal).padding(.vertical, 12).background(.regularMaterial)
    }
    private func save() async throws {
        guard store.online else { request.message = "Cần có mạng để xác thực và lưu."; return }
        guard let owner = store.session?.user.id else { throw AppError.signedOut }
        guard let stamp = loan.updated_at else { throw LoanSaveFailure.stale }
        let name = (deleting ? loan.loan_lender_name ?? "" : lender).trimmingCharacters(in: .whitespacesAndNewlines)
        let reason = (deleting ? loan.loan_purpose ?? "" : purpose).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let value = deleting ? loan.amount_bigint : Dong(input: amount), value.value > 0,
              deleting || problem == nil else { throw AppError.request(422) }
        let device = LoanDeviceKey(owner: owner)
        let secret: String?
        let entered = password
        password = ""
        if useFace {
            do { secret = try await device.read() }
            catch let error as LAError where error.code == .userCancel || error.code == .systemCancel { return }
            catch {
                enrolled = false
                useFace = false
                request.message = "Chưa thể dùng Face ID. Hãy xác thực bằng mật khẩu."
                return
            }
        } else {
            secret = nil
            do { try await store.reauthenticate(password: entered) }
            catch LoanSaveFailure.credentials {
                field = .password
                throw LoanSaveFailure.credentials
            }
            if locked { _ = try await store.rpc("unlock_loans_with_password") }
        }
        guard store.session?.user.id == owner, !Task.isCancelled else { throw CancellationError() }
        let next = (useFace || remember) ? (UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "") : nil
        do {
            _ = try await store.rpc("correct_loan", [
                "p_id": .id(loan.id), "p_expected": .text(stamp), "p_command": .id(command),
                "p_void": .bool(deleting), "p_amount": .text(String(value.value)),
                "p_lender": .text(name), "p_purpose": .text(reason),
                "p_day": .text(deleting ? loan.accounting_date : AccountingDate.string(date)),
                "p_income": .bool(deleting ? loan.include_in_income == true : income),
                "p_device": secret.map(Parameter.text) ?? .null, "p_next_device": next.map(Parameter.text) ?? .null
            ])
        } catch LoanSaveFailure.device {
            enrolled = false
            useFace = false
            throw LoanSaveFailure.device
        } catch AppError.request(400) {
            request.message = "Chưa lưu được. Kiểm tra lại thông tin khoản vay."
            return
        }
        store.cachedLoanData = nil
        finished = true
        if let next {
            do { try device.write(next) }
            catch { request.message = "Đã cập nhật sổ. Chưa lưu được Face ID, lần sau hãy dùng mật khẩu."; return }
        }
        dismiss()
    }
}
