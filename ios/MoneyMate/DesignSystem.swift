import SwiftUI

// MARK: - Color Palette & Theme

enum AppTheme {
    static let accent = Color(light: UIColor(red: 0.23, green: 0.39, blue: 0.32, alpha: 1),
                              dark: UIColor(red: 0.54, green: 0.77, blue: 0.63, alpha: 1))

    static let background = Color(light: UIColor(red: 0.965, green: 0.969, blue: 0.957, alpha: 1),
                                  dark: .black)

    static let surface = Color(light: UIColor.white,
                               dark: UIColor(white: 0.072, alpha: 1))

    static let surfaceMuted = Color(light: UIColor(red: 0.929, green: 0.945, blue: 0.922, alpha: 1),
                                    dark: UIColor(white: 0.126, alpha: 1))

    static let income = Color(light: UIColor(red: 0.114, green: 0.478, blue: 0.322, alpha: 1),
                              dark: UIColor(red: 0.373, green: 0.827, blue: 0.616, alpha: 1))

    static let expense = Color(light: UIColor(red: 0.784, green: 0.294, blue: 0.192, alpha: 1),
                               dark: UIColor(red: 0.949, green: 0.518, blue: 0.420, alpha: 1))

    static let warning = Color(light: UIColor(red: 0.722, green: 0.451, blue: 0.078, alpha: 1),
                               dark: UIColor(red: 0.949, green: 0.706, blue: 0.361, alpha: 1))

    static let info = Color(light: UIColor(red: 0.165, green: 0.435, blue: 0.557, alpha: 1),
                            dark: UIColor(red: 0.420, green: 0.761, blue: 0.890, alpha: 1))

    static let neutral = Color(light: UIColor(red: 0.357, green: 0.396, blue: 0.376, alpha: 1),
                               dark: UIColor(red: 0.631, green: 0.678, blue: 0.655, alpha: 1))

    static let border = Color(light: UIColor(red: 0.878, green: 0.898, blue: 0.863, alpha: 1),
                              dark: UIColor(white: 0.20, alpha: 1))

    static let chartPalette: [Color] = [
        Color(light: UIColor(red: 0.23, green: 0.44, blue: 0.36, alpha: 1),
              dark: UIColor(red: 0.48, green: 0.78, blue: 0.62, alpha: 1)),
        Color(light: UIColor(red: 0.18, green: 0.48, blue: 0.58, alpha: 1),
              dark: UIColor(red: 0.42, green: 0.76, blue: 0.88, alpha: 1)),
        Color(light: UIColor(red: 0.76, green: 0.48, blue: 0.16, alpha: 1),
              dark: UIColor(red: 0.94, green: 0.70, blue: 0.36, alpha: 1)),
        Color(light: UIColor(red: 0.78, green: 0.32, blue: 0.24, alpha: 1),
              dark: UIColor(red: 0.94, green: 0.53, blue: 0.44, alpha: 1)),
        Color(light: UIColor(red: 0.38, green: 0.40, blue: 0.62, alpha: 1),
              dark: UIColor(red: 0.62, green: 0.64, blue: 0.89, alpha: 1)),
        Color(light: UIColor(red: 0.46, green: 0.54, blue: 0.30, alpha: 1),
              dark: UIColor(red: 0.69, green: 0.79, blue: 0.51, alpha: 1))
    ]
}

extension Color {
    init(light: UIColor, dark: UIColor) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}

// MARK: - Semantic Entry & Category Icons

extension EntryKind {
    var systemImage: String {
        switch self {
        case .expense: "arrow.up.right.circle.fill"
        case .income: "arrow.down.left.circle.fill"
        case .adjustment: "slider.horizontal.3"
        case .loan: "arrow.down.doc.fill"
        case .repayment: "arrow.uturn.up.circle.fill"
        case .lenderCredit, .loanReceipt: "checkmark.seal.fill"
        case .loanDisbursement: "paperplane.circle.fill"
        case .settlement: "handshake.fill"
        case .transferIn: "arrow.right.to.line.circle.fill"
        case .transferOut: "arrow.left.to.line.circle.fill"
        }
    }

    var tintColor: Color {
        switch self {
        case .income, .lenderCredit, .loanReceipt, .transferIn:
            AppTheme.income
        case .expense, .repayment, .loanDisbursement, .transferOut:
            AppTheme.expense
        case .loan, .settlement:
            AppTheme.info
        case .adjustment:
            AppTheme.warning
        }
    }

    var signedPrefix: String {
        switch self {
        case .income, .lenderCredit, .loanReceipt, .transferIn: "+"
        case .expense, .repayment, .loanDisbursement, .transferOut: "-"
        case .loan, .settlement, .adjustment: ""
        }
    }
}

enum CategoryIcon {
    static func symbol(for name: String?, kind: EntryKind) -> String {
        guard let raw = name?.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN")) else {
            return kind.systemImage
        }
        let rules: [(keywords: [String], icon: String)] = [
            (["an uong", "do an", "com", "nha hang", "bua", "thuc pham", "food"], "fork.knife"),
            (["ca phe", "tra sua", "nuoc", "cafe", "coffee"], "cup.and.saucer.fill"),
            (["di chuyen", "xang", "xe", "grab", "taxi", "bus", "tau", "ve"], "car.fill"),
            (["nha", "thue nha", "phong tro", "noi that"], "house.fill"),
            (["dien", "nuoc", "internet", "wifi", "hoa don", "bill"], "bolt.fill"),
            (["mua sam", "quan ao", "shopping", "sieu thi", "cho"], "bag.fill"),
            (["giai tri", "phim", "game", "nhac", "du lich", "travel"], "sparkles"),
            (["suc khoe", "thuoc", "benh vien", "kham", "gym", "the thao"], "heart.fill"),
            (["giao duc", "hoc", "sach", "khoa hoc"], "book.fill"),
            (["luong", "thu nhap", "salary"], "banknote.fill"),
            (["thuong", "bonus", "qua", "li xi"], "gift.fill"),
            (["dau tu", "chung khoan", "tiet kiem", "lai"], "chart.line.uptrend.xyaxis"),
            (["gia dinh", "con", "bo me"], "figure.2.and.child.holdinghands"),
            (["dien thoai", "cong nghe", "thiet bi"], "iphone"),
            (["thu cung", "pet"], "pawprint.fill")
        ]
        let normalized = raw.replacingOccurrences(of: "đ", with: "d")
        for rule in rules where rule.keywords.contains(where: { normalized.contains($0) }) {
            return rule.icon
        }
        return kind.systemImage
    }

    static func color(for name: String?, kind: EntryKind) -> Color {
        guard let name, !name.isEmpty else { return kind.tintColor }
        if kind == .income { return AppTheme.income }
        let hash = name.unicodeScalars.reduce(0) { ($0 * 31 + Int($1.value)) % AppTheme.chartPalette.count }
        return AppTheme.chartPalette[hash]
    }
}

struct CategoryBadge: View {
    let icon: String
    let color: Color
    var size: CGFloat = 38

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
                .fill(color.opacity(0.15).gradient)
            Image(systemName: icon)
                .font(.system(size: size * 0.44, weight: .semibold))
                .foregroundStyle(color)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

// MARK: - Formatting Helpers

extension Dong {
    static func formatSigned(_ amount: Int64, kind: EntryKind) -> String {
        kind.signedPrefix + format(Decimal(amount))
    }

    static func formatCompact(_ amount: Decimal) -> String {
        let value = NSDecimalNumber(decimal: amount).doubleValue
        let absValue = abs(value)
        let sign = value < 0 ? "-" : ""
        if absValue >= 1_000_000_000 {
            return String(format: "%@%.1f Tỷ", sign, absValue / 1_000_000_000)
        } else if absValue >= 1_000_000 {
            let m = absValue / 1_000_000
            return m.truncatingRemainder(dividingBy: 1) == 0
                ? String(format: "%@%.0f Tr", sign, m)
                : String(format: "%@%.1f Tr", sign, m)
        } else if absValue >= 1_000 {
            return String(format: "%@%.0f N", sign, absValue / 1_000)
        }
        return format(amount)
    }
}

extension AccountingDate {
    static func friendlySectionTitle(_ day: String) -> String {
        let today = string(Date())
        if day == today { return "Hôm nay · " + shortDayMonth(day) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if let yesterdayDate = calendar.date(byAdding: .day, value: -1, to: Date()),
           day == string(yesterdayDate) {
            return "Hôm qua · " + shortDayMonth(day)
        }
        guard let parsed = ISO8601DateFormatter().date(from: noon(on: day)) else { return day }
        let formatted = parsed.formatted(.dateTime.locale(Locale(identifier: "vi_VN")).weekday(.abbreviated).day().month().year())
        return formatted.prefix(1).uppercased() + formatted.dropFirst()
    }

    private static func shortDayMonth(_ day: String) -> String {
        let parts = day.split(separator: "-")
        guard parts.count == 3 else { return day }
        return "\(parts[2])/\(parts[1])"
    }
}

// MARK: - Surface & Glass Containers

extension EnvironmentValues {
    @Entry var insideMoneyGroup = false
}

struct SurfaceCard<Content: View>: View {
    @Environment(\.insideMoneyGroup) private var embedded
    var padding: CGFloat = 16
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .moneyGroup(embedded: embedded)
    }
}

/// One continuous surface per group. Rows keep their own actions and accessibility.
struct GroupedRows<Item: Identifiable, Row: View>: View {
    @Environment(\.insideMoneyGroup) private var embedded
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(items) { item in
                if item.id != items.first?.id { Divider().padding(.leading, 16) }
                row(item)
            }
        }
        .moneyGroup(embedded: embedded)
    }
}

struct MetricCard: View {
    let title: String
    let value: String
    let icon: String
    let color: Color
    var subtitle: String?

    var body: some View {
        Group {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    CategoryBadge(icon: icon, color: color, size: 30)
                    Text(title)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Text(value)
                    .font(.system(.title3, design: .rounded, weight: .bold).monospacedDigit())
                    .foregroundStyle(.primary)
                    .minimumScaleFactor(0.75)
                    .lineLimit(1)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Unified Single Loading & Status Components

struct SyncStatusPill: View {
    let online: Bool
    var syncing: Bool = false
    let problem: String?
    var pendingCount: Int = 0

    var body: some View {
        if !online || problem != nil || pendingCount > 0 {
            HStack(spacing: 8) {
                if !online {
                    Image(systemName: "wifi.slash")
                        .foregroundStyle(AppTheme.warning)
                    Text(pendingCount > 0 ? "Ngoại tuyến · \(pendingCount) chờ gửi" : "Đang ngoại tuyến")
                } else if let problem {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.expense)
                    Text(problem)
                        .lineLimit(2)
                } else if pendingCount > 0 {
                    Image(systemName: "icloud.and.arrow.up")
                        .foregroundStyle(AppTheme.info)
                    Text("\(pendingCount) mục chờ đồng bộ")
                }
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(.primary)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .glassEffect(.regular, in: .capsule)
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }
}

struct FullScreenLoadingModifier: ViewModifier {
    let isLoading: Bool
    let message: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        ZStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            if isLoading {
                Color.black.opacity(0.22)
                    .ignoresSafeArea()
                    .transition(reduceMotion ? .identity : .opacity)
                    .zIndex(998)

                VStack(spacing: 14) {
                    ProgressView()
                        .controlSize(.large)
                        .tint(AppTheme.accent)
                    Text(message)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.center)
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 22)
                .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                .shadow(color: .black.opacity(0.12), radius: 18, y: 8)
                .transition(reduceMotion ? .identity : .opacity)
                .zIndex(999)
            }
        }
    }
}

extension View {
    func fullScreenLoading(_ isLoading: Bool, message: String = "Đang tải…") -> some View {
        modifier(FullScreenLoadingModifier(isLoading: isLoading, message: message))
    }
}

struct SkeletonBlock: View {
    var height: CGFloat = 18
    var cornerRadius: CGFloat = 10
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(AppTheme.surfaceMuted)
            .frame(height: height)
            .opacity(reduceMotion ? 0.7 : (pulse ? 0.45 : 0.9))
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.95).repeatForever(autoreverses: true), value: pulse)
            .onAppear { if !reduceMotion { pulse = true } }
            .accessibilityHidden(true)
    }
}

struct DashboardSkeletonView: View {
    var body: some View {
        VStack(spacing: 16) {
            SurfaceCard {
                VStack(alignment: .leading, spacing: 12) {
                    SkeletonBlock(height: 14)
                        .frame(width: 110)
                    SkeletonBlock(height: 36)
                        .frame(width: 200)
                    HStack(spacing: 12) {
                        SkeletonBlock(height: 64, cornerRadius: 14)
                        SkeletonBlock(height: 64, cornerRadius: 14)
                    }
                }
            }
            SurfaceCard {
                VStack(alignment: .leading, spacing: 12) {
                    SkeletonBlock(height: 16)
                        .frame(width: 150)
                    SkeletonBlock(height: 150, cornerRadius: 14)
                }
            }
            SurfaceCard {
                VStack(spacing: 14) {
                    ForEach(0..<4, id: \.self) { _ in
                        HStack(spacing: 12) {
                            SkeletonBlock(height: 38, cornerRadius: 12)
                                .frame(width: 38)
                            VStack(alignment: .leading, spacing: 6) {
                                SkeletonBlock(height: 14)
                                SkeletonBlock(height: 12)
                                    .frame(width: 120)
                            }
                            Spacer()
                            SkeletonBlock(height: 16)
                                .frame(width: 80)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Đang tải dữ liệu tổng quan")
    }
}

struct ListSkeletonRows: View {
    var count: Int = 5

    var body: some View {
        ForEach(0..<count, id: \.self) { _ in
            HStack(spacing: 12) {
                SkeletonBlock(height: 38, cornerRadius: 12)
                    .frame(width: 38)
                VStack(alignment: .leading, spacing: 6) {
                    SkeletonBlock(height: 14)
                    SkeletonBlock(height: 11)
                        .frame(width: 110)
                }
                Spacer()
                SkeletonBlock(height: 15)
                    .frame(width: 78)
            }
            .padding(.vertical, 4)
        }
    }
}

struct MoneyActionStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var enabled
    @Environment(\.colorScheme) private var scheme

    func makeBody(configuration: Configuration) -> some View {
        let color = configuration.role == .destructive ? AppTheme.expense : AppTheme.accent
        return configuration.label
            .font(.subheadline.bold())
            .padding(.horizontal, 18)
            .frame(minHeight: 46)
            .foregroundStyle(scheme == .dark ? Color.black : Color.white)
            .background(color.gradient, in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.18)))
            .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.48)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.96 : 1)
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: configuration.isPressed)
    }
}

struct MoneyDetailHeader: View {
    let title: String
    let amount: String
    let subtitle: String
    let icon: String
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: icon).font(.subheadline.bold()).foregroundStyle(AppTheme.accent)
            Text(amount).font(.system(.title, design: .rounded, weight: .bold).monospacedDigit())
                .minimumScaleFactor(0.55).lineLimit(1)
            Text(subtitle).font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .listRowBackground(LinearGradient(colors: [AppTheme.accent.opacity(0.13), AppTheme.surface],
                                          startPoint: .topLeading, endPoint: .bottomTrailing))
    }
}

extension View {
    @ViewBuilder func moneyGroup(embedded: Bool = false) -> some View {
        if embedded {
            self
        } else {
            environment(\.insideMoneyGroup, true)
                .background(AppTheme.surface)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    func moneyList() -> some View {
        scrollContentBackground(.hidden)
            .background(AppTheme.background.ignoresSafeArea())
            .listStyle(.insetGrouped)
            .listSectionSpacing(14)
            .environment(\.defaultMinListRowHeight, 50)
    }
}
