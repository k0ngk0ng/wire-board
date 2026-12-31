import AppKit

#if STUDIO_TEST
  func writeTrialFile(_ value: Data, to destination: URL) throws {
    let file = destination.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
    try value.write(to: file, options: .withoutOverwriting)
    if rename(file.path, destination.path) != 0 {
      let error = NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
      try? FileManager.default.removeItem(at: file)
      throw error
    }
  }
#endif

extension Studio {
  var welcomeDone: Bool {
    if let example = example {
      return FileManager.default.fileExists(
        atPath: example.appendingPathComponent("welcome.done").path)
    }
    return UserDefaults.standard.bool(forKey: "studio.welcome.done")
  }
  func beginWelcome() {
    var returning = !recent().isEmpty
    #if STUDIO_TEST
      if example != nil {
        returning = ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "upgrade"
      }
    #endif
    if !welcomeDone && !returning { showWelcome() }
  }
  @objc func showWelcome() {
    guard simple == nil, !busy, welcome == nil, center == nil, !templates.isEmpty else { return }
    if !dir.isEmpty { home() }
    guard dir.isEmpty else { return }
    let guide = Welcome(self)
    welcome = guide
    for view in root.subviews { view.isHidden = true }
    root.addSubview(guide)
    guide.frame = root.bounds
    main.makeFirstResponder(guide.next)
  }
  func finishWelcome() {
    guard let guide = welcome else { return }
    guide.removeFromSuperview()
    welcome = nil
    for view in root.subviews { view.isHidden = false }
    place()
    #if STUDIO_TEST
      if let example = example {
        do {
          try writeTrialFile(Data("1".utf8), to: example.appendingPathComponent("welcome.done"))
        } catch { failTest(error.localizedDescription) }
        return
      }
    #endif
    UserDefaults.standard.set(true, forKey: "studio.welcome.done")
  }
}

final class Welcome: Surface {
  unowned let app: Studio
  let card = Surface(), rail = Surface(), page = Surface()
  let nameField = NSTextField(), brief = NSTextView(), template = NSPopUpButton()
  var next: Control!, back: Control!, skip: Control!
  var message = NSTextField(), path = NSTextField()
  var step = 0, choice = 0
  var folder = ""
  var selectedTool: Destination?
  let games: [Record]
  var source: String {
    if choice == 2 { return games[template.indexOfSelectedItem]["source"] as? String ?? "" }
    return ["blank", "turnbased", "", "realtime"][choice]
  }
  var limited: Bool {
    app.templates.first { ($0["source"] as? String) == source }?["limited"] as? Bool ?? true
  }
  init(_ studio: Studio) {
    app = studio
    games = studio.games
    super.init(frame: .zero)
    fill(gray(12))
    add(card, 0, 0, 924, 562).fill(gray(25), 16)
    card.layer?.masksToBounds = true
    card.add(rail, 0, 0, 310, 562).fill(gray(32))
    card.add(page, 310, 0, 614, 562)
    template.addItems(
      withTitles: games.map {
        ($0["title"] as? String ?? "") + (($0["limited"] as? Bool) == true ? " · 仅供编辑" : "")
      })
    nameField.placeholderString = "例如，星河对弈"
    nameField.font = .systemFont(ofSize: 16)
    nameField.bezelStyle = .roundedBezel
    nameField.setAccessibilityLabel("游戏名称")
    brief.setAccessibilityLabel("AI 任务书")
    template.setAccessibilityLabel("选择游戏模板")
    resize = { [weak self] in
      guard let self = self else { return }
      self.card.frame.origin = NSPoint(
        x: floor((self.bounds.width - 924) / 2), y: floor((self.bounds.height - 562) / 2))
    }
    render()
  }
  required init?(coder: NSCoder) { fatalError() }
  func choose(_ index: Int) {
    if app.busy { return }
    choice = index
    render()
  }
  var folderCaption: String {
    let path = folder.replacingOccurrences(
      of: NSHomeDirectory() + "/", with: "~/", options: .anchored)
    return path.count > 43 ? "…  /  " + URL(fileURLWithPath: folder).lastPathComponent : path
  }
  func selectFolder(_ dest: String) {
    folder = dest
    path.stringValue = folderCaption
    path.toolTip = dest
    message.stringValue = ""
  }
  func advance() {
    if app.busy { return }
    if step == 1 {
      let title = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
      if title.isEmpty || title.unicodeScalars.count > 32 {
        message.stringValue = "请填写 1 至 32 个字的游戏名称。"
        app.main.makeFirstResponder(nameField)
        return
      }
      if brief.string.unicodeScalars.count > 4000 {
        message.stringValue = "请将 AI 任务书缩短到 4000 字以内。"
        app.main.makeFirstResponder(brief)
        return
      }
      if folder.isEmpty {
        message.stringValue = "请选择工程的保存位置。"
        return
      }
    }
    if step == 2 {
      app.enter(
        "create",
        [
          "source": source, "dir": folder,
          "welcome": ["title": nameField.stringValue, "brief": brief.string],
        ])
      return
    }
    step += 1
    render()
    if step == 1 { app.main.makeFirstResponder(nameField) }
  }
  func render() {
    for v in rail.subviews + page.subviews { v.removeFromSuperview() }
    let logo = rail.add(NSImageView(), 26, 30, 50, 50)
    logo.image = NSApp.applicationIconImage
    rail.label("乐境工作室", 87, 29, 207, 21, ink, true)
    rail.label("JOYVERSE   /   STUDIO", 88, 62, 205, 11, blue, true)
    let names = ["选择起点", "设置工程", "打开方式"]
    let art = ["gomoku", "chess", "nineball"]
    for i in 0...2 {
      let y = CGFloat(131 + 63 * i)
      let dot = rail.add(Surface(), 34, y, 30, 30)
      dot.fill(i <= step ? blue : gray(56), 15)
      let label = dot.label(
        i < step ? "✓" : String(i + 1), 0, 4, 30, 14, i <= step ? gray(12) : ink, true)
      label.alignment = .center
      rail.label(names[i], 80, y + 2, 198, 16, i == step ? ink : dim, i == step)
      if i < 2 { rail.add(Surface(), 48, y + 35, 2, 23).fill(i < step ? blue : gray(64)) }
    }
    let artName = step > 0 && choice == 2 ? source : art[step]
    let picture = rail.add(NSImageView(), 0, 378, 310, 184)
    picture.image = NSImage(
      contentsOf: base.appendingPathComponent("templates/" + artName + ".png"))
    picture.imageScaling = .scaleProportionallyUpOrDown
    page.label(["创建你的第一款游戏", "给游戏起个名字", "用什么打开工程？"][step], 36, 30, 536, 26, ink, true)
    page.add(Surface(), 36, 479, 542, 1).fill(gray(54))
    skip = page.button("跳过向导", "", 36, 503, 98) { [weak self] in
      guard let self = self, !self.app.busy else { return }
      self.app.finishWelcome()
    }
    back = page.button("上一步", "chevron.left", 324, 503, 106) { [weak self] in
      guard let self = self, !self.app.busy else { return }
      self.step = max(0, self.step - 1)
      self.render()
    }
    back.isHidden = step == 0
    next = page.button(step == 2 ? "创建工程" : "下一步", "", 442, 503, 136, true) { [weak self] in
      self?.advance()
    }
    if step == 0 { startPage() }
    if step == 1 { detailsPage() }
    if step == 2 { toolsPage() }
  }
  func option(
    _ title: String, _ detail: String, _ icon: String, _ y: CGFloat, _ active: Bool,
    _ action: @escaping () -> Void
  ) {
    let row = page.add(Surface(), 36, y, 542, 69)
    row.fill(active ? gray(40) : gray(33), 10)
    row.layer?.borderWidth = active ? 1.5 : 1
    row.layer?.borderColor = (active ? blue : gray(51)).cgColor
    let symbol = row.add(NSImageView(), 18, 21, 27, 27)
    symbol.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil)
    symbol.contentTintColor = active ? blue : dim
    symbol.imageScaling = .scaleProportionallyUpOrDown
    row.label(title, 60, 10, 426, 16, ink, true)
    row.label(detail, 60, 36, 435, 13, dim)
    let tick = row.add(NSImageView(), 500, 23, 22, 22)
    tick.image = NSImage(
      systemSymbolName: active ? "checkmark.circle.fill" : "circle", accessibilityDescription: nil)
    tick.contentTintColor = active ? blue : dim
    tick.imageScaling = .scaleProportionallyUpOrDown
    let hit = row.add(Control(), 0, 0, 542, 69)
    hit.title = ""
    hit.isBordered = false
    hit.target = hit
    hit.action = #selector(Control.tap)
    hit.clicked = action
    hit.setAccessibilityLabel(title + "，" + detail)
    hit.setAccessibilityValue(active ? "已选中" : "未选中")
    hit.toolTip = detail
  }
  func startPage() {
    let tiles = [
      ("空白工程", "保留平台接口、测试骨架和 AI 指引，自己定义玩法。", "doc.badge.plus"),
      ("回合制示例", "从双人取石开始，试试轮流操作和电脑对战。", "arrow.triangle.2.circlepath"),
      ("从现有游戏改编", "选择一款游戏，复制完整的规则、界面和素材。", "square.grid.2x2"),
      ("即时游戏框架", "方向键或触屏移动，和电脑竞速。", "timer"),
    ]
    for (i, t) in tiles.enumerated() {
      option(t.0, t.1, t.2, 94 + CGFloat(i * 80), choice == i) { [weak self] in self?.choose(i) }
    }
    page.label("已有工程？", 36, 433, 90, 14, dim)
    page.button("  打开文件夹", "folder", 126, 426, 141) { [weak self] in self?.app.open() }
    page.button("  导入 ZIP", "square.and.arrow.down", 279, 426, 130) { [weak self] in
      self?.app.importZip()
    }
  }
  func detailsPage() {
    if choice == 2 {
      page.label("游戏模板", 36, 88, 115, 14, dim)
      page.add(template, 144, 81, 436, 32)
    } else {
      page.label(
        app.templates.first { ($0["source"] as? String) == source }?["title"] as? String ?? "", 36,
        86, 535, 14, blue, true)
    }
    page.label("游戏名称", 36, 133, 500, 14, ink, true)
    page.add(nameField, 36, 161, 542, 36)
    page.label("保存位置", 36, 211, 100, 14, ink, true)
    page.label("将在所选目录内新建独立文件夹", 128, 213, 422, 12, dim)
    path = page.label(folder.isEmpty ? "尚未选择文件夹" : folderCaption, 36, 247, 408, 14, dim)
    path.toolTip = folder
    page.button("选择文件夹…", "", 450, 238, 128) { [weak self] in
      if let dest = self?.app.chooseDirectory("选择保存位置") { self?.selectFolder(dest) }
    }
    page.label("AI 任务书", 36, 298, 96, 14, ink, true)
    page.label("选填，随工程保存。请勿填写密钥。", 128, 300, 440, 12, dim)
    page.text(brief, 36, 327, 542, 98)
    message = page.label("", 36, 442, 542, 13, ink, true)
  }
  func toolsPage() {
    let title = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    page.label(
      title + "   /   "
        + (app.templates.first { ($0["source"] as? String) == source }?["title"] as? String ?? ""),
      36, 83, 542, 14, dim)
    let list = app.destinations()
    if let selected = selectedTool {
      selectedTool = list.first {
        $0.name == selected.name && $0.tool == selected.tool && $0.app == selected.app
      }
    }
    let holder = page.add(NSScrollView(), 36, 125, 542, 232)
    holder.hasVerticalScroller = true
    holder.autohidesScrollers = true
    holder.drawsBackground = false
    let grid = Surface()
    grid.frame = NSRect(x: 0, y: 0, width: 523, height: CGFloat((list.count + 2) / 2 * 55))
    holder.documentView = grid
    for (i, tool) in ([nil] + list.map { Optional($0) }).enumerated() {
      let name = tool?.name ?? "工作室编辑器"
      let selected = tool?.name == selectedTool?.name
      let b = grid.button(
        "  " + name,
        tool == nil
          ? "chevron.left.forwardslash.chevron.right"
          : tool?.tool != nil ? "terminal" : "arrow.up.right.square", CGFloat(i % 2) * 266,
        CGFloat(i / 2) * 55, 256, selected
      ) { [weak self] in
        self?.selectedTool = tool
        self?.render()
      }
      b.frame.size.height = 45
      if selected { grid.scrollToVisible(b.frame) }
      if let u = tool?.app, let icon = NSWorkspace.shared.icon(forFile: u.path).copy() as? NSImage {
        icon.size = NSSize(width: 21, height: 21)
        b.image = icon
      }
      b.setAccessibilityValue(selected ? "已选中" : "未选中")
    }
    next.title = selectedTool == nil ? "创建工程" : "创建并打开"
    next.attributedTitle = NSAttributedString(
      string: next.title, attributes: [.font: next.font!, .foregroundColor: gray(12)])
    page.label(limited ? "此模板目前仅供编辑" : "试运行   →   检查   →   导出 ZIP", 36, 378, 542, 16, ink, true)
    page.label("可随时切换「打开方式」。使用「复制 AI 任务」后再交给自己的 AI。", 36, 417, 542, 13, dim)
  }
}
