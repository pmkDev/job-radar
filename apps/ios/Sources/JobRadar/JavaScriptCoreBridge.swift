#if canImport(JavaScriptCore)
import Foundation
import JavaScriptCore
import JobRadarModel

/// The bridge into the TypeScript core: runs the bundled core (`job-radar-core.js`) in JavaScriptCore and gives it a
/// native HTTP call backed by `URLSession` (JavaScriptCore has no `fetch`). Every call into JavaScript happens on one
/// serial queue, which owns the context.
public final class JavaScriptCoreBridge: JobBridge, @unchecked Sendable {
    private let queue = DispatchQueue(label: "job-radar.javascriptcore")
    private let session: URLSession
    private var context: JSContext?

    /// By default the requests go through `privateSession()`.
    public init(session: URLSession = JavaScriptCoreBridge.privateSession()) {
        self.session = session
    }

    /// A session of the bridge's own: no cookies and no URL cache, and nothing shared with the app's other requests, so
    /// that every request reaches the source and the core's own caching decides what is loaded again.
    public static func privateSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: configuration)
    }

    public func loadJobs(_ request: LoadRequest) async throws -> LoadResult {
        try BridgeJSON.result(from: await call("loadJobs", with: try BridgeJSON.text(of: request)))
    }

    public func loadDescription(of posting: Posting) async throws -> String {
        try BridgeJSON.description(from: await call("loadDescription", with: try BridgeJSON.text(of: posting)))
    }

    /// Calls `jobRadar.<method>(argument, nativeFetch)` and returns the JSON text its promise resolves with.
    private func call(_ method: String, with argument: String) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do {
                    try self.start(method, argument) { continuation.resume(with: $0) }
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    /// Calls `jobRadar.<method>` and hands its outcome to `finish` once. Runs on `queue`.
    ///
    /// An exception is read only right after a call into JavaScript that this bridge call made, and cleared at once, so
    /// that it fails this call and not a later one: one left pending from elsewhere is cleared before the call starts,
    /// and one thrown while a native answer is handed back fails the call whose request it was.
    private func start(_ method: String, _ argument: String, finish: @escaping (Result<String, Error>) -> Void) throws {
        let context = try loadedContext()
        let outcome = Outcome(finish)
        let fetch: @convention(block) (String, JSValue) -> Void = { [weak self] text, done in
            self?.send(text, done: done, outcome: outcome)
        }
        let resolved: @convention(block) (JSValue) -> Void = { value in
            outcome.finish(.success(value.toString()))
        }
        let rejected: @convention(block) (JSValue) -> Void = { value in
            outcome.finish(.failure(Self.bridgeError(value)))
        }
        context.exception = nil
        guard let promise = context.objectForKeyedSubscript("jobRadar")?.invokeMethod(
            method,
            withArguments: [argument, JSValue(object: fetch, in: context) as Any]
        ), context.exception == nil else {
            throw Self.takeException(of: context)
        }
        promise.invokeMethod("then", withArguments: [JSValue(object: resolved, in: context) as Any, JSValue(object: rejected, in: context) as Any])
        if context.exception != nil { outcome.finish(.failure(Self.takeException(of: context))) }
    }

    /// The outcome of one bridge call: the first one counts, later ones are dropped. Used only on `queue`.
    private final class Outcome {
        private var finished = false
        private let deliver: (Result<String, Error>) -> Void

        init(_ deliver: @escaping (Result<String, Error>) -> Void) {
            self.deliver = deliver
        }

        func finish(_ result: Result<String, Error>) {
            guard !finished else { return }
            finished = true
            deliver(result)
        }
    }

    /// The context with the core loaded; the first call loads it. Runs on `queue`.
    private func loadedContext() throws -> JSContext {
        if let context { return context }
        guard let url = Bundle.module.url(forResource: "job-radar-core", withExtension: "js", subdirectory: "Resources") else {
            throw BridgeError(message: "The app has no job-radar-core.js; run npm run build before building the app")
        }
        let script = try String(contentsOf: url, encoding: .utf8)
        guard let context = JSContext() else { throw BridgeError(message: "JavaScriptCore could not start") }
        context.evaluateScript(script, withSourceURL: url)
        if context.exception != nil { throw Self.takeException(of: context) }
        self.context = context
        return context
    }

    /// Sends one request for the JavaScript side and calls `done(failure, response)` on `queue`. An exception that `done`
    /// throws fails the bridge call the request belongs to.
    private func send(_ text: String, done: JSValue, outcome: Outcome) {
        let reply = { [queue] (failure: String?, response: String?) in
            queue.async {
                guard let context = done.context else {
                    outcome.finish(.failure(BridgeError(message: "The core is gone before the answer arrived")))
                    return
                }
                context.exception = nil
                done.call(withArguments: [failure.map { $0 as Any } ?? NSNull(), response.map { $0 as Any } ?? NSNull()])
                if context.exception != nil { outcome.finish(.failure(Self.takeException(of: context))) }
            }
        }
        let request: NativeRequest
        do {
            request = try NativeRequest.from(text)
        } catch {
            reply("The request is not readable", nil)
            return
        }
        guard let url = URL(string: request.url), url.scheme == "https" || url.scheme == "http" else {
            reply("Not a web address: \(request.url)", nil)
            return
        }
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = request.method
        for (name, value) in request.headers { urlRequest.setValue(value, forHTTPHeaderField: name) }
        urlRequest.httpBody = request.body.map { Data($0.utf8) }
        if let timeoutMs = request.timeoutMs { urlRequest.timeoutInterval = timeoutMs / 1000 }
        session.dataTask(with: urlRequest) { data, response, error in
            if let error {
                reply(error.localizedDescription, nil)
                return
            }
            guard let http = response as? HTTPURLResponse else {
                reply("No HTTP answer", nil)
                return
            }
            let headers = Dictionary(http.allHeaderFields.map { (String(describing: $0.key), String(describing: $0.value)) }, uniquingKeysWith: { first, _ in first })
            let answer = NativeResponse(status: http.statusCode, headers: headers, body: data ?? Data())
            do {
                reply(nil, try answer.jsonText())
            } catch {
                reply("The answer could not be passed on", nil)
            }
        }.resume()
    }

    /// The pending exception of `context` as an error; clears it.
    private static func takeException(of context: JSContext) -> BridgeError {
        let error = bridgeError(context.exception)
        context.exception = nil
        return error
    }

    private static func bridgeError(_ value: JSValue?) -> BridgeError {
        guard let value, !value.isUndefined, !value.isNull else { return BridgeError(message: "The core failed without a message") }
        let code = value.objectForKeyedSubscript("code").flatMap { $0.isString ? $0.toString() : nil }
        let message = value.objectForKeyedSubscript("message").flatMap { $0.isString ? $0.toString() : nil } ?? value.toString() ?? "The core failed"
        return BridgeError(code: code, message: message)
    }
}
#endif
