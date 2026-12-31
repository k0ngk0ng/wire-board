import AppKit
import UniformTypeIdentifiers

extension Studio {
  func workbench() {
    reset()
    workspace = Workspace(self)
    output.string = ""
    place()
  }
  @objc func toggleAI() { workspace?.showAI(!(workspace?.ai ?? false)) }
  func textViewDidChangeSelection(_ notification: Notification) {
    if notification.object as? NSTextView === editor { workspace?.select() }
  }
  func display(_ obj: Record) {
    source = obj["source"] as? String ?? ""
    title = obj["name"] as? String ?? ""
    if title.isEmpty { title = "工作室工程" }
    updateTitle()
    heading.stringValue = title
    let names = obj["files"] as? [String] ?? []
    let editable = obj["editable"] as? [String] ?? []
    all = editable + names.filter { !editable.contains($0) }
    workspace?.update(obj)
    filter()
    let first = "games/" + source + "/server/module.go"
    let other = editable.first {
      $0.hasPrefix("games/" + source + "/server/") && $0.hasSuffix(".go")
    }
    let target =
      names.contains(file) ? file : (names.contains(first) ? first : other ?? "studio.json")
    read(target)
  }
  @objc func filter() {
    updating = true
    if let bench = workspace {
      let query = search.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
      files.entries = []
      files.headers = [:]
      for section in bench.groups {
        guard let names = section["files"] as? [String], let key = section["key"] as? String,
          let label = section["title"] as? String
        else { continue }
        let options = names.filter {
          (bench.scope.selectedSegment == 0 || bench.changed.contains($0))
            && (query.isEmpty || $0.localizedCaseInsensitiveContains(query))
        }
        if options.isEmpty { continue }
        let folded =
          bench.collapsed.contains(key) && query.isEmpty && bench.scope.selectedSegment == 0
        files.headers["#" + key] = (label, options.count, folded)
        files.entries.append("#" + key)
        if !folded { files.entries.append(contentsOf: options) }
      }
      bench.empty.stringValue =
        bench.scope.selectedSegment == 1 && query.isEmpty ? "暂无改动" : "没有匹配的文件"
      bench.empty.isHidden = !files.entries.isEmpty
    }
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
        self.workspace?.gutter.load(self.editor)
      }
      self.selectFile()
      self.pathLabel()
      self.exercise()
    }
  }
  func pathLabel() {
    let short = file.replacingOccurrences(
      of: "^games/[^/]+/", with: "", options: .regularExpression)
    location.stringValue =
      (dirty ? "●  " : "") + short.components(separatedBy: "/").joined(separator: "   /   ")
    location.toolTip = file
    workspace?.assistantFile.stringValue = short
    workspace?.lang.stringValue =
      [
        "go": "Go", "tsx": "TSX", "ts": "TypeScript", "css": "CSS", "json": "JSON",
        "md": "Markdown",
      ][(file as NSString).pathExtension] ?? (file as NSString).pathExtension.uppercased()
    workspace?.save.isEnabled = editor.isEditable
    workspace?.save.alphaValue = editor.isEditable ? 1 : 0.5
    workspace?.select()
    if inspectionID.isEmpty && workspace?.previewOnly == false {
      workspace?.notice.stringValue = dirty ? "尚未保存" : editor.isEditable ? "已保存" : "只读"
    }
    main.isDocumentEdited = dirty
  }
  func textDidChange(_ note: Notification) {
    workspace?.gutter.load(editor)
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
    if simple != nil { return }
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
  func artworkTerms() -> Record? {
    let ask = NSAlert()
    ask.messageText = "图片许可"
    ask.informativeText = "请确认可以随工程分发这张图片。"
    ask.addButton(withTitle: "按 MITNC-1.0 分发")
    ask.addButton(withTitle: "保留原权利声明")
    ask.addButton(withTitle: "取消")
    switch ask.runModal() {
    case .alertFirstButtonReturn: return ["license": "MITNC-1.0"]
    case .alertSecondButtonReturn: break
    default: return nil
    }
    let attribution = NSAlert()
    attribution.messageText = "登记原图"
    attribution.informativeText = "保留原权利人的声明，工程代码许可不适用于该图片。"
    let source = NSTextField(frame: NSRect(x: 0, y: 108, width: 380, height: 26))
    source.placeholderString = "图片来源（最多 512 字）"
    let notice = NSTextField(frame: NSRect(x: 0, y: 0, width: 380, height: 94))
    notice.placeholderString = "原权利声明（最多 1500 字）"
    notice.cell?.wraps = true
    let form = NSView(frame: NSRect(x: 0, y: 0, width: 380, height: 134))
    form.addSubview(source)
    form.addSubview(notice)
    attribution.accessoryView = form
    attribution.addButton(withTitle: "确认登记")
    attribution.addButton(withTitle: "取消")
    guard attribution.runModal() == .alertFirstButtonReturn else { return nil }
    return [
      "license": "LicenseRef-User-Provided", "artworkSource": source.stringValue,
      "artworkNotice": notice.stringValue,
    ]
  }

  @objc func image() {
    afterSave {
      let p = NSOpenPanel()
      p.allowedContentTypes = [.png, .jpeg, .webP]
      p.prompt = "添加图片"
      if p.runModal() == NSApplication.ModalResponse.OK, let url = p.url, var fields = self.artworkTerms() {
        fields["archive"] = url.path
        self.run("image", fields) { r in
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
