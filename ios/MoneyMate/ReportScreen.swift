import Charts
import SwiftUI
import UniformTypeIdentifiers

struct ReportScreen: View {
    private enum CategoryFilter: Hashable {
        case all, uncategorized, only(UUID)
    }

    private enum PeriodPreset: String, CaseIterable, Identifiable {
        case thisMonth = "Tháng này"
        case last30Days = "30 ngày"
        case lastMonth = "Tháng trước"
        var id: String { rawValue }
    }

    @Environment(MoneyMateStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var request = ScreenRequest()
    @State private var preset: PeriodPreset? = .thisMonth
    @State private var periodStart = Self.firstOfMonth()
    @State private var periodEnd = Date()
    @State private var category = CategoryFilter.all
    @State private var rows: [Transaction] = []
    @State private var applied: (String, String)?
    @State private var exporting = false
    @State private var exportDocument = ReportDocument(text: "")

    private var monetaryRows: [Transaction] {
        rows.filter { row in
            guard row.income > 0 || row.spending > 0 else { return false }
            switch category {
            case .all: return true
            case .uncategorized: return row.categoryID == nil
            case .only(let id): return row.categoryID == id
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                SyncStatusPill(
                    online: store.online,
                    problem: request.message
                )

                SurfaceCard(padding: 14) {
                    VStack(alignment: .leading, spacing: 12) {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(PeriodPreset.allCases) { item in
                                    let selected = preset == item
                                    Button(item.rawValue) {
                                        applyPreset(item)
                                    }
                                    .font(.subheadline.weight(selected ? .semibold : .regular))
                                    .foregroundStyle(selected ? .white : .primary)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 7)
                                    .background(Capsule().fill(selected ? AppTheme.accent : AppTheme.surfaceMuted))
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        DatePicker("Từ ngày", selection: $periodStart, in: ...periodEnd, displayedComponents: .date)
                            .onChange(of: periodStart) { _, _ in preset = nil }
                        DatePicker("Đến ngày", selection: $periodEnd, in: periodStart..., displayedComponents: .date)
                            .onChange(of: periodEnd) { _, _ in preset = nil }

                        HStack {
                            Label("Danh mục", systemImage: "tag")
                                .foregroundStyle(.secondary)
                            Spacer()
                            Picker("Danh mục", selection: $category) {
                                Text("Tất cả").tag(CategoryFilter.all)
                                Text("Chưa phân loại").tag(CategoryFilter.uncategorized)
                                ForEach(store.categories) { item in
                                    Text(item.name).tag(CategoryFilter.only(item.id))
                                }
                            }
                            .labelsHidden()
                        }

                        Button {
                            Task { await refresh() }
                        } label: {
                            Label("Cập nhật báo cáo", systemImage: "arrow.clockwise")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(MoneyActionStyle())
                        .disabled(request.busy)
                    }
                }

                if let applied {
                    let income = monetaryRows.reduce(Decimal.zero) { $0 + $1.income }
                    let spending = monetaryRows.reduce(Decimal.zero) { $0 + $1.spending }
                    let net = income - spending

                    VStack(spacing: 0) {
                        HStack(spacing: 12) {
                            MetricCard(
                                title: "Tổng thu",
                                value: Dong.format(income),
                                icon: "arrow.down.left.circle.fill",
                                color: AppTheme.income
                            )
                            Divider()
                            MetricCard(
                                title: "Tổng chi",
                                value: Dong.format(spending),
                                icon: "arrow.up.right.circle.fill",
                                color: AppTheme.expense
                            )
                        }.padding(14)
                        Divider().padding(.horizontal)
                        SurfaceCard(padding: 14) {
                            HStack {
                                CategoryBadge(
                                    icon: net >= 0 ? "checkmark.seal.fill" : "exclamationmark.triangle.fill",
                                    color: net >= 0 ? AppTheme.info : AppTheme.warning,
                                    size: 34
                                )
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Chênh lệch · \(applied.0) – \(applied.1)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                    Text(Dong.format(net))
                                        .font(.title3.bold().monospacedDigit())
                                        .foregroundStyle(net >= 0 ? AppTheme.income : AppTheme.expense)
                                }
                                Spacer()
                            }
                        }
                    }.moneyGroup()

                    if !monetaryRows.isEmpty {
                        CashflowComparisonChart(entries: monetaryRows)
                    }

                    if monetaryRows.allSatisfy({ $0.spending == 0 }) {
                        SurfaceCard {
                            ContentUnavailableView(
                                "Chưa có khoản chi",
                                systemImage: "chart.pie",
                                description: Text("Không có khoản chi nào trong khoảng thời gian đã chọn.")
                            )
                        }
                    } else {
                        CategoryDonutCard(entries: monetaryRows, categories: store.categories)

                        SurfaceCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Label("Khoản chi lớn nhất", systemImage: "arrow.up.forward.app.fill")
                                    .font(.headline)
                                let topExpenses = monetaryRows.filter { $0.spending > 0 }
                                    .sorted { $0.amount.value > $1.amount.value }
                                    .prefix(8)
                                ForEach(Array(topExpenses.enumerated()), id: \.element.id) { index, entry in
                                    NavigationLink {
                                        TransactionDetail(entry: entry)
                                    } label: {
                                        TransactionRowView(entry: entry)
                                            .padding(.vertical, 6)
                                    }
                                    .buttonStyle(.plain)

                                    if index < topExpenses.count - 1 {
                                        Divider().overlay(AppTheme.border.opacity(0.6))
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 10)
        }
        .background(AppTheme.background.ignoresSafeArea())
        .navigationTitle("Báo cáo")
        .fullScreenLoading(request.busy && applied == nil, message: "Đang tổng hợp báo cáo…")
        .toolbar {
            Button("Xuất CSV", systemImage: "square.and.arrow.up") {
                exportDocument = ReportDocument(text: makeCSV())
                exporting = true
            }
            .disabled(monetaryRows.isEmpty || request.busy)
        }
        .fileExporter(
            isPresented: $exporting,
            document: exportDocument,
            contentType: .commaSeparatedText,
            defaultFilename: "moneymate-bao-cao-\(applied?.0 ?? "")-\(applied?.1 ?? "")"
        ) { result in
            if case .failure(let error) = result { request.message = error.localizedDescription }
        }
        .task {
            let key = "\(AccountingDate.string(periodStart))|\(AccountingDate.string(periodEnd))"
            if let cached = store.cachedReportRange, cached.key == key, rows.isEmpty {
                rows = cached.rows
                applied = (AccountingDate.string(periodStart), AccountingDate.string(periodEnd))
            }
            await refresh()
        }
        .refreshable { await refresh() }
        .onChange(of: phase) { _, phase in
            if phase != .active {
                rows = []
                applied = nil
            } else {
                Task { await refresh() }
            }
        }
    }

    private func applyPreset(_ item: PeriodPreset) {
        preset = item
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        let now = Date()
        switch item {
        case .thisMonth:
            periodStart = Self.firstOfMonth()
            periodEnd = now
        case .last30Days:
            periodStart = calendar.date(byAdding: .day, value: -29, to: now) ?? now
            periodEnd = now
        case .lastMonth:
            let thisStart = Self.firstOfMonth()
            periodEnd = calendar.date(byAdding: .day, value: -1, to: thisStart) ?? now
            periodStart = calendar.date(byAdding: .month, value: -1, to: thisStart) ?? now
        }
        Task { await refresh() }
    }

    private static func firstOfMonth() -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AccountingDate.timeZone
        let now = Date()
        return calendar.dateInterval(of: .month, for: now)?.start ?? now
    }

    private func refresh() async {
        let first = AccountingDate.string(periodStart)
        let last = AccountingDate.string(periodEnd)
        let key = "\(first)|\(last)"
        if let cached = store.cachedReportRange, cached.key == key, rows.isEmpty {
            rows = cached.rows
            applied = (first, last)
        }
        await request.run {
            let result = try await store.reportEntries(from: first, through: last)
            guard phase == .active && !Task.isCancelled else { return }
            rows = result
            applied = (first, last)
            store.cachedReportRange = (key, result)
        }
    }

    private func makeCSV() -> String {
        let header = ["Ngày", "Loại", "Danh mục", "Ghi chú", "Số tiền (VND)"]
        let lines = monetaryRows.map { row in
            let title = row.kind == .loan ? "Vay (tính thu)" : row.kind.title
            let categoryName: String
            switch row.kind {
            case .repayment: categoryName = "Trả nợ"
            case .loan: categoryName = "Vay"
            default: categoryName = store.categories.first { $0.id == row.categoryID }?.name ?? "Chưa phân loại"
            }
            let amount = row.income > 0 ? String(row.amount.value) : "-" + String(row.amount.value)
            return [row.day, title, categoryName, row.note, amount]
        }
        let data = ([header] + lines).map { row in
            row.enumerated().map { index, value in
                // Neutralize spreadsheet formulas in user-controlled cells.
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                let guarded = index != 4 && trimmed.first.map { "=+-@".contains($0) } == true ? "'" + value : value
                return "\"" + guarded.replacingOccurrences(of: "\"", with: "\"\"") + "\""
            }.joined(separator: ",")
        }.joined(separator: "\r\n")
        return "\u{FEFF}" + data
    }
}

private struct CashflowComparisonChart: View {
    struct Point: Identifiable {
        let id: String
        let label: String
        let series: String
        let amount: Double
    }

    let entries: [Transaction]

    private var points: [Point] {
        let grouped = Dictionary(grouping: entries, by: \.day)
        let days = grouped.keys.sorted().suffix(10)
        var result: [Point] = []
        for day in days {
            let items = grouped[day] ?? []
            let parts = day.split(separator: "-")
            let label = parts.count == 3 ? "\(parts[2])/\(parts[1])" : day
            let inc = NSDecimalNumber(decimal: items.reduce(Decimal.zero) { $0 + $1.income }).doubleValue
            let exp = NSDecimalNumber(decimal: items.reduce(Decimal.zero) { $0 + $1.spending }).doubleValue
            if inc > 0 {
                result.append(Point(id: day + "-in", label: label, series: "Thu", amount: inc))
            }
            if exp > 0 {
                result.append(Point(id: day + "-out", label: label, series: "Chi", amount: exp))
            }
        }
        return result
    }

    var body: some View {
        if !points.isEmpty {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 12) {
                    Label("Thu & Chi theo ngày", systemImage: "chart.bar.xaxis")
                        .font(.headline)

                    Chart(points) { point in
                        BarMark(
                            x: .value("Ngày", point.label),
                            y: .value("Số tiền", point.amount)
                        )
                        .foregroundStyle(by: .value("Loại", point.series))
                        .position(by: .value("Loại", point.series))
                        .cornerRadius(4)
                    }
                    .chartForegroundStyleScale([
                        "Thu": AppTheme.income,
                        "Chi": AppTheme.expense
                    ])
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
                    .frame(height: 175)
                }
            }
        }
    }
}

private struct ReportDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.commaSeparatedText]
    let text: String

    init(text: String) { self.text = text }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents, let text = String(data: data, encoding: .utf8)
        else { throw CocoaError(.fileReadCorruptFile) }
        self.text = text
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}
