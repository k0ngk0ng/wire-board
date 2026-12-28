import AppKit
import UniformTypeIdentifiers

extension Studio {
  func workbench() {
    reset()
    header.button("  工程", "square.grid.2x2", 14, 12, 94) { [weak self] in self?.home() }
    header.button("  保存", "square.and.arrow.down", 120, 12, 90) { [weak self] in self?.save() }
    header.button("  重新载入", "arrow.clockwise", 222, 12, 114) { [weak self] in self?.refresh() }
    header.button("  打开方式 ▾", "arrow.up.right.square", 348, 12, 138) { [weak self] in
      self?.openWith()
    }
    header.button("  试运行", "play.fill", 506, 12, 108, true) { [weak self] in self?.play() }
    header.button("  检查", "checkmark.shield", 626, 12, 92) { [weak self] in self?.check() }
    header.button("  提交审核", "paperplane", 730, 12, 120) { [weak self] in self?.openReview() }
    header.button("项目中心", "slider.horizontal.3", 858, 12, 103) { [weak self] in self?.openCenter() }
    heading = side.label("工程", 17, 13, 127, 16, ink, true)
    side.button("", "doc.badge.plus", 148, 6, 33) { [weak self] in self?.newSource() }.toolTip =
      "新建源码文件"
    side.button("", "photo", 185, 6, 33) { [weak self] in self?.image() }.toolTip = "添加图片"
    search.placeholderString = "查找文件"
    search.stringValue = ""
    search.target = self
    search.action = #selector(filter)
    side.add(search, 13, 46, 204, 28)
    if table.tableColumns.isEmpty {
      let c = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("files"))
      c.width = 205
      table.addTableColumn(c)
    }
    table.delegate = files
    table.dataSource = files
    table.rowHeight = 24
    table.headerView = nil
    table.style = .sourceList
    table.backgroundColor = gray(12)
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    list = side.add(NSScrollView(), 7, 88, 215, 440)
    list.hasVerticalScroller = true
    list.documentView = table
    list.drawsBackground = false
    files.onSelect = { [weak self] p in
      guard let s = self, !s.updating, p != s.file else { return }
      if s.busy || !s.discard() {
        s.selectFile()
        return
      }
      s.read(p)
    }
    location = body.label("", 16, 12, 380, 13, ink, true)
    contents = body.text(editor, 0, 42, 500, 480, true, true)
    editor.delegate = self
    inspector.label("AI 协作", 16, 15, 225, 16, ink, true)
    mode.removeAllItems()
    mode.addItems(withTitles: ["实现需求", "解决问题", "补充测试"])
    inspector.add(mode, 13, 46, 244, 29)
    inspector.label("这次希望 AI 做什么？", 16, 89, 242, 12, dim)
    inspector.text(goal, 14, 112, 242, 100)
    inspector.button("  复制 AI 任务", "doc.on.doc", 14, 226, 242, true) { [weak self] in self?.task() }
    inspector.button("  用其他应用打开…", "arrow.up.right.square", 14, 271, 242) { [weak self] in
      self?.external()
    }
    inspector.label("输出", 16, 336, 145, 14, ink, true)
    indicator = inspector.label("", 142, 338, 108, 12, blue)
    indicator.alignment = .right
    console = inspector.text(output, 14, 370, 242, 150, false)
    say("AI 可直接修改此目录。切回工作室时会重新读取已保存的文件。")
    place()
  }
  func display(_ obj: Record) {
    source = obj["source"] as? String ?? ""
    title = obj["name"] as? String ?? ""
    if title.isEmpty { title = "工作室工程" }
    main.title = title + " — 乐境工作室"
    heading.stringValue = title
    let names = obj["files"] as? [String] ?? []
    let editable = obj["editable"] as? [String] ?? []
    all = editable + names.filter { !editable.contains($0) }
    indicator.stringValue = "改动 \((obj["changed"] as? [String])?.count ?? 0) 项"
    filter()
    let first = "games/" + source + "/server/module.go"
    let target = names.contains(file) ? file : (names.contains(first) ? first : "studio.json")
    read(target)
  }
  @objc func filter() {
    updating = true
    let query = search.stringValue
    files.entries = all.filter { query.isEmpty || $0.localizedCaseInsensitiveContains(query) }
    table.reloadData()
    updating = false
    selectFile()
  }
  func selectFile() {
    updating = true
    if let index = files.entries.firstIndex(of: file) {
      table.selectRowIndexes(IndexSet(integer: index), byExtendingSelection: false)
      table.scrollRowToVisible(index)
    } else {
      table.deselectAll(nil)
    }
    updating = false
  }
  func read(_ name: String) {
    run("read", ["path": name]) { result in
      let key = result["key"] as? String ?? ""
      if name != self.file || key != self.stamp || self.dirty {
        self.file = name
        self.stamp = key
        self.saved = result["text"] as? String ?? ""
        self.editor.string = self.saved
        self.editor.undoManager?.removeAllActions()
        self.editor.isEditable = result["editable"] as? Bool == true
        self.editor.setSelectedRange(NSRange(location: 0, length: 0))
        self.editor.scrollToBeginningOfDocument(nil)
        self.dirty = false
        self.tint()
      }
      self.selectFile()
      self.pathLabel()
      self.exercise()
    }
  }
  func pathLabel() {
    location.stringValue = (dirty ? "●  " : "") + file + (editor.isEditable ? "" : "     只读")
    main.isDocumentEdited = dirty
  }
  func textDidChange(_ note: Notification) {
    dirty = editor.string != saved
    pathLabel()
    if !editor.hasMarkedText() { tint() }
  }
  func tint() {
    guard let store = editor.textStorage, store.length < 130000 else { return }
    let string = editor.string
    let range = NSRange(location: 0, length: store.length)
    let rules: [(String, NSColor)] = [
      (
        "\\b(func|return|switch|case|default|type|struct|const|var|let|if|else|for|range|break|true|false|nil|import|package|export|from|function|interface|async|await)\\b",
        NSColor.systemPurple.blended(withFraction: 0.4, of: ink) ?? ink
      ),
      ("\\b[0-9]+\\b", NSColor.systemOrange),
      ("\\b[A-Z][A-Za-z0-9_]+\\b", blue),
      ("\"[^\"\\n]*\"|'[^'\\n]*'", NSColor.systemMint),
    ]
    store.beginEditing()
    store.addAttribute(.foregroundColor, value: ink, range: range)
    for (name, color) in rules {
      if let regex = try? NSRegularExpression(pattern: name) {
        for result in regex.matches(in: string, range: range) {
          store.addAttribute(.foregroundColor, value: color, range: result.range)
        }
      }
    }
    store.endEditing()
  }
  @objc func refresh() {
    if center == nil && !dir.isEmpty && !busy && discard() { run("open") { self.display($0) } }
  }
  func afterSave(_ done: @escaping () -> Void) {
    if busy || dir.isEmpty || center != nil { return }
    if !dirty {
      done()
      return
    }
    let text = editor.string
    run("save", ["path": file, "base": stamp, "body": text]) { r in
      self.stamp = r["key"] as! String
      self.saved = text
      self.dirty = self.editor.string != text
      self.pathLabel()
      self.say("已保存 " + self.file)
      if !self.dirty { done() }
    }
  }
  @objc func save() { afterSave { self.refresh() } }
  @objc func newSource() {
    afterSave {
      let panel = NSAlert()
      panel.messageText = "新建源码文件"
      panel.informativeText = "输入文件路径，例如 server/rules.go 或 web/Panel.tsx。"
      let name = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 28))
      name.stringValue = "web/Panel.tsx"
      panel.accessoryView = name
      panel.addButton(withTitle: "创建")
      panel.addButton(withTitle: "取消")
      panel.window.initialFirstResponder = name
      if panel.runModal() == .alertFirstButtonReturn {
        self.run("add", ["path": name.stringValue]) { r in
          self.file = r["path"] as! String
          self.stamp = ""
          self.search.stringValue = ""
          self.refresh()
        }
      }
    }
  }
  @objc func image() {
    afterSave {
      let p = NSOpenPanel()
      p.allowedContentTypes = [.png, .jpeg, .webP]
      p.prompt = "添加图片"
      p.message = "仅添加你有权随工程按 MITNC-1.0 分发的图片。"
      if p.runModal() == NSApplication.ModalResponse.OK, let url = p.url {
        self.run("image", ["archive": url.path, "license": "MITNC-1.0"]) { r in
          self.say("图片已登记到 studio.json\n" + (r["path"] as? String ?? ""))
          self.refresh()
        }
      }
    }
  }
  @objc func task() {
    if dir.isEmpty { return }
    afterSave {
      let field: Record = [
        "goal": self.goal.string,
        "intent": ["develop", "fix", "test"][max(0, self.mode.indexOfSelectedItem)],
        "path": self.file,
      ]
      self.run("prompt", field) { r in
        let text = r["text"] as? String ?? ""
        if self.example == nil {
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(text, forType: .string)
        }
        self.say("已生成任务，粘贴到你自己的 AI 中即可。\n\n" + text)
        if self.example != nil {
          self.checkState["prompt"] = text.contains("server/module.go")
          self.play()
        }
      }
    }
  }
  @objc func check() {
    afterSave {
      self.preview?.window.close()
      self.say("正在编译规则和界面，测试电脑对局…")
      self.run("check") { r in
        let steps = r["moves"] as? Int ?? 0
        self.say(
          "本机检查通过\n\n电脑对局完成 \(steps) 步。\n点击「提交审核」，即可在工作室完成平台复验与送审。\n\nSHA-256\n"
            + (r["digest"] as? String ?? ""))
      }
    }
  }
  @objc func exportZip() {
    afterSave {
      let panel = NSSavePanel()
      panel.allowedContentTypes = [.zip]
      panel.nameFieldStringValue = "Joyverse-" + self.source + ".zip"
      if panel.runModal() == NSApplication.ModalResponse.OK, let file = panel.url {
        self.run("export", ["archive": file.path]) { r in
          self.say("已导出工程包\n" + file.path + "\n\nSHA-256\n" + (r["digest"] as? String ?? ""))
        }
      }
    }
  }
  @objc func play() {
    afterSave {
      self.preview?.window.close()
      self.say("正在构建本机预览…")
      self.run("play") { r in
        let preview = Preview(self)
        self.preview = preview
        preview.start(r)
        self.say("已在独立窗口试运行当前工程。修改后再次点击试运行即可重新构建。")
      }
    }
  }
}
