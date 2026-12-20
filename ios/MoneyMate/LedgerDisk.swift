import Foundation

struct PendingTransaction: Codable, Identifiable, Sendable {
    let command: NewTransaction
    var attempts = 0
    var hasAttempted: Bool?
    var blocked = false
    var retryAfter: Date?

    var id: UUID { command.id }
}

struct PendingPlan: Codable, Identifiable, Sendable {
    let id: UUID
    let commandID: UUID
    let amount: Dong
    let date: String
    let categoryID: UUID?
    let note: String
    let reminderDays: Int
    var attempts = 0
    var blocked = false
    var retryAfter: Date?

    var payload: [String: Parameter] {
        [
            "p_id": .id(id), "p_idempotency_key": .id(commandID), "p_amount_bigint": .text(String(amount.value)),
            "p_expected_date": .text(date), "p_category_id": .id(categoryID), "p_note": .text(note),
            "p_reminder_days": .integer(reminderDays), "p_wallet_id": .null
        ]
    }
}

struct LedgerSnapshot: Codable, Sendable {
    var cachedEntries: [Transaction] = []
    var categories: [Category] = []
    var pending: [PendingTransaction] = []
    var pendingPlans: [PendingPlan] = []
    var cachedMonthlySummaries: [String: [Transaction]] = [:]
    var cachedProfileName: String?
    var cachedAvatarPath: String?
    var cachedIsAdmin: Bool?

    var hasPendingChanges: Bool { !pending.isEmpty || !pendingPlans.isEmpty }

    enum CodingKeys: String, CodingKey {
        case cachedEntries, categories, pending, pendingPlans
        case cachedMonthlySummaries, cachedProfileName, cachedAvatarPath, cachedIsAdmin
    }

    init(cachedEntries: [Transaction] = [], categories: [Category] = [],
         pending: [PendingTransaction] = [], pendingPlans: [PendingPlan] = [],
         cachedMonthlySummaries: [String: [Transaction]] = [:],
         cachedProfileName: String? = nil, cachedAvatarPath: String? = nil,
         cachedIsAdmin: Bool? = nil) {
        self.cachedEntries = cachedEntries
        self.categories = categories
        self.pending = pending
        self.pendingPlans = pendingPlans
        self.cachedMonthlySummaries = cachedMonthlySummaries
        self.cachedProfileName = cachedProfileName
        self.cachedAvatarPath = cachedAvatarPath
        self.cachedIsAdmin = cachedIsAdmin
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        cachedEntries = try values.decode([Transaction].self, forKey: .cachedEntries)
        categories = try values.decode([Category].self, forKey: .categories)
        pending = try values.decode([PendingTransaction].self, forKey: .pending)
        pendingPlans = try values.decodeIfPresent([PendingPlan].self, forKey: .pendingPlans) ?? []
        cachedMonthlySummaries = try values.decodeIfPresent([String: [Transaction]].self, forKey: .cachedMonthlySummaries) ?? [:]
        cachedProfileName = try values.decodeIfPresent(String.self, forKey: .cachedProfileName)
        cachedAvatarPath = try values.decodeIfPresent(String.self, forKey: .cachedAvatarPath)
        cachedIsAdmin = try values.decodeIfPresent(Bool.self, forKey: .cachedIsAdmin)
    }
}

struct LedgerDisk {
    let root: URL

    init(environment: String, root: URL? = nil) {
        let base = root ?? URL.applicationSupportDirectory
        self.root = base.appending(path: "MoneyMate").appending(path: environment)
    }

    private func location(_ owner: UUID) -> URL {
        root.appending(path: owner.uuidString + ".json")
    }

    func read(_ owner: UUID) throws -> LedgerSnapshot {
        do {
            return try JSONDecoder().decode(LedgerSnapshot.self, from: Data(contentsOf: location(owner)))
        } catch CocoaError.fileReadNoSuchFile {
            return LedgerSnapshot()
        }
    }

    func save(_ snapshot: LedgerSnapshot, owner: UUID) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        var directory = root
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let data = try JSONEncoder().encode(snapshot)
        try data.write(to: location(owner), options: [.atomic, .completeFileProtection])
    }

    func remove(_ owner: UUID) throws {
        do {
            try FileManager.default.removeItem(at: location(owner))
        } catch CocoaError.fileNoSuchFile {}
    }
}
