import AppKit

extension Studio {
  func connectReview() -> Engine? {
    if let engine = reviewEngine { return engine }
    let engine = Engine()
    do {
      try engine.launch()
      reviewEngine = engine
      return engine
    } catch {
      alert("无法启动审核服务")
      return nil
    }
  }
  @objc func showTransfer() {
    if let job = submission, job.working || job.board {
      job.front()
      if !job.working { job.refresh() }
      return
    }
    guard connectReview() != nil else { return }
    submission?.dismiss()
    let panel = Review(self)
    panel.board = true
    submission = panel
    panel.front()
    panel.refresh()
  }
  func showWaiting(_ folder: String, _ row: Record) {
    guard !dirty, centerChanged?() != true, inspectionID.isEmpty, !busy else {
      showTransfer()
      return
    }
    preview?.window.close()
    preview = nil
    if simple == nil { showGuide() }
    guard let page = simple else { return }
    dir = folder
    title = row["title"] as? String ?? projectName(folder)
    taskTitle = ""
    updateTitle()
    page.waiting(row, folder)
  }
}
extension Review {
  func accepted(_ row: Record) {
    finish(row["label"] as? String ?? "已提交")
    cover.isHidden = true
    copyGame.isHidden = true
    send.isHidden = true
    send.isEnabled = false
    board = true
    text(back, "做其他游戏")
    #if STUDIO_TEST
      if app.reviewTrial {
        app.testWait(folder, row, self)
        return
      }
    #endif
    if app.dir == folder && !app.busy && !app.dirty && app.centerChanged?() != true
      && app.inspectionID.isEmpty
    {
      dismiss()
      app.showWaiting(folder, row)
    } else if window.isVisible {
      refresh()
    } else {
      dismiss()
    }
  }
  func progress() {
    pollID = UUID()
    let token = pollID
    let id = app.simple?.waitingID ?? ""
    window.title = "审核进度"
    title.stringValue = "审核进度"
    details.stringValue = "每个版本的审核结果都可以在这里查看。"
    summary.stringValue = "正在读取审核进度…"
    copyGame.isHidden = true
    cover.isHidden = true
    request("progress", "正在刷新…", ["id": id]) { [weak self] result in
      guard let self = self, self.pollID == token else { return }
      self.user = result["user"] as? String ?? ""
      self.fields()
      self.history.string = result["history"] as? String ?? ""
      if self.history.string.isEmpty && !self.user.isEmpty { self.history.string = "还没有提交过游戏。" }
      self.history.scrollToBeginningOfDocument(nil)
      self.historyTitle.stringValue = "我的提交"
      self.finish(result["message"] as? String ?? "")
      self.text(self.back, "回到工作室")
      let count = result["count"] as? Int ?? 0
      self.summary.stringValue =
        self.user.isEmpty
        ? "查看所有已提交的游戏，无需重新检查。" : count > 0 ? "审核完成前可继续制作其他游戏。" : "可从首页的「修改游戏」继续创作。"
      if !id.isEmpty && self.app.simple?.waitingID == id { self.app.simple?.receive(result) }
      #if STUDIO_TEST
        self.testBoard(result)
      #endif
      if count > 0 {
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
          guard let self = self, self.pollID == token, self.window.isVisible, !self.working,
            !self.user.isEmpty
          else { return }
          self.refresh()
        }
      }
    }
  }
}

extension Simple {
  func checkSelected() {
    guard modifying, !catalog, !target.isEmpty, !locked, stage == 1 else { return }
    let folder = target
    app.engine.call(["op": "waitState", "dir": folder]) { [weak self] result in
      guard let self = self, self.app.simple === self, self.stage == 1, self.modifying,
        !self.catalog, !self.locked,
        self.target == folder, result["waiting"] as? Bool == true, !self.blocked
      else { return }
      self.app.showWaiting(folder, result)
    }
  }
  func waiting(_ row: Record, _ folder: String) {
    guard let id = row["id"] as? String, !id.isEmpty else { return }
    handoffID = UUID()
    target = folder
    waitingID = id
    render(row)
    reloadProgress(false)
  }
  func render(_ row: Record) {
    waitToken = UUID()
    let active = row["waiting"] as? Bool == true
    let code = row["status"] as? String ?? ""
    let label = row["label"] as? String ?? "已提交"
    let version = row["version"] as? String ?? ""
    base(active ? "等待审核通过" : label, 0)
    stage = 4
    canvas.label(app.title + "    v" + version, 38, 133, 744, 18, ink, true)
    if active {
      let current = code == "queued" ? 0 : code == "running" ? 1 : 2
      let steps = ["已排队", "平台复验", "人工审核", "上架"]
      for i in 0..<steps.count {
        let x = CGFloat(39 + 192 * i)
        canvas.add(Surface(), x, 218, 180, 5).fill(i <= current ? blue : gray(53), 2)
        canvas.label(
          (i < current ? "✓  " : "") + steps[i], x, 239, 175, 15, i == current ? blue : ink,
          i == current)
      }
      canvas.label(
        code == "pending"
          ? "平台复验已通过，正在等待人工审核。" : code == "running" ? "正在验证这个版本，无需重新提交。" : "游戏已提交，正在等待平台复验。", 38,
        308, 760, 16, ink, true)
      canvas.label("审核期间暂停修改这款游戏。你可以做其他游戏，也可以关闭工作室。", 38, 350, 765, 14, dim)
      canvas.button(" 刷新进度", "arrow.clockwise", 38, 478, 153) { [weak self] in
        self?.reloadProgress(true)
      }
    } else {
      let reason = row["reason"] as? String ?? ""
      let message = reason.isEmpty ? "这个版本已完成审核，可以继续开发新版本。" : reason
      let text = NSTextView()
      canvas.text(text, 38, 200, 764, 166, false)
      text.string = message
      canvas.button("继续修改", "pencil", 38, 478, 153, true) { [weak self] in
        guard let self = self else { return }
        self.waitingID = ""
        self.existing(self.target)
      }
    }
    canvas.button("审核记录", "clock", 206, 478, 134) { [weak self] in self?.app.showTransfer() }
    canvas.button(active ? "做其他游戏" : "回到首页", "", 618, 478, 187, active) { [weak self] in
      self?.start()
    }
  }
  func receive(_ row: Record) {
    guard !waitingID.isEmpty, stage == 4 else { return }
    if (row["user"] as? String ?? "").isEmpty {
      notice("请登录提交时的账号，查看最新进度。")
      return
    }
    if row["id"] as? String == waitingID {
      render(row)
      if row["waiting"] as? Bool == true {
        notice("每 20 秒自动刷新")
        schedule()
      }
    } else {
      let folder = target
      app.engine.call(["op": "waitState", "dir": folder]) { [weak self] result in
        guard let self = self, self.stage == 4, self.target == folder else { return }
        if result["waiting"] as? Bool == true {
          self.notice("请使用提交时的账号查看进度。")
        } else {
          self.waitingID = ""
          self.existing(folder)
        }
      }
    }
  }
  func schedule() {
    let token = waitToken
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
      guard let self = self, self.app.simple === self, self.stage == 4, self.waitToken == token
      else { return }
      if self.app.submission?.window.isVisible == true {
        self.schedule()
      } else {
        self.reloadProgress(false)
      }
    }
  }
  func reloadProgress(_ manual: Bool) {
    guard stage == 4, !waitingID.isEmpty, let service = app.connectReview() else { return }
    if refreshing { return }
    refreshing = true
    let id = waitingID
    let token = UUID()
    waitToken = token
    service.call(["op": "progress", "id": id]) { [weak self] row in
      guard let self = self else { return }
      self.refreshing = false
      guard self.stage == 4, self.waitingID == id, self.waitToken == token else { return }
      if let error = row["error"] as? String {
        self.notice(error)
        self.schedule()
        return
      }
      self.receive(row)
      if manual && (row["user"] as? String ?? "").isEmpty { self.app.showTransfer() }
    }
  }
}
