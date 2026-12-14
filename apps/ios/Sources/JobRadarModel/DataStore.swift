import Foundation

/// Where the app keeps one kind of data between launches: the marks now, the last loaded jobs later. A store holds one
/// value and replaces it on every save, so that another implementation (SQLite, say) can take its place without the
/// app model or the views changing.
public protocol DataStore<Value> {
    associatedtype Value: Codable

    /// The stored value, or nil when nothing has been stored yet. Throws a `StoreError` for data it cannot read, so
    /// that a damaged or newer file is not taken for an empty one and overwritten.
    func load() throws -> Value?
    /// Stores `value` in place of the stored one. Throws a `StoreError` when it cannot.
    func save(_ value: Value) throws
}

/// Why a store could not read or write its data.
public struct StoreError: Error, Equatable, Sendable {
    public var message: String

    public init(message: String) {
        self.message = message
    }
}

/// A value as a JSON file, in the app's container on a device. Writes are atomic, so that a crash leaves the old file
/// or the new one, never half of one; a missing folder is created on the first save.
public struct JSONFileStore<Value: Codable>: DataStore {
    public let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public func load() throws -> Value? {
        guard FileManager.default.fileExists(atPath: fileURL.path) else { return nil }
        let data: Data
        do {
            data = try Data(contentsOf: fileURL)
        } catch {
            throw StoreError(message: "\(fileURL.lastPathComponent) cannot be read: \(error.localizedDescription)")
        }
        do {
            return try JSONDecoder().decode(Value.self, from: data)
        } catch {
            throw StoreError(message: "\(fileURL.lastPathComponent) cannot be read: \(Self.reason(of: error))")
        }
    }

    public func save(_ value: Value) throws {
        do {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
            let data = try encoder.encode(value)
            try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: fileURL, options: .atomic)
        } catch {
            throw StoreError(message: "\(fileURL.lastPathComponent) cannot be saved: \(error.localizedDescription)")
        }
    }

    private static func reason(of error: any Error) -> String {
        switch error {
        case DecodingError.dataCorrupted(let context): return context.debugDescription
        case DecodingError.keyNotFound(let key, _): return "\(key.stringValue) is missing"
        case DecodingError.typeMismatch(_, let context), DecodingError.valueNotFound(_, let context):
            return "\(context.codingPath.map(\.stringValue).joined(separator: ".")) has the wrong type"
        default: return String(describing: error)
        }
    }
}

/// A value in memory only, for tests and for a model without a file.
public final class InMemoryStore<Value: Codable>: DataStore {
    /// What was stored last.
    public private(set) var value: Value?

    public init(_ value: Value? = nil) {
        self.value = value
    }

    public func load() throws -> Value? {
        value
    }

    public func save(_ value: Value) throws {
        self.value = value
    }
}
