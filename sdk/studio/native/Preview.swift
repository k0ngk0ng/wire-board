import AppKit
import WebKit

final class Preview: NSObject, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  unowned let app: Studio
  let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 1100, height: 740),
    styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
  let root = Surface()
  var view: WKWebView!
  var status = NSTextField()
  var initial: Record = [:]
  var version = 0
  var startButton: Control?
  var sound = false
  var realtime = false
  init(_ app: Studio) { self.app = app }
  func start(_ data: Record) {
    initial = data
    window.isReleasedWhenClosed = false
    window.title = "试运行 · " + app.title
    window.delegate = self
    window.contentView = root
    window.minSize = NSSize(width: 680, height: 520)
    root.fill(gray(17))
    realtime = data["realtime"] as? Bool == true
    if realtime {
      if data["preparation"] as? Bool == true {
        startButton = root.button("  开始对局", "play.fill", 14, 9, 140, true) { [weak self] in
          self?.view.evaluateJavaScript("window.beginMatch()")
        }
      }
    } else {
      root.button("  电脑走一步", "forward.end.fill", 14, 9, 140, true) { [weak self] in self?.bot() }
    }
    let mute = root.button("", "speaker.slash.fill", 168, 9, 42) {}
    mute.toolTip = "开启声音"
    mute.clicked = { [weak self, weak mute] in
      guard let self = self else { return }
      self.sound.toggle()
      mute?.image = NSImage(systemSymbolName: self.sound ? "speaker.wave.2.fill" : "speaker.slash.fill", accessibilityDescription: nil)
      mute?.toolTip = self.sound ? "静音" : "开启声音"
      self.view.evaluateJavaScript("window.previewSound(\(self.sound))")
    }
    status = root.label("正在加载游戏…", 226, 17, 399, 14)
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    config.userContentController.add(self, name: "studio")
    #if STUDIO_TEST
      if #available(macOS 14, *) { config.preferences.inactiveSchedulingPolicy = .none }
      let inspectBoard = """
        if (window !== window.top) {
          let last = -1
          const check = () => {
            const cells = document.querySelectorAll('[data-gomoku-cell]')
            if (cells.length !== 225 || cells[0].getBoundingClientRect().width < 1) return
            const stones = document.querySelectorAll('[data-gomoku-cell] .gomoku-stone').length
            if (stones !== last) {
              last = stones
              window.webkit.messageHandlers.studio.postMessage('board-' + stones)
            }
          }
          new MutationObserver(check).observe(document.body,{childList:true,subtree:true})
          check()
        }
        """
      config.userContentController.addUserScript(
        WKUserScript(source: inspectBoard, injectionTime: .atDocumentEnd, forMainFrameOnly: false))
    #endif
    view = root.add(WKWebView(frame: .zero, configuration: config), 0, 52, 1100, 688)
    view.navigationDelegate = self
    root.resize = { [weak self] in
      guard let p = self else { return }
      p.view.frame = NSRect(
        x: 0, y: 52, width: p.root.bounds.width, height: max(1, p.root.bounds.height - 52))
    }
    window.center()
    window.makeKeyAndOrderFront(nil)
    guard
      let script = try? String(contentsOf: base.appendingPathComponent("stage.js"), encoding: .utf8)
    else {
      status.stringValue = "缺少预览组件"
      return
    }
    view.loadHTMLString(
      "<!doctype html><html><body><script>" + script + "</script></body></html>", baseURL: nil)
    #if STUDIO_TEST
      DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
        self.view.evaluateJavaScript(
          "[document.visibilityState,typeof window.render,document.querySelector('iframe')?.srcdoc?.length]"
        ) { value, error in
          FileHandle.standardError.write(
            Data(
              "\(self.version) \(self.status.stringValue) \(String(describing:value)) \(String(describing:error))\n"
                .utf8))
        }
      }
    #endif
  }
  func webView(
    _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let url = action.request.url?.absoluteString ?? ""
    decisionHandler(["about:blank", "about:srcdoc", ""].contains(url) ? .allow : .cancel)
  }
  func windowWillClose(_ note: Notification) {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "studio")
    if app.preview === self {
      app.preview = nil
      app.engine.call(["op": "stop", "dir": app.dir]) { _ in }
    }
  }
  func update(_ r: Record) {
    guard let room = r["room"] as? Record, let n = room["version"] as? Int else { return }
    version = n
    let phase = room["status"] as? String
    startButton?.isHidden = phase != "waiting"
    switch phase {
    case "finished": status.stringValue = "对局结束"
    case "waiting": status.stringValue = "对局准备"
    default: status.stringValue = realtime ? "试运行中" : "第 \(n) 手    玩家 \((room["you"] as? Int ?? 0)+1)"
    }
    view.evaluateJavaScript("window.render(" + json(r) + ")") { _, err in
      if let err = err { self.status.stringValue = err.localizedDescription }
    }
  }
  func bot() {
    if version > 0 { app.run("bot", ["version": version]) { [weak self] in self?.update($0) } }
  }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    #if STUDIO_TEST
      if !message.frameInfo.isMainFrame, let raw = message.body as? String,
        raw == "board-\(version-1)"
      {
        app.drawn(self)
        return
      }
    #endif
    guard message.frameInfo.isMainFrame, app.preview === self, let raw = message.body as? String,
      raw.utf8.count < 100000,
      let obj = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? Record
    else { return }
    switch obj["type"] as? String {
    case "ready":
      update(initial)
      initial = [:]

    case "sync":
      guard let serial = obj["request"] as? Int, serial > 0,
        let requestedVersion = obj["version"] as? Int
      else { return }
      app.engine.call(["dir": app.dir, "op": "sync", "version": requestedVersion]) { [weak self] answer in
        guard let self = self, self.app.preview === self else { return }
        let reply: Record = ["request": serial, "ok": answer["ok"] as? Bool == true, "value": answer]
        self.view.evaluateJavaScript("window.previewSynced(" + json(reply) + ")")
      }
    case "action", "prepare", "timer", "begin":
      guard let op = obj["type"] as? String, obj["version"] as? Int == version else { return }
      var request: Record = ["dir": app.dir, "op": op, "version": version]
      request["action"] = obj["action"]
      app.engine.call(request) { [weak self] answer in
        guard let self = self, self.app.preview === self else { return }
        if let error = answer["error"] as? String {
          self.status.stringValue = error
          self.view.evaluateJavaScript("window.previewFailed()")
        } else {
          self.update(answer)
        }
      }
    case "error": status.stringValue = obj["message"] as? String ?? "渲染失败"
    default: break
    }
  }
}

extension Studio {
  func tryExample() {
    #if STUDIO_TEST
      guard let path = ProcessInfo.processInfo.environment["STUDIO_CHECK_DIR"] else { return }
      example = URL(fileURLWithPath: path, isDirectory: true)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
        self.exerciseWelcome(path)
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + (self.reviewTrial ? 600 : 45)) {
        self.failTest("界面测试超时 \(self.checkState)")
      }
    #endif
  }
  func exercise() {
    #if STUDIO_TEST
      guard example != nil, ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] != "simple"
      else { return }
      if ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "trash",
        let example = example
      {
        let folder = dir
        home()
        do {
          guard canRecycle(folder), !canRecycle(example.path) else {
            failTest("目标判断失败")
            return
          }
          testRecent = [folder]
          forget(folder)
          guard recent().isEmpty, FileManager.default.fileExists(atPath: folder) else {
            failTest("移除误删")
            return
          }
          testRecent = [folder]
          let destination = try recycle(folder)
          guard !FileManager.default.fileExists(atPath: folder), recent().isEmpty else {
            failTest("未移入废纸篓")
            return
          }
          try Data(destination.path.utf8).write(to: example.appendingPathComponent("recovery"))
          try FileManager.default.moveItem(at: destination, to: URL(fileURLWithPath: folder))
          guard FileManager.default.fileExists(atPath: folder + "/studio.json") else {
            failTest("未恢复")
            return
          }
          try Data(json(["removed": true, "restored": true, "safe": true]).utf8).write(
            to: example.appendingPathComponent("trash.json"))
          engine.close()
          exit(0)
        } catch { failTest(error.localizedDescription) }
        return
      }
      if reviewTrial || ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "login" {
        if checkState["reviewStarted"] == nil {
          checkState["reviewStarted"] = true
          openReview()
        }
        return
      }
      if source == "blank" && checkState["blankProject"] == nil {
        let path = URL(fileURLWithPath: dir)
        let data = try? Data(contentsOf: path.appendingPathComponent("studio.json"))
        let spec = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? Record }
        checkState["blankProject"] =
          welcome == nil && welcomeDone && title == "星河对弈"
          && (spec?["brief"] as? String)?.contains("重复落子") == true && all.contains("AGENTS.md")
          && all.contains("games/blank/server/module_test.go")
        checkState["localOnly"] = !testExternalLaunch
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) {
          self.shot("blank")
          self.home()
          self.shot("home")
          self.enter("create", ["dir": self.example!.path, "source": "gomoku"])
        }
        return
      }
      if checkState["created"] == nil {
        checkState["created"] = true
        checkState["platform"] = "macos"
        checkState["templates"] = templates.count
        checkState["openWith"] = destinations().map { $0.name }
        checkState["toolsSafe"] = testDestinations()
        showCenter {
          self.shot("center")
          self.checkState["center"] = self.center != nil
          self.testSettings?()

        }
        return
      } else if checkState["edited"] == nil {
        checkState["savedSettings"] = title == "工作室验收"

        goal.string = "在棋盘上显示上一步的落点，并增加边界测试。"
        editor.string = saved + "\n"
        textDidChange(Notification(name: NSText.didChangeNotification))
        afterSave {
          let url = URL(fileURLWithPath: self.dir).appendingPathComponent(self.file)
          guard let current = try? String(contentsOf: url, encoding: .utf8),
            current == self.editor.string
          else {
            self.failTest("保存失败")
            return
          }
          self.checkState["edited"] = true
          do {
            try writeTrialFile(Data((current + "\n\n").utf8), to: url)
          } catch { self.failTest(error.localizedDescription) }
          self.refresh()
        }
      } else if checkState["external"] == nil {
        checkState["external"] = saved.hasSuffix("\n\n\n")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
          guard let bench = self.workspace else {
            self.failTest("未显示编辑器")
            return
          }
          self.checkState["fileGroups"] = bench.groups.count >= 4 && bench.gutter.lines.count > 4
          let size = self.main.contentView!.bounds.size
          bench.showConsole(false)
          bench.showAI(true)
          self.shot("editor")
          bench.showAI(false)
          self.checkState["toggleAI"] = self.inspector.isHidden && self.goal.string.contains("边界测试")
          self.main.setContentSize(NSSize(width: 970, height: 650))
          bench.showChanged(true)
          self.checkState["changedOnly"] =
            self.files.entries.filter { !$0.hasPrefix("#") }.count == bench.changed.count
            && bench.changed.contains(self.file)
          self.shot("compact")
          self.main.setContentSize(size)
          bench.showChanged(false)
          self.testInspected = {
            self.checkState["normalCheck"] = true
            self.task()
          }
          self.check()
        }
      }
    #endif
  }
  func drawn(_ p: Preview) {
    #if STUDIO_TEST
      guard let url = example, checkState["board"] == nil else { return }
      if p.version == 1 {
        p.bot()
        return
      }
      if p.version != 2 { return }
      checkState["board"] = true
      checkState["version"] = p.version
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
        p.view.takeSnapshot(with: nil) { img, err in
          if let image = img, let data = image.tiffRepresentation,
            let bitmap = NSBitmapImageRep(data: data)
          {
            try? bitmap.representation(using: .png, properties: [:])?.write(
              to: url.appendingPathComponent("game.png"))
          }
          try? Data(json(self.checkState).utf8).write(to: url.appendingPathComponent("ui.json"))
          self.engine.close()
          exit(0)
        }
      }
    #endif
  }
  func failTest(_ reason: String) {
    #if STUDIO_TEST
      FileHandle.standardError.write(Data(reason.utf8))
      engine.close()
      exit(2)
    #endif
  }
  #if STUDIO_TEST
    func exerciseWelcome(_ path: String) {
      let scenario = ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] ?? "new"
      if scenario == "simple" {
        simple?.runTrial()
        return
      }
      if scenario == "update" { return }
      if scenario == "login" {
        welcome?.skip.performClick(nil)
        enter("create", ["dir": path, "source": "starfort"])
        return
      }
      if scenario == "trash" {
        welcome?.skip.performClick(nil)
        enter("create", ["dir": path, "source": "blank"])
        return
      }
      if reviewTrial {
        welcome?.skip.performClick(nil)
        enter("create", ["dir": path, "source": "turnbased"])
        return
      }
      if scenario != "new" {
        let expected = scenario == "skip"
        guard (welcome != nil) == expected else {
          failTest("自动启动条件错误")
          return
        }
        if !expected { guideButton?.performClick(nil) }
        guard let guide = welcome else {
          failTest("无法重开向导")
          return
        }
        guide.skip.performClick(nil)
        guard welcome == nil, welcomeDone, dir.isEmpty else {
          failTest("跳过时写入工程或没有记住偏好")
          return
        }
        try? Data(json(["passed": true, "platform": "macos"]).utf8).write(
          to: URL(fileURLWithPath: path).appendingPathComponent(scenario + ".json"))
        engine.close()
        exit(0)
      }
      guard let guide = welcome else {
        failTest("缺少向导")
        return
      }
      checkState["firstRun"] = !welcomeDone && guide.step == 0 && guide.source == "blank"
      shot("welcome")
      guide.choose(3)
      let realtime = guide.source == "realtime" && !guide.limited
      guide.choose(2)
      let existing = games.contains { ($0["source"] as? String) == guide.source }
      guide.choose(1)
      checkState["templateChoice"] = realtime && existing && guide.source == "turnbased"
      guide.choose(0)
      guide.next.performClick(nil)
      guide.nameField.stringValue = "  "
      guide.next.performClick(nil)
      let invalid = guide.step == 1 && !welcomeDone
      guide.nameField.stringValue = "星河对弈"
      guide.brief.string = "两人轮流占领星点，先连成一线者获胜。\n先补齐越界和重复落子的测试。"
      guide.next.performClick(nil)
      checkState["validations"] = invalid && guide.step == 1 && !welcomeDone
      let parent = URL(fileURLWithPath: path).appendingPathComponent("我的游戏 Projects")
      do {
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
      } catch {
        failTest(error.localizedDescription)
        return
      }
      guide.selectFolder(parent.path)
      guide.back.performClick(nil)
      guide.next.performClick(nil)
      checkState["back"] =
        guide.nameField.stringValue == "星河对弈" && guide.brief.string.contains("重复落子")
        && guide.folder == parent.path && !welcomeDone
      self.shot("details")
      guide.next.performClick(nil)
      guard guide.step == 2 && !welcomeDone && guide.selectedTool == nil else {
        failTest("向导提前完成")
        return
      }
      self.shot("tools")
      let toolButtons = {
        guide.page.subviews.compactMap { ($0 as? NSScrollView)?.documentView }.first?.subviews
          .compactMap { $0 as? Control } ?? []
      }
      guard toolButtons().count >= 2 else {
        failTest("未检测到 Finder")
        return
      }
      toolButtons()[1].performClick(nil)
      guard guide.selectedTool?.name == "Finder", guide.next.title == "创建并打开", !testExternalLaunch
      else {
        failTest("工具选择错误")
        return
      }
      toolButtons()[0].performClick(nil)
      guard guide.selectedTool == nil else {
        failTest("未返回工作室编辑器")
        return
      }
      self.checkState["toolSelection"] = true
      guide.next.performClick(nil)
    }
    func shot(_ name: String) {
      guard let img = root.bitmapImageRepForCachingDisplay(in: root.bounds), let dest = example
      else { return }
      root.layoutSubtreeIfNeeded()
      root.cacheDisplay(in: root.bounds, to: img)
      try? img.representation(using: .png, properties: [:])?.write(
        to: dest.appendingPathComponent(name + ".png"))
    }
  #endif
}
