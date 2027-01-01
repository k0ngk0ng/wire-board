import AppKit

final class LineNumbers: NSView {
  weak var editor: NSTextView?
  var lines = [0]
  var active = 0
  override var isFlipped: Bool { true }
  func load(_ editor: NSTextView) {
    self.editor = editor
    let text = editor.string as NSString
    lines = [0]
    var start = 0
    while start < text.length {
      let range = text.lineRange(for: NSRange(location: start, length: 0))
      start = NSMaxRange(range)
      if start < text.length || text.character(at: start - 1) == 10 { lines.append(start) }
    }
    needsDisplay = true
  }
  func lineIndex(_ offset: Int) -> Int {
    var low = 0
    var high = lines.count
    while low < high {
      let mid = (low + high) / 2
      if lines[mid] <= offset { low = mid + 1 } else { high = mid }
    }
    return max(0, low - 1)
  }
  override func draw(_ dirtyRect: NSRect) {
    guard let editor = editor, let manager = editor.layoutManager, let box = editor.textContainer
    else { return }
    let origin = editor.textContainerOrigin
    let top = editor.visibleRect.minY
    let first = manager.characterIndex(
      for: NSPoint(x: 0, y: max(0, top - origin.y)), in: box,
      fractionOfDistanceBetweenInsertionPoints: nil)
    for index in max(0, lineIndex(first) - 1)..<lines.count {
      let at = lines[index]
      let line =
        at < editor.string.utf16.count
        ? manager.lineFragmentRect(
          forGlyphAt: manager.glyphIndexForCharacter(at: at), effectiveRange: nil)
        : manager.extraLineFragmentRect
      let y = origin.y + line.minY - top
      if y > bounds.height { break }
      if y < -30 { continue }
      let value = String(index + 1) as NSString
      let a: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .regular),
        .foregroundColor: index == active ? blue : gray(129),
      ]
      value.draw(
        at: NSPoint(x: bounds.width - 10 - value.size(withAttributes: a).width, y: y + 1),
        withAttributes: a)
    }
  }
}

final class Workspace {
  unowned let app: Studio
  let gutter = LineNumbers()
  let toolbar = Surface(), breadcrumb = Surface(), status = Surface(), drawer = Surface()
  let progress = NSProgressIndicator()
  let scope = NSSegmentedControl(
    labels: ["全部文件", "有改动"], trackingMode: .selectOne, target: nil, action: nil)
  var changeButton: Control!, assist: Control!, save: Control!, refresh: Control!,
    monitor: Control!, cancel: Control!, review: Control!, play: Control!, check: Control!,
    open: Control!
  var cursor: NSTextField!, lang: NSTextField!, version: NSTextField!, notice: NSTextField!,
    result: NSTextField!, assistantFile: NSTextField!, empty: NSTextField!
  var groups: [Record] = []
  var changed = Set<String>(),
    collapsed: Set<String> = ["tests", "api", "project", "assets", "engine"]
  var ai = false, consoleVisible = false
  var previewOnly = false
  init(_ app: Studio) {
    self.app = app
    let bar = app.header
    bar.fill(gray(12))
    func quiet(
      _ name: String, _ icon: String, _ x: CGFloat, _ width: CGFloat, _ action: @escaping () -> Void
    ) -> Control {
      let b = bar.button(name, icon, x, 12, width, false, action)
      b.layer?.backgroundColor = gray(24).cgColor
      return b
    }
    let home = quiet("", "chevron.left", 12, 34) { [weak app] in app?.home() }
    home.toolTip = "返回我的游戏"
    app.heading = bar.label("", 57, 10, 173, 16, ink, true)
    version = bar.label("", 57, 32, 172, 11.5, dim)
    open = quiet("  打开方式  ▾", "arrow.up.right.square", 240, 124) { [weak app] in app?.openWith() }
    bar.add(toolbar, 376, 0, 555, 58)
    toolbar.button(" 项目设置", "slider.horizontal.3", 0, 12, 104) { [weak app] in app?.openCenter() }
    assist = toolbar.button(" AI 协作", "sparkles", 113, 12, 94) { [weak self] in
      guard let self = self else { return }
      self.showAI(!self.ai)
    }
    toolbar.add(Surface(), 222, 19, 1, 20).fill(gray(57))
    check = toolbar.button(" 检查", "checkmark.shield", 237, 12, 83) { [weak app] in app?.check() }
    play = toolbar.button(" 试运行", "play.fill", 329, 12, 101, true) { [weak app] in app?.play() }
    review = toolbar.button(" 提交审核", "paperplane", 440, 12, 110) { [weak app] in app?.openReview() }
    let side = app.side
    side.fill(gray(19))
    side.label("工程文件", 16, 15, 134, 14, ink, true)
    for (i, pair) in [("新建源码文件", "doc.badge.plus"), ("添加图片", "photo")].enumerated() {
      let b = side.button("", pair.1, CGFloat(165 + i * 35), 8, 31) { [weak app] in
        if i == 0 { app?.newSource() } else { app?.image() }
      }
      b.toolTip = pair.0
      b.setAccessibilityLabel(pair.0)
      b.layer?.backgroundColor = NSColor.clear.cgColor
    }
    app.search.placeholderString = "查找文件"
    app.search.stringValue = ""
    app.search.target = app
    app.search.action = #selector(Studio.filter)
    app.search.sendsSearchStringImmediately = true
    side.add(app.search, 13, 49, 216, 26)
    scope.segmentStyle = .rounded
    scope.selectedSegment = 0
    scope.target = app
    scope.action = #selector(Studio.filter)
    side.add(scope, 11, 84, 220, 25)
    empty = side.label("", 16, 135, 209, 13, dim)
    app.files.attach(app)
    let body = app.body
    body.fill(gray(24))
    body.add(breadcrumb, 0, 0, 510, 44)
    breadcrumb.fill(gray(28))
    app.location = breadcrumb.label("", 17, 12, 335, 13, ink, true)
    save = breadcrumb.button(" 保存", "square.and.arrow.down", 350, 5, 78) { [weak app] in app?.save()
    }
    refresh = breadcrumb.button("", "arrow.clockwise", 436, 5, 33) { [weak app] in app?.refresh() }
    refresh.toolTip = "重新载入工程"
    refresh.setAccessibilityLabel("重新载入工程")
    for b in [save, refresh] { b?.layer?.backgroundColor = NSColor.clear.cgColor }
    body.add(gutter, 0, 44, 49, 400)
    app.contents = body.text(app.editor, 50, 44, 450, 400, true, true)
    app.contents.hasHorizontalScroller = true
    app.contents.layer?.cornerRadius = 0
    let editor = app.editor
    editor.font = .monospacedSystemFont(ofSize: 13.5, weight: .regular)
    editor.backgroundColor = gray(24)
    editor.textContainerInset = NSSize(width: 6, height: 14)
    editor.isHorizontallyResizable = true
    editor.maxSize = NSSize(
      width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    editor.textContainer?.widthTracksTextView = false
    editor.textContainer?.containerSize = editor.maxSize
    editor.autoresizingMask = []
    editor.delegate = app
    let clip = app.contents.contentView
    clip.postsBoundsChangedNotifications = true
    NotificationCenter.default.addObserver(
      gutter, selector: #selector(LineNumbers.scrollPositionChanged),
      name: NSView.boundsDidChangeNotification,
      object: clip)
    body.add(drawer, 0, 444, 500, 155)
    drawer.fill(gray(18))
    result = drawer.label("输出", 18, 10, 280, 13, ink, true)
    changeButton = drawer.button("", "chevron.down", 444, 2, 32) { [weak self] in
      self?.showConsole(false)
    }
    changeButton.toolTip = "收起输出"
    changeButton.layer?.backgroundColor = NSColor.clear.cgColor
    app.console = drawer.text(app.output, 6, 38, 470, 96, false)
    app.output.backgroundColor = gray(18)
    body.add(status, 0, 595, 500, 35)
    status.fill(gray(31))
    monitor = status.button(" 输出", "terminal", 7, 1, 76) { [weak self] in
      guard let self = self else { return }
      self.showConsole(!self.consoleVisible)
    }
    monitor.layer?.backgroundColor = NSColor.clear.cgColor
    let upgrade = status.button(" SDK升级", "arrow.triangle.2.circlepath", 84, 1, 108) { [weak app] in app?.upgradeFixedSDK() }
    upgrade.toolTip = "升级固定 SDK 文件，审阅差异或撤销上次升级"
    upgrade.setAccessibilityLabel("升级固定SDK文件")
    upgrade.layer?.backgroundColor = NSColor.clear.cgColor
    notice = status.label("", 202, 9, 190, 12, dim)
    status.add(progress, 298, 10, 118, 13)
    progress.isIndeterminate = false
    progress.minValue = 0
    progress.maxValue = 6
    cancel = status.button("取消", "", 430, 0, 60) { [weak app] in app?.stopInspection() }
    cancel.layer?.backgroundColor = NSColor.clear.cgColor
    cursor = status.label("", 300, 9, 156, 12, dim)
    cursor.alignment = .right
    lang = status.label("", 452, 9, 81, 12, blue, true)
    lang.alignment = .right
    let aiPane = app.inspector
    aiPane.fill(gray(20))
    aiPane.label("AI 协作", 18, 15, 150, 15, ink, true)
    let close = aiPane.button("", "xmark", 242, 7, 31) { [weak self] in self?.showAI(false) }
    close.layer?.backgroundColor = NSColor.clear.cgColor
    close.toolTip = "收起 AI 协作"
    assistantFile = aiPane.label("", 18, 56, 246, 12, dim)
    app.mode.removeAllItems()
    app.mode.addItems(withTitles: ["实现需求", "解决问题", "补充测试"])
    aiPane.add(app.mode, 15, 87, 251, 30)
    aiPane.label("任务描述", 18, 136, 217, 12, dim)
    aiPane.text(app.goal, 18, 159, 244, 164)
    aiPane.button(" 复制 AI 任务", "doc.on.doc", 18, 338, 244, true) { [weak app] in app?.task() }
    aiPane.label("粘贴到你自己的 AI 中即可开始协作", 18, 387, 246, 12, dim)
  }
  func showAI(_ show: Bool) {
    ai = show
    app.place()
  }
  func showConsole(_ show: Bool) {
    consoleVisible = show
    app.place()
  }
  func showChanged(_ enabled: Bool) {
    scope.selectedSegment = enabled ? 1 : 0
    app.filter()
  }
  func layout(_ w: CGFloat, _ h: CGFloat) {
    let left: CGFloat = 242
    let right: CGFloat = ai ? 280 : 0
    let middle = w - left - right
    let height = h - 59
    let bottom: CGFloat = consoleVisible ? min(206, max(142, floor(height * 0.25))) : 0
    let codeHeight = height - bottom - 80
    app.header.frame = NSRect(x: 0, y: 0, width: w, height: 58)
    toolbar.frame.origin.x = w - 566
    open.frame.origin.x = min(242, w - 703)
    app.side.frame = NSRect(x: 0, y: 59, width: left - 1, height: height)
    app.body.frame = NSRect(x: left, y: 59, width: middle, height: height)
    app.list.frame = NSRect(x: 6, y: 118, width: left - 13, height: height - 126)
    app.inspector.isHidden = !ai
    app.inspector.frame = NSRect(x: w - right + 1, y: 59, width: 279, height: height)
    assist.layer?.backgroundColor = (ai ? blue.withAlphaComponent(0.23) : gray(42)).cgColor
    breadcrumb.frame.size.width = middle
    app.location.frame.size.width = middle - 158
    save.frame.origin.x = middle - 127
    refresh.frame.origin.x = middle - 45
    gutter.frame = NSRect(x: 0, y: 44, width: 49, height: codeHeight)
    app.contents.frame = NSRect(x: 50, y: 44, width: middle - 50, height: codeHeight)
    app.editor.minSize = NSSize(width: max(1, middle - 50), height: max(1, codeHeight))
    app.editor.sizeToFit()
    drawer.isHidden = !consoleVisible
    drawer.frame = NSRect(x: 0, y: height - bottom - 36, width: middle, height: max(1, bottom))
    changeButton.frame.origin.x = middle - 46
    app.console.frame = NSRect(x: 5, y: 37, width: middle - 10, height: max(1, bottom - 41))
    status.frame = NSRect(x: 0, y: height - 36, width: middle, height: 36)
    cursor.frame.origin.x = middle - 252
    lang.frame.origin.x = middle - 98
    let running = app.inspectionID != ""
    progress.isHidden = !running
    cancel.isHidden = !running
    cursor.isHidden = running
    lang.isHidden = running
    progress.frame = NSRect(x: middle - 190, y: 11, width: 113, height: 13)
    cancel.frame.origin.x = middle - 68
    notice.isHidden = middle < 640
    notice.frame.size.width = max(0, middle - (running ? 398 : 460))
  }
  func update(_ data: Record) {
    groups = data["groups"] as? [Record] ?? []
    changed = Set(data["changed"] as? [String] ?? [])
    let limitation = data["limitation"] as? String ?? ""
    previewOnly = data["sourceOnly"] as? Bool == true
    version.stringValue =
      "v" + (data["version"] as? String ?? "") + (previewOnly ? "    ·    源码工程" : "")
    scope.setLabel("改动 \(changed.count)", forSegment: 1)
    app.files.changed = changed
    app.files.source = app.source
    play.isEnabled = !previewOnly
    check.isEnabled = play.isEnabled
    review.isEnabled = play.isEnabled
    for button in [play, check, review] {
      button?.toolTip = limitation.isEmpty ? nil : limitation
      button?.alphaValue = button?.isEnabled == true ? 1 : 0.45
    }
    if !limitation.isEmpty && app.inspectionID.isEmpty {
      notice.stringValue = previewOnly ? "源码工程 · 查看输出" : "原版有限制 · 查看输出"
      notice.toolTip = limitation
      app.output.string = limitation
    }
  }
  func select() {
    let at = max(0, min(app.editor.selectedRange().location, app.editor.string.utf16.count))
    let row = gutter.lineIndex(at)
    gutter.active = row
    gutter.needsDisplay = true
    cursor.stringValue = "行 \(row+1)    列 \(at-gutter.lines[row]+1)"
  }
}
extension LineNumbers {
  @objc func scrollPositionChanged() { needsDisplay = true }
}

extension Studio {
  @objc func check() {
    if !inspectionID.isEmpty {
      workspace?.showConsole(true)
      return
    }
    afterSave {
      guard self.workspace?.previewOnly != true else {
        self.say(
          self.templates.first { ($0["source"] as? String) == self.source }?["limitation"]
            as? String ?? "仅供源码编辑")
        return
      }
      self.preview?.window.close()
      let directory = self.dir
      self.run("startCheck") { data in
        self.inspectionID = data["id"] as? String ?? ""
        self.inspectionDir = directory
        self.inspectionTitle = self.title
        self.cancelling = false
        self.workspace?.progress.doubleValue = 0
        self.say("准备检查 \(self.title)…")
        self.workspace?.result.stringValue = "本机检查"
        self.workspace?.check.isEnabled = false
        self.pollCheck()
      }
    }
  }
  func stopInspection() {
    cancelling = true
    workspace?.cancel.isEnabled = false
  }
  func pollCheck() {
    guard !inspectionID.isEmpty else { return }
    let id = inspectionID
    let again = {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { [weak self] in self?.pollCheck() }
    }
    if busy {
      again()
      return
    }
    let op = cancelling ? "cancelCheck" : "checkStatus"
    engine.call(["op": op, "id": id, "dir": inspectionDir]) { data in
      guard self.inspectionID == id else { return }
      let done = data["done"] as? Bool == true || data["ok"] as? Bool != true
      let label = data["label"] as? String ?? data["error"] as? String ?? "检查失败"
      let seconds = data["seconds"] as? Int ?? 0
      let steps = data["completed"] as? Int ?? 0
      let here = self.dir == self.inspectionDir
      let text = here ? label : "\(self.inspectionTitle) · \(label)"
      if let bench = self.workspace {
        bench.progress.doubleValue = Double(steps)
        bench.notice.stringValue = text + " · \(seconds) 秒"
        bench.notice.toolTip = bench.notice.stringValue
        if here {
          let phases = ["核对工程与素材", "编译界面", "编译 Go 规则", "加载运行环境", "测试电脑对局", "检查运行包"]
          self.output.string =
            phases.prefix(steps).map { "✓ " + $0 }.joined(separator: "    ") + "\n\n" + text
          #if STUDIO_TEST
            if self.testInspected != nil && !done && steps >= 2 { self.shot("checking") }
          #endif
        }
      }
      if !done {
        again()
        return
      }
      self.inspectionID = ""
      self.inspectionDir = ""
      let passed = data["passed"] as? Bool == true
      if let bench = self.workspace {
        bench.check.isEnabled = !bench.previewOnly
        bench.cancel.isEnabled = true
        if here {
          let moves = data["moves"] as? Int ?? 0
          self.output.string =
            passed
            ? "检查通过    ·    电脑对局 \(moves) 步    ·    \(seconds) 秒\n\nSHA-256   "
              + (data["digest"] as? String ?? "") : label
          bench.result.stringValue = "本机检查"
          if !passed { bench.showConsole(true) }
        }
        self.place()
      }
      #if STUDIO_TEST
        if let completed = self.testInspected {
          self.testInspected = nil
          if passed { completed() } else { self.failTest(label) }
        }
      #endif
    }
  }
}
