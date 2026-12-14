import Foundation

/// A request the JavaScript side asks the native side to send (see `NativeFetch` in `bridge/bridge.ts`).
public struct NativeRequest: Codable, Equatable, Sendable {
    public var url: String
    public var method: String
    public var headers: [String: String]
    public var body: String?
    /// The request's own timeout in milliseconds, if it has one.
    public var timeoutMs: Double?

    public init(url: String, method: String = "GET", headers: [String: String] = [:], body: String? = nil, timeoutMs: Double? = nil) {
        self.url = url
        self.method = method
        self.headers = headers
        self.body = body
        self.timeoutMs = timeoutMs
    }

    public static func from(_ text: String) throws -> NativeRequest {
        try JSONDecoder().decode(NativeRequest.self, from: Data(text.utf8))
    }
}

/// The answer the native side hands back: any HTTP status, the headers in lower case, the body as text.
public struct NativeResponse: Codable, Equatable, Sendable {
    public var status: Int
    public var headers: [String: String]
    public var text: String
    /// Bytes of the body as received.
    public var bytes: Int

    public init(status: Int, headers: [String: String], body: Data) {
        self.status = status
        self.headers = Dictionary(headers.map { ($0.key.lowercased(), $0.value) }, uniquingKeysWith: { first, _ in first })
        self.text = String(decoding: body, as: UTF8.self)
        self.bytes = body.count
    }

    public func jsonText() throws -> String {
        try BridgeJSON.text(of: self)
    }
}
