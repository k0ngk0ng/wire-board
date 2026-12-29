import AppKit

typealias Record = [String: Any]
let base = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources")
let ink = NSColor(white: 0.93, alpha: 1)
let dim = NSColor(white: 0.65, alpha: 1)
let blue = NSColor(srgbRed: 0, green: 160 / 255, blue: 208 / 255, alpha: 1)
func gray(_ n: CGFloat) -> NSColor { NSColor(white: n / 255, alpha: 1) }
func json(_ data: Any) -> String {
  guard let raw = try? JSONSerialization.data(withJSONObject: data) else { return "{}" }
  return String(decoding: raw, as: UTF8.self)
}
#if STUDIO_TEST
  extension Studio {
    func testDestinations() -> Bool {
      do {
        guard let example = example else { return false }
        let test = example.appendingPathComponent("测试 文件 '$(echo x)'")
        try FileManager.default.createDirectory(at: test, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: test) }
        let tool = URL(fileURLWithPath: "/bin/pwd")
        let url = try launchFile(tool, test.path)
        defer { try? FileManager.default.removeItem(at: url) }
        let child = Process()
        let pipe = Pipe()
        child.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        child.arguments = ["sh", url.path]
        child.standardOutput = pipe
        try child.run()
        child.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        return !canRun(URL(fileURLWithPath: dir + "/codex")) && child.terminationStatus == 0
          && String(decoding: data, as: UTF8.self).trimmingCharacters(in: .newlines) == test.path
          && !FileManager.default.fileExists(atPath: url.path)
      } catch { return false }
    }
  }
#endif
final class Engine {
  let process = Process(), input = Pipe(), output = Pipe()
  private let queue = DispatchQueue(label: "studio.worker")
  private var pending = Data()
  func launch() throws {
    process.executableURL = base.appendingPathComponent("studio-core")
    process.standardInput = input
    process.standardOutput = output
    try process.run()
  }
  func close() {
    try? input.fileHandleForWriting.close()
    if process.isRunning { process.terminate() }
  }
  func call(
    _ payload: Record, progress: ((Record) -> Void)? = nil, _ done: @escaping (Record) -> Void
  ) {
    queue.async {
      var answer: Record = ["error": "工作室服务异常，请重新启动"]
      do {
        if self.process.isRunning {
          try self.input.fileHandleForWriting.write(contentsOf: Data((json(payload) + "\n").utf8))
          while true {
            while !self.pending.contains(10) {
              let part = self.output.fileHandleForReading.availableData
              if part.isEmpty || self.pending.count + part.count > 96 << 20 {
                throw CocoaError(.fileReadCorruptFile)
              }
              self.pending.append(part)
            }
            guard let end = self.pending.firstIndex(of: 10) else {
              throw CocoaError(.fileReadCorruptFile)
            }
            let line = self.pending[..<end]
            self.pending.removeSubrange(...end)
            guard let obj = try JSONSerialization.jsonObject(with: line) as? Record else {
              throw CocoaError(.fileReadCorruptFile)
            }
            if let step = obj["progress"] as? Record {
              DispatchQueue.main.async { progress?(step) }
              continue
            }
            answer = obj
            break
          }
        }
      } catch { answer = ["error": error.localizedDescription] }
      let result = answer
      DispatchQueue.main.async { done(result) }
    }
  }
}
final class Control: NSButton {
  var clicked: (() -> Void)?
  @objc func tap() { clicked?() }
}
class Surface: NSView {
  var resize: (() -> Void)?
  override var isFlipped: Bool { true }
  override func layout() {
    super.layout()
    resize?()
  }
  func fill(_ color: NSColor, _ round: CGFloat = 0) {
    wantsLayer = true
    layer?.backgroundColor = color.cgColor
    layer?.cornerRadius = round
  }
  @discardableResult func add<T: NSView>(
    _ view: T, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat
  ) -> T {
    addSubview(view)
    view.frame = NSRect(x: x, y: y, width: max(1, w), height: max(1, h))
    return view
  }
  @discardableResult func label(
    _ name: String, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ size: CGFloat = 13,
    _ color: NSColor = ink, _ bold: Bool = false
  ) -> NSTextField {
    let item = NSTextField(labelWithString: name)
    item.lineBreakMode = .byTruncatingMiddle
    item.font = .systemFont(ofSize: size, weight: bold ? .semibold : .regular)
    item.textColor = color
    return add(item, x, y, w, size * 1.6)
  }
  @discardableResult func button(
    _ name: String, _ icon: String, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat,
    _ primary: Bool = false, _ action: @escaping () -> Void
  ) -> Control {
    let b = Control()
    b.isBordered = false
    b.title = name
    b.bezelStyle = .rounded
    b.font = .systemFont(ofSize: 13, weight: .medium)
    b.wantsLayer = true
    b.layer?.cornerRadius = 7
    b.layer?.backgroundColor = (primary ? blue : gray(42)).cgColor
    b.contentTintColor = primary ? gray(12) : ink
    b.attributedTitle = NSAttributedString(
      string: name, attributes: [.foregroundColor: primary ? gray(12) : ink, .font: b.font!])
    if !icon.isEmpty {
      b.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil)
      b.imagePosition = name.isEmpty ? .imageOnly : .imageLeading
      b.imageScaling = .scaleProportionallyDown
      if name.isEmpty {
        b.image = b.image?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
      }
      b.imageHugsTitle = true
    }
    b.target = b
    b.action = #selector(Control.tap)
    b.clicked = action
    return add(b, x, y, w, 34)
  }
  @discardableResult func text(
    _ v: NSTextView, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ edit: Bool = true,
    _ mono: Bool = false
  ) -> NSScrollView {
    let s = NSScrollView()
    s.drawsBackground = false
    s.documentView = v
    s.hasVerticalScroller = true
    s.autohidesScrollers = true
    s.wantsLayer = true
    s.layer?.cornerRadius = 6
    v.isEditable = edit
    v.isRichText = false
    v.allowsUndo = true
    v.usesFindBar = true
    v.isAutomaticQuoteSubstitutionEnabled = false
    v.isAutomaticDashSubstitutionEnabled = false
    v.isAutomaticTextReplacementEnabled = false
    v.isAutomaticSpellingCorrectionEnabled = false
    v.isContinuousSpellCheckingEnabled = false
    v.font = mono ? .monospacedSystemFont(ofSize: 13, weight: .regular) : .systemFont(ofSize: 13)
    v.insertionPointColor = blue
    v.backgroundColor = gray(mono ? 21 : 35)
    v.textColor = ink
    v.textContainerInset = NSSize(width: 11, height: 11)
    v.minSize = NSSize(width: 0, height: 1)
    v.maxSize = NSSize(
      width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    v.isVerticallyResizable = true
    v.isHorizontallyResizable = false
    v.autoresizingMask = [.width]
    v.textContainer?.widthTracksTextView = true
    v.textContainer?.containerSize = NSSize(width: w, height: CGFloat.greatestFiniteMagnitude)
    add(s, x, y, w, h)
    v.frame = NSRect(x: 0, y: 0, width: w, height: h)
    return s
  }
}
final class Files: NSObject, NSTableViewDelegate, NSTableViewDataSource {
  weak var app: Studio?
  var source = ""
  var entries: [String] = []
  var changed = Set<String>()
  var headers: [String: (String, Int, Bool)] = [:]
  func attach(_ app: Studio) {
    self.app = app
    let table = app.table
    if table.tableColumns.isEmpty {
      let c = NSTableColumn(identifier: .init("files"))
      c.width = 220
      table.addTableColumn(c)
    }
    table.delegate = self
    table.dataSource = self
    table.rowHeight = 26
    table.headerView = nil
    table.style = .plain
    table.intercellSpacing = NSSize(width: 0, height: 1)
    table.backgroundColor = gray(19)
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    app.list = app.side.add(NSScrollView(), 6, 118, 229, 425)
    app.list.hasVerticalScroller = true
    app.list.autohidesScrollers = true
    app.list.drawsBackground = false
    app.list.documentView = table
  }
  func numberOfRows(in tableView: NSTableView) -> Int { entries.count }
  func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool {
    guard let app = app, let bench = app.workspace, entries.indices.contains(row) else {
      return false
    }
    let name = entries[row]
    if name.hasPrefix("#") {
      let key = String(name.dropFirst())
      if bench.collapsed.contains(key) {
        bench.collapsed.remove(key)
      } else {
        bench.collapsed.insert(key)
      }
      DispatchQueue.main.async { [weak app] in app?.filter() }
      return false
    }
    return true
  }
  func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
    let name = entries[row]
    let line = Surface()
    let w = column?.width ?? 216
    line.frame = NSRect(x: 0, y: 0, width: w, height: 26)
    if let header = headers[name] {
      let chevron = line.add(NSImageView(), 10, 7, 12, 12)
      chevron.image = NSImage(
        systemSymbolName: header.2 ? "chevron.right" : "chevron.down",
        accessibilityDescription: header.2 ? "展开" : "收起")
      chevron.contentTintColor = dim
      line.label(header.0, 30, 4, w - 90, 12.5, ink, true)
      line.label(String(header.1), w - 50, 6, 40, 11, dim).alignment = .right
    } else {
      var short = name.replacingOccurrences(
        of: "^games/[^/]+/", with: "", options: .regularExpression)
      short = short.replacingOccurrences(
        of: "^(server|web|tests|assets)/", with: "", options: .regularExpression)
      let ext = (name as NSString).pathExtension
      let types = [
        "go": "Go", "tsx": "TS", "ts": "TS", "css": "#", "json": "{}", "png": "▧", "webp": "▧",
        "md": "M",
      ]
      let icon = line.label(
        types[ext] ?? "·", 19, 6, 27, 11,
        ext == "go" ? blue : ext.hasPrefix("ts") ? NSColor.systemMint : dim, true)
      icon.alignment = .center
      let text = line.label(short, 50, 4, w - 72, 12.5, ink)
      text.toolTip = name
      if changed.contains(name) { line.label("●", w - 18, 6, 14, 10, blue) }
    }
    return line
  }
  func tableViewSelectionDidChange(_ note: Notification) {
    guard let app = app, !app.updating, entries.indices.contains(app.table.selectedRow) else {
      return
    }
    let name = entries[app.table.selectedRow]
    guard !name.hasPrefix("#"), name != app.file else { return }
    if app.busy || !app.discard() {
      app.selectFile()
      return
    }
    app.read(name)
  }
}
