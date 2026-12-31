import AppKit

extension Studio {
  @objc func openCenter() { showCenter {} }
  func closeCenter() {
    center?.resize = nil
    center?.removeFromSuperview()
    centerChanged = nil
    #if STUDIO_TEST
      testSettings = nil
    #endif
    center = nil
    main.makeFirstResponder(editor)
  }
  func showCenter(_ ready: @escaping () -> Void) {
    afterSave {
      self.run("overview") { info in
        self.renderCenter(info)
        ready()
      }
    }
  }
  func renderCenter(_ info: Record) {
    guard let spec = info["spec"] as? Record, let stamp = info["key"] as? String else { return }
    center?.removeFromSuperview()
    let screen = root.add(Surface(), 0, 0, root.bounds.width, root.bounds.height)
    center = screen
    screen.fill(gray(18))
    let form = screen.add(Surface(), 0, 0, 936, 598)
    func layout() {
      form.frame.origin = NSPoint(
        x: floor((screen.bounds.width - 936) / 2), y: floor((screen.bounds.height - 598) / 2))
    }
    screen.resize = { [weak screen, weak form] in
      guard let screen = screen, let form = form else { return }
      form.frame.origin = NSPoint(
        x: floor((screen.bounds.width - 936) / 2), y: floor((screen.bounds.height - 598) / 2))
    }
    layout()
    form.label("项目中心", 0, 4, 205, 24, ink, true)
    form.label(title, 145, 12, 568, 15, dim)
    form.button("返回开发", "chevron.left", 814, 0, 122) { [weak self] in
      guard self?.discard() == true else { return }
      self?.closeCenter()
    }
    let left = form.add(Surface(), 0, 52, 560, 545)
    let right = form.add(Surface(), 578, 52, 358, 545)
    left.fill(gray(26), 12)
    right.fill(gray(26), 12)
    left.label("基本配置", 20, 18, 250, 17, ink, true)
    var inputs = [String: NSTextField]()
    func field(_ key: String, _ label: String, _ x: CGFloat, _ y: CGFloat, _ value: String? = nil) {
      left.label(label, x, y, 250, 12, dim)
      let entry = left.add(NSTextField(), x, y + 22, 252, 30)
      entry.font = .systemFont(ofSize: 14)
      entry.bezelStyle = .roundedBezel
      entry.stringValue = value ?? (spec[key] as? String ?? "")
      inputs[key] = entry
    }
    field("title", "作品名称", 20, 54)
    field("id", "作品 ID", 288, 54)
    field("version", "版本", 20, 118)
    field(
      "players", "支持人数（用逗号分隔）", 288, 118,
      (spec["players"] as? [Int] ?? []).map(String.init).joined(separator: ", "))
    left.label("游戏封面", 20, 185, 100, 12, dim)
    let defaultCover = info["coverMode"] as? String == "template" ? "沿用模板封面" : "默认封面"
    let pictures = (spec["artwork"] as? Record)?.keys.filter {
      ["png", "jpg", "jpeg", "webp"].contains(URL(fileURLWithPath: $0).pathExtension.lowercased())
    } ?? []
    let covers = [""] + pictures.sorted()
    let menu = left.add(NSPopUpButton(), 20, 205, 398, 30)
    menu.addItems(
      withTitles: covers.map {
        $0.isEmpty ? defaultCover : URL(fileURLWithPath: $0).lastPathComponent
      })
    menu.selectItem(at: covers.firstIndex(of: spec["cover"] as? String ?? "") ?? 0)
    left.label("已登记图片", 437, 211, 98, 12, dim)
    func area(_ key: String, _ label: String, _ y: CGFloat, _ h: CGFloat) -> NSTextView {
      left.label(label, 20, y, 503, 12, dim)
      let v = NSTextView()
      left.text(v, 20, y + 20, 520, h)
      v.string = spec[key] as? String ?? ""
      return v
    }
    let description = area("description", "作品介绍", 243, 43)
    let guide = area("guide", "玩法速查", 315, 50)
    let brief = area("brief", "给 AI 的任务书 · 随工程保留", 394, 65)
    func values() -> [String] {
      inputs.keys.sorted().map { inputs[$0]?.stringValue ?? "" } + [
        description.string, guide.string, brief.string, String(menu.indexOfSelectedItem),
      ]
    }
    let initial = values()
    centerChanged = { values() != initial }
    let saveSettings = left.button("  保存配置", "checkmark", 398, 495, 142, true) { [weak self] in
      guard let self = self else { return }
      var data = spec
      for (key, f) in inputs {
        data[key] = f.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
      }
      let values = (inputs["players"]?.stringValue ?? "").components(
        separatedBy: CharacterSet(charactersIn: ",，、 ")
      ).filter { !$0.isEmpty }
      data["players"] = values.map { Int($0) ?? 0 }
      data["description"] = description.string
      data["guide"] = guide.string
      data["brief"] = brief.string
      data["cover"] = covers[menu.indexOfSelectedItem]
      self.run("configure", ["base": stamp, "body": json(data)]) { _ in
        self.closeCenter()
        self.refresh()
        self.say("已保存配置。请重新检查工程。")
      }
    }
    #if STUDIO_TEST
      testSettings = {
        inputs["title"]?.stringValue = "工作室验收"
        saveSettings.performClick(nil)
      }
    #endif
    right.label("测试与发布", 20, 18, 240, 17, ink, true)
    let checked = info["checked"] as? Bool == true
    let issue = info["issue"] as? String ?? ""
    let only = info["sourceOnly"] as? Bool == true
    let supported = !only
    let rows = [
      ("工程与许可", issue.isEmpty ? (only ? "源码工程" : "完整") : "需修正"),
      ("编译与电脑对局", supported ? (checked ? "本机通过" : "待检查") : "仅供编辑"),
      ("导出工程包", checked || only ? "可导出" : "待检查"),
    ]
    for (i, row) in rows.enumerated() {
      let y = CGFloat(58 + 34 * i)
      right.label(row.0, 20, y, 176, 14)
      right.label(row.1, 194, y, 140, 13, dim).alignment = .right
    }
    let message = issue.isEmpty ? (info["diagnostic"] as? String ?? "") : issue
    let status = right.label(
      message.isEmpty
        ? (supported ? "提交时自动检查。ZIP 可用于备份或迁移。" : (info["limitation"] as? String ?? "仅供编辑"))
        : message, 20, 155,
      316, 12, dim)
    status.toolTip = status.stringValue
    right.button("试运行", "play.fill", 20, 185, 96) { [weak self] in
      guard self?.discard() == true else { return }
      self?.closeCenter()
      self?.play()
    }.isEnabled = supported
    right.button("检查", "checkmark.shield", 124, 185, 91, !checked) { [weak self] in
      guard self?.discard() == true else { return }
      self?.closeCenter()
      self?.check()
    }.isEnabled = supported
    right.button("导出 ZIP", "shippingbox", 223, 185, 115, checked) { [weak self] in
      guard self?.discard() == true else { return }
      self?.closeCenter()
      self?.exportZip()
    }.isEnabled = checked || only
    right.button("  提交审核与查看进度", "paperplane", 20, 232, 318, true) { [weak self] in
      self?.openReview()
    }.isEnabled = supported && issue.isEmpty
    right.label("本机版本", 20, 302, 150, 17, ink, true)
    let history = info["history"] as? [Record] ?? []
    let versions = right.add(NSPopUpButton(), 20, 347, 318, 32)
    versions.addItems(
      withTitles: history.map {
        ($0["version"] as? String ?? "") + "   ·   "
          + String(($0["digest"] as? String ?? "").prefix(12))
      })
    if history.isEmpty {
      versions.addItem(withTitle: "暂无快照")
      versions.isEnabled = false
    }
    right.label("恢复为新工程，当前目录保留。", 20, 391, 310, 13, dim)
    right.button("保存快照", "square.and.arrow.down", 20, 432, 144, checked) { [weak self] in
      guard let self = self else { return }
      if self.centerChanged?() == true {
        self.alert("请先保存配置并重新检查")
        return
      }
      self.run("snapshot") { _ in self.run("overview") { self.renderCenter($0) } }
    }.isEnabled = checked
    right.button("恢复为副本", "clock.arrow.circlepath", 174, 432, 164) { [weak self] in
      guard let self = self, let dest = self.chooseDirectory("为副本选择位置"),
        let hash = history[versions.indexOfSelectedItem]["digest"] as? String
      else { return }
      self.enter("restore", ["path": hash, "archive": dest])
    }.isEnabled = !history.isEmpty
    right.label("快照按作品 ID 和版本号保留，检查通过后可保存。", 20, 490, 320, 12, dim)
  }
}
