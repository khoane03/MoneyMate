import Foundation
import Network
import Observation

@MainActor @Observable
final class MoneyMateStore {
    private let api = Supabase()
    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var refreshingSession: Task<Session, Error>?
    @ObservationIgnored private var identity = UUID()

    private(set) var session: Session?
    private(set) var recoverySession: Session?
    @ObservationIgnored private var acceptingLink = false
    private(set) var loading = false
    private(set) var hasCompletedInitialLoad = false
    private(set) var online = true
    private(set) var syncing = false
    private(set) var storageReady = false
    private(set) var snapshot = LedgerSnapshot()
    private(set) var history: [Transaction] = []
    var selectedMonth: Date?
    var monthKey: String { String(AccountingDate.string(selectedMonth ?? Date()).prefix(7)) }
    private var historyMonth: String?
    private var loanRevision = UUID()
    private var reloadQueued = false
    var monthAvailable: Bool { historyMonth == monthKey || snapshot.cachedMonthlySummaries[monthKey] != nil }
    private(set) var inboxRevision = UUID()
    private(set) var unreadCount = 0
    var problem: String?

    // In-memory screen caches (stale-while-revalidate, cleared on sign-out/account switch)
    var cachedGroups: [SharedGroup]?
    var cachedBudgets: [String: (budgets: [MonthlyBudget], plans: [PlannedExpense], entries: [Transaction])] = [:]
    var cachedPlannedExpenses: [PlannedExpense]?
    var cachedReceipts: [Receipt]?
    var cachedNotifications: [InboxNotice]?
    var cachedBankEntries: [BankEntry]?
    var cachedReportRange: (key: String, rows: [Transaction])?
    var cachedAdminMetrics: (totalAccounts: Int, totalVisits: Int, totalRequests: Int, active30d: Int)?
    var cachedCheckIns: [UUID?: [CheckIn]] = [:]
    var cachedGroupDetails: [UUID: (members: [GroupMember], balances: [GroupBalance], expenses: [GroupExpense], settlements: [GroupSettlement], requests: [PaymentRequest])] = [:]
    var cachedLoanData: (rows: [LoanEntry], shared: [SharedLoan], payments: [SharedLoanRepayment])?
    private var cachedPrivateImages: [String: Data] = [:]
    private(set) var isAdmin: Bool = false

    private let pageSize = 100
    private let fields = "id,kind,amount_bigint::text,accounting_date,note,category_id,include_in_income,idempotency_key"
    private var disk: LedgerDisk? { api?.baseURL.host.map { LedgerDisk(environment: $0) } }
    private var keychain: SessionKeychain? { api?.baseURL.host.map { SessionKeychain(namespace: $0) } }
    private var emailKeychain: SessionKeychain? {
        api?.baseURL.host.map { SessionKeychain(namespace: $0 + "/email-pkce") }
    }

    var configured: Bool { api != nil }

    var nextRetry: Date? {
        let transactions = snapshot.pending.filter { !$0.blocked }.compactMap(\.retryAfter)
        let plans = snapshot.pendingPlans.filter { !$0.blocked }.compactMap(\.retryAfter)
        return (transactions + plans).min()
    }
    var bankWebhookURL: URL? { api?.baseURL.appending(path: "functions/v1/bank-webhook") }
    var categories: [Category] { snapshot.categories }
    var displayedHistory: [Transaction] {
        let base = historyMonth == monthKey ? history : snapshot.cachedMonthlySummaries[monthKey] ?? []
        return MonthLedger.rows(month: monthKey, confirmed: base, pending: snapshot.pending.map(\.command.optimisticRecord))
    }

    init() {
        do {
            if let saved = try keychain?.read() { open(saved) }
        } catch {
            problem = error.localizedDescription
        }
        monitor.pathUpdateHandler = { [weak self] path in
            let connected = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                let wasOnline = online
                online = connected
                if connected && !wasOnline { await reload() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "MoneyMate.connectivity"))
    }

    private func open(_ saved: Session) {
        session = saved
        do {
            guard let disk else { throw AppError.storage }
            snapshot = try disk.read(saved.user.id)
            // Legacy caches could contain loan details from a previous unlock.
            snapshot.cachedMonthlySummaries = snapshot.cachedMonthlySummaries.mapValues {
                $0.filter { !$0.requiresLoanAccess }
            }
            isAdmin = snapshot.cachedIsAdmin ?? false
            storageReady = true
        } catch {
            storageReady = false
            problem = error.localizedDescription
        }
    }

    func signIn(email: String, password: String) async throws {
        guard let api, let keychain else { throw AppError.configuration }
        let signedIn = try await api.passwordSession(email: email, password: password)
        try keychain.save(signedIn)
        identity = UUID()
        open(signedIn)
    }

    func reauthenticate(password: String) async throws {
        guard let api, let keychain, let active = session else { throw AppError.signedOut }
        let before = identity
        let user = try JSONDecoder().decode(Session.User.self, from: await request("auth/v1/user"))
        guard before == identity, user.id == active.user.id, let email = user.email else { throw AppError.signedOut }
        let confirmed = try await api.passwordSession(email: email, password: password)
        guard before == identity, confirmed.user.id == active.user.id else { throw CancellationError() }
        identity = UUID()
        refreshingSession?.cancel()
        refreshingSession = nil
        loading = false
        syncing = false
        try keychain.save(confirmed)
        session = confirmed
    }

    func resetFinancialData() async throws {
        guard let ownerID = session?.user.id, !snapshot.hasPendingChanges, !syncing, !loading else {
            throw AppError.request(409)
        }
        // Block local writes until the server acknowledges the reset.
        storageReady = false
        let originalIdentity = identity
        defer { if originalIdentity == identity { storageReady = true } }
        _ = try await rpc("reset_all_user_data")
        history = []
        historyMonth = nil
        selectedMonth = nil
        reloadQueued = false
        cachedGroups = nil
        cachedBudgets = [:]
        cachedPlannedExpenses = nil
        cachedReceipts = nil
        cachedNotifications = nil
        cachedBankEntries = nil
        cachedReportRange = nil
        var cleared = LedgerSnapshot()
        cleared.categories = snapshot.categories
        cleared.cachedProfileName = snapshot.cachedProfileName
        cleared.cachedAvatarPath = snapshot.cachedAvatarPath
        do {
            try persist(cleared, ownerID)
        } catch {
            snapshot = cleared
            try? disk?.remove(ownerID)
            throw error
        }
    }

    func hideLoanHistory() {
        loanRevision = UUID()
        history.removeAll { $0.requiresLoanAccess }
        cachedBudgets.removeAll()
        cachedReportRange = nil
        cachedLoanData = nil
    }

    func register(email: String, password: String) async throws -> Bool {
        guard let api, let keychain else { throw AppError.configuration }
        var body: [String: Parameter] = ["email": .text(email), "password": .text(password)]
        let query = try emailRedirect(recovering: false, body: &body)
        let result = try await api.call("auth/v1/signup", query: query, method: "POST", body: body)
        if let signedIn = try? JSONDecoder().decode(Session.self, from: result) {
            try keychain.save(signedIn)
            identity = UUID()
            open(signedIn)
            return true
        }
        return false
    }

    func recover(email: String) async throws {
        guard let api else { throw AppError.configuration }
        var body: [String: Parameter] = ["email": .text(email)]
        let query = try emailRedirect(recovering: true, body: &body)
        _ = try await api.call("auth/v1/recover", query: query, method: "POST", body: body)
    }

    private func emailRedirect(recovering: Bool, body: inout [String: Parameter]) throws -> [URLQueryItem] {
        guard EmailAuthFlow.enabled, let emailKeychain else { return [] }
        let flow = EmailAuthFlow(verifier: try randomToken(byteCount: 32), passwordRecovery: recovering)
        try emailKeychain.save(flow)
        body["code_challenge"] = .text(flow.challenge)
        body["code_challenge_method"] = .text("s256")
        return [.init(name: "redirect_to", value: EmailAuthFlow.callback)]
    }

    func openEmailLink(_ url: URL) async {
        guard EmailAuthFlow.enabled, let api, let emailKeychain, let keychain,
              let code = EmailAuthFlow.code(from: url), session == nil, !acceptingLink else { return }
        acceptingLink = true
        defer { acceptingLink = false }
        do {
            guard let flow = try emailKeychain.load(EmailAuthFlow.self) else { throw AppError.request(422) }
            let before = identity
            let confirmed = try await api.exchangeEmailCode(code, verifier: flow.verifier)
            guard before == identity, session == nil else { return }
            try emailKeychain.remove()
            if flow.passwordRecovery {
                recoverySession = confirmed
            } else {
                try keychain.save(confirmed)
                identity = UUID()
                open(confirmed)
            }
            problem = nil
        } catch {
            problem = "Không thể mở liên kết này. Hãy yêu cầu một liên kết mới trên iPhone."
        }
    }

    func updateRecoveredPassword(_ password: String) async throws {
        guard let api, let recoverySession, let keychain else { throw AppError.signedOut }
        _ = try await api.call("auth/v1/user", method: "PUT", token: recoverySession.accessToken,
                              body: ["password": .text(password)])
        guard let email = recoverySession.user.email else { throw AppError.signedOut }
        let confirmed = try await api.passwordSession(email: email, password: password)
        try keychain.save(confirmed)
        self.recoverySession = nil
        identity = UUID()
        open(confirmed)
    }

    func cancelPasswordRecovery() {
        let pending = recoverySession
        recoverySession = nil
        if let pending, let api {
            Task {
                _ = try? await api.call("auth/v1/logout", query: [.init(name: "scope", value: "local")],
                                        method: "POST", token: pending.accessToken)
            }
        }
    }

    func signOut() async throws {
        guard let session else { return }
        try keychain?.remove()
        clearIdentity()
        try disk?.remove(session.user.id)
        _ = try? await api?.call("auth/v1/logout", query: [.init(name: "scope", value: "local")],
                                 method: "POST", token: session.accessToken)
    }

    private func clearIdentity() {
        identity = UUID()
        refreshingSession?.cancel()
        refreshingSession = nil
        session = nil
        snapshot = LedgerSnapshot()
        history = []
        unreadCount = 0
        inboxRevision = UUID()
        problem = nil
        loading = false
        hasCompletedInitialLoad = false
        syncing = false
        historyMonth = nil
        selectedMonth = nil
        reloadQueued = false
        storageReady = false
        cachedGroups = nil
        cachedBudgets = [:]
        cachedPlannedExpenses = nil
        cachedReceipts = nil
        cachedNotifications = nil
        cachedBankEntries = nil
        cachedReportRange = nil
        cachedAdminMetrics = nil
        cachedCheckIns = [:]
        cachedGroupDetails = [:]
        cachedLoanData = nil
        cachedPrivateImages = [:]
        isAdmin = false
    }

    private func authenticated(force: Bool = false) async throws -> Session {
        guard let api, let session else { throw AppError.signedOut }
        if let refreshingSession { return try await refreshingSession.value }
        if !force && session.expiresAt > Date().timeIntervalSince1970 + 60 { return session }

        let originalIdentity = identity
        let task = Task {
            do {
                let refreshed = try await api.refresh(session.refreshToken)
                guard originalIdentity == identity, refreshed.user.id == session.user.id else { throw CancellationError() }
                try keychain?.save(refreshed)
                self.session = refreshed
                return refreshed
            } catch let error as AppError {
                if originalIdentity == identity,
                   case .request(let status) = error, [400, 401, 403].contains(status) {
                    try keychain?.remove()
                    clearIdentity()
                    throw AppError.signedOut
                }
                throw error
            }
        }
        refreshingSession = task
        defer { if originalIdentity == identity { refreshingSession = nil } }
        return try await task.value
    }

    func request(
        _ path: String, query: [URLQueryItem] = [], method: String = "GET",
        body: [String: Parameter]? = nil, prefer: String? = nil
    ) async throws -> Data {
        guard let api else { throw AppError.configuration }
        let originalIdentity = identity
        let active = try await authenticated()
        let data: Data
        do {
            data = try await api.call(path, query: query, method: method, token: active.accessToken, body: body, prefer: prefer)
        } catch AppError.request(401) {
            guard originalIdentity == identity else { throw CancellationError() }
            let renewed = try await authenticated(force: session?.accessToken == active.accessToken)
            guard originalIdentity == identity else { throw CancellationError() }
            data = try await api.call(path, query: query, method: method, token: renewed.accessToken, body: body, prefer: prefer)
        }
        guard originalIdentity == identity else { throw CancellationError() }
        return data
    }

    func refreshUnread() async {
        guard let owner = session?.user.id else { return }
        struct NoticeID: Decodable { let id: UUID }
        do {
            let unread: [NoticeID] = try await rows("notifications", [
                ("select", "id"), ("recipient_id", "eq." + owner.uuidString),
                ("read_at", "is.null"), ("limit", "100")
            ])
            if !Task.isCancelled { unreadCount = unread.count }
        } catch {
            if case AppError.signedOut = error { unreadCount = 0 }
        }
    }

    func watchInbox() async {
        guard let api, session != nil, online else { return }
        let originalIdentity = identity
        let _ = try? await rpc("process_due_direct_debt_reminders")
        let _ = try? await rpc("process_due_planned_expense_reminders")
        await refreshUnread()
        var failures = 0
        while !Task.isCancelled && originalIdentity == identity && online {
            let start = Date()
            do {
                let active = try await authenticated()
                guard originalIdentity == identity, !Task.isCancelled else { return }
                try await api.watchNotifications(session: active) { [weak self] in
                    await self?.noticeChanged(for: originalIdentity)
                }
            } catch {}
            if Task.isCancelled || originalIdentity != identity { break }
            failures = Date().timeIntervalSince(start) > 25 ? 0 : min(5, failures + 1)
            try? await Task.sleep(for: .seconds(2 << failures))
        }
    }

    private func noticeChanged(for oldIdentity: UUID) async {
        guard oldIdentity == identity, !Task.isCancelled else { return }
        await refreshUnread()
        if oldIdentity == identity && !Task.isCancelled { inboxRevision = UUID() }
    }

    func rpc(_ name: String, _ body: [String: Parameter] = [:]) async throws -> Data {
        try await request("rest/v1/rpc/" + name, method: "POST", body: body)
    }

    func rows<T: Decodable>(_ table: String, _ query: [(String, String)]) async throws -> [T] {
        let data = try await request("rest/v1/" + table, query: query.map { URLQueryItem(name: $0.0, value: $0.1) })
        return try JSONDecoder().decode([T].self, from: data)
    }

    func allRows<T: Decodable>(_ table: String, _ query: [(String, String)]) async throws -> [T] {
        var all: [T] = []
        while true {
            let page: [T] = try await rows(table, query + [("limit", "100"), ("offset", String(all.count))])
            all.append(contentsOf: page)
            if page.count < 100 { return all }
        }
    }

    private func entries(
        from offset: Int, additionalFilters: [(String, String)]
    ) async throws -> [Transaction] {
        guard let ownerID = session?.user.id else { throw AppError.signedOut }
        return try await rows("transactions", [
            ("select", fields), ("owner_id", "eq." + ownerID.uuidString),
            ("order", "accounting_date.desc,created_at.desc,id.desc"),
            ("limit", String(pageSize)), ("offset", String(offset))
        ] + additionalFilters)
    }

    func reportEntries(month: String) async throws -> [Transaction] {
        guard month.count == 7, let first = ISO8601DateFormatter().date(from: month + "-01T12:00:00+07:00")
        else { throw AppError.invalidResponse }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        guard let next = calendar.date(byAdding: .month, value: 1, to: first) else { throw AppError.invalidResponse }
        return try await cashflow(first: month + "-01", end: AccountingDate.string(next))
    }

    func reportEntries(from first: String, through last: String) async throws -> [Transaction] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        guard let date = ISO8601DateFormatter().date(from: AccountingDate.noon(on: last)),
              let next = calendar.date(byAdding: .day, value: 1, to: date) else { throw AppError.invalidResponse }
        return try await cashflow(first: first, end: AccountingDate.string(next))
    }

    private func cashflow(first: String, end: String) async throws -> [Transaction] {
        guard let owner = session?.user.id else { throw AppError.signedOut }
        let started = identity
        let ledger = try await fetchReport(filters: [
            ("accounting_date", "gte." + first), ("accounting_date", "lt." + end)
        ])
        guard started == identity else { throw CancellationError() }
        // Send UTC bounds so URL query decoders cannot interpret the offset's + as a space.
        let iso = ISO8601DateFormatter()
        guard let startDate = iso.date(from: first + "T00:00:00+07:00"),
              let endDate = iso.date(from: end + "T00:00:00+07:00") else { throw AppError.invalidResponse }
        let debits: [ApprovedBankDebit] = try await allRows("inbound_bank_transactions", [
            ("select", "matched_transaction_id,amount_bigint::text,occurred_at,linked:transactions!inbound_bank_transactions_matched_transaction_id_fkey(kind)"),
            ("owner_id", "eq." + owner.uuidString), ("status", "eq.approved"), ("kind", "eq.expense"),
            ("matched_transaction_id", "not.is.null"),
            ("occurred_at", "gte." + iso.string(from: startDate)),
            ("occurred_at", "lt." + iso.string(from: endDate)), ("order", "occurred_at.desc,id.desc")
        ])
        guard started == identity else { throw CancellationError() }
        struct Inflow: Decodable { let id: UUID; let accounting_date: String; let amount_bigint: Dong }
        let inflows: [Inflow] = try await allRows("opted_loan_income", [
            ("select", "id,accounting_date,amount_bigint"), ("accounting_date", "gte." + first),
            ("accounting_date", "lt." + end), ("order", "accounting_date.desc,id.desc")
        ])
        guard started == identity else { throw CancellationError() }
        let visible = ledger.filter { !($0.kind == .loan && $0.includeInIncome == true) }
        let masked = inflows.map { row in
            Transaction(id: row.id, kind: .loan, amount: row.amount_bigint, day: row.accounting_date,
                        note: "Vay · Tính vào thu", categoryID: nil, includeInIncome: true, projectedIncome: true)
        }
        let ids = Set(masked.map(\.id))
        return try ApprovedBankDebit.reconcile(visible.filter { !ids.contains($0.id) } + masked, debits: debits)
    }

    func updateProfileCache(name: String?, avatar: String?) {
        guard let ownerID = session?.user.id, storageReady else { return }
        var updated = snapshot
        updated.cachedProfileName = name
        updated.cachedAvatarPath = avatar
        try? persist(updated, ownerID)
    }

    func refreshAdminStatus() async {
        guard let ownerID = session?.user.id, online else { return }
        struct Status: Decodable { let is_admin: Bool }
        guard let data = try? await request("functions/v1/admin", method: "POST", body: ["action": .text("status")]),
              let decoded = try? JSONDecoder().decode(Status.self, from: data),
              !Task.isCancelled else { return }
        isAdmin = decoded.is_admin
        if storageReady {
            var updated = snapshot
            updated.cachedIsAdmin = decoded.is_admin
            try? persist(updated, ownerID)
        }
    }

    func cachedImageData(for asset: String) -> Data? {
        cachedPrivateImages[asset]
    }

    func loadPrivateImageData(_ asset: String) async throws -> Data {
        if let cached = cachedPrivateImages[asset] {
            return cached
        }
        let data = try await PrivateMedia(store: self).data(asset)
        if cachedPrivateImages.count >= 30, let firstKey = cachedPrivateImages.keys.first {
            cachedPrivateImages.removeValue(forKey: firstKey)
        }
        cachedPrivateImages[asset] = data
        return data
    }

    func saveLoanBiometricPIN(_ pin: String) {
        guard let ownerID = session?.user.id,
              let host = api?.baseURL.host else { return }
        let kc = SessionKeychain(namespace: host + "/loan-pin/" + ownerID.uuidString)
        struct PinBox: Codable { let pin: String }
        try? kc.save(PinBox(pin: pin))
    }

    func loadLoanBiometricPIN() -> String? {
        guard let ownerID = session?.user.id,
              let host = api?.baseURL.host else { return nil }
        let kc = SessionKeychain(namespace: host + "/loan-pin/" + ownerID.uuidString)
        struct PinBox: Codable { let pin: String }
        return (try? kc.load(PinBox.self))?.pin
    }

    func clearLoanBiometricPIN() {
        guard let ownerID = session?.user.id,
              let host = api?.baseURL.host else { return }
        let kc = SessionKeychain(namespace: host + "/loan-pin/" + ownerID.uuidString)
        try? kc.remove()
    }

    private func fetchReport(filters: [(String, String)]) async throws -> [Transaction] {
        var results: [Transaction] = []
        while true {
            let page = try await entries(from: results.count, additionalFilters: filters)
            results.append(contentsOf: page)
            if page.count < pageSize { return results }
        }
    }

    func reload() async {
        guard let ownerID = session?.user.id, online else { return }
        guard !loading else { reloadQueued = true; return }
        let originalIdentity = identity
        let requested = monthKey
        let revision = loanRevision
        loading = true
        defer {
            if originalIdentity == identity {
                loading = false
                hasCompletedInitialLoad = true
                if reloadQueued || requested != monthKey {
                    reloadQueued = false
                    Task { await self.reload() }
                }
            }
        }
        problem = nil
        do {
            if storageReady {
                try await flushPending()
                try await flushPlans(ownerID: ownerID)
            }
            async let loadedEntries = reportEntries(month: requested)
            async let loadedCategories: [Category] = rows("categories", [
                ("select", "id,name,kind,owner_id"), ("order", "name.asc,id.asc")
            ])
            let (remote, categories) = try await (loadedEntries, loadedCategories)
            guard originalIdentity == identity else { return }
            guard requested == monthKey else { return }
            history = revision == loanRevision ? remote : remote.filter { !$0.requiresLoanAccess }
            historyMonth = requested
            if storageReady {
                var updated = snapshot
                updated.cachedEntries = remote.filter { $0.kind == .income || $0.kind == .expense }
                updated.cachedMonthlySummaries[requested] = history.filter { !$0.requiresLoanAccess }
                let others = updated.cachedMonthlySummaries.keys.filter { $0 != requested }.sorted(by: >).prefix(2)
                updated.cachedMonthlySummaries = updated.cachedMonthlySummaries.filter { $0.key == requested || others.contains($0.key) }
                updated.categories = categories
                try persist(updated, ownerID)
            }
            Task { [weak self] in await self?.refreshAdminStatus() }
        } catch {
            if originalIdentity == identity && !(error is CancellationError) { problem = error.localizedDescription }
        }
    }

    func record(_ command: NewTransaction) throws {
        guard let ownerID = session?.user.id else { throw AppError.signedOut }
        guard storageReady else { throw AppError.storage }
        var updated = snapshot
        updated.pending.append(PendingTransaction(command: command))
        try persist(updated, ownerID)
    }

    func recordPlan(_ plan: PendingPlan) throws {
        guard let owner = session?.user.id else { throw AppError.signedOut }
        guard storageReady else { throw AppError.storage }
        guard !snapshot.pendingPlans.contains(where: { $0.id == plan.id }) else { return }
        var updated = snapshot
        updated.pendingPlans.append(plan)
        try persist(updated, owner)
    }

    func retryPlan(_ id: UUID) throws {
        guard !syncing, let owner = session?.user.id else { throw AppError.storage }
        guard let index = snapshot.pendingPlans.firstIndex(where: { $0.id == id }) else { return }
        var updated = snapshot
        updated.pendingPlans[index].attempts = 0
        updated.pendingPlans[index].blocked = false
        updated.pendingPlans[index].retryAfter = nil
        try persist(updated, owner)
    }

    private func flushPlans(ownerID: UUID) async throws {
        let originalIdentity = identity
        syncing = true
        defer { if originalIdentity == identity { syncing = false } }
        for plan in snapshot.pendingPlans where !plan.blocked && (plan.retryAfter ?? .distantPast) <= Date() {
            do {
                _ = try await rpc("create_planned_expense", plan.payload)
                guard originalIdentity == identity else { return }
                var updated = snapshot
                updated.pendingPlans.removeAll { $0.id == plan.id }
                try persist(updated, ownerID)
            } catch {
                guard originalIdentity == identity, !(error is CancellationError) else { return }
                guard let index = snapshot.pendingPlans.firstIndex(where: { $0.id == plan.id }) else { continue }
                var updated = snapshot
                updated.pendingPlans[index].attempts += 1
                let attempts = updated.pendingPlans[index].attempts
                let permanent = (error as? AppError).map { !$0.retryable } ?? false
                updated.pendingPlans[index].blocked = permanent || attempts >= 5
                updated.pendingPlans[index].retryAfter = Date().addingTimeInterval(Double(5 << attempts))
                try persist(updated, ownerID)
                if !permanent { throw error }
            }
        }
    }

    func retry(_ id: UUID) throws {
        guard let ownerID = session?.user.id else { throw AppError.signedOut }
        guard let index = snapshot.pending.firstIndex(where: { $0.id == id }) else { return }
        var updated = snapshot
        updated.pending[index].attempts = 0
        updated.pending[index].blocked = false
        updated.pending[index].retryAfter = nil
        try persist(updated, ownerID)
    }

    func discard(_ id: UUID) throws {
        guard !syncing, let ownerID = session?.user.id else { throw AppError.storage }
        guard let entry = snapshot.pending.first(where: { $0.id == id }),
              entry.hasAttempted != true, entry.attempts == 0 else { throw AppError.request(409) }
        var updated = snapshot
        updated.pending.removeAll { $0.id == id }
        try persist(updated, ownerID)
    }

    private func persist(_ updated: LedgerSnapshot, _ owner: UUID) throws {
        guard let disk else { throw AppError.storage }
        try disk.save(updated, owner: owner)
        snapshot = updated
    }

    private func flushPending() async throws {
        guard !syncing, let ownerID = session?.user.id else { return }
        let originalIdentity = identity
        syncing = true
        defer { if originalIdentity == identity { syncing = false } }
        for entry in snapshot.pending where !entry.blocked && (entry.retryAfter ?? .distantPast) <= Date() {
            do {
                let command = entry.command
                guard let index = snapshot.pending.firstIndex(where: { $0.id == entry.id }) else { continue }
                if snapshot.pending[index].hasAttempted != true {
                    var attempted = snapshot
                    attempted.pending[index].hasAttempted = true
                    try persist(attempted, ownerID)
                }
                let result = try await rpc("create_personal_transaction", [
                    "p_wallet_id": .null, "p_kind": .text(command.kind.rawValue),
                    "p_amount_bigint": .text(String(command.amount.value)),
                    "p_occurred_at": .text(AccountingDate.noon(on: command.day)),
                    "p_accounting_date": .text(command.day), "p_category_id": .id(command.categoryID),
                    "p_note": .text(command.note), "p_idempotency_key": .id(command.id),
                    "p_affects_outstanding": .bool(false), "p_loan_connection_id": .null,
                    "p_loan_counterparty_id": .null, "p_loan_lender_name": .null, "p_loan_purpose": .null,
                    "p_affects_wallet": .bool(false), "p_loan_origin_transaction_id": .null,
                    "p_share_with_counterparty": .bool(false), "p_include_in_income": .bool(false)
                ])
                struct Acknowledgment: Decodable { let id: UUID }
                let receipt = try JSONDecoder().decode(Acknowledgment.self, from: result)
                guard originalIdentity == identity else { return }
                let confirmed = Transaction(id: receipt.id, kind: command.kind, amount: command.amount,
                                            day: command.day, note: command.note, categoryID: command.categoryID,
                                            includeInIncome: false)
                var updated = snapshot
                updated.cachedEntries.removeAll { $0.id == receipt.id }
                updated.cachedEntries.insert(confirmed, at: 0)
                let key = String(command.day.prefix(7))
                if var month = updated.cachedMonthlySummaries[key] {
                    month.removeAll { $0.id == confirmed.id }
                    month.insert(confirmed, at: 0)
                    updated.cachedMonthlySummaries[key] = month
                }
                updated.pending.removeAll { $0.id == entry.id }
                try persist(updated, ownerID)
                if historyMonth == key && !history.contains(where: { $0.id == receipt.id }) { history.insert(confirmed, at: 0) }
            } catch {
                guard originalIdentity == identity, !(error is CancellationError) else { return }
                guard let index = snapshot.pending.firstIndex(where: { $0.id == entry.id }) else { continue }
                var updated = snapshot
                updated.pending[index].attempts += 1
                let attempts = updated.pending[index].attempts
                let permanent = (error as? AppError).map { !$0.retryable } ?? false
                updated.pending[index].blocked = permanent || attempts >= 5
                updated.pending[index].retryAfter = Date().addingTimeInterval(Double(5 << attempts))
                try persist(updated, ownerID)
                if !permanent { throw error }
            }
        }
    }
}
