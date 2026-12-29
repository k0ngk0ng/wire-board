import AppKit

extension Studio {
  func beginStudio() {
    #if STUDIO_TEST
      if example != nil && ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] != "simple" {
        beginWelcome()
        return
      }
    #endif
    showGuide()
  }
  func guideMenus(_ visible: Bool) {
    guard let bar = NSApp.mainMenu else { return }
    for item in bar.items {
      if item.submenu?.items.contains(where: { $0.action == #selector(openFiles) }) == true {
        item.title = visible ? "工程" : "创作"
        item.submenu?.item(at: 0)?.isHidden = visible
      } else if item.submenu?.items.contains(where: {
        $0.action == #selector(openCenter) || $0.action == #selector(toggleAI)
      }) == true {
        item.isHidden = visible
      }
    }
    bar.items.first?.submenu?.item(withTitle: "入门向导")?.isHidden = visible
    bar.items.first?.submenu?.item(withTitle: "审核进度")?.isHidden = !visible
  }
  @objc func showGuide() {
    guard !busy, welcome == nil, simple == nil, inspectionID.isEmpty, !templates.isEmpty else {
      return
    }
    if dirty || centerChanged?() == true {
      alert("请先保存改动，再返回创作向导。")
      return
    }
    let folder = dir
    preview?.window.close()
    preview = nil
    home()
    if !dir.isEmpty { return }
    let page = Simple(self)
    simple = page
    for child in root.subviews { child.isHidden = true }
    root.addSubview(page)
    page.frame = root.bounds
    guideMenus(true)
    if !folder.isEmpty { page.existing(folder) }
  }
  @objc func openFiles() {
    guard !busy, inspectionID.isEmpty, let page = simple else { return }
    if !page.waitingID.isEmpty {
      showTransfer()
      return
    }
    let folder = dir
    page.handoffID = UUID()
    page.removeFromSuperview()
    simple = nil
    guideMenus(false)
    for child in root.subviews { child.isHidden = false }
    home()
    if !folder.isEmpty { enter("open", ["dir": folder]) }
  }
}

final class Simple: Surface {
  unowned let app: Studio
  let canvas = Surface()
  let name = NSTextField(), request = NSTextView(), list = NSPopUpButton(), tools = NSPopUpButton()
  var status = NSTextField(), whereLabel = NSTextField()
  var target = "", task = "", selected = "", lastFolder = ""
  var modifying = false, catalog = false, locked = false, limited = false, passed = false
  var handoffID = UUID()
  var choices: [Destination] = []
  var waitingID = "", waitToken = UUID(), refreshing = false
  var progressButton: Control?
  var stage = 0
  var meter = NSProgressIndicator()
  #if STUDIO_TEST
    var firstDir = ""
  #endif
  init(_ parent: Studio) {
    app = parent
    super.init(frame: .zero)
    fill(gray(14))
    add(canvas, 0, 0, 842, 552).fill(gray(24), 17)
    if app.example == nil {
      lastFolder = UserDefaults.standard.string(forKey: "studio.createParent") ?? ""
    }
    name.placeholderString = "例如，星球保卫战"
    name.font = .systemFont(ofSize: 16)
    start()
  }
  required init?(coder: NSCoder) { fatalError() }
  override func layout() {
    super.layout()
    canvas.frame.origin = NSPoint(
      x: floor((bounds.width - 842) / 2), y: floor((bounds.height - 552) / 2))
  }
  var blocked: Bool { app.busy || !app.inspectionID.isEmpty }
  func base(_ heading: String, _ number: Int) {
    stage = number
    progressButton = nil
    for v in canvas.subviews { v.removeFromSuperview() }
    canvas.label("乐境工作室", 38, 26, 190, 15, blue, true)
    if number > 0 {
      let steps = ["写下想法", "交给 AI", "试玩与提交"]
      for (i, text) in steps.enumerated() {
        let x = CGFloat(482 + i * 112)
        canvas.label(
          String(i + 1) + "  " + text, x, 28, 110, 13, i + 1 == number ? blue : dim, i + 1 == number
        )
      }
    }
    canvas.label(heading, 38, 73, 760, 26, ink, true)
    status = canvas.label("", 38, 435, 762, 13, dim)
    status.lineBreakMode = .byTruncatingTail
  }
  func notice(_ message: String) {
    status.stringValue = message
    status.toolTip = message
  }
  func start() {
    guard !blocked else { return }
    app.preview?.window.close()
    handoffID = UUID()
    app.dir = ""
    app.title = ""
    app.source = ""
    app.updateTitle()
    waitingID = ""
    waitToken = UUID()
    refreshing = false
    target = ""
    name.stringValue = ""
    request.string = ""
    task = ""
    locked = false
    passed = false
    limited = false
    base("这次想做什么？", 0)
    canvas.label("选一个起点，用自己的话告诉 AI 你的想法。", 38, 125, 728, 15, dim)
    for i in 0...1 {
      let x = CGFloat(38 + i * 393)
      let tile = canvas.add(Surface(), x, 186, 373, 235)
      tile.fill(i == 0 ? NSColor(srgbRed: 0.06, green: 0.20, blue: 0.25, alpha: 1) : gray(34), 14)
      let icon = NSImageView()
      icon.image = NSImage(
        systemSymbolName: i == 0 ? "plus.square.fill" : "gamecontroller.fill",
        accessibilityDescription: nil)?.withSymbolConfiguration(
          .init(pointSize: 36, weight: .medium))
      icon.contentTintColor = i == 0 ? blue : ink
      tile.add(icon, 26, 27, 47, 43)
      let title = i == 0 ? "新建游戏" : "修改游戏"
      tile.label(title, 26, 92, 290, 23, ink, true)
      tile.label(i == 0 ? "从零开始，做一个自己的游戏。" : "继续已有作品，或改编平台游戏。", 26, 137, 329, 14, dim)
      tile.label(i == 0 ? "开始创作  →" : "选择游戏  →", 26, 183, 250, 15, blue, true)
      let button = tile.button("", "", 0, 0, 373) { [weak self] in self?.pick(i == 1) }
      button.frame = tile.bounds
      button.layer?.backgroundColor = NSColor.clear.cgColor
      button.setAccessibilityLabel(title)
    }
    progressButton = canvas.button(
      app.submission?.working == true ? " 查看提交进度" : " 审核进度", "clock", 639, 21, 165
    ) { [weak self] in self?.app.showTransfer() }
  }
  func pick(_ edit: Bool) {
    guard !blocked else { return }
    modifying = edit
    locked = false
    catalog = edit && app.recent().isEmpty
    target = edit && !catalog ? "" : lastFolder
    buildList()
    editPage()
  }
  func existing(_ folder: String) {
    modifying = true
    locked = false
    catalog = false
    target = folder
    buildList()
    editPage()
  }
  func useCatalog(_ value: Bool) {
    guard !blocked else { return }
    catalog = value
    target = value ? lastFolder : ""
    buildList()
    editPage()
  }
  func buildList() {
    list.removeAllItems()
    list.target = self
    list.action = #selector(selectSource)
    if catalog {
      list.addItems(
        withTitles: app.games.map {
          ($0["title"] as? String ?? "") + (($0["sourceOnly"] as? Bool) == true ? " · 仅可修改" : "")
        })
    } else {
      let paths = app.recent()
      for (index, p) in paths.enumerated() {
        list.addItem(withTitle: String(index + 1) + "    " + app.projectName(p))
      }
      if target.isEmpty || !paths.contains(target) {
        list.addItem(withTitle: target.isEmpty ? "选择本地游戏" : app.projectName(target))
        list.selectItem(at: paths.count)
      } else if let ix = paths.firstIndex(of: target) {
        list.selectItem(at: ix)
      }
    }
  }
  @objc func selectSource() {
    if !catalog, app.recent().indices.contains(list.indexOfSelectedItem) {
      target = app.recent()[list.indexOfSelectedItem]
    }
    updatePath()
  }
  func updatePath() {
    let creating = !locked && (!modifying || catalog)
    let folder =
      target.isEmpty
      ? (creating ? "首次创建时选择保存位置" : "请选择游戏所在的文件夹") : (creating ? "保存到  " : "位置  ") + target
    whereLabel.stringValue = folder
    whereLabel.toolTip = target
    checkSelected()
    if catalog, app.games.indices.contains(list.indexOfSelectedItem) {
      let row = app.games[list.indexOfSelectedItem]
      notice(
        (row["sourceOnly"] as? Bool) == true ? "将创建个人副本。该游戏暂时只能修改，不能试玩或提交。" : "将创建自己的副本，平台原作不受影响。")
    }
  }
  @objc func chooseLocal() { useCatalog(false) }
  @objc func chooseTemplate() { useCatalog(true) }
  func editPage() {
    guard !blocked else { return }
    handoffID = UUID()
    base(modifying ? "想把游戏改成什么样？" : "你的游戏是什么样的？", 1)
    if locked {
      canvas.label(app.title, 38, 137, 695, 17, ink, true)
    } else if !modifying {
      canvas.label("游戏名", 38, 141, 104, 15, ink, true)
      canvas.add(name, 146, 134, 656, 34)
    } else {
      canvas.button("我的游戏", "", 38, 131, 110, !catalog) { [weak self] in self?.chooseLocal() }
      canvas.button("平台游戏", "", 156, 131, 110, catalog) { [weak self] in self?.chooseTemplate() }
      canvas.add(list, 286, 131, 517, 35)
    }
    whereLabel = canvas.label("", 38, 183, 587, 13, dim)
    updatePath()
    if !locked {
      canvas.button(modifying && !catalog ? "打开文件夹…" : "选择保存位置…", "folder", 635, 173, 168) {
        [weak self] in
        guard let self = self, !self.blocked,
          let path = self.app.chooseDirectory(
            self.modifying && !self.catalog ? "选择游戏文件夹" : "在这里创建游戏")
        else { return }
        self.target = path
        if !self.catalog && self.modifying { self.buildList() }
        self.updatePath()
      }
    }
    canvas.label(modifying ? "告诉 AI 想改哪里" : "告诉 AI 怎么玩", 38, 227, 305, 15, ink, true)
    canvas.label(
      modifying ? "例如，把第一关改简单一些，加入新手提示。" : "例如，点击星星得分，60 秒内拿到 30 分就获胜。", 299, 230, 501, 13, dim)
    canvas.text(request, 38, 264, 766, 144)
    request.font = .systemFont(ofSize: 16)
    canvas.button("返回", "chevron.left", 38, 480, 94) { [weak self] in self?.start() }
    selectTools()
    canvas.add(tools, 155, 481, 233, 32)
    canvas.button("仅复制提示词", "doc.on.doc", 410, 480, 158) { [weak self] in self?.begin(false) }
    canvas.button(
      choices.count == 1 && choices.first?.name == "Finder" ? "  复制并打开文件夹" : "  用 AI 打开",
      "sparkles", 583, 480, 221, true
    ) { [weak self] in self?.begin(true) }
  }
  func selectTools() {
    let names = [
      "Codex", "Cursor", "Claude Code", "Windsurf", "Trae", "Kiro", "Qoder", "DeepSeek Harness",
      "Visual Studio Code", "Zed", "OpenCode", "Gemini CLI", "Codex CLI", "Claude Code CLI",
      "Finder",
    ]
    let available = app.destinations()
    choices = names.compactMap { n in available.first { $0.name == n } }
    let saved =
      selected.isEmpty && app.example == nil
      ? UserDefaults.standard.string(forKey: "studio.aiTool") ?? "" : selected
    tools.removeAllItems()
    tools.addItems(withTitles: choices.map { $0.name == "Finder" ? "打开文件夹" : $0.name })
    if let ix = choices.firstIndex(where: { $0.name == saved }) { tools.selectItem(at: ix) }
    tools.setAccessibilityLabel("选择 AI 或开发工具")
  }
  func begin(_ launch: Bool) {
    guard !blocked else { return }
    let goal = request.string.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !goal.isEmpty else {
      notice("先写下你想做的游戏或修改。")
      return
    }
    let title = name.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if !modifying && title.isEmpty {
      notice("请填写游戏名。")
      return
    }
    guard choices.indices.contains(tools.indexOfSelectedItem) else { return }
    selected = choices[tools.indexOfSelectedItem].name
    let create = !locked && (!modifying || catalog)
    if target.isEmpty {
      guard let path = app.chooseDirectory(create ? "在这里创建游戏" : "选择游戏文件夹") else { return }
      target = path
      updatePath()
    }
    var fields: Record = ["dir": target]
    if create {
      if catalog {
        guard app.games.indices.contains(list.indexOfSelectedItem) else { return }
        fields["source"] = app.games[list.indexOfSelectedItem]["source"]
      } else {
        fields["source"] = "blank"
        fields["welcome"] = ["title": title, "brief": ""]
      }
    }
    notice("正在准备游戏和提示词…")
    app.run(create ? "create" : "open", fields) { [weak self] row in
      guard let self = self else { return }
      if create { self.lastFolder = self.target }
      self.target = row["root"] as! String
      self.app.dir = self.target
      self.app.title = row["name"] as! String
      self.app.source = row["source"] as! String
      self.app.updateTitle()
      self.limited = (row["sourceOnly"] as? Bool) == true || self.app.source == "realtime"
      self.locked = true
      if self.app.example == nil {
        let recent = [self.target] + self.app.recent().filter { $0 != self.target }
        UserDefaults.standard.set(Array(recent.prefix(8)), forKey: "studio.recent")
        if create { UserDefaults.standard.set(self.lastFolder, forKey: "studio.createParent") }
      }
      self.generate(launch, false)
    }
  }
  func generate(_ launch: Bool, _ repair: Bool) {
    let goal =
      (repair ? "根据检查结果修复，保留原需求。" : modifying ? "修改当前游戏，保留未提及的玩法。" : "实现这个新游戏，替换空白演示。") + "\n"
      + request.string
    app.run("prompt", ["goal": goal, "intent": repair ? "fix" : "develop", "path": "studio.json"]) {
      [weak self] result in
      guard let self = self, let text = result["text"] as? String else { return }
      self.task = text
      self.passed = false
      self.delivery()
      let item = self.choices.first { $0.name == self.selected }
      if launch, let choice = item {
        if self.app.example == nil {
          UserDefaults.standard.set(choice.name, forKey: "studio.aiTool")
        }
        self.handoff(choice)
      } else {
        self.copyTask()
      }
      #if STUDIO_TEST
        if self.app.example != nil { self.testPrompt() }
      #endif
    }
  }
  func delivery() {
    base("接下来，让 AI 帮你完成", 2)
    canvas.label(app.title, 38, 124, 720, 16, blue, true)
    let lines = [
      selected == "Finder" ? "在自己的 AI 开发工具里打开下方文件夹。" : "在 " + selected + " 中确认已打开下方游戏文件夹。",
      "确认提示词后发送。如果输入框是空的，按 ⌘V 粘贴。", "等 AI 改完并保存，回到这里。",
    ]
    for (i, line) in lines.enumerated() {
      let y = CGFloat(172 + i * 53)
      canvas.label(String(i + 1), 38, y, 36, 17, blue, true)
      canvas.label(line, 80, y, 717, 16, ink)
    }
    let folder = canvas.label(app.dir, 38, 338, 750, 13, dim)
    folder.toolTip = app.dir
    canvas.button("打开文件夹", "folder", 38, 378, 147) { [weak self] in self?.app.folder() }
    canvas.button("查看提示词", "doc.text", 201, 378, 144) { [weak self] in self?.showTask() }
    canvas.button("再次复制", "doc.on.doc", 361, 378, 140) { [weak self] in self?.copyTask() }
    canvas.button("修改需求", "chevron.left", 38, 480, 132) { [weak self] in self?.editPage() }
    if limited {
      canvas.label("此游戏还不能在工作室内试玩或提交。", 38, 303, 753, 13, dim)
      canvas.button("返回首页", "house", 580, 480, 224, true) { [weak self] in self?.start() }
    } else {
      canvas.button(" AI 已改完，检查游戏", "checkmark.circle", 544, 480, 260, true) { [weak self] in
        self?.inspect()
      }
    }
  }
  func showTask() {
    let info = NSAlert()
    info.messageText = "发给 AI 的提示词"
    let text = NSTextView()
    let pane = Surface(frame: NSRect(x: 0, y: 0, width: 578, height: 282))
    pane.text(text, 0, 0, 578, 282, false)
    text.string = task
    info.accessoryView = pane
    info.addButton(withTitle: "复制提示词")
    info.addButton(withTitle: "关闭")
    if info.runModal() == .alertFirstButtonReturn { copyTask() }
  }
  func inspect() {
    guard !blocked, !limited else { return }
    app.preview?.window.close()
    app.run("startCheck") { [weak self] result in
      guard let self = self, let id = result["id"] as? String else { return }
      self.app.inspectionID = id
      self.app.inspectionDir = self.app.dir
      self.app.cancelling = false
      self.base("正在检查游戏", 3)
      self.canvas.label(self.app.title, 38, 128, 740, 17, blue, true)
      self.meter.isIndeterminate = false
      self.meter.maxValue = 6
      self.meter.doubleValue = 0
      self.canvas.add(self.meter, 38, 242, 760, 16)
      self.canvas.button("取消检查", "", 38, 480, 132) { [weak self] in self?.app.cancelling = true }
      self.poll(id)
    }
  }
  func poll(_ id: String) {
    app.engine.call([
      "op": app.cancelling ? "cancelCheck" : "checkStatus", "dir": app.dir, "id": id,
    ]) { [weak self] r in
      guard let self = self, self.app.inspectionID == id else { return }
      let label = (r["label"] as? String) ?? (r["error"] as? String) ?? ""
      self.meter.doubleValue = Double(r["completed"] as? Int ?? 0)
      self.notice(label + "   ·   " + String(r["seconds"] as? Int ?? 0) + " 秒")
      if r["done"] as? Bool == true || r["ok"] as? Bool != true {
        self.app.inspectionID = ""
        if r["cancelled"] as? Bool == true {
          self.delivery()
          self.notice("已取消检查")
          return
        }
        self.passed = r["passed"] as? Bool == true
        self.complete(label)
        #if STUDIO_TEST
          if self.app.example != nil {
            if self.passed { self.testVerified() } else { self.app.failTest(label) }
          }
        #endif
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) { [weak self] in self?.poll(id) }
      }
    }
  }
  func complete(_ detail: String) {
    base(passed ? "检查通过，先玩一局吧" : "有些地方需要调整", 3)
    canvas.label(app.title, 38, 144, 727, 19, blue, true)
    canvas.label(passed ? "先试试玩法。满意后再提交审核，确认前不会上传。" : "把检查结果交给 AI，改好后再检查一次。", 38, 205, 767, 16)
    if passed {
      canvas.button("  试玩游戏", "play.fill", 38, 294, 180, true) { [weak self] in self?.app.play() }
      canvas.button("  提交审核", "paperplane", 234, 294, 180) { [weak self] in self?.app.openReview() }
    } else {
      canvas.button("  请 AI 修复", "sparkles", 38, 294, 180, true) { [weak self] in
        self?.generate(true, true)
      }
      canvas.button("查看详情", "", 232, 294, 152) { [weak self] in self?.app.alert(detail) }
    }
    canvas.button("继续修改", "", 38, 480, 138) { [weak self] in self?.editPage() }
    canvas.button("重新检查", "", 198, 480, 138) { [weak self] in self?.inspect() }
    canvas.button("返回首页", "house", 644, 480, 160) { [weak self] in self?.start() }
  }
}
