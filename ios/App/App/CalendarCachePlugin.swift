import Capacitor
import CryptoKit
import Foundation
import Security

/// Encrypted, display-only calendar snapshots for the native shell. The cache is
/// never an authorization source: callers must still verify the active session,
/// household and caregiver permission generation before displaying a snapshot.
@objc(CalendarCachePlugin)
public class CalendarCachePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CalendarCachePlugin"
    public let jsName = "CalendarCache"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "readSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "replaceSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteScope", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteHousehold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    private let queue = DispatchQueue(label: "com.ourfamilycalendar.calendar-cache")
    private let fileManager = FileManager.default
    private let version = 1
    private let maxPayloadBytes = 5_000_000
    private let keychainService = "com.ourfamilycalendar.calendar-cache"
    private let keychainAccount = "display-key-v1"

    private struct Scope: Codable, Equatable {
        let userId: String
        let familyId: String
        let role: String
        let accessScope: String
    }

    private struct Envelope: Codable {
        let version: Int
        let scope: Scope
        let snapshotId: String
        let savedAt: Double
        let expiresAt: Double
        let payload: String
    }

    private enum CacheError: Error {
        case invalidInput
        case keychain(OSStatus)
    }

    @objc func readSnapshot(_ call: CAPPluginCall) {
        queue.async {
            do {
                let scope = try self.scope(call)
                let snapshotId = try self.snapshotId(call)
                let result = try self.read(scope: scope, snapshotId: snapshotId)
                if let result { call.resolve(result) } else { call.resolve() }
            } catch {
                // Locked/unavailable native storage is not proof of corruption.
                call.reject("Calendar snapshot is unavailable", "read_failed")
            }
        }
    }

    @objc func replaceSnapshot(_ call: CAPPluginCall) {
        queue.async {
            do {
                let scope = try self.scope(call)
                let snapshotId = try self.snapshotId(call)
                guard let payload = call.getString("payload"),
                      let ttlMs = call.getInt("ttlMs"), ttlMs > 0, ttlMs <= 7 * 24 * 60 * 60 * 1000,
                      let payloadData = payload.data(using: .utf8), payloadData.count <= self.maxPayloadBytes,
                      let json = try? JSONSerialization.jsonObject(with: payloadData), json is [String: Any] else {
                    throw CacheError.invalidInput
                }
                let now = Date().timeIntervalSince1970 * 1000
                let envelope = Envelope(
                    version: self.version,
                    scope: scope,
                    snapshotId: snapshotId,
                    savedAt: now,
                    expiresAt: now + Double(ttlMs),
                    payload: payload
                )
                let plain = try JSONEncoder().encode(envelope)
                let sealed = try AES.GCM.seal(plain, using: try self.encryptionKey())
                guard let encrypted = sealed.combined else { throw CacheError.invalidInput }
                let file = try self.snapshotURL(scope: scope, snapshotId: snapshotId, create: true)
                try encrypted.write(to: file, options: [.atomic, .completeFileProtection])
                try self.protect(file)
                call.resolve()
            } catch {
                call.reject("Calendar snapshot could not be saved", "write_failed")
            }
        }
    }

    @objc func deleteSnapshot(_ call: CAPPluginCall) {
        queue.async {
            do {
                let scope = try self.scope(call)
                let snapshotId = try self.snapshotId(call)
                let file = try self.snapshotURL(scope: scope, snapshotId: snapshotId, create: false)
                if self.fileManager.fileExists(atPath: file.path) { try self.fileManager.removeItem(at: file) }
                call.resolve()
            } catch {
                call.reject("Calendar snapshot could not be deleted", "delete_failed")
            }
        }
    }

    @objc func deleteScope(_ call: CAPPluginCall) {
        queue.async {
            do {
                let scope = try self.scope(call)
                let directory = self.rootDirectory
                    .appendingPathComponent(self.digest([scope.userId, scope.familyId]), isDirectory: true)
                    .appendingPathComponent(self.digest([scope.role, scope.accessScope]), isDirectory: true)
                if self.fileManager.fileExists(atPath: directory.path) { try self.fileManager.removeItem(at: directory) }
                call.resolve()
            } catch {
                call.reject("Calendar scope could not be deleted", "delete_failed")
            }
        }
    }

    @objc func deleteHousehold(_ call: CAPPluginCall) {
        queue.async {
            do {
                guard let userId = call.getString("userId"), let familyId = call.getString("familyId") else {
                    throw CacheError.invalidInput
                }
                try self.validate(userId, max: 128, allowEmpty: false)
                try self.validate(familyId, max: 256, allowEmpty: false)
                let directory = self.rootDirectory.appendingPathComponent(self.digest([userId, familyId]), isDirectory: true)
                if self.fileManager.fileExists(atPath: directory.path) { try self.fileManager.removeItem(at: directory) }
                call.resolve()
            } catch {
                call.reject("Household snapshots could not be deleted", "delete_failed")
            }
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        queue.async {
            do {
                if self.fileManager.fileExists(atPath: self.rootDirectory.path) {
                    try self.fileManager.removeItem(at: self.rootDirectory)
                }
                call.resolve()
            } catch {
                call.reject("Calendar snapshots could not be cleared", "delete_failed")
            }
        }
    }

    private func read(scope: Scope, snapshotId: String) throws -> [String: Any]? {
        let file = try snapshotURL(scope: scope, snapshotId: snapshotId, create: false)
        guard fileManager.fileExists(atPath: file.path) else { return nil }
        let encrypted = try Data(contentsOf: file)
        // A Keychain/device-lock failure must not destroy an otherwise valid cache.
        let key = try encryptionKey()
        do {
            let box = try AES.GCM.SealedBox(combined: encrypted)
            let plain = try AES.GCM.open(box, using: key)
            let envelope = try JSONDecoder().decode(Envelope.self, from: plain)
            let now = Date().timeIntervalSince1970 * 1000
            guard envelope.version == version,
                  envelope.scope == scope,
                  envelope.snapshotId == snapshotId,
                  envelope.expiresAt > now,
                  envelope.savedAt <= envelope.expiresAt,
                  envelope.payload.utf8.count <= maxPayloadBytes else {
                try? fileManager.removeItem(at: file)
                return nil
            }
            return [
                "payload": envelope.payload,
                "savedAt": envelope.savedAt,
                "expiresAt": envelope.expiresAt,
            ]
        } catch {
            // Authentication, decoding, version and scope failures fail closed.
            try? fileManager.removeItem(at: file)
            return nil
        }
    }

    private func scope(_ call: CAPPluginCall) throws -> Scope {
        guard let userId = call.getString("userId"),
              let familyId = call.getString("familyId"),
              let accessScope = call.getString("accessScope") else {
            throw CacheError.invalidInput
        }
        let role = call.getString("role") ?? ""
        try validate(userId, max: 128, allowEmpty: false)
        try validate(familyId, max: 256, allowEmpty: false)
        try validate(role, max: 64, allowEmpty: true)
        try validate(accessScope, max: 16_384, allowEmpty: false)
        return Scope(userId: userId, familyId: familyId, role: role, accessScope: accessScope)
    }

    private func snapshotId(_ call: CAPPluginCall) throws -> String {
        guard let value = call.getString("snapshotId") else { throw CacheError.invalidInput }
        try validate(value, max: 256, allowEmpty: false)
        return value
    }

    private func validate(_ value: String, max: Int, allowEmpty: Bool) throws {
        guard value.count <= max, allowEmpty || !value.isEmpty else { throw CacheError.invalidInput }
    }

    private var rootDirectory: URL {
        let support = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return support
            .appendingPathComponent("OFC", isDirectory: true)
            .appendingPathComponent("CalendarCache", isDirectory: true)
            .appendingPathComponent("v1", isDirectory: true)
    }

    private func snapshotURL(scope: Scope, snapshotId: String, create: Bool) throws -> URL {
        let household = rootDirectory.appendingPathComponent(digest([scope.userId, scope.familyId]), isDirectory: true)
        let scoped = household.appendingPathComponent(digest([scope.role, scope.accessScope]), isDirectory: true)
        if create {
            try protectDirectory(rootDirectory)
            try protectDirectory(household)
            try protectDirectory(scoped)
        }
        return scoped.appendingPathComponent(digest([snapshotId]) + ".snapshot", isDirectory: false)
    }

    private func protectDirectory(_ url: URL) throws {
        try fileManager.createDirectory(
            at: url,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete]
        )
        try protect(url)
    }

    private func protect(_ url: URL) throws {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var target = url
        try target.setResourceValues(values)
        // URLResourceValues.fileProtection is read-only; protection is set as a file attribute.
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
    }

    private func digest(_ parts: [String]) -> String {
        let data = Data(parts.joined(separator: "\u{1f}").utf8)
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func encryptionKey() throws -> SymmetricKey {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecAttrSynchronizable as String: false,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, data.count == 32 {
            return SymmetricKey(data: data)
        }
        if status != errSecItemNotFound { throw CacheError.keychain(status) }

        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw CacheError.keychain(errSecParam)
        }
        let attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecAttrSynchronizable as String: false,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            kSecValueData as String: Data(bytes),
        ]
        let added = SecItemAdd(attributes as CFDictionary, nil)
        if added == errSecDuplicateItem {
            var retry: CFTypeRef?
            let retried = SecItemCopyMatching(query as CFDictionary, &retry)
            if retried == errSecSuccess, let data = retry as? Data, data.count == 32 {
                return SymmetricKey(data: data)
            }
            throw CacheError.keychain(retried)
        }
        guard added == errSecSuccess else { throw CacheError.keychain(added) }
        return SymmetricKey(data: Data(bytes))
    }
}
