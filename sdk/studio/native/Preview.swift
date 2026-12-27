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
  init(_ app: Studio) { self.app = app }
  func start(_ data: Record) {
    initial = data
    window.isReleasedWhenClosed = false
    window.title = "试运行 · " + app.title
    window.delegate = self
    window.contentView = root
    window.minSize = NSSize(width: 680, height: 520)
    root.fill(gray(17))
    root.button("  电脑走一步", "forward.end.fill", 14, 9, 140, true) { [weak self] in self?.bot() }
    status = root.label("正在加载棋盘…", 170, 17, 475, 14)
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
    if app.preview === self { app.preview = nil }
  }
  func update(_ r: Record) {
    guard let room = r["room"] as? Record, let n = room["version"] as? Int else { return }
    version = n
    status.stringValue =
      room["status"] as? String == "finished"
      ? "对局结束" : "第 \(n) 手    玩家 \((room["you"] as? Int ?? 0)+1)"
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

    case "action":
      if let action = obj["action"], obj["version"] as? Int == version {
        app.run("action", ["action": action, "version": version]) { [weak self] in self?.update($0)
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
        self.shot("home")
        self.enter("create", ["dir": path, "source": "gomoku"])
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 45) {
        self.failTest("界面测试超时 \(self.checkState)")
      }
    #endif
  }
  func exercise() {
    #if STUDIO_TEST
      guard example != nil else { return }
      if checkState["created"] == nil {
        checkState = ["created": true, "templates": templates.count, "platform": "macos"]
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
          try? (current + "\n\n").write(to: url, atomically: true, encoding: .utf8)
          self.refresh()
        }
      } else if checkState["external"] == nil {
        checkState["external"] = saved.hasSuffix("\n\n\n")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
          self.shot("editor")
          self.task()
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
    func shot(_ name: String) {
      guard let img = root.bitmapImageRepForCachingDisplay(in: root.bounds), let dest = example
      else { return }
      root.cacheDisplay(in: root.bounds, to: img)
      try? img.representation(using: .png, properties: [:])?.write(
        to: dest.appendingPathComponent(name + ".png"))
    }
  #endif
}
