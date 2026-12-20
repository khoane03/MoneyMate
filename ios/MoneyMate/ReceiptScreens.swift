import AVFoundation
import PhotosUI
import SwiftUI

struct Receipt: Decodable, Identifiable {
    let id: UUID
    let merchant: String
    let accounting_date: String
    let total_bigint: Dong
    let storage_path: String?
}

struct CheckIn: Decodable, Identifiable {
    let id: UUID
    let caption: String
    let storage_path: String?
    let owner_display_name: String?
    let accounting_date: String?
    let amount_bigint: Dong?
}

struct ReceiptList: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var receipts: [Receipt] = []
    @State private var adding = false

    var body: some View {
        List {
            if !store.online || request.message != nil {
                Section {
                    SyncStatusPill(online: store.online, problem: request.message)
                }
                .listRowBackground(Color.clear)
            }
            if receipts.isEmpty && !request.busy && request.message == nil {
                ContentUnavailableView("Chưa có hóa đơn", systemImage: "doc.text.viewfinder")
            }
            ForEach(receipts) { receipt in
                NavigationLink {
                    ReceiptDetail(receipt: receipt)
                } label: {
                    HStack(spacing: 12) {
                        CategoryBadge(icon: "doc.text.fill", color: AppTheme.info, size: 36)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(receipt.merchant)
                                .font(.body.weight(.medium))
                            Text(AccountingDate.friendlySectionTitle(receipt.accounting_date))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(receipt.total_bigint.formatted)
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                    }
                }
            }
        }
        .moneyList()
        .navigationTitle("Hóa đơn & OCR")
        .fullScreenLoading(request.busy && receipts.isEmpty, message: "Đang tải hóa đơn…")
        .toolbar {
            Button("Thêm hóa đơn", systemImage: "plus") { adding = true }
                .labelStyle(.iconOnly).buttonStyle(.glassProminent)
        }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) {
            NavigationStack { CaptureForm(isReceipt: true) }
        }
        .task {
            if receipts.isEmpty, let cached = store.cachedReceipts {
                receipts = cached
            }
            await load()
        }
        .refreshable { await load() }
    }

    private func load() async {
        await request.run {
            let fetched: [Receipt] = try await store.rows("receipts", [
                ("select", "id,merchant,accounting_date,total_bigint::text,storage_path"),
                ("order", "created_at.desc,id.desc")
            ])
            receipts = fetched
            store.cachedReceipts = fetched
        }
    }
}

struct ReceiptDetail: View {
    struct Line: Decodable, Identifiable {
        let id: UUID
        let name: String
        let line_total_bigint: Dong
    }

    let receipt: Receipt
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var lines: [Line] = []

    var body: some View {
        List {
            MoneyDetailHeader(title: "Tổng hóa đơn", amount: receipt.total_bigint.formatted,
                              subtitle: AccountingDate.friendlySectionTitle(receipt.accounting_date), icon: "receipt.fill")
            RequestStatus(request: request, showSpinner: true)
            Section("Mặt hàng · \(lines.count)") {
                ForEach(lines) { line in
                    LabeledContent(line.name, value: line.line_total_bigint.formatted).monospacedDigit()
                }
            }
            if let asset = receipt.storage_path {
                NavigationLink { PrivateImageScreen(asset: asset) } label: { Label("Xem ảnh hóa đơn", systemImage: "photo") }
            }
        }
        .moneyList()
        .navigationTitle(receipt.merchant)
        .task {
            await request.run {
                lines = try await store.rows("receipt_items", [
                    ("select", "id,name,line_total_bigint::text"),
                    ("receipt_id", "eq." + receipt.id.uuidString), ("order", "position.asc,id.asc")
                ])
            }
        }
    }
}

struct PrivateImageScreen: View {
    let asset: String
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var request = ScreenRequest()
    @State private var image: UIImage?

    var body: some View {
        ScrollView {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .padding()
                    .accessibilityLabel("Ảnh đính kèm riêng tư")
            }
            RequestStatus(request: request)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppTheme.background.ignoresSafeArea())
        .navigationTitle("Ảnh đính kèm")
        .fullScreenLoading(request.busy && image == nil, message: "Đang tải ảnh…")
        .task(id: phase) {
            if phase != .active { image = nil; return }
            if let cached = store.cachedImageData(for: asset), let decoded = UIImage(data: cached) {
                image = decoded
                return
            }
            await request.run {
                let data = try await store.loadPrivateImageData(asset)
                if phase == .active && !Task.isCancelled { image = UIImage(data: data) }
            }
        }
    }
}

struct CheckInList: View {
    @Environment(MoneyMateStore.self) private var store
    @State private var request = ScreenRequest()
    @State private var groups: [SharedGroup] = []
    @State private var group: UUID?
    @State private var posts: [CheckIn] = []
    @State private var adding = false

    var body: some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                VStack(spacing: 18) {
                    SyncStatusPill(online: store.online, problem: request.message)

                    if !groups.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                groupFilter(title: "Của tôi", icon: "person.fill", selected: group == nil) {
                                    group = nil
                                }
                                ForEach(Array(groups.enumerated()), id: \.element.id) { index, team in
                                    groupFilter(title: "Nhóm \(index + 1)", icon: "person.2.fill", selected: group == team.id) {
                                        group = team.id
                                    }
                                }
                            }
                            .padding(.horizontal, 2)
                        }
                    }

                    if posts.isEmpty && !request.busy && request.message == nil {
                        SurfaceCard {
                            ContentUnavailableView(
                                "Chưa có khoảnh khắc chi tiêu",
                                systemImage: "camera.aperture",
                                description: Text("Chụp ảnh hóa đơn hoặc món đồ vừa mua để lưu lại như Locket.")
                            )
                        }
                    }

                    LazyVStack(spacing: 22) {
                        ForEach(posts) { post in
                            LocketCheckInCard(post: post)
                        }
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 8)
                .padding(.bottom, 96)
                .frame(maxWidth: .infinity)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(AppTheme.background.ignoresSafeArea())
            .refreshable { await load(force: true) }

            Button {
                adding = true
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "camera.fill")
                        .font(.title3.weight(.semibold))
                    Text("Ghi nhanh")
                        .font(.headline)
                }
            }
            .buttonStyle(MoneyActionStyle())
            .padding(.bottom, 16)
        }
        .navigationTitle("Ghi nhanh")
        .fullScreenLoading(request.busy && posts.isEmpty, message: "Đang tải ghi nhanh…")
        .sheet(isPresented: $adding, onDismiss: { Task { await load(force: true) } }) {
            NavigationStack { CaptureForm(isReceipt: false, groups: groups) }
        }
        .task(id: group) {
            if let cachedGroups = store.cachedGroups, groups.isEmpty {
                groups = cachedGroups
            }
            if let cachedPosts = store.cachedCheckIns[group] {
                posts = cachedPosts
            }
            await load(force: false)
        }
    }

    private func groupFilter(title: String, icon: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.subheadline.weight(selected ? .semibold : .medium))
                .foregroundStyle(selected ? AppTheme.accent : Color.secondary)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .overlay(alignment: .bottom) {
                    if selected { Rectangle().fill(AppTheme.accent).frame(height: 2) }
                }
        }
        .buttonStyle(.plain)
    }

    private func load(force: Bool) async {
        await request.run {
            if groups.isEmpty || force {
                let fetchedGroups: [SharedGroup] = try await store.rows("connections", [
                    ("select", "id,created_at"), ("status", "eq.active"), ("order", "created_at.desc,id.desc")
                ])
                groups = fetchedGroups
                store.cachedGroups = fetchedGroups
            }
            let fetchedPosts: [CheckIn]
            if let group {
                let response = try await store.rpc("get_shared_personal_bill_checkins", [
                    "p_connection_id": .id(group), "p_limit": .integer(50)
                ])
                fetchedPosts = try JSONDecoder().decode([CheckIn].self, from: response)
            } else {
                fetchedPosts = try await store.rows("personal_bill_checkins", [
                    ("select", "id,caption,storage_path"), ("order", "created_at.desc,id.desc"), ("limit", "50")
                ])
            }
            posts = fetchedPosts
            store.cachedCheckIns[group] = fetchedPosts
        }
    }
}

private struct LocketCheckInCard: View {
    let post: CheckIn

    var body: some View {
        VStack(spacing: 8) {
            ZStack {
                if let asset = post.storage_path {
                    NavigationLink {
                        PrivateImageScreen(asset: asset)
                    } label: {
                        LocketPhotoView(asset: asset)
                    }
                    .buttonStyle(.plain)
                } else {
                    LinearGradient(
                        colors: [AppTheme.accent.opacity(0.22), AppTheme.info.opacity(0.16)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    .overlay {
                        Image(systemName: "sparkles")
                            .font(.system(size: 46))
                            .foregroundStyle(AppTheme.accent.opacity(0.55))
                    }
                }

                VStack {
                    HStack {
                        HStack(spacing: 6) {
                            Image(systemName: "person.crop.circle.fill")
                            Text(post.owner_display_name ?? "Bạn")
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .glassEffect(.regular, in: .capsule)

                        Spacer()

                        if let amount = post.amount_bigint {
                            Text(amount.formatted)
                                .font(.caption.weight(.bold).monospacedDigit())
                                .foregroundStyle(.primary)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .glassEffect(.regular, in: .capsule)
                        }
                    }
                    .padding(14)

                    Spacer()

                    if !post.caption.isEmpty {
                        Text(post.caption)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 9)
                            .glassEffect(.regular, in: .capsule)
                            .padding(.horizontal, 18)
                            .padding(.bottom, 16)
                    }
                }
            }
            .aspectRatio(1, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 32, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 32, style: .continuous)
                    .strokeBorder(AppTheme.border.opacity(0.6), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.08), radius: 14, y: 6)

            if let day = post.accounting_date {
                Text(AccountingDate.friendlySectionTitle(day))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

private struct LocketPhotoView: View {
    let asset: String
    @Environment(MoneyMateStore.self) private var store
    @State private var image: UIImage?

    var body: some View {
        GeometryReader { geo in
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                } else {
                    Rectangle()
                        .fill(AppTheme.surfaceMuted)
                        .overlay {
                            Image(systemName: "photo")
                                .font(.title)
                                .foregroundStyle(.secondary.opacity(0.5))
                        }
                }
            }
        }
        .task(id: asset) {
            if let cached = store.cachedImageData(for: asset), let decoded = UIImage(data: cached) {
                image = decoded
                return
            }
            if let data = try? await store.loadPrivateImageData(asset),
               !Task.isCancelled,
               let decoded = UIImage(data: data) {
                image = decoded
            }
        }
    }
}

struct ReceiptDraftLine: Identifiable {
    let id = UUID()
    var name = ""
    var quantity = "1"
    var price = ""

    func amount() throws -> Int64 {
        var line = BillLine(selected: [id])
        line.name = name
        line.price = price
        line.quantity = quantity
        return try line.payload().1
    }

    func payload(position: Int) throws -> Parameter {
        _ = try amount()
        guard let price = Dong(input: price) else { throw SplitError.input }
        return .object([
            "name": .text(name.trimmingCharacters(in: .whitespacesAndNewlines)),
            "quantity": .text(quantity.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")),
            "unit_price": .text(String(price.value)), "confidence": .null, "position": .integer(position)
        ])
    }
}

struct CaptureForm: View {
    let isReceipt: Bool
    var groups: [SharedGroup] = []
    @Environment(MoneyMateStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ScreenRequest()
    @State private var gallery: PhotosPickerItem?
    @State private var camera = false
    @State private var photo: Data?
    @State private var rawText = ""
    @State private var title = ""
    @State private var amount = ""
    @State private var category: UUID?
    @State private var group: UUID?
    @State private var day = Date()
    @State private var lines = [ReceiptDraftLine()]
    @State private var identifier = UUID()
    @State private var command = UUID()
    @State private var asset: String?
    @State private var locked = false

    var body: some View {
        ZStack {
            if isReceipt {
                receiptFormBody
            } else {
                locketCheckInBody
            }
        }
        .moneyList()
        .navigationTitle(isReceipt ? "Thêm hóa đơn" : "Ghi nhanh mới")
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenLoading(request.busy, message: "Đang xử lý…")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Đóng") { dismiss() }.disabled(request.busy) }
            if isReceipt {
                ToolbarItem(placement: .confirmationAction) {
                    Button(locked ? "Thử lại" : "Xác nhận lưu") { Task { await request.run { try await save() } } }
                        .buttonStyle(.glassProminent).disabled(request.busy || !store.online)
                }
            }
        }
        .task(id: gallery) {
            guard let selection = gallery else { return }
            await request.run {
                guard let data = try await selection.loadTransferable(type: Data.self),
                      selection == gallery, !Task.isCancelled else { return }
                photo = try PrivateMedia.normalizeJPEG(data)
                rawText = ""
            }
        }
        .fullScreenCover(isPresented: $camera) {
            ReceiptCamera { data in
                camera = false
                guard let data else { return }
                do { photo = try PrivateMedia.normalizeJPEG(data); rawText = "" }
                catch { request.message = error.localizedDescription }
            }
            .ignoresSafeArea()
        }
        .interactiveDismissDisabled(request.busy)
    }

    private var locketCheckInBody: some View {
        LocketCaptureView(
            photo: $photo,
            gallery: $gallery,
            title: $title,
            amount: $amount,
            day: $day,
            category: $category,
            group: $group,
            groups: groups,
            categories: store.categories.filter { $0.kind == .expense },
            busy: request.busy,
            online: store.online,
            errorMessage: request.message,
            onOCR: { data in Task { await request.run { try await recognize(data) } } },
            onSave: { Task { await request.run { try await save() } } }
        )
    }

    private var receiptFormBody: some View {
        Form {
            Section("Ảnh") {
                PhotosPicker(selection: $gallery, matching: .images) {
                    Label("Chọn từ thư viện", systemImage: "photo.on.rectangle")
                }
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    Button("Chụp ảnh", systemImage: "camera") { camera = true }
                }
                if let photo, let image = UIImage(data: photo) {
                    Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 240)
                        .accessibilityLabel("Ảnh đã chọn")
                    Button("Đọc nội dung từ ảnh") { Task { await request.run { try await recognize(photo) } } }
                    Button("Bỏ ảnh") { self.photo = nil; gallery = nil; rawText = "" }
                }
                if !rawText.isEmpty {
                    DisclosureGroup("Văn bản nhận dạng · cần đối chiếu") {
                        Text(rawText).textSelection(.enabled)
                    }
                }
            }.disabled(request.busy || locked)
            Section("Chi tiết") {
                TextField("Cửa hàng", text: $title)
                TextField("Tổng tiền (₫)", text: $amount).keyboardType(.numberPad)
                DatePicker("Ngày ghi sổ", selection: $day, displayedComponents: .date)
                Picker("Danh mục", selection: $category) {
                    Text("Không chọn").tag(UUID?.none)
                    ForEach(store.categories.filter { $0.kind == .expense }) { Text($0.name).tag(Optional($0.id)) }
                }
            }.disabled(request.busy || locked)
            Section("Món hàng") {
                ForEach($lines) { $line in
                    TextField("Tên món", text: $line.name).font(.headline)
                    TextField("Số lượng", text: $line.quantity).keyboardType(.decimalPad)
                    TextField("Đơn giá (₫)", text: $line.price).keyboardType(.numberPad)
                    if let subtotal = try? line.amount() { LabeledContent("Thành tiền", value: Dong(subtotal).formatted) }
                    if lines.count > 1 {
                        Button("Bỏ món", role: .destructive) { lines.removeAll { $0.id == line.id } }
                    }
                }
            }.disabled(request.busy || locked)
            Button("Thêm món") { lines.append(ReceiptDraftLine()) }.disabled(request.busy || locked || lines.count >= 100)
            RequestStatus(request: request)
        }
    }

    private func recognize(_ data: Data) async throws {
        let suggestion = try await ReceiptSuggestion.read(data)
        rawText = suggestion.text
        if title.isEmpty, let merchant = suggestion.merchant { title = merchant }
        if amount.isEmpty, let total = suggestion.total { amount = String(total.value) }
        if let recognizedDay = suggestion.date { day = recognizedDay }
        if isReceipt, lines.count == 1, lines[0].name.isEmpty, lines[0].price.isEmpty, !suggestion.items.isEmpty {
            lines = suggestion.items
        }
    }

    private func save() async throws {
        let label = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !label.isEmpty, let total = Dong(input: amount), !isReceipt || photo != nil
        else { throw AppError.request(422) }
        var lineRows: [Parameter] = []
        if isReceipt {
            var remaining = total.value
            for (position, line) in lines.enumerated() {
                let subtotal = try line.amount()
                guard subtotal <= remaining else { throw SplitError.total }
                remaining -= subtotal
                lineRows.append(try line.payload(position: position))
            }
            guard remaining == 0 else { throw SplitError.total }
        }
        locked = true
        let media = PrivateMedia(store: store)
        do {
            if let photo, asset == nil { asset = try await media.upload(photo, purpose: isReceipt ? .receipt : .checkIn) }
            let date = AccountingDate.string(day)
            var payload: [String: Parameter] = [
                "p_wallet_id": .null, "p_category_id": .id(category),
                "p_occurred_at": .text(AccountingDate.noon(on: date)), "p_accounting_date": .text(date),
                "p_storage_path": asset.map(Parameter.text) ?? .null, "p_idempotency_key": .id(command)
            ]
            if isReceipt, let photo {
                payload["p_receipt_id"] = .id(identifier)
                payload["p_merchant"] = .text(label)
                payload["p_total_bigint"] = .text(String(total.value))
                payload["p_checksum"] = .text(PrivateMedia.checksum(photo))
                payload["p_original_name"] = .text("hoa-don.jpg")
                payload["p_ocr_confidence"] = .null
                payload["p_items"] = .array(lineRows)
                _ = try await store.rpc("create_receipt_expense", payload)
            } else {
                payload["p_checkin_id"] = .id(identifier)
                payload["p_caption"] = .text(label)
                payload["p_amount_bigint"] = .text(String(total.value))
                if let group { payload["p_connection_id"] = .id(group) }
                _ = try await store.rpc(group == nil ? "create_personal_bill_checkin" : "create_shared_personal_bill_checkin", payload)
            }
        } catch let error as AppError {
            if !error.retryable {
                if let asset { try? await media.remove(asset) }
                asset = nil
                locked = false
            }
            throw error
        }
        dismiss()
        await store.reload()
    }
}

struct ReceiptCamera: UIViewControllerRepresentable {
    let completion: (Data?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(completion: completion) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let completion: (Data?) -> Void

        init(completion: @escaping (Data?) -> Void) { self.completion = completion }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            completion((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.95))
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { completion(nil) }
    }
}

// MARK: - Locket-Style Live Camera & Capture View

@MainActor @Observable
private final class LocketCameraController: NSObject, AVCapturePhotoCaptureDelegate {
    let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private var currentPosition: AVCaptureDevice.Position = .back
    private var continuation: CheckedContinuation<Data?, Never>?

    var authorized = false
    var unavailable = false
    var flashOn = false

    func start() async {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        if status == .notDetermined {
            authorized = await AVCaptureDevice.requestAccess(for: .video)
        } else {
            authorized = (status == .authorized)
        }
        guard authorized else {
            unavailable = true
            return
        }
        configureSession(position: currentPosition)
        let captureSession = session
        DispatchQueue.global(qos: .userInitiated).async {
            if !captureSession.isRunning {
                captureSession.startRunning()
            }
        }
    }

    func stop() {
        let captureSession = session
        DispatchQueue.global(qos: .userInitiated).async {
            if captureSession.isRunning {
                captureSession.stopRunning()
            }
        }
    }

    func flip() {
        currentPosition = (currentPosition == .back) ? .front : .back
        configureSession(position: currentPosition)
    }

    func capture() async -> Data? {
        guard authorized, session.isRunning else { return nil }
        return await withCheckedContinuation { cont in
            self.continuation = cont
            let settings = AVCapturePhotoSettings()
            if output.supportedFlashModes.contains(flashOn ? .on : .off) {
                settings.flashMode = flashOn ? .on : .off
            }
            output.capturePhoto(with: settings, delegate: self)
        }
    }

    private func configureSession(position: AVCaptureDevice.Position) {
        session.beginConfiguration()
        session.sessionPreset = .photo
        for input in session.inputs { session.removeInput(input) }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            session.commitConfiguration()
            unavailable = true
            return
        }
        session.addInput(input)
        if session.outputs.isEmpty, session.canAddOutput(output) {
            session.addOutput(output)
        }
        session.commitConfiguration()
    }

    nonisolated func photoOutput(
        _ output: AVCapturePhotoOutput,
        didFinishProcessingPhoto photo: AVCapturePhoto,
        error: Error?
    ) {
        let data = photo.fileDataRepresentation()
        Task { @MainActor [weak self] in
            self?.continuation?.resume(returning: data)
            self?.continuation = nil
        }
    }
}

private struct CameraPreviewLayerView: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewUIView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewUIView {
        let view = PreviewUIView()
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ uiView: PreviewUIView, context: Context) {
        uiView.previewLayer.session = session
    }
}

private struct LocketCaptureView: View {
    @Binding var photo: Data?
    @Binding var gallery: PhotosPickerItem?
    @Binding var title: String
    @Binding var amount: String
    @Binding var day: Date
    @Binding var category: UUID?
    @Binding var group: UUID?
    let groups: [SharedGroup]
    let categories: [Category]
    let busy: Bool
    let online: Bool
    let errorMessage: String?
    let onOCR: (Data) -> Void
    let onSave: () -> Void

    @State private var cameraController = LocketCameraController()
    private let quickAmounts: [(label: String, value: Int64)] = [
        ("50K", 50_000), ("100K", 100_000), ("200K", 200_000), ("500K", 500_000)
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                if let errorMessage {
                    Label(errorMessage, systemImage: "exclamationmark.circle.fill")
                        .font(.footnote)
                        .foregroundStyle(AppTheme.expense)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                // 1:1 Locket Frame
                ZStack {
                    if let photo, let uiImage = UIImage(data: photo) {
                        GeometryReader { geo in
                            Image(uiImage: uiImage)
                                .resizable()
                                .scaledToFill()
                                .frame(width: geo.size.width, height: geo.size.height)
                                .clipped()
                        }
                    } else if cameraController.authorized && !cameraController.unavailable {
                        CameraPreviewLayerView(session: cameraController.session)
                    } else {
                        LinearGradient(
                            colors: [AppTheme.accent.opacity(0.20), AppTheme.info.opacity(0.16)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                        VStack(spacing: 10) {
                            Image(systemName: "camera.aperture")
                                .font(.system(size: 48))
                                .foregroundStyle(AppTheme.accent)
                            Text("Chụp hoặc chọn ảnh hóa đơn")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.secondary)
                        }
                    }

                    // Overlay controls
                    VStack {
                        HStack {
                            if let photo {
                                Button {
                                    onOCR(photo)
                                } label: {
                                    Label("Đọc OCR", systemImage: "text.viewfinder")
                                        .font(.caption.weight(.semibold))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .glassEffect(.regular.interactive(), in: .capsule)
                                }
                                .buttonStyle(.plain)

                                Spacer()

                                Button {
                                    self.photo = nil
                                    self.gallery = nil
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.caption.bold())
                                        .padding(9)
                                        .glassEffect(.regular.interactive(), in: .circle)
                                }
                                .buttonStyle(.plain)
                            } else if cameraController.authorized && !cameraController.unavailable {
                                Button {
                                    cameraController.flashOn.toggle()
                                } label: {
                                    Image(systemName: cameraController.flashOn ? "bolt.fill" : "bolt.slash.fill")
                                        .font(.subheadline)
                                        .foregroundStyle(cameraController.flashOn ? AppTheme.warning : .primary)
                                        .padding(10)
                                        .glassEffect(.regular.interactive(), in: .circle)
                                }
                                .buttonStyle(.plain)

                                Spacer()

                                Button {
                                    cameraController.flip()
                                } label: {
                                    Image(systemName: "arrow.triangle.2.circlepath.camera.fill")
                                        .font(.subheadline)
                                        .padding(10)
                                        .glassEffect(.regular.interactive(), in: .circle)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(14)

                        Spacer()

                        if photo != nil {
                            HStack(spacing: 8) {
                                Image(systemName: "pencil")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                TextField("Thêm chú thích…", text: $title)
                                    .font(.subheadline.weight(.semibold))
                                    .multilineTextAlignment(.center)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .glassEffect(.regular, in: .capsule)
                            .padding(.horizontal, 20)
                            .padding(.bottom, 16)
                        }
                    }
                }
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 36, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 36, style: .continuous)
                        .strokeBorder(AppTheme.border.opacity(0.6), lineWidth: 1.5)
                )
                .shadow(color: .black.opacity(0.10), radius: 16, y: 8)

                // Locket Shutter / Gallery Row (when no photo yet)
                if photo == nil {
                    HStack(spacing: 28) {
                        PhotosPicker(selection: $gallery, matching: .images) {
                            Image(systemName: "photo.on.rectangle.angled")
                                .font(.title3)
                                .frame(width: 50, height: 50)
                                .glassEffect(.regular.interactive(), in: .circle)
                        }
                        .buttonStyle(.plain)

                        Button {
                            Task {
                                if let captured = await cameraController.capture(),
                                   let normalized = try? PrivateMedia.normalizeJPEG(captured) {
                                    photo = normalized
                                }
                            }
                        } label: {
                            ZStack {
                                Circle()
                                    .strokeBorder(AppTheme.accent, lineWidth: 4)
                                    .frame(width: 74, height: 74)
                                Circle()
                                    .fill(AppTheme.accent)
                                    .frame(width: 60, height: 60)
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(!cameraController.authorized || cameraController.unavailable)

                        Color.clear.frame(width: 50, height: 50)
                    }
                }

                // Details Card
                SurfaceCard(padding: 16) {
                    VStack(spacing: 14) {
                        if photo == nil {
                            TextField("Chú thích khoảnh khắc…", text: $title)
                                .padding(12)
                                .background(AppTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }

                        VStack(alignment: .leading, spacing: 8) {
                            TextField("Số tiền (₫)", text: $amount)
                                .keyboardType(.numberPad)
                                .font(.title3.bold().monospacedDigit())
                                .padding(12)
                                .background(AppTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                            if let parsed = Dong(input: amount) {
                                Text(parsed.formatted)
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(AppTheme.accent)
                            }

                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(quickAmounts, id: \.value) { preset in
                                        Button(preset.label) { amount = String(preset.value) }
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 6)
                                            .background(AppTheme.surfaceMuted, in: Capsule())
                                            .buttonStyle(.plain)
                                    }
                                }
                            }
                        }

                        DatePicker("Ngày ghi sổ", selection: $day, displayedComponents: .date)

                        HStack {
                            Label("Danh mục", systemImage: "tag")
                                .foregroundStyle(.secondary)
                            Spacer()
                            Picker("Danh mục", selection: $category) {
                                Text("Không chọn").tag(UUID?.none)
                                ForEach(categories) { Text($0.name).tag(Optional($0.id)) }
                            }
                            .labelsHidden()
                        }

                        if !groups.isEmpty {
                            HStack {
                                Label("Chia sẻ", systemImage: "person.2")
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Picker("Chia sẻ ghi nhanh", selection: $group) {
                                    Text("Riêng tư").tag(UUID?.none)
                                    ForEach(Array(groups.enumerated()), id: \.element.id) { index, team in
                                        Text("Nhóm \(index + 1)").tag(Optional(team.id))
                                    }
                                }
                                .labelsHidden()
                            }
                        }
                    }
                }

                Button {
                    onSave()
                } label: {
                    Label("Lưu ghi nhanh", systemImage: "paperplane.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .buttonStyle(MoneyActionStyle())
                .buttonBorderShape(.capsule)
                .disabled(busy || !online || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || Dong(input: amount) == nil)
            }
            .padding()
        }
        .background(AppTheme.background.ignoresSafeArea())
        .task { await cameraController.start() }
        .onDisappear { cameraController.stop() }
    }
}
