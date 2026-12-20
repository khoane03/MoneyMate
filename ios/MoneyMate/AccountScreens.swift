import PhotosUI
import SwiftUI

@MainActor @Observable
final class ScreenRequest {
    private(set) var busy = false
    var message: String?

    func run(_ operation: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        message = nil
        defer { busy = false }
        do { try await operation() }
        catch is CancellationError {}
        catch { message = error.localizedDescription }
    }
}

struct RequestStatus: View {
    let request: ScreenRequest
    var showSpinner: Bool = false

    var body: some View {
        if request.busy && showSpinner { ProgressView("Đang tải…") }
        if let message = request.message {
            Label(message, systemImage: "exclamationmark.circle.fill")
                .font(.subheadline)
                .foregroundStyle(AppTheme.expense)
        }
    }
}

struct MoreScreen: View {
    @Environment(MoneyMateStore.self) private var store

    var body: some View {
        List {
            Section("Lối tắt") {
                NavigationLink { CheckInList() } label: {
                    MoreRowLabel(title: "Ghi nhanh", icon: "bolt.fill", color: AppTheme.warning)
                }
                NavigationLink { BankInboxScreen() } label: {
                    MoreRowLabel(title: "Biến động ngân hàng", icon: "building.columns.fill", color: AppTheme.info)
                }
                NavigationLink { LoansScreen() } label: {
                    MoreRowLabel(title: "Vay & Trả nợ", icon: "creditcard.fill", color: AppTheme.warning)
                }
            }
            Section("Quản lý chi tiêu") {
                NavigationLink { CategoriesScreen() } label: {
                    MoreRowLabel(title: "Danh mục", icon: "tag.fill", color: AppTheme.accent)
                }
                NavigationLink { ReceiptList() } label: {
                    MoreRowLabel(title: "Hóa đơn & OCR", icon: "doc.text.viewfinder", color: AppTheme.info)
                }
                NavigationLink { BudgetScreen() } label: {
                    MoreRowLabel(title: "Ngân sách", icon: "gauge.with.dots.needle.50percent", color: AppTheme.income)
                }
                NavigationLink { PlannedScreen() } label: {
                    MoreRowLabel(title: "Khoản chi dự kiến", icon: "calendar.badge.clock", color: AppTheme.warning)
                }
            }
            Section("Tài khoản") {
                NavigationLink { NotificationsScreen() } label: {
                    HStack {
                        MoreRowLabel(title: "Thông báo", icon: "bell.fill", color: AppTheme.accent)
                        if store.unreadCount > 0 {
                            Spacer()
                            Text(store.unreadCount >= 100 ? "99+" : "\(store.unreadCount)")
                                .font(.caption.weight(.bold).monospacedDigit())
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 2)
                                .background(AppTheme.expense, in: Capsule())
                        }
                    }
                }
                NavigationLink { AccountSettings() } label: {
                    MoreRowLabel(title: "Cài đặt", icon: "gearshape.fill", color: AppTheme.neutral)
                }
                NavigationLink { GuideScreen() } label: {
                    MoreRowLabel(title: "Hướng dẫn", icon: "questionmark.circle.fill", color: AppTheme.info)
                }
                AdminMenuLink()
            }
        }
        .moneyList()
        .navigationTitle("Khác")
    }
}

struct MoreRowLabel: View {
    let title: String
    let icon: String
    let color: Color

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.body.weight(.semibold))
                .foregroundStyle(color)
                .frame(width: 26)
                .accessibilityHidden(true)
            Text(title).font(.body.weight(.medium))
                .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
    }
}

struct AccountSettings: View {
    @Environment(MoneyMateStore.self) private var store
    @AppStorage("appearance") private var appearance = "system"
    @State private var request = ScreenRequest()
    @State private var name = ""
    @State private var signOut = false
    @State private var reset = false
    @State private var avatar: String?
    @State private var avatarSelection: PhotosPickerItem?
    @State private var removingAvatar = false

    var body: some View {
        Form {
            if request.message != nil {
                Section {
                    RequestStatus(request: request, showSpinner: false)
                }
            }
            Section("Tài khoản") {
                if let email = store.session?.user.email { LabeledContent("Email", value: email) }
                TextField("Tên hiển thị", text: $name)
                if let avatar {
                    NavigationLink("Xem ảnh đại diện") { PrivateImageScreen(asset: avatar) }
                    Button("Gỡ ảnh đại diện", role: .destructive) { removingAvatar = true }.disabled(request.busy)
                }
                PhotosPicker(selection: $avatarSelection, matching: .images) {
                    Label("Chọn ảnh đại diện", systemImage: "person.crop.circle")
                }.disabled(request.busy)
                Button("Lưu hồ sơ") { Task { await request.run { try await saveName() } } }
                    .disabled(request.busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            Section("Tùy chọn") {
                Picker("Chủ đề", selection: $appearance) {
                    Text("Theo hệ thống").tag("system")
                    Text("Sáng").tag("light")
                    Text("Tối").tag("dark")
                }
                NavigationLink("Khóa sổ vay", destination: LoanLockSettings())
            }
            Section("Dữ liệu tài chính") {
                Button("Đặt lại dữ liệu thu chi", role: .destructive) { reset = true }
                    .disabled(request.busy || store.snapshot.hasPendingChanges || !store.online || store.loading)
                if store.snapshot.hasPendingChanges {
                    Text("Đồng bộ các giao dịch đang chờ trước khi đặt lại dữ liệu.").font(.caption)
                }
            }
            Button("Đăng xuất", role: .destructive) { signOut = true }.disabled(request.busy)
        }
        .moneyList()
        .navigationTitle("Cài đặt")
        .fullScreenLoading(request.busy && name.isEmpty && store.snapshot.cachedProfileName == nil, message: "Đang tải hồ sơ…")
        .task {
            if name.isEmpty, let cachedName = store.snapshot.cachedProfileName {
                name = cachedName
            }
            if avatar == nil, let cachedAvatar = store.snapshot.cachedAvatarPath {
                avatar = cachedAvatar
            }
            await request.run {
                struct Profile: Decodable { let display_name: String?; let avatar_storage_path: String? }
                guard let id = store.session?.user.id else { throw AppError.signedOut }
                let rows: [Profile] = try await store.rows("profiles", [
                    ("select", "display_name,avatar_storage_path"), ("user_id", "eq." + id.uuidString), ("limit", "1")
                ])
                name = rows.first?.display_name ?? ""
                avatar = rows.first?.avatar_storage_path
                store.updateProfileCache(name: name, avatar: avatar)
            }
        }
        .task(id: avatarSelection) {
            guard let selection = avatarSelection else { return }
            await request.run {
                guard let data = try await selection.loadTransferable(type: Data.self) else { return }
                let image = try PrivateMedia.normalizeJPEG(data, maxPixels: 768)
                let media = PrivateMedia(store: store)
                let uploaded = try await media.upload(image, purpose: .avatar)
                try await changeAvatar(uploaded)
            }
        }
        .confirmationDialog("Gỡ ảnh đại diện?", isPresented: $removingAvatar) {
            Button("Gỡ ảnh", role: .destructive) { Task { await request.run { try await changeAvatar(nil) } } }
        }
        .confirmationDialog("Xóa toàn bộ dữ liệu thu chi và công nợ?", isPresented: $reset, titleVisibility: .visible) {
            Button("Xóa toàn bộ", role: .destructive) {
                Task { await request.run { try await store.resetFinancialData(); await store.reload() } }
            }
        } message: {
            Text("Giao dịch, khoản vay, ngân sách, khoản dự kiến, hóa đơn và thông báo sẽ bị xóa theo quy tắc MoneyMate. Hồ sơ và danh mục vẫn được giữ.")
        }
        .confirmationDialog("Đăng xuất khỏi MoneyMate?", isPresented: $signOut, titleVisibility: .visible) {
            Button("Đăng xuất", role: .destructive) { Task { await request.run { try await store.signOut() } } }
        } message: {
            Text(!store.snapshot.hasPendingChanges ? "App sẽ xóa dữ liệu lưu trên iPhone này."
                 : "Các giao dịch chưa đồng bộ trên iPhone này sẽ bị xóa khỏi thiết bị.")
        }
    }

    private func changeAvatar(_ updated: String?) async throws {
        guard let id = store.session?.user.id else { throw AppError.signedOut }
        let previous = avatar
        let media = PrivateMedia(store: store)
        do {
            _ = try await store.request("rest/v1/profiles", query: [.init(name: "user_id", value: "eq." + id.uuidString)],
                                        method: "PATCH", body: ["avatar_storage_path": updated.map(Parameter.text) ?? .null])
            avatar = updated
            store.updateProfileCache(name: name, avatar: updated)
            if let previous { try? await media.remove(previous) }
        } catch let failure as AppError {
            if !failure.retryable, let updated { try? await media.remove(updated) }
            throw failure
        }
    }

    private func saveName() async throws {
        guard let id = store.session?.user.id else { throw AppError.signedOut }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        _ = try await store.request("rest/v1/profiles", query: [.init(name: "user_id", value: "eq." + id.uuidString)],
                                    method: "PATCH", body: ["display_name": .text(trimmed)])
        name = trimmed
        store.updateProfileCache(name: trimmed, avatar: avatar)
    }
}

struct GuideScreen: View {
    var body: some View {
        List {
            Section("Thu chi") {
                Text("Chạm nút + trên Tổng quan hoặc Giao dịch để ghi một khoản thu hoặc chi.")
                Text("Giao dịch đang chờ được lưu trên iPhone. Mở ứng dụng khi có mạng để đồng bộ.")
            }
            Section("Chia tiền") {
                Text("Dán mã mời do thành viên gửi để tham gia nhóm. Kiểm tra phần chia trước khi xác nhận.")
            }
        }
        .moneyList()
        .navigationTitle("Hướng dẫn")
    }
}

struct CategoriesScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var kind = EntryKind.expense
    @State private var name = ""
    @State private var deleting: Category?

    var body: some View {
        List {
            Section("Thêm danh mục") {
                Picker("Loại", selection: $kind) {
                    Text("Chi tiêu").tag(EntryKind.expense)
                    Text("Thu nhập").tag(EntryKind.income)
                }
                TextField("Tên danh mục", text: $name)
                Button("Thêm") { Task { await request.run { try await create() } } }
                    .disabled(request.busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                RequestStatus(request: request)
            }
            Section("Danh mục") {
                ForEach(store.categories) { category in
                    HStack(spacing: 12) {
                        CategoryBadge(
                            icon: CategoryIcon.symbol(for: category.name, kind: category.kind),
                            color: CategoryIcon.color(for: category.name, kind: category.kind),
                            size: 32
                        )
                        Text(category.name)
                            .font(.body.weight(.medium))
                        Spacer()
                        Text(category.kind.title)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(category.kind.tintColor)
                    }
                    .swipeActions {
                        if category.ownerID == store.session?.user.id {
                            Button("Xóa", role: .destructive) { deleting = category }
                                .disabled(request.busy)
                        }
                    }
                }
            }
        }
        .moneyList()
        .navigationTitle("Danh mục")
        .refreshable { await store.reload() }
        .confirmationDialog("Xóa danh mục?", isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }
        ), presenting: deleting) { category in
            Button("Xóa", role: .destructive) { Task { await request.run { try await remove(category) } } }
        } message: { Text($0.name) }
    }

    private func create() async throws {
        guard let id = store.session?.user.id else { throw AppError.signedOut }
        _ = try await store.request("rest/v1/categories", method: "POST",
                                    body: ["owner_id": .id(id), "kind": .text(kind.rawValue),
                                           "name": .text(name.trimmingCharacters(in: .whitespacesAndNewlines))])
        name = ""
        await store.reload()
    }

    private func remove(_ category: Category) async throws {
        guard let owner = store.session?.user.id, category.ownerID == owner else { throw AppError.signedOut }
        _ = try await store.request("rest/v1/categories", query: [
            .init(name: "id", value: "eq." + category.id.uuidString),
            .init(name: "owner_id", value: "eq." + owner.uuidString)
        ], method: "DELETE")
        await store.reload()
    }
}

struct InboxNotice: Decodable, Identifiable {
    let id: UUID
    let title: String
    let body: String
    let read_at: String?
    let entity_type: String?
    let connection_id: UUID?
}

struct NotificationsScreen: View {
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var request = ScreenRequest()
    @State private var notices: [InboxNotice] = []
    @State private var hasMore = false

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            if notices.isEmpty && !request.busy {
                ContentUnavailableView("Chưa có thông báo", systemImage: "bell")
            }
            ForEach(notices) { notice in
                let unread = notice.read_at == nil
                VStack(alignment: .leading, spacing: 8) {
                    NavigationLink {
                        NoticeDestination(notice: notice)
                    } label: {
                        HStack(spacing: 10) {
                            CategoryBadge(
                                icon: unread ? "bell.badge.fill" : "bell.fill",
                                color: unread ? AppTheme.accent : AppTheme.neutral,
                                size: 32
                            )
                            Text(notice.title)
                                .font(unread ? .headline : .body)
                        }
                    }
                    Text(notice.body)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    if unread {
                        Button("Đánh dấu đã đọc", systemImage: "checkmark.circle") {
                            Task { await request.run {
                                _ = try await store.rpc("mark_notification_read", ["p_notification_id": .id(notice.id)])
                                try await load()
                            } }
                        }
                        .font(.caption.weight(.semibold))
                        .disabled(request.busy)
                    }
                }
            }
            if hasMore {
                Button("Tải thêm") { Task { await request.run { try await load(append: true) } } }
                    .disabled(request.busy)
            }
        }
        .moneyList()
        .navigationTitle("Thông báo")
        .fullScreenLoading(request.busy && notices.isEmpty, message: "Đang tải thông báo…")
        .toolbar {
            Button("Đọc tất cả", systemImage: "checkmark.circle") {
                Task { await request.run {
                    _ = try await store.rpc("mark_all_notifications_read")
                    try await load()
                } }
            }.disabled(request.busy || !notices.contains { $0.read_at == nil })
        }
        .task(id: phase == .active ? store.inboxRevision : nil) {
            if notices.isEmpty, let cached = store.cachedNotifications {
                notices = cached
            }
            if phase == .active { await request.run { try await load() } }
        }
        .refreshable { await request.run { try await load(processReminders: true) } }
    }

    private func load(append: Bool = false, processReminders: Bool = false) async throws {
        guard let owner = store.session?.user.id else { throw AppError.signedOut }
        if processReminders {
            _ = try? await store.rpc("process_due_direct_debt_reminders")
            _ = try? await store.rpc("process_due_planned_expense_reminders")
        }
        let rows: [InboxNotice] = try await store.rows("notifications", [
            ("select", "id,title,body,read_at,entity_type,connection_id"), ("recipient_id", "eq." + owner.uuidString),
            ("order", "created_at.desc,id.desc"), ("limit", "50"), ("offset", append ? String(notices.count) : "0")
        ])
        let existing = Set(notices.map(\.id))
        notices = append ? notices + rows.filter { !existing.contains($0.id) } : rows
        store.cachedNotifications = notices
        hasMore = rows.count == 50
        if !append { await store.refreshUnread() }
    }
}


struct NoticeDestination: View {
    let notice: InboxNotice
    @Environment(MoneyMateStore.self) private var store

    var body: some View {
        Group {
            if notice.entity_type == "planned_expense" { PlannedScreen() }
            else if notice.entity_type == "admin_notice" { DashboardScreen() }
            else if let id = notice.connection_id {
                GroupScreen(group: SharedGroup(id: id, created_at: ""))
            } else { SharingScreen() }
        }
        .task(id: notice.id) {
            if notice.read_at == nil {
                _ = try? await store.rpc("mark_notification_read", ["p_notification_id": .id(notice.id)])
                await store.refreshUnread()
            }
        }
    }
}
