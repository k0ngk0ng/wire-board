#if STUDIO_TEST
  import AppKit

  extension Studio {
    var reviewTrial: Bool {
      example != nil && ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "review"
    }
  }

  extension Review {
    func exerciseReview(_ result: Record) {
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
          let report: Record = ["status": self.testStatus, "platform": "macos", "loggedOut": true,
            "digest": self.testReceipt!, "doubleSubmit": self.send.isEnabled]
          try? Data(json(report).utf8).write(to: path.appendingPathComponent("review.json"))
          self.app.engine.close()
          exit(0)
        } else if (result["user"] as? String ?? "").isEmpty {
          capture("login")
          self.name.stringValue = ProcessInfo.processInfo.environment["STUDIO_TEST_AUTHOR"] ?? ""
          self.password.stringValue = ProcessInfo.processInfo.environment["STUDIO_TEST_PASSWORD"] ?? ""
          self.account.performClick(nil)
        } else if let status = result["status"] as? String, ["queued", "pending"].contains(status), !self.send.isEnabled {
          self.testStatus = status
          capture("pending")
          self.testReceipt = result["digest"] as? String
          self.account.performClick(nil)
        } else if self.send.isEnabled {
          capture("confirm")
          self.send.performClick(nil)
          self.send.performClick(nil)
        } else {
          self.app.failTest("无法提交")
        }
      }
    }
  }
#endif

import AppKit

extension Studio {
  @objc func openReview() {
    guard !busy, !dir.isEmpty, main.attachedSheet == nil else { return }
    if centerChanged?() == true {
      alert("请先保存项目配置，再提交审核。")
      return
    }
    let show = {
      self.preview?.window.close()
      self.preview = nil
      let review = Review(self)
      self.busy = true
      self.main.beginSheet(review.window) { _ in
        self.busy = false
        if self.center != nil {
          self.run("overview") { self.renderCenter($0) }
        }
        withExtendedLifetime(review) {}
      }
      review.refresh()
    }
    if center != nil { show() } else { afterSave(show) }
  }
}

final class Review {
  unowned let app: Studio
  let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 610, height: 498),
    styleMask: [.titled], backing: .buffered, defer: false)
  let view = Surface(), name = NSTextField(), password = NSSecureTextField()
  let history = NSTextView()
  var title: NSTextField!, details: NSTextField!, state: NSTextField!, author: NSTextField!
  var account: Control!, send: Control!, reload: Control!, closeButton: Control!
  var user = "", digest = ""
  var hint: NSTextField!, actionHint: NSTextField!
  var working = false
  #if STUDIO_TEST
    var testReceipt: String?
    var testStatus = ""
  #endif
  init(_ studio: Studio) {
    app = studio
    window.contentView = view
    window.title = "提交审核"
    view.fill(gray(23))
    title = view.label(app.title, 26, 22, 554, 21, ink, true)
    details = view.label("", 26, 60, 558, 13, dim)
    details.isSelectable = true
    for (i,field) in [name,password].enumerated() {
      view.add(field, CGFloat(26 + 218 * i), 104, 207, 30)
      field.bezelStyle = .roundedBezel
      field.placeholderString = i == 0 ? "乐境账号" : "密码"
      field.setAccessibilityLabel(field.placeholderString)
    }
    author = view.label("", 26, 108, 422, 14, ink, true)
    account = view.button("登录", "", 462, 101, 122) { [weak self] in self?.sign() }
    state = view.label("", 26, 159, 552, 15, ink, true)
    view.label("审核记录", 26, 211, 240, 14, dim, true)
    reload = view.button(" 刷新", "arrow.clockwise", 489, 203, 95) { [weak self] in self?.refresh() }
    view.text(history, 26, 248, 558, 122, false)
    hint = view.label("确认后将上传完整工程，包括源码、素材和 AI 任务书。", 26, 388, 558, 13, dim)
    actionHint = view.label("本机检查和平台复验全部通过后，自动提交给审核员。", 26, 409, 558, 13, dim)
    closeButton = view.button("返回开发", "", 26, 444, 110) { [weak self] in
      guard let self = self, !self.working else { return }
      self.password.stringValue = ""
      self.app.main.endSheet(self.window)
    }
    closeButton.keyEquivalent = "\u{1b}"
    send = view.button(" 确认并提交审核", "paperplane.fill", 390, 444, 194, true) { [weak self] in
      self?.submit()
    }
    send.isEnabled = false
    fields()
  }
  func fields() {
    author.stringValue = "已登录   " + user
    author.isHidden = user.isEmpty
    name.isHidden = !user.isEmpty
    password.isHidden = !user.isEmpty
    account.attributedTitle = NSAttributedString(string: user.isEmpty ? "登录" : "退出账号",
      attributes: [.font: account.font!, .foregroundColor: ink])
  }
  func lock(_ value: Bool) {
    working = value
    for item in [account, reload, closeButton] { item?.isEnabled = !value }
    name.isEnabled = !value
    password.isEnabled = !value
    send.isEnabled = false
    send.isHidden = true
  }
  func request(_ op: String, _ label: String, _ fields: Record = [:], _ done: @escaping (Record) -> Void) {
    lock(true)
    state.stringValue = label
    var data = fields
    data["op"] = op
    data["dir"] = app.dir
    app.engine.call(data) { result in
      if let message = result["error"] as? String {
        self.lock(false)
        self.state.stringValue = "未完成 · 请检查后刷新"
        self.history.string = message
        self.app.say(message)
        if self.app.example != nil { self.app.failTest(message) }
        return
      }
      done(result)
    }
  }
  func refresh() {
    request("review", "正在读取审核记录…") { result in
      self.user = result["user"] as? String ?? ""
      self.digest = result["digest"] as? String ?? ""
      self.title.stringValue = (result["title"] as? String ?? "") + "   v" + (result["version"] as? String ?? "")
      self.details.stringValue = (result["id"] as? String ?? "") + "    ·    SHA-256   " + self.digest.prefix(16)
      self.details.toolTip = self.digest
      self.fields()
      self.state.stringValue = result["message"] as? String ?? ""
      let text = result["history"] as? String ?? ""
      self.history.string = text.isEmpty ? (self.user.isEmpty ? "登录后可查看此作品的审核记录" : "暂无提交记录") : text
      self.history.scrollToBeginningOfDocument(nil)
      self.lock(false)
      self.send.isEnabled = result["canSubmit"] as? Bool == true
      self.send.isHidden = !self.send.isEnabled
      self.hint.isHidden = !self.send.isEnabled
      self.actionHint.isHidden = !self.send.isEnabled
      self.actionHint.stringValue = result["pipeline"] as? Bool == true
        ? "GitHub 托管运行器将临时处理原包，隔离复验通过后自动进入人工审核。"
        : "本机检查和平台复验全部通过后，自动提交给审核员。"
      if self.user.isEmpty { self.window.makeFirstResponder(self.name) }
      #if STUDIO_TEST
        self.exerciseReview(result)
      #endif
    }
  }
  func sign() {
    guard !working else { return }
    let login = user.isEmpty
    let data: Record = login ? ["name": name.stringValue, "password": password.stringValue] : [:]
    password.stringValue = ""
    request(login ? "login" : "logout", login ? "正在登录…" : "正在退出…", data) { result in
      self.user = result["user"] as? String ?? ""
      self.fields()
      self.history.string = ""
      if let warning = result["warning"] as? String { self.app.say(warning) }
      self.refresh()
    }
  }
  func submit() {
    guard !working, send.isEnabled else { return }
    let data: Record = ["base": digest]
    request("check", "正在本机编译并测试对局…") { _ in
      self.request("verifyOnline", "正在上传已检查的原包…", data) { verified in
        guard (verified["status"] as? String) == "checked" else {
          self.app.say("平台已接收原包，可稍后刷新审核记录。\nSHA-256\n" + self.digest)
          self.refresh()
          return
        }
        self.request("submit", "正在核对构建结果并提交审核…", data) { receipt in
          self.app.say("平台已接收此版本，请在提交审核窗口查看进度。\nSHA-256\n" + self.digest)
          self.refresh()
        }
      }
    }
  }
}
