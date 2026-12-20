import Charts
import PhotosUI
import SwiftUI

@main
struct MoneyMateApp: App {
    @State private var store = MoneyMateStore()
    @AppStorage("appearance") private var appearance = "system"
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            Group {
                if store.recoverySession != nil {
                    PasswordResetScreen()
                } else if let session = store.session {
                    AppTabs().id(session.user.id)
                } else {
                    SignInScreen()
                }
            }
            .environment(store)
            .environment(\.locale, Locale(identifier: "vi_VN"))
            .environment(\.timeZone, AccountingDate.timeZone)
            .preferredColorScheme(appearance == "dark" ? .dark : appearance == "light" ? .light : nil)
            .tint(AppTheme.accent)
            .task(id: store.session?.user.id) { await store.reload() }
            .onOpenURL { url in Task { await store.openEmailLink(url) } }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await store.reload() } }
            }
        }
    }
}

// MARK: - Sign In & Password Reset

// MARK: - Auth Wave Header & Pill Fields

private struct AuthWaveShape: Shape {
    var phase: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: .zero)
        path.addLine(to: CGPoint(x: rect.width, y: 0))
        path.addLine(to: CGPoint(x: rect.width, y: rect.height - 28))
        path.addCurve(
            to: CGPoint(x: rect.width * 0.45, y: rect.height - 14 + phase),
            control1: CGPoint(x: rect.width * 0.82, y: rect.height + 8),
            control2: CGPoint(x: rect.width * 0.62, y: rect.height - 4)
        )
        path.addCurve(
            to: CGPoint(x: 0, y: rect.height - 22),
            control1: CGPoint(x: rect.width * 0.28, y: rect.height - 24 - phase),
            control2: CGPoint(x: rect.width * 0.12, y: rect.height - 38)
        )
        path.closeSubpath()
        return path
    }
}

private struct AuthWaveHeader: View {
    var subtitle: String = "Thu chi thông minh, chia tiền minh bạch"

    var body: some View {
        ZStack(alignment: .bottom) {
            LinearGradient(
                colors: [AppTheme.income.opacity(0.65), AppTheme.accent.opacity(0.75)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .clipShape(AuthWaveShape(phase: 14))
            .offset(y: 10)

            LinearGradient(
                colors: [AppTheme.accent, AppTheme.income],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .clipShape(AuthWaveShape(phase: 0))

            VStack(spacing: 10) {
                ZStack {
                    Circle()
                        .fill(.white.opacity(0.18))
                        .frame(width: 68, height: 68)
                    Image(systemName: "wallet.bifold.fill")
                        .font(.system(size: 30, weight: .semibold))
                        .foregroundStyle(.white)
                }
                .accessibilityHidden(true)

                Text("MoneyMate")
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)

                Text(subtitle)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.white.opacity(0.88))
            }
            .padding(.bottom, 44)
            .padding(.top, 56)
        }
        .frame(height: 228)
        .frame(maxWidth: .infinity)
    }
}

private struct AuthPillField: View {
    let icon: String
    let placeholder: String
    @Binding var text: String
    var isSecure: Bool = false
    var showCheck: Bool = false
    var keyboard: UIKeyboardType = .default
    var contentType: UITextContentType? = nil
    @State private var revealed = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(AppTheme.accent)
                .frame(width: 20)

            Group {
                if isSecure && !revealed {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                        .keyboardType(keyboard)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
            }
            .textContentType(contentType)
            .font(.body)

            if isSecure {
                Button {
                    revealed.toggle()
                } label: {
                    Image(systemName: revealed ? "eye.slash" : "eye")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(revealed ? "Ẩn mật khẩu" : "Hiện mật khẩu")
            } else if showCheck {
                Image(systemName: "checkmark")
                    .font(.footnote.bold())
                    .foregroundStyle(AppTheme.accent)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .background(AppTheme.surfaceMuted, in: Capsule())
    }
}

struct SignInScreen: View {
    enum Mode: String, CaseIterable, Identifiable {
        case signIn = "Đăng nhập", register = "Tạo tài khoản", recover = "Quên mật khẩu"
        var id: String { rawValue }
    }

    @Environment(MoneyMateStore.self) private var store
    @AppStorage("rememberedEmail") private var rememberedEmail = ""
    @State private var mode = Mode.signIn
    @State private var email = ""
    @State private var password = ""
    @State private var rememberMe = true
    @State private var message: String?
    @State private var isSuccessMessage = false
    @State private var busy = false

    private var heading: String {
        switch mode {
        case .signIn: "Chào mừng trở lại!"
        case .register: "Tạo tài khoản"
        case .recover: "Quên mật khẩu?"
        }
    }

    private var subtitleText: String {
        switch mode {
        case .signIn: "Đăng nhập để tiếp tục quản lý chi tiêu."
        case .register: "Bắt đầu theo dõi thu chi và chia tiền cùng nhau."
        case .recover: "Nhập email đã đăng ký để nhận liên kết đặt lại."
        }
    }

    private var validEmail: Bool {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.contains("@") && trimmed.contains(".")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    AuthWaveHeader()

                    VStack(spacing: 20) {
                        VStack(spacing: 6) {
                            Text(heading)
                                .font(.title2.bold())
                            Text(subtitleText)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                        }
                        .padding(.top, 18)

                        if store.configured {
                            VStack(spacing: 14) {
                                AuthPillField(
                                    icon: "envelope.fill",
                                    placeholder: "Email",
                                    text: $email,
                                    showCheck: validEmail,
                                    keyboard: .emailAddress,
                                    contentType: .emailAddress
                                )

                                if mode != .recover {
                                    AuthPillField(
                                        icon: "lock.fill",
                                        placeholder: "Mật khẩu",
                                        text: $password,
                                        isSecure: true,
                                        contentType: mode == .register ? .newPassword : .password
                                    )
                                }

                                if mode == .signIn {
                                    HStack {
                                        Button {
                                            rememberMe.toggle()
                                        } label: {
                                            HStack(spacing: 6) {
                                                Image(systemName: rememberMe ? "checkmark.circle.fill" : "circle")
                                                    .foregroundStyle(rememberMe ? AppTheme.accent : .secondary)
                                                Text("Ghi nhớ email")
                                                    .foregroundStyle(.secondary)
                                            }
                                            .font(.footnote)
                                        }
                                        .buttonStyle(.plain)

                                        Spacer()

                                        Button("Quên mật khẩu?") {
                                            switchMode(.recover)
                                        }
                                        .font(.footnote.weight(.semibold))
                                        .foregroundStyle(AppTheme.accent)
                                        .disabled(busy)
                                    }
                                    .padding(.horizontal, 6)
                                }

                                if let message {
                                    Label(message, systemImage: isSuccessMessage ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                                        .font(.footnote)
                                        .foregroundStyle(isSuccessMessage ? AppTheme.income : AppTheme.expense)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, 6)
                                }

                                Button {
                                    Task { await submit() }
                                } label: {
                                    Text(mode.rawValue)
                                        .fontWeight(.semibold)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                }
                                .buttonStyle(MoneyActionStyle())
                                .buttonBorderShape(.capsule)
                                .disabled(busy || !validEmail || (mode != .recover && password.isEmpty))
                                .padding(.top, 4)

                                HStack(spacing: 4) {
                                    if mode == .signIn {
                                        Text("Chưa có tài khoản?")
                                            .foregroundStyle(.secondary)
                                        Button("Đăng ký ngay") { switchMode(.register) }
                                            .fontWeight(.semibold)
                                            .foregroundStyle(AppTheme.accent)
                                    } else {
                                        Text(mode == .register ? "Đã có tài khoản?" : "Đã nhớ mật khẩu?")
                                            .foregroundStyle(.secondary)
                                        Button("Đăng nhập") { switchMode(.signIn) }
                                            .fontWeight(.semibold)
                                            .foregroundStyle(AppTheme.accent)
                                    }
                                }
                                .font(.footnote)
                                .disabled(busy)
                                .padding(.top, 6)
                            }
                        } else {
                            SurfaceCard {
                                ContentUnavailableView(
                                    "Chưa cấu hình Supabase",
                                    systemImage: "server.rack",
                                    description: Text("Cần bản dựng đã kết nối với môi trường MoneyMate.")
                                )
                            }
                        }

                        if let problem = store.problem {
                            Label(problem, systemImage: "exclamationmark.triangle.fill")
                                .font(.footnote)
                                .foregroundStyle(AppTheme.warning)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, 24)
                    .padding(.bottom, 32)
                }
            }
            .ignoresSafeArea(edges: .top)
            .background(AppTheme.surface.ignoresSafeArea())
            .fullScreenLoading(busy, message: "Đang kết nối…")
            .onAppear {
                if email.isEmpty && !rememberedEmail.isEmpty {
                    email = rememberedEmail
                }
            }
        }
    }

    private func switchMode(_ next: Mode) {
        withAnimation(.easeInOut(duration: 0.2)) {
            mode = next
            message = nil
            password = ""
        }
    }

    private func submit() async {
        busy = true
        message = nil
        isSuccessMessage = false
        defer { busy = false }
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        rememberedEmail = rememberMe ? address : ""
        do {
            switch mode {
            case .signIn:
                try await store.signIn(email: address, password: password)
            case .register:
                if try await !store.register(email: address, password: password) {
                    isSuccessMessage = true
                    message = "Kiểm tra email để xác nhận tài khoản rồi quay lại đăng nhập."
                }
            case .recover:
                try await store.recover(email: address)
                isSuccessMessage = true
                message = "Nếu email đã đăng ký, hãy mở liên kết đặt lại mật khẩu trong email."
            }
        } catch {
            isSuccessMessage = false
            message = error.localizedDescription
        }
    }
}

struct PasswordResetScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var password = ""
    @State private var confirmation = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    AuthWaveHeader(subtitle: "Thiết lập mật khẩu mới cho tài khoản")

                    VStack(spacing: 16) {
                        Text("Đặt lại mật khẩu")
                            .font(.title2.bold())
                            .padding(.top, 18)

                        AuthPillField(
                            icon: "lock.fill",
                            placeholder: "Mật khẩu mới (tối thiểu 8 ký tự)",
                            text: $password,
                            isSecure: true,
                            contentType: .newPassword
                        )
                        AuthPillField(
                            icon: "lock.rotation",
                            placeholder: "Xác nhận mật khẩu",
                            text: $confirmation,
                            isSecure: true,
                            contentType: .newPassword
                        )

                        if let message = request.message {
                            Label(message, systemImage: "exclamationmark.circle.fill")
                                .font(.footnote)
                                .foregroundStyle(AppTheme.expense)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }

                        Button {
                            Task { await request.run { try await store.updateRecoveredPassword(password) } }
                        } label: {
                            Text("Đặt mật khẩu mới")
                                .fontWeight(.semibold)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 8)
                        }
                        .buttonStyle(MoneyActionStyle())
                        .buttonBorderShape(.capsule)
                        .disabled(request.busy || password.count < 8 || password != confirmation)

                        Button("Hủy") {
                            store.cancelPasswordRecovery()
                        }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .disabled(request.busy)
                        .padding(.top, 4)
                    }
                    .padding(.horizontal, 24)
                    .padding(.bottom, 32)
                }
            }
            .ignoresSafeArea(edges: .top)
            .background(AppTheme.surface.ignoresSafeArea())
            .fullScreenLoading(request.busy, message: "Đang cập nhật…")
        }
    }
}

// MARK: - Main Tabs

struct AppTabs: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var composingKind: EntryKind?

    var body: some View {
        TabView {
            Tab("Tổng quan", systemImage: "house.fill") {
                NavigationStack {
                    DashboardScreen(onQuickAdd: { kind in composingKind = kind })
                        .toolbar { addButton }
                }
            }
            Tab("Giao dịch", systemImage: "list.bullet.rectangle.portrait") {
                NavigationStack {
                    TransactionsScreen()
                        .toolbar { addButton }
                }
            }
            Tab("Chia tiền", systemImage: "person.2.fill") {
                NavigationStack { SharingScreen() }
            }
            Tab("Báo cáo", systemImage: "chart.bar.xaxis") {
                NavigationStack { ReportScreen() }
            }
            Tab("Khác", systemImage: "ellipsis.circle") {
                NavigationStack { MoreScreen() }
            }
            .badge(store.unreadCount >= 100 ? Text("99+") : store.unreadCount == 0 ? nil : Text(store.unreadCount.formatted()))
        }
        .onChange(of: store.monthKey) { _, _ in Task { await store.reload() } }
        .task(id: phase == .active && store.online ? store.nextRetry : nil) {
            guard phase == .active, store.online, let retry = store.nextRetry else { return }
            do {
                try await Task.sleep(for: .seconds(max(1, retry.timeIntervalSinceNow)))
                while store.loading && !Task.isCancelled { try await Task.sleep(for: .seconds(1)) }
                try Task.checkCancellation()
                await store.reload()
            } catch {}
        }
        .task(id: phase == .active && store.online ? store.session?.expiresAt : nil) {
            if phase == .active && store.online { await store.watchInbox() }
        }
        .sheet(item: $composingKind) { kind in
            NavigationStack { TransactionForm(initialKind: kind) }
        }
    }

    private var addButton: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button("Ghi giao dịch", systemImage: "plus") { composingKind = .expense }
                .labelStyle(.iconOnly)
                .buttonStyle(.glassProminent)
                .disabled(!store.storageReady)
        }
    }
}

// MARK: - Dashboard

struct DashboardScreen: View {
    @Environment(MoneyMateStore.self) private var store
    var onQuickAdd: (EntryKind) -> Void = { _ in }

    private var monthKey: String { store.monthKey }
    private var effectiveMonthRows: [Transaction] { store.displayedHistory }
    private var hasSummary: Bool { store.monthAvailable || !effectiveMonthRows.isEmpty }

    private var showInitialSkeleton: Bool {
        !store.hasCompletedInitialLoad && store.loading
            && store.displayedHistory.isEmpty && effectiveMonthRows.isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                SyncStatusPill(
                    online: store.online,
                    problem: store.problem,
                    pendingCount: store.snapshot.pending.count
                )

                LedgerMonthPicker()
                if hasSummary {
                    MonthlySummaryCard(rows: effectiveMonthRows, monthKey: monthKey)
                } else if !store.online || store.problem != nil {
                    ContentUnavailableView("Chưa tải được tháng này", systemImage: "calendar.badge.exclamationmark",
                                           description: Text("Kết nối mạng và kéo xuống để tải lại."))
                } else {
                    ProgressView("Đang tổng hợp giao dịch…").padding()
                }

                QuickActionStrip(onQuickAdd: onQuickAdd)

                if effectiveMonthRows.contains(where: { $0.spending > 0 }) {
                    DailySpendingCard(entries: effectiveMonthRows)
                    CategoryDonutCard(entries: effectiveMonthRows, categories: store.categories)
                }

                if hasSummary {
                    RecentTransactionsCard(
                        entries: Array(effectiveMonthRows.prefix(6)),
                        onQuickAdd: { onQuickAdd(.expense) }
                    )
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 10)
        }
        .background(AppTheme.background.ignoresSafeArea())
        .navigationTitle("Tổng quan")
        .fullScreenLoading(showInitialSkeleton, message: "Đang tải dữ liệu…")
        .refreshable { await store.reload() }
    }
}

private struct LedgerMonthPicker: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private func shiftMonth(_ delta: Int) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        guard let start = calendar.dateInterval(of: .month, for: store.selectedMonth ?? Date())?.start,
              let next = calendar.date(byAdding: .month, value: delta, to: start) else { return }
        store.selectedMonth = calendar.isDate(next, equalTo: Date(), toGranularity: .month) ? nil : next
    }

    var body: some View {
        HStack {
            Button("Tháng trước", systemImage: "chevron.left") { shiftMonth(-1) }
                .labelStyle(.iconOnly).buttonStyle(.glass).controlSize(.large)
            Spacer()
            Button { store.selectedMonth = nil } label: {
                VStack(spacing: 3) {
                    Label("Tháng \(store.monthKey.suffix(2))/\(store.monthKey.prefix(4))", systemImage: "calendar")
                        .font(.headline.monospacedDigit())
                    if store.selectedMonth != nil {
                        Text("Về tháng này").font(.caption)
                    }
                }
            }.disabled(store.selectedMonth == nil)
            Spacer()
            Button("Tháng sau", systemImage: "chevron.right") { shiftMonth(1) }
                .labelStyle(.iconOnly).buttonStyle(.glass).controlSize(.large)
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: store.monthKey)
    }

}

private struct MonthlySummaryCard: View {
    let rows: [Transaction]
    let monthKey: String

    private var spending: Decimal { MonthLedger.spending(rows) }
    private var income: Decimal { rows.reduce(.zero) { $0 + $1.income } }
    private var balance: Decimal { income - spending }

    private var monthTitle: String {
        let parts = monthKey.split(separator: "-")
        guard parts.count == 2 else { return "Tháng này" }
        return "Tháng \(parts[1])/\(parts[0])"
    }

    var body: some View {
        VStack(spacing: 0) {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("Chi tiêu · \(monthTitle)", systemImage: "flame.fill")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(AppTheme.expense)
                        Spacer()
                        Text("\(rows.filter { $0.spending > 0 }.count) khoản")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                    Text(Dong.format(spending))
                        .font(.system(size: 32, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.primary)
                        .minimumScaleFactor(0.7)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            Divider().padding(.horizontal)
            HStack(spacing: 12) {
                MetricCard(
                    title: "Thu nhập",
                    value: Dong.format(income),
                    icon: "arrow.down.left.circle.fill",
                    color: AppTheme.income
                )
                Divider()
                MetricCard(
                    title: "Chênh lệch",
                    value: Dong.format(balance),
                    icon: balance >= 0 ? "checkmark.seal.fill" : "exclamationmark.triangle.fill",
                    color: balance >= 0 ? AppTheme.info : AppTheme.warning
                )
            }.padding(14)
        }.moneyGroup()
    }
}

private struct QuickActionStrip: View {
    var onQuickAdd: (EntryKind) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let columns = typeSize.isAccessibilitySize ? 1 : 5
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 0), spacing: 0), count: columns), spacing: 0) {
            NavigationLink { CheckInList() } label: {
                shortcut("Ghi nhanh", "bolt.fill", AppTheme.warning)
            }
            Button { onQuickAdd(.expense) } label: {
                shortcut("Ghi chi", "minus.circle.fill", AppTheme.expense)
            }.accessibilityLabel("Ghi chi tiêu")
            Button { onQuickAdd(.income) } label: {
                shortcut("Ghi thu", "plus.circle.fill", AppTheme.income)
            }.accessibilityLabel("Ghi thu nhập")
            NavigationLink { BudgetScreen() } label: {
                shortcut("Ngân sách", "gauge.with.dots.needle.50percent", AppTheme.accent)
            }
            NavigationLink { ReceiptList() } label: {
                shortcut("Hóa đơn", "doc.text.viewfinder", AppTheme.info)
            }
        }
        .buttonStyle(.plain)
        .padding(.vertical, 10)
        .moneyGroup()
    }

    private func shortcut(_ title: String, _ symbol: String, _ color: Color) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 7))
        return layout {
            Image(systemName: symbol).font(.title3.weight(.semibold)).foregroundStyle(color)
                .frame(width: 28, height: 28)
            Text(title).font(.caption.weight(.medium))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: 32, alignment: .top)
        }
        .frame(maxWidth: .infinity, minHeight: 48, alignment: typeSize.isAccessibilitySize ? .leading : .top)
        .padding(.horizontal, typeSize.isAccessibilitySize ? 14 : 2)
        .contentShape(Rectangle())
    }
}

private struct DailySpendingCard: View {
    struct DayTotal: Identifiable {
        let day: String
        let shortLabel: String
        let amount: Double
        var id: String { day }
    }

    let entries: [Transaction]
    @ScaledMetric(relativeTo: .caption2) private var tickWidth: CGFloat = 48

    private var points: [DayTotal] {
        let grouped = Dictionary(grouping: entries.filter { $0.spending > 0 }, by: \.day)
        return grouped.keys.sorted().suffix(14).map { day in
            let total = (grouped[day] ?? []).reduce(Decimal.zero) { $0 + $1.spending }
            let parts = day.split(separator: "-")
            let label = parts.count == 3 ? "\(parts[2])/\(parts[1])" : day
            return DayTotal(day: day, shortLabel: label, amount: NSDecimalNumber(decimal: total).doubleValue)
        }
    }

    var body: some View {
        if !points.isEmpty {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label("Xu hướng chi tiêu", systemImage: "chart.bar.fill")
                            .font(.headline)
                        Spacer()
                        Text("\(points.count) ngày gần nhất")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    GeometryReader { proxy in
                        let series = points
                        let capacity = max(1, min(7, Int((proxy.size.width - 64) / tickWidth)))
                        let ticks = SpendingAxis.labels(series.map(\.shortLabel), capacity: capacity)
                        Chart(series) { point in
                            BarMark(
                                x: .value("Ngày", point.shortLabel),
                                y: .value("Chi tiêu", point.amount)
                            )
                            .foregroundStyle(AppTheme.accent.gradient)
                            .cornerRadius(5)
                        }
                        .chartYAxis {
                            AxisMarks(position: .leading) { value in
                                AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5, dash: [3]))
                                    .foregroundStyle(AppTheme.border)
                                AxisValueLabel {
                                    if let num = value.as(Double.self) {
                                        Text(Dong.formatCompact(Decimal(num)))
                                            .font(.caption2.monospacedDigit())
                                    }
                                }
                            }
                        }
                        .chartXAxis {
                            AxisMarks(values: ticks) { value in
                                AxisValueLabel(collisionResolution: .greedy) {
                                    if let day = value.as(String.self) {
                                        Text(day).font(.caption2.monospacedDigit()).lineLimit(1).fixedSize()
                                    }
                                }
                            }
                        }
                    }
                    .frame(height: 165)
                }
            }
        }
    }
}

struct CategoryDonutCard: View {
    struct Slice: Identifiable {
        let name: String
        let value: Decimal
        let doubleValue: Double
        let color: Color
        let icon: String
        var id: String { name }
    }

    let entries: [Transaction]
    let categories: [Category]

    private var totalSpending: Decimal {
        entries.reduce(.zero) { $0 + $1.spending }
    }

    private var slices: [Slice] {
        let spendingEntries = entries.filter { $0.spending > 0 }
        let groups: [String: [Transaction]] = Dictionary(grouping: spendingEntries) { entry in
            if entry.kind == .repayment { return "Trả nợ" }
            return categories.first { $0.id == entry.categoryID }?.name ?? "Chưa phân loại"
        }
        let totals: [(name: String, value: Decimal)] = groups.map { key, items in
            let sum: Decimal = items.reduce(.zero) { $0 + $1.spending }
            return (name: key, value: sum)
        }
        let sorted = totals.sorted { lhs, rhs in
            lhs.value == rhs.value ? lhs.name < rhs.name : lhs.value > rhs.value
        }

        let top = Array(sorted.prefix(5))
        let rest = sorted.dropFirst(5)
        var combined = top.enumerated().map { idx, item in
            Slice(
                name: item.name,
                value: item.value,
                doubleValue: NSDecimalNumber(decimal: item.value).doubleValue,
                color: AppTheme.chartPalette[idx % AppTheme.chartPalette.count],
                icon: CategoryIcon.symbol(for: item.name, kind: .expense)
            )
        }
        if !rest.isEmpty {
            let otherTotal = rest.reduce(Decimal.zero) { $0 + $1.value }
            combined.append(Slice(
                name: "Khác",
                value: otherTotal,
                doubleValue: NSDecimalNumber(decimal: otherTotal).doubleValue,
                color: AppTheme.neutral,
                icon: "ellipsis.circle.fill"
            ))
        }
        return combined
    }

    var body: some View {
        if !slices.isEmpty {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 14) {
                    Label("Cơ cấu chi tiêu", systemImage: "chart.pie.fill")
                        .font(.headline)

                    HStack(spacing: 16) {
                        ZStack {
                            Chart(slices) { slice in
                                SectorMark(
                                    angle: .value("Số tiền", slice.doubleValue),
                                    innerRadius: .ratio(0.62),
                                    angularInset: 2
                                )
                                .cornerRadius(4)
                                .foregroundStyle(slice.color)
                            }
                            .frame(width: 130, height: 130)
                            .accessibilityHidden(true)

                            VStack(spacing: 2) {
                                Text("Tổng chi")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                Text(Dong.formatCompact(totalSpending))
                                    .font(.caption.weight(.bold).monospacedDigit())
                                    .lineLimit(1)
                            }
                        }

                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(slices) { slice in
                                let share = totalSpending > 0
                                    ? Int((NSDecimalNumber(decimal: slice.value).doubleValue / NSDecimalNumber(decimal: totalSpending).doubleValue * 100).rounded())
                                    : 0
                                HStack(spacing: 8) {
                                    Circle()
                                        .fill(slice.color)
                                        .frame(width: 8, height: 8)
                                    Text(slice.name)
                                        .font(.caption.weight(.medium))
                                        .lineLimit(1)
                                    Spacer()
                                    Text("\(share)%")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    Divider().overlay(AppTheme.border)

                    VStack(spacing: 10) {
                        ForEach(slices) { slice in
                            HStack(spacing: 10) {
                                CategoryBadge(icon: slice.icon, color: slice.color, size: 30)
                                Text(slice.name)
                                    .font(.subheadline)
                                Spacer()
                                Text(Dong.format(slice.value))
                                    .font(.subheadline.weight(.semibold).monospacedDigit())
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct RecentTransactionsCard: View {
    let entries: [Transaction]
    var onQuickAdd: () -> Void

    var body: some View {
        SurfaceCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label("Giao dịch gần đây", systemImage: "clock.arrow.circlepath")
                        .font(.headline)
                    Spacer()
                }

                if entries.isEmpty {
                    ContentUnavailableView {
                        Label("Chưa có giao dịch", systemImage: "tray")
                    } description: {
                        Text("Ghi khoản thu hoặc chi đầu tiên để bắt đầu theo dõi.")
                    } actions: {
                        Button("Ghi giao dịch", action: onQuickAdd)
                            .buttonStyle(MoneyActionStyle())
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                            NavigationLink {
                                TransactionDetail(entry: entry)
                            } label: {
                                TransactionRowView(entry: entry)
                                    .padding(.vertical, 8)
                            }
                            .buttonStyle(.plain)

                            if index < entries.count - 1 {
                                Divider().overlay(AppTheme.border.opacity(0.6))
                            }
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Legacy Chart Wrapper (kept for compatibility)

struct SpendingChart: View {
    let entries: [Transaction]
    let categories: [Category]

    var body: some View {
        CategoryDonutCard(entries: entries, categories: categories)
    }
}

// MARK: - Transactions Screen & Row

struct TransactionsScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var search = ""
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var filter: EntryKind?

    private var matching: [Transaction] {
        store.displayedHistory.filter {
            TransactionTotals.matches($0, filter: filter)
                && (search.isEmpty || $0.note.localizedStandardContains(search) || $0.amount.formatted.contains(search))
        }
    }

    private var transactionSummary: some View {
        let totals = TransactionTotals(visible: matching, filter: filter)
        let suffix = filter == nil && search.isEmpty ? "tháng" : "theo bộ lọc"
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(totals.lines, id: \.kind) { line in
                ViewThatFits(in: .horizontal) {
                    HStack {
                        summaryLabel(line, suffix).fixedSize(horizontal: true, vertical: false)
                        Spacer(minLength: 8)
                        summaryAmount(line).fixedSize(horizontal: true, vertical: false)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        summaryLabel(line, suffix)
                        summaryAmount(line)
                    }
                }
            }
            if filter == nil && totals.repaid > 0 {
                Text("Trong đó trả nợ " + Dong.format(totals.repaid)).font(.footnote)
            }
            if !store.monthAvailable { Text("Chỉ gồm giao dịch chờ đồng bộ").font(.caption) }
        }.padding(.vertical, 6)
    }

    private func summaryLabel(_ line: TransactionTotals.Total, _ suffix: String) -> some View {
        Text("\(line.title) \(suffix) · \(line.count) khoản")
            .font(.subheadline).foregroundStyle(.secondary)
    }

    private func summaryAmount(_ line: TransactionTotals.Total) -> some View {
        Text(Dong.format(line.amount)).font(.headline.monospacedDigit()).foregroundStyle(line.kind.tintColor)
    }

    private func dayTotals(_ rows: [Transaction]) -> some View {
        let totals = TransactionTotals(visible: rows, filter: filter)
        return VStack(alignment: .trailing, spacing: 3) {
            ForEach(totals.lines, id: \.kind) { line in
                if line.count > 0 {
                    Text("\(line.title) " + Dong.format(line.amount))
                        .font(.caption.bold().monospacedDigit()).foregroundStyle(line.kind.tintColor)
                }
            }
        }.textCase(nil)
    }

    private var groupedDays: [(day: String, items: [Transaction])] {
        let grouped = Dictionary(grouping: matching, by: \.day)
        return grouped.keys.sorted(by: >).map { day in
            (day: day, items: grouped[day] ?? [])
        }
    }

    private var filterOptions: [EntryKind?] {
        [nil, .expense, .income, .loan, .repayment, .settlement]
    }

    var body: some View {
        List {
            Section {
                LedgerMonthPicker()
                    .buttonStyle(.plain)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
            }
            if store.monthAvailable || !store.displayedHistory.isEmpty {
                Section {
                    transactionSummary
                }
            }
            if !store.online || store.problem != nil || !store.snapshot.pending.isEmpty {
                Section {
                    SyncStatusPill(
                        online: store.online,
                        problem: store.problem,
                        pendingCount: store.snapshot.pending.count
                    )
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            }

            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(filterOptions, id: \.self) { option in
                            let selected = filter == option
                            Button {
                                withAnimation(reduceMotion ? nil : .smooth(duration: 0.2)) { filter = option }
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: option?.systemImage ?? "line.3.horizontal.decrease.circle")
                                    Text(option?.title ?? "Tất cả")
                                }
                                .font(.subheadline.weight(selected ? .semibold : .regular))
                                .foregroundStyle(selected ? AppTheme.accent : Color.secondary)
                                .padding(.horizontal, 12)
                                .frame(minHeight: 44)
                                .overlay(alignment: .bottom) {
                                    if selected { Rectangle().fill(AppTheme.accent).frame(height: 2) }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 2)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 2, trailing: 16))
            }

            if !store.monthAvailable && store.displayedHistory.isEmpty {
                if store.online && store.problem == nil {
                    ProgressView("Đang tải giao dịch…")
                } else {
                    ContentUnavailableView("Chưa tải được tháng này", systemImage: "calendar.badge.exclamationmark")
                }
            } else if matching.isEmpty {
                Section {
                    ContentUnavailableView(
                        "Chưa có giao dịch phù hợp",
                        systemImage: "list.bullet.rectangle",
                        description: Text("Thử đổi bộ lọc hoặc từ khóa tìm kiếm.")
                    )
                }
            } else {
                ForEach(groupedDays, id: \.day) { group in
                    Section {
                        ForEach(group.items) { entry in
                            TransactionLink(entry: entry)
                        }
                    } header: {
                        HStack {
                            Label(AccountingDate.friendlySectionTitle(group.day), systemImage: "calendar")
                            Spacer()
                            dayTotals(group.items)
                        }
                    }
                }
            }

        }
        .moneyList()
        .navigationTitle("Giao dịch")
        .searchable(text: $search, prompt: "Tìm ghi chú hoặc số tiền")
        .fullScreenLoading(!store.hasCompletedInitialLoad && store.loading && store.displayedHistory.isEmpty, message: "Đang tải giao dịch…")
        .sensoryFeedback(.selection, trigger: filter)
        .refreshable { await store.reload() }
    }
}

struct TransactionRowView: View {
    @Environment(MoneyMateStore.self) private var store
    let entry: Transaction

    var body: some View {
        let category = store.categories.first { $0.id == entry.categoryID }
        let pending = store.snapshot.pending.first { $0.id == entry.id }
        let icon = CategoryIcon.symbol(for: category?.name, kind: entry.kind)
        let badgeColor = CategoryIcon.color(for: category?.name, kind: entry.kind)

        HStack(spacing: 12) {
            CategoryBadge(icon: icon, color: badgeColor, size: 38)

            VStack(alignment: .leading, spacing: 3) {
                Text(entry.note.isEmpty ? (category?.name ?? entry.kind.title) : entry.note)
                    .font(.body.weight(.medium))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    Text(entry.kind == .loan && entry.includeInIncome == true ? "Vay · Tính vào thu" : (category?.name ?? entry.kind.title))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let pending {
                        Label(
                            pending.blocked ? "Lỗi đồng bộ" : "Chờ gửi",
                            systemImage: pending.blocked ? "exclamationmark.triangle.fill" : "icloud.and.arrow.up"
                        )
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(pending.blocked ? AppTheme.expense : AppTheme.warning)
                    }
                }
            }

            Spacer(minLength: 8)

            Text(Dong.formatSigned(entry.amount.value, kind: entry.kind))
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .foregroundStyle(entry.kind.tintColor)
                .lineLimit(1)
        }
    }
}

struct TransactionLink: View {
    let entry: Transaction

    var body: some View {
        NavigationLink {
            TransactionDetail(entry: entry)
        } label: {
            TransactionRowView(entry: entry)
        }
    }
}

struct TransactionDetail: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let entry: Transaction
    @State private var showDiscard = false
    @State private var editing = false
    @State private var showDelete = false
    @State private var request = ScreenRequest()
    @State private var evidence: String?
    @State private var evidencePhoto: PhotosPickerItem?
    @State private var issue: String?

    var body: some View {
        let category = store.categories.first { $0.id == entry.categoryID }
        List {
            Section {
                VStack(spacing: 10) {
                    CategoryBadge(icon: CategoryIcon.symbol(for: category?.name, kind: entry.kind),
                                  color: CategoryIcon.color(for: category?.name, kind: entry.kind), size: 54)
                    Text(entry.kind.title).font(.subheadline.bold())
                    Text(Dong.formatSigned(entry.amount.value, kind: entry.kind))
                        .font(.title.bold().monospacedDigit())
                        .minimumScaleFactor(0.6).lineLimit(1)
                        .foregroundStyle(entry.kind.tintColor)
                    Text(entry.amount.vietnameseWords)
                        .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 14)
                .listRowBackground(Rectangle().fill(entry.kind.tintColor.opacity(0.1).gradient))
            }

            Section("Chi tiết") {
                LabeledContent {
                    Text(AccountingDate.friendlySectionTitle(entry.day))
                } label: {
                    Label("Ngày ghi sổ", systemImage: "calendar")
                }
                if let category {
                    LabeledContent {
                        Text(category.name)
                    } label: {
                        Label("Danh mục", systemImage: "tag")
                    }
                }
                if !entry.note.isEmpty {
                    LabeledContent {
                        Text(entry.note)
                    } label: {
                        Label("Ghi chú", systemImage: "note.text")
                    }
                }
            }

            if let pending = store.snapshot.pending.first(where: { $0.id == entry.id }) {
                Section("Trạng thái đồng bộ") {
                    Button {
                        do {
                            try store.retry(entry.id)
                            Task { await store.reload() }
                        } catch { issue = error.localizedDescription }
                    } label: {
                        Label("Thử đồng bộ lại", systemImage: "arrow.clockwise")
                    }
                    .disabled(store.syncing || !store.online)

                    if pending.hasAttempted != true && pending.attempts == 0 && !pending.blocked {
                        Button(role: .destructive) {
                            showDiscard = true
                        } label: {
                            Label("Bỏ giao dịch khỏi hàng đợi", systemImage: "trash")
                        }
                        .disabled(store.syncing)
                    }
                }
            }

            Section("Minh chứng & Thao tác") {
                if let evidence {
                    NavigationLink {
                        PrivateImageScreen(asset: evidence)
                    } label: {
                        Label("Xem ảnh minh chứng", systemImage: "photo")
                    }
                }
                if evidence == nil && store.online && [.income, .expense].contains(entry.kind)
                    && !store.snapshot.pending.contains(where: { $0.id == entry.id }) {
                    PhotosPicker(selection: $evidencePhoto, matching: .images) {
                        Label("Thêm ảnh minh chứng", systemImage: "paperclip")
                    }
                    .disabled(request.busy)
                }
                if !store.snapshot.pending.contains(where: { $0.id == entry.id }) && [.income, .expense].contains(entry.kind) {
                    Button {
                        editing = true
                    } label: {
                        Label("Sửa giao dịch", systemImage: "pencil")
                    }
                    .disabled(request.busy)

                    Button(role: .destructive) {
                        showDelete = true
                    } label: {
                        Label("Xóa giao dịch", systemImage: "trash")
                    }
                    .disabled(request.busy)
                }
            }

            if let issue {
                Section {
                    Label(issue, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.expense)
                }
            }
            RequestStatus(request: request)
        }
        .moneyList()
        .navigationTitle("Chi tiết giao dịch")
        .sheet(isPresented: $editing) {
            NavigationStack { TransactionForm(original: entry) { dismiss() } }
        }
        .task {
            guard [.income, .expense].contains(entry.kind),
                  !store.snapshot.pending.contains(where: { $0.id == entry.id }), store.online else { return }
            await request.run {
                struct Evidence: Decodable { let storage_path: String }
                let rows: [Evidence] = try await store.rows("transaction_evidence", [
                    ("select", "storage_path"), ("transaction_id", "eq." + entry.id.uuidString), ("limit", "1")
                ])
                evidence = rows.first?.storage_path
            }
        }
        .task(id: evidencePhoto) {
            guard let selection = evidencePhoto else { return }
            await request.run {
                guard let owner = store.session?.user.id,
                      let data = try await selection.loadTransferable(type: Data.self) else { return }
                let media = PrivateMedia(store: store)
                let asset = try await media.upload(PrivateMedia.normalizeJPEG(data), purpose: .evidence)
                do {
                    _ = try await store.request("rest/v1/transaction_evidence", method: "POST", body: [
                        "transaction_id": .id(entry.id), "owner_id": .id(owner), "storage_path": .text(asset)
                    ])
                    evidence = asset
                } catch let failure as AppError {
                    if !failure.retryable { try? await media.remove(asset) }
                    throw failure
                }
            }
        }
        .confirmationDialog("Xóa giao dịch này?", isPresented: $showDelete, titleVisibility: .visible) {
            Button("Xóa giao dịch", role: .destructive) {
                Task {
                    await request.run {
                        _ = try await store.rpc("delete_personal_transaction", ["p_id": .id(entry.id)])
                        await store.reload()
                        dismiss()
                    }
                }
            }
        }
        .confirmationDialog("Bỏ giao dịch khỏi hàng đợi?", isPresented: $showDiscard) {
            Button("Bỏ giao dịch", role: .destructive) {
                do { try store.discard(entry.id); dismiss() }
                catch { issue = error.localizedDescription }
            }
        }
    }
}

// MARK: - Transaction Form

struct TransactionForm: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var kind: EntryKind
    @State private var amount: String
    @State private var day: Date
    @State private var category: UUID?
    @State private var note: String
    @State private var errorText: String?
    @State private var request = ScreenRequest()
    @State private var savedTrigger = false
    let original: Transaction?
    let onEdited: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private enum EntryField { case amount, note }
    @FocusState private var inputFocus: EntryField?
    private var quickAmounts: [Dong] {
        amount.isEmpty ? [50_000, 100_000, 200_000, 500_000, 1_000_000].map(Dong.init)
                       : Dong(input: amount)?.amountSuggestions ?? []
    }

    private var amountSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 10) {
                Label("Số tiền (₫)", systemImage: kind.systemImage)
                    .font(.subheadline.bold()).foregroundStyle(kind.tintColor)
                TextField("0", text: $amount)
                    .accessibilityLabel("Số tiền bằng đồng")
                    .focused($inputFocus, equals: .amount)
                    .keyboardType(.numberPad)
                    .font(.system(.largeTitle, design: .rounded, weight: .bold).monospacedDigit())
                    .tint(kind.tintColor)
                if let parsed = Dong(input: amount) {
                    Text(parsed.formatted)
                        .font(.headline.monospacedDigit()).foregroundStyle(kind.tintColor)
                        .contentTransition(reduceMotion ? .identity : .numericText())
                    Text(parsed.vietnameseWords).font(.footnote).foregroundStyle(.secondary)
                } else if !amount.isEmpty {
                    Label("Nhập số tiền nguyên dương hợp lệ.", systemImage: "exclamationmark.circle")
                        .font(.footnote).foregroundStyle(AppTheme.expense)
                }
                if !quickAmounts.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(quickAmounts, id: \.value) { preset in
                                Button(preset.formatted) {
                                    amount = String(preset.value)
                                    inputFocus = nil
                                }
                                .buttonStyle(.glass).tint(kind.tintColor)
                                .font(.subheadline.bold().monospacedDigit())
                                .frame(minHeight: 44)
                            }
                        }
                    }
                }
            }
            .padding(.vertical, 8)
            .animation(reduceMotion ? nil : .smooth(duration: 0.18), value: amount)
            .animation(reduceMotion ? nil : .smooth(duration: 0.22), value: kind)
        }
    }

    init(original: Transaction? = nil, initialKind: EntryKind = .expense, onEdited: @escaping () -> Void = {}) {
        self.original = original
        self.onEdited = onEdited
        _kind = State(initialValue: original?.kind ?? initialKind)
        _amount = State(initialValue: original.map { String($0.amount.value) } ?? "")
        _day = State(initialValue: original.flatMap { ISO8601DateFormatter().date(from: AccountingDate.noon(on: $0.day)) } ?? Date())
        _category = State(initialValue: original?.categoryID)
        _note = State(initialValue: original?.note ?? "")
    }

    var body: some View {
        Form {
            Section {
                Picker("Loại giao dịch", selection: $kind) {
                    Text(EntryKind.expense.title).tag(EntryKind.expense)
                    Text(EntryKind.income.title).tag(EntryKind.income)
                }
                .pickerStyle(.segmented)
                .onChange(of: kind) { category = nil }
            }

            amountSection

            Section("Thông tin") {
                DatePicker(selection: $day, displayedComponents: .date) {
                    Label("Ngày ghi sổ", systemImage: "calendar")
                }
                Picker(selection: $category) {
                    Text("Không chọn").tag(UUID?.none)
                    ForEach(store.categories.filter { $0.kind == kind }) { item in
                        Label(item.name, systemImage: CategoryIcon.symbol(for: item.name, kind: item.kind))
                            .tag(Optional(item.id))
                    }
                } label: {
                    Label("Danh mục", systemImage: "square.grid.2x2.fill")
                }
                HStack {
                    Image(systemName: "pencil.line").foregroundStyle(AppTheme.accent)
                    TextField("Ghi chú", text: $note, axis: .vertical)
                        .focused($inputFocus, equals: .note)
                }
            }

            if original == nil {
                Section("Quét hóa đơn") {
                    ReceiptOCRPicker { suggestion in
                        if note.isEmpty, let merchant = suggestion.merchant { note = merchant }
                        if amount.isEmpty, let total = suggestion.total { amount = String(total.value) }
                        if let date = suggestion.date { day = date }
                    }
                }
            }

            if !store.online {
                Section {
                    Label("Giao dịch sẽ đồng bộ khi có mạng.", systemImage: "wifi.slash")
                        .foregroundStyle(AppTheme.warning)
                }
            }
            if let errorText {
                Section {
                    Label(errorText, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.expense)
                }
            }
            RequestStatus(request: request)
        }
        .moneyList()
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle(original == nil ? "Ghi giao dịch" : "Sửa giao dịch")
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.success, trigger: savedTrigger)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Xong") { inputFocus = nil }
            }
            ToolbarItem(placement: .cancellationAction) { Button("Hủy") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Lưu", systemImage: "checkmark") { Task { await request.run { try await save() } } }
                    .buttonStyle(.glassProminent)
                    .disabled(request.busy)
            }
        }
        .interactiveDismissDisabled(request.busy)
    }

    private func save() async throws {
        guard let value = Dong(input: amount) else {
            errorText = "Nhập số tiền nguyên dương bằng đồng."
            return
        }
        errorText = nil
        let day = AccountingDate.string(day)
        let content = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if let original {
            _ = try await store.rpc("update_personal_transaction", [
                "p_id": .id(original.id), "p_kind": .text(kind.rawValue), "p_amount_bigint": .text(String(value.value)),
                "p_accounting_date": .text(day), "p_category_id": .id(category), "p_clear_category": .bool(category == nil),
                "p_note": .text(content), "p_loan_lender_name": .null, "p_loan_purpose": .null, "p_include_in_income": .null
            ])
            savedTrigger.toggle()
            await store.reload()
            dismiss()
            onEdited()
        } else {
            try store.record(NewTransaction(kind: kind, amount: value, day: day, note: content, categoryID: category))
            savedTrigger.toggle()
            dismiss()
            Task { await store.reload() }
        }
    }
}
