import AppKit

extension Studio {
  @objc func upgradeFixedSDK() {
    guard !busy, !dir.isEmpty else { return }
    if !inspectionID.isEmpty && inspectionDir == dir {
      alert("请先完成或取消当前工程的检查。")
      return
    }
    if preview != nil {
      alert("请先关闭试运行窗口。")
      return
    }
    if center != nil {
      alert("请先保存并关闭项目设置。")
      return
    }
    if let page = simple, !page.waitingID.isEmpty {
      showTransfer()
      return
    }
    afterSave {
      let directory = self.dir
      self.run("migration_preview") { data in
        guard self.dir == directory else { return }
        self.reviewSDKMigration(data, directory)
      }
    }
  }

  func migrationDialog(_ title: String, _ diff: String, _ buttons: [String]) -> NSApplication.ModalResponse {
    let dialog = NSAlert()
    dialog.messageText = title
    dialog.informativeText = "仅更新已核对的 SDK 固定文件。任务书、版本、作者规则、游戏、素材和测试保持原样。"
    let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 730, height: 420))
    let text = NSTextView(frame: scroll.bounds)
    text.isEditable = false
    text.isSelectable = true
    text.font = .monospacedSystemFont(ofSize: 11.5, weight: .regular)
    text.isVerticallyResizable = true
    text.minSize = scroll.bounds.size
    text.maxSize = NSSize(width: 730, height: CGFloat.greatestFiniteMagnitude)
    text.textContainer?.containerSize = NSSize(width: 710, height: CGFloat.greatestFiniteMagnitude)
    text.textContainer?.widthTracksTextView = true
    text.textContainerInset = NSSize(width: 10, height: 10)
    text.autoresizingMask = [.width]
    scroll.documentView = text
    text.string = diff
    text.sizeToFit()
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = true
    dialog.accessoryView = scroll
    for title in buttons { dialog.addButton(withTitle: title) }
    return dialog.runModal()
  }

  func reviewSDKMigration(_ data: Record, _ directory: String) {
    guard let plan = data["plan"] as? Record,
      let changes = plan["changes"] as? [Record],
      let sourceDigest = plan["sourceDigest"] as? String
    else { alert("SDK 迁移计划无效。"); return }
    let canUndo = data["undoAvailable"] as? Bool == true
    if changes.isEmpty {
      if canUndo { reviewSDKUndo(data, directory) }
      else { alert(data["undoNotice"] as? String ?? "SDK 固定文件已是当前版本。") }
      return
    }
    let buttons = canUndo ? ["应用升级", "查看撤销差异", "取消"] : ["应用升级", "取消"]
    let choice = migrationDialog("升级固定 SDK 文件 · \(changes.count) 项", data["diff"] as? String ?? "", buttons)
    if choice == .alertFirstButtonReturn {
      guard dir == directory else { return }
      run("migration_apply", ["base": sourceDigest, "dir": directory]) { result in
        self.finishSDKMigration(result)
      }
    } else if canUndo && choice == .alertSecondButtonReturn {
      reviewSDKUndo(data, directory)
    }
  }

  func reviewSDKUndo(_ data: Record, _ directory: String) {
    guard let undo = data["undo"] as? Record,
      let digest = undo["sourceDigest"] as? String
    else { alert("当前没有可撤销的 SDK 升级。"); return }
    if migrationDialog("撤销本次 SDK 固定文件升级", data["undoDiff"] as? String ?? "", ["确认撤销", "取消"]) == .alertFirstButtonReturn {
      guard dir == directory else { return }
      run("migration_undo", ["base": digest, "dir": directory]) { result in
        self.finishSDKMigration(result)
      }
    }
  }

  func finishSDKMigration(_ result: Record) {
    let message = result["message"] as? String ?? "SDK 文件已更新，请重新检查工程。"
    if let page = simple {
      let complete = page.passed && page.stage == 3
      page.passed = false
      if complete { page.complete(message) }
      page.notice(message)
    } else {
      run("open") { data in
        self.display(data)
        self.say(message)
      }
    }
  }
}
