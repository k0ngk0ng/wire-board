import AppKit
import UniformTypeIdentifiers

#if STUDIO_TEST
  import AppKit

  extension Studio {
    var reviewTrial: Bool {
      example != nil && ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "review"
    }
  }

  extension Review {
    func exerciseReview(_ result: Record) {
      if let path = app.example,
        ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "login"
      {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
          guard self.name.currentEditor() == nil, self.password.currentEditor() == nil,
            self.send.isHidden, self.summary.stringValue.contains("沿用模板封面"), self.user.isEmpty,
            let img = self.view.bitmapImageRepForCachingDisplay(in: self.view.bounds)
          else {
            self.app.failTest("审核页自动聚焦或信息不完整")
            return
          }
          self.view.cacheDisplay(in: self.view.bounds, to: img)
          try? img.representation(using: .png, properties: [:])?.write(
            to: path.appendingPathComponent("login.png"))
          if self.app.checkState["loginFocus"] == nil {
            self.app.checkState["loginFocus"] = false
            self.refresh()
            return
          }
          self.account.performClick(nil)
          guard !self.name.isHidden, !self.password.isHidden else {
            self.app.failTest("无法登录")
            return
          }
          try? Data(
            json(["passed": true, "focus": false, "refreshed": true, "submitted": false]).utf8
          ).write(to: path.appendingPathComponent("login.json"))
          self.app.reviewEngine?.close()
          self.app.engine.close()
          exit(0)
        }
        return
      }
      guard app.reviewTrial, let path = app.example else { return }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
        guard let img = self.view.bitmapImageRepForCachingDisplay(in: self.view.bounds) else {
          self.app.failTest("审核窗口无法截图")
          return
        }
        self.view.cacheDisplay(in: self.view.bounds, to: img)
        func capture(_ key: String) {
          try? img.representation(using: .png, properties: [:])?.write(
            to: path.appendingPathComponent("review-" + key + ".png"))
        }
        if self.testReceipt != nil {
          guard (result["user"] as? String ?? "").isEmpty else {
            self.app.failTest("未退出")
            return
          }
          let report: Record = [
            "switched": self.app.dir != self.folder && self.app.source == "blank",
            "stages": self.observed.count, "cover": self.coverVerified, "status": self.testStatus,
            "platform": "macos", "loggedOut": true,
            "digest": self.testReceipt!, "doubleSubmit": self.send.isEnabled,
          ]
          try? Data(json(report).utf8).write(to: path.appendingPathComponent("review.json"))
          self.app.reviewEngine?.close()
          self.app.engine.close()
          exit(0)
        } else if (result["user"] as? String ?? "").isEmpty {
          capture("login")
          if self.name.isHidden { self.account.performClick(nil) }
          self.name.stringValue = ProcessInfo.processInfo.environment["STUDIO_TEST_AUTHOR"] ?? ""
          self.password.stringValue =
            ProcessInfo.processInfo.environment["STUDIO_TEST_PASSWORD"] ?? ""
          self.account.performClick(nil)
        } else if let status = result["status"] as? String, ["queued", "pending"].contains(status),
          !self.send.isEnabled
        {
          self.testStatus = status
          capture("pending")
          self.testReceipt = result["digest"] as? String
          self.account.performClick(nil)
        } else if (result["needsCover"] as? Bool) == true {
          guard !self.send.isEnabled,
            let file = ProcessInfo.processInfo.environment["STUDIO_TEST_COVER"]
          else {
            self.app.failTest("封面未拦截")
            return
          }
          self.setCover(file)
        } else if self.send.isEnabled {
          self.coverVerified =
            (result["artCount"] as? Int) == 1 && (result["relationship"] as? String) == "new"
          capture("confirm")
          self.send.performClick(nil)
          self.send.performClick(nil)
          self.app.home()
          self.app.enter("create", ["dir": path.path, "source": "blank"])
        } else {
          self.app.failTest("无法提交")
        }
      }
    }
  }
#endif

extension Studio {
  func updateTitle() {
    var caption = title.isEmpty ? "乐境工作室" : title + " — 乐境工作室"
    if !taskTitle.isEmpty { caption += "    ·    " + taskTitle }
    main.title = caption
  }
  func allowQuit() -> Bool {
    if !inspectionID.isEmpty {
      let ask = NSAlert()
      ask.messageText = "本机检查正在进行"
      ask.informativeText = "关闭工作室将停止这次检查。"
      ask.addButton(withTitle: "继续检查")
      ask.addButton(withTitle: "停止并退出")
      if ask.runModal() != .alertSecondButtonReturn { return false }
      stopInspection()
    }
    if let job = submission, job.working {
      job.front()
      return false
    }
    return true
  }
  @objc func openReview() {
    if let job = submission, job.working || (!job.board && job.folder == dir) || dir.isEmpty {
      job.front()
      if !job.working { job.refresh() }
      return
    }
    guard !busy, !dir.isEmpty else { return }
    if workspace?.previewOnly == true {
      workspace?.showConsole(true)
      return
    }
    if centerChanged?() == true {
      alert("请先保存项目配置")
      return
    }
    let show = {
      self.submission?.dismiss()
      guard self.connectReview() != nil else { return }
      let panel = Review(self)
      self.submission = panel
      panel.front()
      panel.refresh()
    }
    if center != nil {
      closeCenter()
      show()
    } else {
      afterSave(show)
    }
  }
}

final class Review: NSObject, NSWindowDelegate {
  unowned let app: Studio
  let folder: String, project: String
  let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 628, height: 552),
    styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
  let view = Surface(), name = NSTextField(), password = NSSecureTextField(), history = NSTextView()
  let bar = NSProgressIndicator()
  var historyTitle: NSTextField!
  var title: NSTextField!, details: NSTextField!, state: NSTextField!, author: NSTextField!,
    summary: NSTextField!, hint: NSTextField!, actionHint: NSTextField!
  var account: Control!, send: Control!, reload: Control!, back: Control!, cover: Control!,
    copyGame: Control!
  var user = "", digest = "", phase = ""
  var working = false, submitting = false, signingIn = false
  var board = false, pollID = UUID()
  var timer: Timer?
  var started = Date()
  #if STUDIO_TEST
    var observed = Set<Int>(), coverVerified = false
    var testReceipt: String?
    var testStatus = ""
  #endif
  init(_ studio: Studio) {
    app = studio
    folder = studio.dir
    project = studio.title
    super.init()
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = view
    window.title = "提交审核 · " + project
    window.center()
    view.fill(gray(23))
    title = view.label(project, 26, 18, 574, 21, ink, true)
    details = view.label("", 26, 54, 576, 13, dim)
    details.isSelectable = true
    for (i, field) in [name, password].enumerated() {
      view.add(field, CGFloat(26 + 218 * i), 89, 207, 30)
      field.bezelStyle = .roundedBezel
      field.placeholderString = i == 0 ? "乐境账号" : "密码"
      field.setAccessibilityLabel(field.placeholderString)
    }
    author = view.label("", 26, 94, 426, 14, ink, true)
    account = view.button("登录", "", 474, 86, 128) { [weak self] in self?.sign() }
    summary = view.label("", 26, 148, 428, 13, dim)
    cover = view.button(" 选择封面", "photo", 474, 139, 128) { [weak self] in self?.chooseCover() }
    copyGame = view.button("另存为新作", "doc.on.doc", 474, 139, 128) { [weak self] in self?.fork() }
    state = view.label("", 26, 191, 576, 15, ink, true)
    view.add(bar, 26, 219, 576, 16)
    bar.style = .bar
    bar.minValue = 0
    bar.maxValue = 7
    bar.isIndeterminate = false
    bar.isHidden = true
    historyTitle = view.label("审核记录", 26, 261, 223, 14, dim, true)
    reload = view.button(" 刷新", "arrow.clockwise", 507, 251, 95) { [weak self] in self?.refresh() }
    view.text(history, 26, 296, 576, 132, false)
    hint = view.label("将上传完整工程，包括源码、素材和 AI 任务书。", 26, 442, 575, 13, dim)
    actionHint = view.label("GitHub 托管运行器临时处理原包，隔离复验通过后进入人工审核。", 26, 464, 575, 13, dim)
    back = view.button("返回开发", "", 26, 498, 126) { [weak self] in self?.dismiss() }
    back.keyEquivalent = "\u{1b}"
    send = view.button(" 确认并提交审核", "paperplane.fill", 399, 498, 203, true) { [weak self] in
      self?.submit()
    }
    cover.isHidden = true
    copyGame.isHidden = true
    lock(false)
    fields()
    window.center()
  }
  func front() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
  }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    dismiss()
    return false
  }
  func dismiss() {
    if !working { pollID = UUID() }
    password.stringValue = ""
    window.orderOut(nil)
    if !working {
      app.submission = nil
      app.taskTitle = ""
      app.updateTitle()
    }
    app.main.makeKeyAndOrderFront(nil)
  }
  func text(_ button: Control, _ value: String) {
    button.attributedTitle = NSAttributedString(
      string: value, attributes: [.font: button.font!, .foregroundColor: ink])
  }
  func fields() {
    let guest = user.isEmpty
    let form = guest && signingIn
    if !form { window.makeFirstResponder(nil) }
    name.isHidden = !form
    password.isHidden = !form
    author.stringValue = "已登录   " + user
    author.isHidden = guest
    details.isHidden = guest
    historyTitle.isHidden = guest
    history.enclosingScrollView?.isHidden = guest
    reload.isHidden = guest
    let height: CGFloat = guest ? (form ? 306 : 238) : 552
    if view.frame.height != height { window.setContentSize(NSSize(width: 628, height: height)) }
    summary.frame.origin.y = guest ? 67 : 148
    state.frame.origin.y = guest ? 115 : 191
    name.frame.origin.y = 178
    password.frame.origin.y = 178
    back.frame.origin.y = height - 54
    account.frame =
      guest
      ? NSRect(x: 436, y: height - 54, width: 166, height: 36)
      : NSRect(x: 474, y: 86, width: 128, height: 36)
    text(account, guest ? (form ? "登录" : "登录乐境账号…") : "退出账号")
    account.layer?.backgroundColor = (guest ? blue : gray(42)).cgColor
    if guest {
      account.attributedTitle = NSAttributedString(
        string: form ? "登录" : "登录乐境账号…",
        attributes: [.foregroundColor: gray(12), .font: account.font!])
      cover.isHidden = true
      copyGame.isHidden = true
    }
    window.defaultButtonCell = form ? account.cell as? NSButtonCell : nil
  }
  func lock(_ active: Bool) {
    working = active
    for item in [account, reload, cover, copyGame] { item?.isEnabled = !active }
    name.isEnabled = !active
    password.isEnabled = !active
    send.isEnabled = false
    send.isHidden = true
    hint.isHidden = true
    actionHint.isHidden = true
    text(back, active ? "后台运行" : "返回开发")
  }
  func tick() {
    state.stringValue =
      phase + "   ·   " + String(max(0, Int(Date().timeIntervalSince(started)))) + " 秒"
  }
  func step(_ info: Record) {
    guard submitting, let completed = info["completed"] as? Int,
      let label = info["label"] as? String
    else { return }
    phase = label
    bar.doubleValue = Double(completed)
    app.taskTitle = project + " · " + label
    app.updateTitle()
    tick()
    #if STUDIO_TEST
      if app.reviewTrial, let path = app.example {
        observed.insert(completed)
        if completed == 3, let img = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
          view.cacheDisplay(in: view.bounds, to: img)
          try? img.representation(using: .png, properties: [:])?.write(
            to: path.appendingPathComponent("review-progress.png"))
        }
      }
    #endif
  }
  func finish(_ label: String, failed: Bool = false) {
    timer?.invalidate()
    timer = nil
    state.stringValue = label
    if submitting {
      app.taskTitle = project + " · " + label
      app.updateTitle()
      if !failed { bar.doubleValue = 7 }
      submitting = false
    } else {
      bar.isHidden = true
    }
    lock(false)
  }
  func request(
    _ op: String, _ label: String, _ values: Record = [:], _ done: @escaping (Record) -> Void
  ) {
    lock(true)
    phase = label
    if submitting { tick() } else { state.stringValue = label }
    var data = values
    data["op"] = op
    data["dir"] = folder
    app.reviewEngine?.call(data, progress: { [weak self] in self?.step($0) }) { result in
      if let message = result["error"] as? String {
        self.finish(self.user.isEmpty ? message : "未完成，请查看详情", failed: true)
        self.history.string = message
        if self.board {
          self.summary.stringValue = "刷新失败，可稍后重试。"
          if result["user"] as? String == "" {
            self.user = ""
            self.signingIn = false
            self.fields()
          }
          self.text(self.back, "回到工作室")
        } else if self.app.dir == self.folder {
          self.app.say(message)
        }
        if self.app.example != nil { self.app.failTest(message) }
        return
      }
      done(result)
    }
  }
  func refresh() {
    if board {
      progress()
      return
    }
    request("review", "正在读取审核记录…") { result in
      self.user = result["user"] as? String ?? ""
      if result["waiting"] as? Bool == true {
        self.accepted(result)
        return
      }
      self.digest = result["digest"] as? String ?? ""
      let relation = result["relationship"] as? String ?? ""
      let mode =
        relation == "owner"
        ? "更新作品" : relation == "taken" ? "其他作者的作品" : relation == "new" ? "发布新作" : "提交审核"
      self.title.stringValue =
        mode + "    " + (result["title"] as? String ?? "") + "   v"
        + (result["version"] as? String ?? "")
      self.details.stringValue =
        (result["id"] as? String ?? "") + "    ·    SHA-256   " + self.digest.prefix(16)
      self.details.toolTip = self.digest
      self.fields()
      let needs = result["needsCover"] as? Bool == true
      let size = ((result["zipBytes"] as? Int ?? 0) + 1023) / 1024
      let coverName =
        needs
        ? "还需添加封面"
        : (["template": "沿用模板封面", "published": "沿用已上架封面"][result["coverMode"] as? String ?? ""]
          ?? "已选择封面")
      let amount = result["artCount"] as? Int ?? 0
      let images = amount > 0 ? "    ·    登记素材 " + String(amount) + " 项" : ""
      let total =
        size < 1024 ? String(size) + " KB" : String(format: "%.1f MB", Double(size) / 1024)
      self.summary.stringValue = coverName + images + "    ·    工程大小 " + total
      self.summary.toolTip = result["cover"] as? String
      let text = result["history"] as? String ?? ""
      self.history.string = text.isEmpty ? (self.user.isEmpty ? "登录后可查看此作品的审核记录" : "暂无提交记录") : text
      if let notice = result["artworkNotices"] as? String {
        self.history.string = notice + "\n\n" + self.history.string
      }
      self.history.scrollToBeginningOfDocument(nil)
      self.finish(result["message"] as? String ?? "")
      let allowed = result["canSubmit"] as? Bool == true
      self.cover.isHidden = self.user.isEmpty || relation == "taken" || (!allowed && !needs)
      self.copyGame.isHidden = relation != "taken"
      self.send.isEnabled = allowed
      self.send.isHidden = !allowed
      self.hint.isHidden = !allowed
      self.actionHint.isHidden = !allowed
      #if STUDIO_TEST
        self.exerciseReview(result)
      #endif
    }
  }
  func chooseCover() {
    guard app.dir == folder, !app.dirty, !app.busy, app.center == nil else {
      app.alert("请回到此工程并保存改动")
      return
    }
    let picker = NSOpenPanel()
    picker.allowedContentTypes = [.png, .jpeg, .webP]
    picker.message = "PNG、JPEG 或 WebP 图片，最大 8 MB。"
    picker.prompt = "选择封面"
    if picker.runModal() == .OK, let url = picker.url, let fields = app.artworkTerms() {
      setCover(url.path, terms: fields)
    }
  }
  func setCover(_ path: String, terms: Record = ["license": "MITNC-1.0"]) {
    var fields = terms
    fields["intent"] = "cover"
    fields["archive"] = path
    fields["base"] = digest
    request("image", "正在登记封面…", fields) { _ in
      if self.app.example == nil && self.app.dir == self.folder && !self.app.dirty {
        self.app.refresh()
      }
      self.refresh()
    }
  }
  func fork() {
    guard !app.busy, !app.dirty, app.center == nil,
      let destination = app.chooseDirectory("为新作选择保存位置")
    else { return }
    request("fork", "正在创建独立副本…", ["archive": destination, "base": digest]) { data in
      self.finish("已创建新作")
      self.dismiss()
      if let folder = data["root"] as? String { self.app.enter("open", ["dir": folder]) }
    }
  }
  func sign() {
    guard !working else { return }
    let login = user.isEmpty
    if login && !signingIn {
      signingIn = true
      fields()
      return
    }
    let data: Record = login ? ["name": name.stringValue, "password": password.stringValue] : [:]
    password.stringValue = ""
    request(login ? "login" : "logout", login ? "正在登录…" : "正在退出…", data) { result in
      self.user = result["user"] as? String ?? ""
      self.signingIn = false
      self.fields()
      self.history.string = ""
      self.refresh()
    }
  }
  func submit() {
    guard !working, send.isEnabled else { return }
    if app.dir == folder && (app.dirty || app.centerChanged?() == true) {
      app.alert("请先保存当前改动并刷新")
      return
    }
    started = Date()
    submitting = true
    bar.doubleValue = 0
    bar.isHidden = false
    timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick()
    }
    let data: Record = ["base": digest]
    request("check", "核对工程…", ["base": digest, "progress": true]) { _ in
      self.request("verifyOnline", "正在上传已检查的原包…", data) { verified in
        if verified["waiting"] as? Bool == true {
          self.accepted(verified)
          return
        }
        guard (verified["status"] as? String) == "checked" else {
          self.refresh()
          return
        }
        self.request("submit", "正在核对构建结果并提交审核…", data) { receipt in
          if receipt["waiting"] as? Bool == true { self.accepted(receipt) } else { self.refresh() }
        }
      }
    }
  }
}
