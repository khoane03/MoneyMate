import SwiftUI

@MainActor private func adminCall<T: Decodable>(
    _ store: MoneyMateStore, _ action: String, fields: [String: Parameter] = [:]
) async throws -> T {
    var payload = fields
    payload["action"] = .text(action)
    let data = try await store.request("functions/v1/admin", method: "POST", body: payload)
    return try JSONDecoder().decode(T.self, from: data)
}

struct AdminMenuLink: View {
    @Environment(MoneyMateStore.self) private var store

    var body: some View {
        if store.isAdmin {
            NavigationLink {
                AdminScreen()
            } label: {
                MoreRowLabel(title: "Quản trị", icon: "person.badge.shield.checkmark.fill", color: AppTheme.warning)
            }
        }
    }
}

struct AdminScreen: View {
    private struct Metrics: Decodable {
        let total_accounts: Int
        let total_visits: Int
        let total_requests: Int
        let active_accounts_30d: Int
    }

    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var metrics: Metrics?

    private var activeMetrics: (totalAccounts: Int, totalVisits: Int, totalRequests: Int, active30d: Int)? {
        if let metrics {
            return (metrics.total_accounts, metrics.total_visits, metrics.total_requests, metrics.active_accounts_30d)
        }
        return store.cachedAdminMetrics
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                SyncStatusPill(online: store.online, problem: request.message)

                if let activeMetrics {
                    VStack(spacing: 12) {
                        HStack(spacing: 12) {
                            MetricCard(title: "Tài khoản", value: activeMetrics.totalAccounts.formatted(), icon: "person.3.fill", color: AppTheme.accent)
                            MetricCard(title: "Hoạt động 30d", value: activeMetrics.active30d.formatted(), icon: "bolt.heart.fill", color: AppTheme.income)
                        }
                        Divider()
                        HStack(spacing: 12) {
                            MetricCard(title: "Lượt truy cập", value: activeMetrics.totalVisits.formatted(), icon: "eye.fill", color: AppTheme.info)
                            MetricCard(title: "Yêu cầu API", value: activeMetrics.totalRequests.formatted(), icon: "server.rack", color: AppTheme.warning)
                        }
                    }.padding(14).moneyGroup()

                    SurfaceCard(padding: 0) {
                        VStack(spacing: 0) {
                            adminNavRow("Danh sách quản trị viên", icon: "person.badge.shield.checkmark.fill", color: AppTheme.warning) {
                                AdminAccountsScreen(mode: .admins)
                            }
                            Divider().padding(.leading, 56)
                            adminNavRow("Tất cả tài khoản", icon: "person.2.fill", color: AppTheme.accent) {
                                AdminAccountsScreen(mode: .accounts)
                            }
                            Divider().padding(.leading, 56)
                            adminNavRow("Tài khoản đang khóa", icon: "lock.fill", color: AppTheme.expense) {
                                AdminAccountsScreen(mode: .locked)
                            }
                            Divider().padding(.leading, 56)
                            adminNavRow("Danh mục hệ thống", icon: "tag.fill", color: AppTheme.info) {
                                AdminCategoriesScreen()
                            }
                            Divider().padding(.leading, 56)
                            adminNavRow("Thông báo ứng dụng", icon: "megaphone.fill", color: AppTheme.income) {
                                AdminNoticeScreen()
                            }
                            Divider().padding(.leading, 56)
                            adminNavRow("Nhật ký API", icon: "doc.text.magnifyingglass", color: AppTheme.neutral) {
                                AdminLogsScreen()
                            }
                        }
                    }
                }
            }
            .padding()
            .frame(maxWidth: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppTheme.background.ignoresSafeArea())
        .navigationTitle("Quản trị")
        .fullScreenLoading(request.busy && activeMetrics == nil, message: "Đang tải thống kê…")
        .task { await load() }
        .refreshable { await load() }
    }

    private func adminNavRow<Dest: View>(
        _ title: String, icon: String, color: Color, @ViewBuilder destination: () -> Dest
    ) -> some View {
        NavigationLink(destination: destination) {
            HStack(spacing: 12) {
                CategoryBadge(icon: icon, color: color, size: 32)
                Text(title)
                    .font(.body)
                    .foregroundStyle(.primary)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .buttonStyle(.plain)
    }

    private func load() async {
        await request.run {
            struct Response: Decodable { let metrics: Metrics }
            let data: Response = try await adminCall(store, "get_usage_metrics")
            metrics = data.metrics
            store.cachedAdminMetrics = (
                data.metrics.total_accounts,
                data.metrics.total_visits,
                data.metrics.total_requests,
                data.metrics.active_accounts_30d
            )
        }
    }
}

struct AdminAccountsScreen: View {
    enum Mode: String {
        case admins = "list_users", accounts = "list_accounts", locked = "list_locked_users"
    }

    private struct Account: Decodable, Identifiable {
        let id: UUID
        let email: String
        let created_at: String
        let banned_until: String?
        let is_admin: Bool?

        var locked: Bool {
            guard let banned_until else { return false }
            let format = ISO8601DateFormatter()
            format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let date = format.date(from: banned_until) ?? ISO8601DateFormatter().date(from: banned_until)
            return date.map { $0 > Date() } ?? false
        }
    }

    let mode: Mode
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var accounts: [Account] = []
    @State private var page = 1
    @State private var cursor: Int?
    @State private var more = false
    @State private var confirm: Account?

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            ForEach(accounts) { account in
                HStack(spacing: 12) {
                    CategoryBadge(
                        icon: account.locked ? "lock.fill" : (account.is_admin == true ? "person.badge.shield.checkmark.fill" : "person.fill"),
                        color: account.locked ? AppTheme.expense : (account.is_admin == true ? AppTheme.warning : AppTheme.accent),
                        size: 36
                    )
                    VStack(alignment: .leading, spacing: 4) {
                        Text(account.email).font(.headline).lineLimit(1)
                        Text("Tạo \(account.created_at.prefix(10)) · \(account.locked ? "Đang khóa" : "Hoạt động")")
                            .font(.caption)
                            .foregroundStyle(account.locked ? AppTheme.expense : .secondary)
                        if mode != .admins && account.is_admin != true {
                            Button(account.locked ? "Mở khóa" : "Khóa tài khoản", role: account.locked ? nil : .destructive) {
                                confirm = account
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(request.busy)
                        }
                    }
                }
            }
            if more {
                Button("Tải thêm") { Task { await request.run { try await load(append: true) } } }
                    .disabled(request.busy)
            }
            if accounts.isEmpty && !request.busy {
                ContentUnavailableView("Không có tài khoản", systemImage: "person.2.slash")
            }
        }
        .moneyList()
        .navigationTitle(mode == .admins ? "Quản trị viên" : mode == .locked ? "Đang khóa" : "Tất cả tài khoản")
        .fullScreenLoading(request.busy && accounts.isEmpty, message: "Đang tải tài khoản…")
        .task { await refresh() }
        .refreshable { await refresh() }
        .confirmationDialog("Thay đổi trạng thái tài khoản?", isPresented: Binding(
            get: { confirm != nil }, set: { if !$0 { confirm = nil } }
        ), presenting: confirm) { account in
            Button(account.locked ? "Mở khóa" : "Khóa tài khoản", role: account.locked ? nil : .destructive) {
                Task { await request.run {
                    let _: AdminAcknowledgment = try await adminCall(store, account.locked ? "unban_user" : "ban_user",
                                                                    fields: ["user_id": .id(account.id)])
                    try await load(append: false)
                } }
            }
        } message: { Text($0.email) }
    }

    private func refresh() async { await request.run { try await load(append: false) } }

    private func load(append: Bool) async throws {
        struct Response: Decodable {
            let users: [Account]
            let has_more: Bool
            let next_cursor: Int?
        }
        let next = append ? page + 1 : 1
        var fields: [String: Parameter] = mode == .locked ? [:] : ["page": .integer(next)]
        if mode == .locked, append, let cursor { fields["cursor"] = .integer(cursor) }
        let result: Response = try await adminCall(store, mode.rawValue, fields: fields)
        let existing = Set(accounts.map(\.id))
        accounts = append ? accounts + result.users.filter { !existing.contains($0.id) } : result.users
        more = result.has_more
        page = next
        cursor = result.next_cursor
    }
}

private struct AdminAcknowledgment: Decodable {}

struct AdminCategoriesScreen: View {
    private struct SystemCategory: Decodable, Identifiable {
        let id: UUID
        let kind: EntryKind
        let name: String
        let icon: String?
        let color: String?
    }

    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var rows: [SystemCategory] = []
    @State private var id: UUID?
    @State private var kind = EntryKind.expense
    @State private var label = ""
    @State private var icon = ""
    @State private var color = "#5D7B6F"
    @State private var deleting: SystemCategory?
    @State private var page = 1
    @State private var more = false

    var body: some View {
        List {
            RequestStatus(request: request)
            Section(id == nil ? "Thêm danh mục hệ thống" : "Sửa danh mục hệ thống") {
                Picker("Loại", selection: $kind) {
                    Text("Chi tiêu").tag(EntryKind.expense)
                    Text("Thu nhập").tag(EntryKind.income)
                }.disabled(id != nil)
                TextField("Tên danh mục", text: $label)
                TextField("Biểu tượng", text: $icon)
                TextField("Màu HEX", text: $color).textInputAutocapitalization(.characters)
                Button("Lưu danh mục") { Task { await request.run { try await save() } } }
                    .disabled(request.busy || label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                if id != nil { Button("Hủy chỉnh sửa") { reset() } }
            }
            ForEach(rows) { item in
                Button {
                    id = item.id
                    kind = item.kind
                    label = item.name
                    icon = item.icon ?? ""
                    color = item.color ?? "#5D7B6F"
                } label: { LabeledContent(item.name, value: item.kind.title) }
                    .swipeActions {
                        Button("Xóa", role: .destructive) { deleting = item }.disabled(request.busy)
                    }
            }
            if more {
                Button("Tải thêm") { Task { await request.run { try await load(append: true) } } }.disabled(request.busy)
            }
        }
        .moneyList()
        .navigationTitle("Danh mục hệ thống")
        .task { await refresh() }
        .refreshable { await refresh() }
        .confirmationDialog("Xóa danh mục hệ thống?", isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }
        ), presenting: deleting) { item in
            Button("Xóa", role: .destructive) { Task { await request.run {
                let _: AdminAcknowledgment = try await adminCall(store, "delete_category", fields: ["category_id": .id(item.id)])
                reset()
                try await load(append: false)
            } } }
        } message: { Text($0.name) }
    }

    private func reset() {
        id = nil
        label = ""
        icon = ""
        color = "#5D7B6F"
    }

    private func save() async throws {
        let fields: [String: Parameter] = [
            "id": .id(id), "kind": .text(kind.rawValue), "name": .text(label), "icon": .text(icon), "color": .text(color)
        ]
        let _: AdminAcknowledgment = try await adminCall(store, "save_category", fields: ["category": .object(fields)])
        reset()
        try await load(append: false)
        await store.reload()
    }

    private func refresh() async { await request.run { try await load(append: false) } }

    private func load(append: Bool) async throws {
        struct Response: Decodable { let categories: [SystemCategory]; let has_more: Bool }
        let next = append ? page + 1 : 1
        let result: Response = try await adminCall(store, "list_categories", fields: ["page": .integer(next)])
        let existing = Set(rows.map(\.id))
        rows = append ? rows + result.categories.filter { !existing.contains($0.id) } : result.categories
        page = next
        more = result.has_more
    }
}

struct AdminNoticeScreen: View {
    private struct Response: Decodable {
        struct Settings: Decodable {
            let notice_active: Bool
            let notice_title: String
            let notice_body: String
        }
        let settings: Settings
    }

    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var active = false
    @State private var title = ""
    @State private var content = ""
    @State private var confirm = false
    @State private var ready = false

    var body: some View {
        Form {
            RequestStatus(request: request)
            if ready {
                Toggle("Bật thông báo", isOn: $active)
                TextField("Tiêu đề", text: $title)
                TextField("Nội dung", text: $content, axis: .vertical)
                Section("Xem trước") {
                    Text(title).font(.headline)
                    Text(content)
                }
                Button("Lưu thông báo") { confirm = true }.disabled(request.busy)
            }
        }
        .moneyList()
        .navigationTitle("Thông báo ứng dụng")
        .task { await refresh() }
        .refreshable { await refresh() }
        .confirmationDialog("Lưu thông báo ứng dụng?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Xác nhận") {
                Task { await request.run {
                    let data: Response = try await adminCall(store, "save_public_settings", fields: [
                        "settings": .object(["active": .bool(active), "title": .text(title), "body": .text(content)])
                    ])
                    show(data)
                } }
            }
        } message: { Text("Thông báo đang bật sẽ được gửi tới hộp thư người dùng.") }
    }

    private func refresh() async { await request.run {
        let response: Response = try await adminCall(store, "get_public_settings")
        show(response)
    } }

    private func show(_ response: Response) {
        active = response.settings.notice_active
        title = response.settings.notice_title
        content = response.settings.notice_body
        ready = true
    }
}

struct AdminLogsScreen: View {
    private struct Event: Decodable, Identifiable {
        let id: UUID
        let created_at: String
        let method: String
        let status_code: Int
        let duration_ms: Int?
        let source: String
    }

    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var rows: [Event] = []
    @State private var page = 1
    @State private var more = false

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            ForEach(rows) { event in
                HStack(spacing: 12) {
                    CategoryBadge(
                        icon: event.status_code < 400 ? "checkmark.circle.fill" : "exclamationmark.triangle.fill",
                        color: event.status_code < 400 ? AppTheme.income : AppTheme.expense,
                        size: 34
                    )
                    VStack(alignment: .leading, spacing: 2) {
                        Text(event.method + " · " + event.source).font(.body.weight(.medium))
                        Text(event.created_at).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(String(event.status_code))
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                            .foregroundStyle(event.status_code < 400 ? AppTheme.income : AppTheme.expense)
                        if let duration = event.duration_ms {
                            Text("\(duration) ms").font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if more { Button("Tải thêm") { Task { await request.run { try await load(append: true) } } } }
        }
        .moneyList()
        .navigationTitle("Nhật ký API")
        .fullScreenLoading(request.busy && rows.isEmpty, message: "Đang tải nhật ký…")
        .task { await refresh() }
        .refreshable { await refresh() }
    }

    private func refresh() async { await request.run { try await load(append: false) } }

    private func load(append: Bool) async throws {
        struct Response: Decodable { let logs: [Event]; let has_more: Bool }
        let next = append ? page + 1 : 1
        let result: Response = try await adminCall(store, "list_api_logs", fields: ["page": .integer(next)])
        let existing = Set(rows.map(\.id))
        rows = append ? rows + result.logs.filter { !existing.contains($0.id) } : result.logs
        more = result.has_more
        page = next
    }
}
