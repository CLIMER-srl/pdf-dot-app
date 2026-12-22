import PDFKit
import WebKit
import XCTest
@testable import PDFReader

/// Opening, exporting and sharing through the real reader page and the real
/// UIKit panels. What a unit test cannot do is tap inside Files, which runs in
/// another process. Only these actions are simulated, always on the panel the
/// reader itself presented:
/// - choosing documents: the picker's delegate receives generated file URLs
/// - saving: the exported file is copied to a test folder, as Files would do,
///   then the delegate receives the destination
/// - cancelling: the delegate receives documentPickerWasCancelled
/// - closing the share sheet: its completion handler is called
/// Each panel is then dismissed, because the system does that after a real tap.
@MainActor
final class ReaderTests: XCTestCase {
    private enum Failure: Error { case timeout(String) }

    private var reader: Reader!
    private var web: WKWebView!
    private var folder: URL!
    private var names: [String] = []
    private var earlierExports: Set<URL> = []

    // MARK: Tests

    func testSelectingSeveralPDFs() async throws {
        let first = try makePDF("Perché è così", pages: 1, color: .red)
        let second = try makePDF("Città più lontana", pages: 3, color: .blue)

        try await page("document.getElementById('open').click(); return true")
        let picker = try await presented(UIDocumentPickerViewController.self)
        XCTAssertTrue(picker.allowsMultipleSelection)
        XCTAssertTrue(picker.delegate === reader)
        picker.delegate?.documentPicker?(picker, didPickDocumentsAt: [first.url, second.url])
        try await dismissPanel()

        // The last document opens in front. Select each tab, in either order.
        try await waitForFirstPage(of: second)
        try await select(first)
        try await waitForFirstPage(of: first)
        try await select(second)
        try await waitForFirstPage(of: second)
        let tabs = try await tabNames().filter { names.contains($0) }
        XCTAssertEqual(tabs, [first.name, second.name])
        XCTAssertEqual(try Data(contentsOf: first.url), first.data)
        XCTAssertEqual(try Data(contentsOf: second.url), second.data)
    }

    func testCancellingSelection() async throws {
        let tabs = try await tabNames()
        try await page(Self.watchMessages)
        // Twice: a cancelled picker must not prevent the next one.
        for _ in 1...2 {
            try await page("document.getElementById('open').click(); return true")
            let picker = try await presented(UIDocumentPickerViewController.self)
            picker.delegate?.documentPickerWasCancelled?(picker)
            try await dismissPanel()
        }
        let after = try await tabNames()
        XCTAssertEqual(after, tabs)
        let shown = try await messages()
        XCTAssertEqual(shown, [])
    }

    func testExportingEditedCopy() async throws {
        let document = try makePDF("Relazione è", pages: 3, color: .blue)
        try await open(document)
        try await page(Self.watchMessages)

        // Keep only page 2, using the page organizer.
        try await page("document.getElementById('manage').click(); return true")
        try await waitUntil("page organizer") {
            await holds("return document.getElementById('organizer').open")
        }
        try await page(Self.exportSecondPage)
        let (picker, file) = try await exportPanel()
        let base = document.name.replacingOccurrences(of: ".pdf", with: "")
        XCTAssertTrue([base + "-pagine.pdf", base + "-pages.pdf"].contains(file.lastPathComponent),
                      file.lastPathComponent)
        let exported = try Data(contentsOf: file)
        XCTAssertNotEqual(exported, document.data)

        let destination = folder.appendingPathComponent("Copia modificata.pdf")
        try await save(file, to: destination, using: picker)
        XCTAssertEqual(try Data(contentsOf: destination), exported)
        let copy = try XCTUnwrap(PDFDocument(url: destination))
        XCTAssertEqual(copy.pageCount, 1)
        let text = copy.page(at: 0)?.string ?? ""
        XCTAssertTrue(text.contains("Pagina 2"), text)
        XCTAssertEqual(try Data(contentsOf: document.url), document.data)
        XCTAssertEqual(PDFDocument(url: document.url)?.pageCount, 3)
    }

    func testCancellingExportThenExportingAgain() async throws {
        let document = try makePDF("Verità", pages: 2, color: .red)
        try await open(document)

        let first = folder.appendingPathComponent("Prima copia.pdf")
        try await page(Self.watchMessages)
        try await page("document.getElementById('saveCopy').click(); return true")
        var (picker, file) = try await exportPanel()
        try await save(file, to: first, using: picker)

        try await page(Self.watchMessages)
        try await page("document.getElementById('saveCopy').click(); return true")
        (picker, file) = try await exportPanel()
        picker.delegate?.documentPickerWasCancelled?(picker)
        try await dismissPanel()
        try await waitUntil("cancellation message") {
            guard let shown = try? await messages() else { return false }
            return shown.contains { Self.cancelled.contains($0) }
        }
        let shown = try await messages()
        XCTAssertFalse(shown.contains { Self.saved.contains($0) }, "\(shown)")
        XCTAssertEqual(try newExports(), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))

        let third = folder.appendingPathComponent("Terza copia.pdf")
        try await page(Self.watchMessages)
        try await page("document.getElementById('saveCopy').click(); return true")
        (picker, file) = try await exportPanel()
        try await save(file, to: third, using: picker)

        // An unedited copy has the original bytes, across several chunks.
        XCTAssertGreaterThan(document.data.count, 2 * 48 * 1024)
        XCTAssertEqual(try Data(contentsOf: first), document.data)
        XCTAssertEqual(try Data(contentsOf: third), document.data)
        XCTAssertEqual(try Data(contentsOf: document.url), document.data)
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        XCTAssertEqual(Set(files), [document.name, "Prima copia.pdf", "Terza copia.pdf"])
    }

    func testOpeningAndSharingPDF() async throws {
        let document = try makePDF("Prova è", pages: 1, color: .red)
        try await open(document)
        try await page("document.getElementById('shareDocument').click(); return true")
        let sheet = try await presented(UIActivityViewController.self)
        let file = try XCTUnwrap(newExports().first)
        XCTAssertEqual(file.lastPathComponent, document.name)
        XCTAssertEqual(try Data(contentsOf: file), document.data)
        XCTAssertEqual(try Data(contentsOf: document.url), document.data)
        sheet.completionWithItemsHandler?(nil, false, nil, nil)
        try await waitUntil("temporary file removal") { (try? newExports()) == [] }
        try await dismissPanel()
    }

    // MARK: Setup

    override func setUp() async throws {
        try await waitUntil("reader window") { currentReader() != nil }
        reader = try XCTUnwrap(currentReader())
        web = try XCTUnwrap(reader.view.subviews.compactMap { $0 as? WKWebView }.first)
        // Not a UUID name, so it is never mistaken for an exported file.
        folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("ReaderTests-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        earlierExports = Set(try exports())
        try await waitUntil("reader page") {
            await holds("""
            return typeof window.readerReceive === 'function'
                && typeof document.getElementById('saveCopy')?.onclick === 'function'
            """)
        }
    }

    // Also runs after a failure, so a panel left open cannot affect other tests.
    override func tearDown() async throws {
        if let reader {
            if let picker = reader.presentedViewController as? UIDocumentPickerViewController {
                picker.delegate?.documentPickerWasCancelled?(picker)
            }
            if let sheet = reader.presentedViewController as? UIActivityViewController {
                sheet.completionWithItemsHandler?(nil, false, nil, nil)
            }
            try? await dismissPanel()
        }
        if web != nil {
            _ = try? await page("""
            window.readerTestObserver?.disconnect();
            document.getElementById('organizer').close();
            return true
            """)
            for name in names {
                try? await waitUntil("closed tab") { await holds(Self.closeTab, ["name": name]) }
            }
        }
        if let folder { try? FileManager.default.removeItem(at: folder) }
        names = []
        reader = nil
        web = nil
        folder = nil
    }

    // MARK: Documents

    private struct Document {
        let name: String
        let url: URL
        let data: Data
        let pages: Int
        let color: UIColor
    }

    private func makePDF(_ title: String, pages: Int, color: UIColor) throws -> Document {
        // A unique name keeps tests apart in the session the reader restores.
        let name = "\(title) \(UUID().uuidString.prefix(8)).pdf"
        let format = UIGraphicsPDFRendererFormat()
        // Long metadata, so the file spans several 48 KiB chunks both ways.
        format.documentInfo = [kCGPDFContextSubject as String: String(repeating: "Prova offline. ", count: 8000)]
        let bounds = CGRect(x: 0, y: 0, width: 300, height: 400)
        let data = UIGraphicsPDFRenderer(bounds: bounds, format: format).pdfData { context in
            for number in 1...pages {
                context.beginPage()
                ("Pagina \(number)" as NSString).draw(at: CGPoint(x: 40, y: 40),
                                                      withAttributes: [.font: UIFont.systemFont(ofSize: 24)])
                color.setFill()
                context.fill(CGRect(x: 0, y: 200, width: 300, height: 200))
            }
        }
        let url = folder.appendingPathComponent(name)
        try data.write(to: url)
        names.append(name)
        return Document(name: name, url: url, data: data, pages: pages, color: color)
    }

    private func open(_ document: Document) async throws {
        reader.enqueue([document.url])
        try await waitForFirstPage(of: document)
    }

    private func select(_ document: Document) async throws {
        let found = await holds(Self.selectTab, ["name": document.name])
        XCTAssertTrue(found, document.name)
    }

    private func waitForFirstPage(of document: Document) async throws {
        let arguments: [String: Any] = ["name": document.name, "count": document.pages,
                                        "color": document.color == .red ? "red" : "blue"]
        try await waitUntil("first page of \(document.name)") {
            await holds(Self.firstPageDrawn, arguments)
        }
    }

    private func tabNames() async throws -> [String] {
        let value = try await page("""
        return [...document.querySelectorAll('[role="tab"]')].map(tab => tab.textContent)
        """)
        return try XCTUnwrap(value as? [String])
    }

    private func messages() async throws -> [String] {
        let value = try await page("return window.readerTestMessages")
        return try XCTUnwrap(value as? [String])
    }

    // MARK: Panels and exported files

    private func currentReader() -> Reader? {
        UIApplication.shared.connectedScenes
            .compactMap { ($0.delegate as? Scene)?.window?.rootViewController as? Reader }.first
    }

    private func presented<Panel: UIViewController>(_ type: Panel.Type) async throws -> Panel {
        try await waitUntil("\(type)") {
            guard let panel = reader.presentedViewController as? Panel else { return false }
            return !panel.isBeingPresented
        }
        return try XCTUnwrap(reader.presentedViewController as? Panel)
    }

    private func dismissPanel() async throws {
        if reader.presentedViewController != nil { reader.dismiss(animated: false, completion: nil) }
        try await waitUntil("closed panel") { reader.presentedViewController == nil }
    }

    // The reader keeps each export in its own UUID folder until the panel ends.
    private func exports() throws -> [URL] {
        let files = FileManager.default
        return try files.contentsOfDirectory(at: files.temporaryDirectory, includingPropertiesForKeys: nil)
            .filter { UUID(uuidString: $0.lastPathComponent) != nil }
            .flatMap { try files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) }
            .filter { $0.pathExtension == "pdf" }
    }

    private func newExports() throws -> [URL] {
        try exports().filter { !earlierExports.contains($0) }
    }

    private func exportPanel() async throws -> (UIDocumentPickerViewController, URL) {
        let picker = try await presented(UIDocumentPickerViewController.self)
        XCTAssertTrue(picker.delegate === reader)
        let files = try newExports()
        XCTAssertEqual(files.count, 1)
        return (picker, try XCTUnwrap(files.first))
    }

    private func save(_ file: URL, to destination: URL,
                      using picker: UIDocumentPickerViewController) async throws {
        try FileManager.default.copyItem(at: file, to: destination)
        picker.delegate?.documentPicker?(picker, didPickDocumentsAt: [destination])
        try await dismissPanel()
        try await waitUntil("saved message") {
            guard let shown = try? await messages() else { return false }
            return shown.contains { Self.saved.contains($0) }
        }
        XCTAssertEqual(try newExports(), [])
    }

    // MARK: Page

    @discardableResult
    private func page(_ script: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        try await web.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
    }

    private func holds(_ script: String, _ arguments: [String: Any] = [:]) async -> Bool {
        (try? await page(script, arguments)) as? Bool == true
    }

    // Checks again until the condition holds, and names it when time runs out.
    private func waitUntil(_ what: String, _ condition: () async -> Bool) async throws {
        let deadline = Date().addingTimeInterval(30)
        while !(await condition()) {
            guard Date() < deadline else { throw Failure.timeout(what) }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    private static let saved = ["Copia salvata.", "Copy saved."]
    private static let cancelled = ["Salvataggio annullato.", "Save cancelled."]

    private static let watchMessages = """
    const output = document.getElementById('message');
    window.readerTestMessages = [];
    window.readerTestObserver?.disconnect();
    window.readerTestObserver = new MutationObserver(() =>
      window.readerTestMessages.push(output.textContent));
    window.readerTestObserver.observe(output, {childList: true, characterData: true, subtree: true});
    return true
    """

    private static let selectTab = """
    const tab = [...document.querySelectorAll('[role="tab"]')]
      .find(tab => tab.textContent.normalize('NFC') === name.normalize('NFC'));
    tab?.click();
    return !!tab
    """

    // True once the tab is gone. Clicking again while it closes has no effect.
    private static let closeTab = """
    const tab = [...document.querySelectorAll('[role="tab"]')]
      .find(tab => tab.textContent.normalize('NFC') === name.normalize('NFC'));
    tab?.nextElementSibling.click();
    return !tab
    """

    // The lower half of every page has one color. Reading it from the canvas
    // proves the page was drawn, and which document it belongs to.
    private static let firstPageDrawn = """
    const frame = [...document.querySelectorAll('#frames iframe')]
      .find(frame => frame.title.normalize('NFC') === name.normalize('NFC'));
    const canvas = frame?.contentDocument?.querySelector('.page[data-page-number="1"][data-loaded="true"] canvas');
    if (!canvas?.width || frame.hidden || frame.contentWindow.PDFViewerApplication.pagesCount !== count) return false;
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const context = probe.getContext('2d');
    context.drawImage(canvas, canvas.width / 2, canvas.height * 3 / 4, 1, 1, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return color === 'red' ? red > 180 && blue < 90 : blue > 180 && red < 90
    """

    private static let exportSecondPage = """
    const range = document.getElementById('range');
    range.value = '2';
    range.dispatchEvent(new Event('input', {bubbles: true}));
    document.getElementById('export').requestSubmit();
    return true
    """
}
