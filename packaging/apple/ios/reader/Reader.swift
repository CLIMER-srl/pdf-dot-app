import UIKit
import UniformTypeIdentifiers
import WebKit

@main
final class App: UIResponder, UIApplicationDelegate {}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let reader = Reader()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        self.window = window
        window.rootViewController = reader
        window.makeKeyAndVisible()
        self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        reader.enqueue(contexts.map { $0.url })
    }
}

// Expose only resources in the app bundle, never user-selected file URLs.
final class Assets: NSObject, WKURLSchemeHandler {
    static let home = URL(string: "pdfreader://local/index.html")!
    static func local(_ url: URL) -> Bool { url.scheme == "pdfreader" && url.host == "local" }
    let types = [
        "js": "text/javascript", "mjs": "text/javascript", "wasm": "application/wasm",
        "ftl": "text/plain", "css": "text/css", "html": "text/html", "svg": "image/svg+xml"
    ]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, Self.local(url),
              let root = Bundle.main.resourceURL?.appendingPathComponent("dist"),
              !url.pathComponents.contains("..") else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"),
              let bytes = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let ext = file.pathExtension
        let type = types[ext] ?? UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        task.didReceive(URLResponse(url: url, mimeType: type, expectedContentLength: bytes.count,
                                    textEncodingName: type.hasPrefix("text/") ? "utf-8" : nil))
        task.didReceive(bytes)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

// WKUserContentController retains its handlers, so use a weak forwarding object.
final class Channel: NSObject, WKScriptMessageHandlerWithReply {
    weak var reader: Reader?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let reader, message.frameInfo.isMainFrame,
              message.frameInfo.request.url == Assets.home,
              let body = message.body as? [String: String] else {
            replyHandler(nil, "Invalid source")
            return
        }
        do {
            try reader.handle(body)
            replyHandler(true, nil)
        } catch { replyHandler(nil, "File operation failed") }
    }
}

final class Reader: UIViewController, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    private var web: WKWebView!
    private var waiting: [URL] = []
    private var ready = false
    private var reading = false
    private var temporary: URL?
    private var output: FileHandle?
    private weak var exporting: UIDocumentPickerViewController?
    private enum Failure: Error { case invalid, busy }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(Assets(), forURLScheme: "pdfreader")
        let channel = Channel()
        channel.reader = self
        configuration.userContentController.addScriptMessageHandler(channel, contentWorld: .page, name: "reader")
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        ])
        let rules = #"""
        [
          {"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}
        ]
        """#
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "Offline", encodedContentRuleList: rules) {
            [weak self] list, _ in
            guard let self else { return }
            guard let list else {
                let label = UILabel()
                label.text = "Avvio offline non riuscito."
                label.sizeToFit()
                label.center = self.view.center
                self.view.addSubview(label)
                return
            }
            self.web.configuration.userContentController.add(list)
            self.web.load(URLRequest(url: Assets.home))
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, Assets.local(url),
              let frame = navigationAction.targetFrame, !frame.isMainFrame || url == Assets.home else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Annulla", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func handle(_ message: [String: String]) throws {
        switch message["type"] {
        case "ready":
            ready = true
            drain()
        case "open":
            guard presentedViewController == nil else { throw Failure.busy }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.pdf], asCopy: false)
            picker.delegate = self
            picker.allowsMultipleSelection = true
            present(picker, animated: true)
        case "start":
            guard temporary == nil else { throw Failure.busy }
            guard let name = message["name"], !name.isEmpty, ![".", ".."].contains(name),
                  !name.contains("/"), !name.contains("\0") else { throw Failure.invalid }
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            let file = directory.appendingPathComponent(name)
            do {
                try Data().write(to: file, options: .completeFileProtection)
                output = try FileHandle(forWritingTo: file)
                temporary = file
            } catch {
                try? FileManager.default.removeItem(at: directory)
                throw error
            }
        case "chunk":
            guard let output, let chunk = message["data"], let bytes = Data(base64Encoded: chunk)
                else { throw Failure.invalid }
            try output.write(contentsOf: bytes)
        case "share":
            guard let temporary, let output, presentedViewController == nil else { throw Failure.busy }
            try output.close()
            self.output = nil
            let sheet = UIActivityViewController(activityItems: [temporary], applicationActivities: nil)
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = view
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.safeAreaInsets.top,
                                            width: 1, height: 1)
            }
            sheet.completionWithItemsHandler = { [weak self] _, _, _, error in
                Task { @MainActor in
                    self?.discard()
                    if error != nil { try? await self?.send(["type": "shareFailed"]) }
                }
            }
            present(sheet, animated: true)
        case "end":
            guard let temporary, let output, presentedViewController == nil else { throw Failure.busy }
            try output.close()
            self.output = nil
            let picker = UIDocumentPickerViewController(forExporting: [temporary], asCopy: true)
            exporting = picker
            picker.delegate = self
            present(picker, animated: true)
        case "abort": discard()
        default: throw Failure.invalid
        }
    }

    private func discard() {
        try? output?.close()
        output = nil
        if let temporary { try? FileManager.default.removeItem(at: temporary.deletingLastPathComponent()) }
        temporary = nil
        exporting = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if controller === exporting {
            discard()
            Task { try? await send(["type": "saved"]) }
        } else { enqueue(urls) }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if controller === exporting {
            discard()
            Task { try? await send(["type": "cancelled"]) }
        }
    }

    func enqueue(_ urls: [URL]) {
        waiting.append(contentsOf: urls.filter { $0.isFileURL })
        drain()
    }

    // Only the overload labelled contentWorld is async. The one labelled in:in:
    // returns at once and drops errors, so chunks would pile up unacknowledged.
    private func send(_ message: [String: String]) async throws {
        _ = try await web.callAsyncJavaScript("window.readerReceive(message); return true",
                                              arguments: ["message": message], in: nil, contentWorld: .page)
    }

    private func drain() {
        guard ready, !reading else { return }
        reading = true
        Task {
            defer { reading = false }
            while !waiting.isEmpty {
                let url = waiting.removeFirst()
                do {
                    let data = try await Task.detached { try Self.read(url) }.value
                    try await send(["type": "start", "name": url.lastPathComponent])
                    let size = 48 * 1024
                    for start in stride(from: 0, to: data.count, by: size) {
                        let chunk = data[start..<min(start + size, data.count)]
                        try await send(["type": "chunk", "data": chunk.base64EncodedString()])
                    }
                    try await send(["type": "end"])
                } catch { try? await send(["type": "error"]) }
            }
        }
    }

    // Hold access to the selected file only while its bytes are read, not
    // while they are handed to the page.
    nonisolated private static func read(_ url: URL) throws -> Data {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let limit = 128 * 1024 * 1024
        var error: NSError?
        var result: Data?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { file in
            guard let values = try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
                  values.isRegularFile == true, let size = values.fileSize, (1...limit).contains(size)
                else { return }
            result = try? Data(contentsOf: file)
        }
        if let error { throw error }
        guard let result, result.count <= limit,
              result.prefix(1024).range(of: Data("%PDF-".utf8)) != nil else { throw Failure.invalid }
        return result
    }
}
