import AppKit
import UniformTypeIdentifiers

@main final class Studio: NSObject, NSApplicationDelegate, NSWindowDelegate, NSTextViewDelegate {
  let engine = Engine()
  var reviewEngine: Engine?
  var submission: Review?
  var taskTitle = ""
  #if STUDIO_TEST
    var testRecent: [String] = []
  #endif
  var main: NSWindow!
  let root = Surface(), side = Surface(), body = Surface(), inspector = Surface(),
    header = Surface()
  let files = Files(), table = NSTableView(), editor = NSTextView(), goal = NSTextView(),
    output = NSTextView()
  let search = NSSearchField(), mode = NSPopUpButton()
  var contents: NSScrollView!, console: NSScrollView!, list: NSScrollView!
  let grid = Surface(), gallery = NSScrollView()
  var location = NSTextField(), heading = NSTextField(), indicator = NSTextField()
  var templates: [Record] = [], all: [String] = []
  var dir = "", file = "", stamp = "", saved = "", title = "", source = ""
  var updating = false, busy = false, dirty = false
  var preview: Preview?
  var welcome: Welcome?
  var guideButton: Control?
  #if STUDIO_TEST
    var testExternalLaunch = false
  #endif
  var center: Surface?
  var centerChanged: (() -> Bool)?
  #if STUDIO_TEST
    var testSettings: (() -> Void)?
  #endif
  var example: URL?
  var checkState: Record = [:]
  static func main() {
    let studio = Studio()
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    app.appearance = NSAppearance(named: .darkAqua)
    app.delegate = studio
    withExtendedLifetime(studio) { app.run() }
  }
  func applicationDidFinishLaunching(_ notification: Notification) {
    main = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1220, height: 784),
      styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false
    )
    main.minSize = NSSize(width: 970, height: 650)
    updateTitle()
    main.delegate = self
    main.contentView = root
    root.fill(gray(19))
    main.center()
    menus()
    main.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    do { try engine.launch() } catch {
      alert(error.localizedDescription)
      return
    }
    root.resize = { [weak self] in self?.place() }
    run("list") { result in
      self.templates = result["templates"] as? [Record] ?? []
      self.home()
      self.tryExample()
      self.beginWelcome()
    }
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func windowShouldClose(_ sender: NSWindow) -> Bool { !busy && allowQuit() && discard() }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    (busy || !allowQuit() || !discard()) ? .terminateCancel : .terminateNow
  }
  func applicationWillTerminate(_ notification: Notification) {
    reviewEngine?.close()
    engine.close()
  }
  func applicationDidBecomeActive(_ note: Notification) {
    if center == nil && !dir.isEmpty && !busy && !dirty && preview == nil && example == nil {
      refresh()
    }
  }
  func menus() {
    let bar = NSMenu()
    func menu(_ title: String, _ items: [(String, String, Selector)]) {
      let child = NSMenu(title: title)
      bar.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = child
      for (text, key, selector) in items {
        let item = child.addItem(withTitle: text, action: selector, keyEquivalent: key)
        if title != "编辑" || text == "查找" { item.target = self }
      }
    }
    menu(
      "工作室",
      [
        ("入门向导", "", #selector(showWelcome)), ("关于乐境工作室", "", #selector(about)),
        ("退出工作室", "q", #selector(quit)),
      ])
    menu(
      "工程",
      [
        ("新建空白工程…", "n", #selector(blank)), ("我的游戏", "", #selector(home)),
        ("项目中心", "j", #selector(openCenter)), ("打开方式…", "O", #selector(openWith)),
        ("打开工程…", "o", #selector(open)),
        ("导入工程包…", "i", #selector(importZip)), ("新建源码文件…", "N", #selector(newSource)),
        ("添加图片…", "", #selector(image)), ("保存文件", "s", #selector(save)),
        ("重新载入", "r", #selector(refresh)), ("在访达中显示", "", #selector(folder)),
        ("导出工程包…", "e", #selector(exportZip)),
      ])
    menu(
      "编辑",
      [
        ("撤销", "z", Selector(("undo:"))), ("重做", "Z", Selector(("redo:"))),
        ("剪切", "x", #selector(NSText.cut(_:))), ("复制", "c", #selector(NSText.copy(_:))),
        ("粘贴", "v", #selector(NSText.paste(_:))), ("全选", "a", #selector(NSText.selectAll(_:))),
        ("查找", "f", #selector(find)),
      ])
    menu(
      "开发",
      [
        ("复制 AI 任务", "k", #selector(task)), ("本机检查", "b", #selector(check)),
        ("试运行", "p", #selector(play)), ("提交审核…", "", #selector(openReview)),
        ("查看提交进度", "", #selector(showTransfer)),
      ])
    NSApp.mainMenu = bar
  }
  @objc func about() { NSApp.orderFrontStandardAboutPanel(nil) }
  @objc func quit() { NSApp.terminate(nil) }
  @objc func find() {
    let item = NSMenuItem()
    item.tag = NSTextFinder.Action.showFindInterface.rawValue
    editor.performTextFinderAction(item)
  }
  func alert(_ message: String) {
    let a = NSAlert()
    a.messageText = "乐境工作室"
    a.informativeText = message
    a.runModal()
  }
  func discard() -> Bool {
    if !dirty && centerChanged?() != true { return true }
    let a = NSAlert()
    a.messageText = "当前文件尚未保存"
    a.informativeText = "继续将丢弃本次编辑。"
    a.addButton(withTitle: "返回编辑")
    a.addButton(withTitle: "丢弃改动")
    return a.runModal() == .alertSecondButtonReturn
  }
  func say(_ s: String) {
    output.string = s
    output.scrollRangeToVisible(NSRange(location: 0, length: 0))
  }
  func run(_ op: String, _ fields: Record = [:], _ done: @escaping (Record) -> Void) {
    if busy { return }
    busy = true
    var payload = fields
    payload["op"] = op
    if payload["dir"] == nil { payload["dir"] = dir }
    engine.call(payload) { r in
      self.busy = false
      if let error = r["error"] as? String {
        if self.example != nil {
          self.failTest(error)
          return
        }
        if self.center != nil || self.dir.isEmpty
          || ["save", "open", "import", "create", "restore"].contains(op)
        {
          self.alert(error)
        } else {
          self.say(error)
        }
        return
      }
      done(r)
    }
  }
  func reset() {
    center = nil
    centerChanged = nil
    for parent in [header, side, body, inspector, root] {
      for v in parent.subviews { v.removeFromSuperview() }
    }
    for parent in [header, side, body, inspector] { root.addSubview(parent) }
    side.fill(gray(12))
    body.fill(gray(21))
    inspector.fill(gray(27))
    header.fill(gray(14))
  }
  @objc func home() {
    if busy || welcome != nil || !discard() { return }
    preview?.window.close()
    preview = nil
    dirty = false
    main.isDocumentEdited = false
    dir = ""
    file = ""
    title = ""
    updateTitle()
    editor.string = ""
    goal.string = ""
    output.string = ""
    reset()
    side.label("乐境工作室", 22, 22, 185, 22, ink, true)
    side.label("JOYVERSE   /   STUDIO", 23, 58, 195, 11, blue, true)
    side.button("  打开工程", "folder", 17, 108, 186, true) { [weak self] in self?.open() }
    side.button("  导入 ZIP", "square.and.arrow.down", 17, 152, 186) { [weak self] in
      self?.importZip()
    }
    guideButton = side.button("  入门向导", "sparkles", 17, 196, 186) { [weak self] in
      self?.showWelcome()
    }
    side.label("我的游戏", 22, 259, 160, 13, dim, true)
    for (i, p) in recent().prefix(7).enumerated() {
      let b = side.button(
        projectName(p), "", 17, 291 + CGFloat(i * 42), 149
      ) { [weak self] in self?.enter("open", ["dir": p]) }
      projectActions(p, 291 + CGFloat(i * 42))
      b.toolTip = p
      b.cell?.lineBreakMode = .byTruncatingMiddle
    }
    header.label("新建游戏", 26, 20, 148, 22, ink, true)
    header.button("  空白工程", "doc.badge.plus", 172, 16, 138, true) { [weak self] in self?.blank() }
    header.button("  回合制工程", "arrow.triangle.2.circlepath", 322, 16, 155) { [weak self] in
      self?.create("turnbased")
    }
    header.button("  即时游戏 · 仅编辑", "timer", 489, 16, 192) { [weak self] in self?.create("realtime") }
    header.label("空白工程保留 AI 协作说明、平台接口和测试骨架。", 26, 62, 680, 13, dim)
    header.label("从现有游戏创建", 26, 98, 340, 16, ink, true)
    gallery.documentView = grid
    gallery.drawsBackground = false
    gallery.hasVerticalScroller = true
    gallery.autohidesScrollers = true
    body.addSubview(gallery)
    place()
  }
  var games: [Record] {
    templates.filter {
      !["blank", "turnbased", "realtime"].contains($0["source"] as? String ?? "")
    }
  }
  @objc func blank() { create("blank") }
  func tiles(_ width: CGFloat) {
    for v in grid.subviews { v.removeFromSuperview() }
    let columns = width > 1060 ? 4 : 3
    let w = floor((width - 52 - CGFloat(columns - 1) * 16) / CGFloat(columns))
    let photo = floor(w * 0.50)
    let h = photo + 67
    grid.frame = NSRect(
      x: 0, y: 0, width: width - 1,
      height: CGFloat((games.count + columns - 1) / columns) * (h + 16) + 22)
    for (i, t) in games.enumerated() {
      guard let id = t["source"] as? String, let name = t["title"] as? String else { continue }
      let card = grid.add(
        Surface(), 26 + CGFloat(i % columns) * (w + 16), 6 + CGFloat(i / columns) * (h + 16), w, h)
      card.fill(gray(31), 10)
      let art = card.add(NSImageView(), 0, 0, w, photo)
      art.image = NSImage(contentsOf: base.appendingPathComponent("templates/" + id + ".png"))
      art.imageScaling = .scaleAxesIndependently
      card.label(name, 15, photo + 10, w - 75, 16, ink, true)
      card.label(t["limited"] as? Bool == true ? "仅供编辑" : "可试运行", 15, photo + 37, w - 68, 12, dim)
      let action: () -> Void = { [weak self] in self?.create(id) }
      card.button("", "plus", w - 48, photo + 15, 34, false, action).toolTip = "从" + name + "创建"
      let cover = card.add(Control(), 0, 0, w, photo)
      cover.isBordered = false
      cover.title = ""
      cover.target = cover
      cover.action = #selector(Control.tap)
      cover.clicked = action
      cover.setAccessibilityLabel("从" + name + "创建")
    }
  }
  func place() {
    let w = root.bounds.width
    let h = root.bounds.height
    welcome?.frame = root.bounds
    center?.frame = root.bounds
    if dir.isEmpty {
      inspector.isHidden = true
      side.frame = NSRect(x: 0, y: 0, width: 220, height: h)
      header.frame = NSRect(x: 220, y: 0, width: w - 220, height: 135)
      body.frame = NSRect(x: 220, y: 135, width: w - 220, height: h - 135)
      gallery.frame = body.bounds
      let width = gallery.contentSize.width
      if width > 400
        && (grid.subviews.isEmpty || abs(grid.frame.width - width) > 2
          || grid.subviews.count != games.count)
      {
        tiles(width)
      }
      return
    }
    guard contents != nil else { return }
    let left: CGFloat = 230
    let right: CGFloat = 270
    let middle = w - left - right
    header.frame = NSRect(x: 0, y: 0, width: w, height: 58)
    side.frame = NSRect(x: 0, y: 58, width: left, height: h - 58)
    body.frame = NSRect(x: left, y: 58, width: middle, height: h - 58)
    inspector.isHidden = false
    inspector.frame = NSRect(x: w - right, y: 58, width: right, height: h - 58)
    list.frame = NSRect(x: 6, y: 87, width: left - 12, height: h - 205)
    contents.frame = NSRect(x: 0, y: 42, width: middle, height: h - 100)
    location.frame.size.width = middle - 32
    console.frame = NSRect(x: 14, y: 370, width: right - 28, height: max(136, h - 445))
  }
  func projectName(_ path: String) -> String {
    let folder = URL(fileURLWithPath: path)
    let url = folder.appendingPathComponent("studio.json")
    if let properties = try? url.resourceValues(forKeys: [
      .fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey,
    ]), properties.isRegularFile == true, properties.isSymbolicLink != true,
      (properties.fileSize ?? 32769) <= 32768,
      let data = try? Data(contentsOf: url),
      let spec = try? JSONSerialization.jsonObject(with: data) as? Record,
      let name = spec["title"] as? String, let version = spec["version"] as? String
    {
      return name + " · " + version
    }
    return folder.lastPathComponent
  }
  func recent() -> [String] {
    #if STUDIO_TEST
      if example != nil { return testRecent }
    #endif
    return UserDefaults.standard.stringArray(forKey: "studio.recent") ?? []
  }
  func enter(_ op: String, _ fields: Record) {
    if busy || !discard() { return }
    run(op, fields) { r in
      let tool = op == "create" ? self.welcome?.selectedTool : nil
      self.finishWelcome()
      self.preview?.window.close()
      self.preview = nil
      self.dir = r["root"] as! String
      self.file = ""
      self.dirty = false
      self.goal.string = ""
      self.editor.string = ""
      self.say("")
      self.workbench()
      self.display(r)
      if let tool = tool { self.launch(tool) }
      if self.example == nil {
        let list = ([self.dir] + self.recent().filter { $0 != self.dir })
        UserDefaults.standard.set(Array(list.prefix(8)), forKey: "studio.recent")
      }
    }
  }
  func chooseDirectory(_ prompt: String) -> String? {
    let p = NSOpenPanel()
    p.canChooseDirectories = true
    p.canChooseFiles = false
    p.canCreateDirectories = true
    p.prompt = prompt
    return p.runModal() == NSApplication.ModalResponse.OK ? p.url?.path : nil
  }
  func create(_ id: String) {
    if busy || center != nil || welcome != nil { return }
    if let dest = chooseDirectory("在这里创建工程") { enter("create", ["source": id, "dir": dest]) }
  }
  @objc func open() { if let dest = chooseDirectory("打开工程") { enter("open", ["dir": dest]) } }
  @objc func importZip() {
    let p = NSOpenPanel()
    p.allowedContentTypes = [.zip]
    if p.runModal() == NSApplication.ModalResponse.OK, let a = p.url,
      let dest = chooseDirectory("解压为新工程")
    {
      enter("import", ["archive": a.path, "dir": dest])
    }
  }
  @objc func folder() {
    if !dir.isEmpty { NSWorkspace.shared.open(URL(fileURLWithPath: dir, isDirectory: true)) }
  }
  func external() {
    let picker = NSOpenPanel()
    picker.directoryURL = URL(fileURLWithPath: "/Applications")
    picker.allowedContentTypes = [.applicationBundle]
    picker.prompt = "用所选应用打开工程"
    if picker.runModal() == NSApplication.ModalResponse.OK, let app = picker.url {
      NSWorkspace.shared.open(
        [URL(fileURLWithPath: dir, isDirectory: true)], withApplicationAt: app,
        configuration: NSWorkspace.OpenConfiguration()
      ) { _, err in
        if let err = err { DispatchQueue.main.async { self.say(err.localizedDescription) } }
      }
    }
  }
}
