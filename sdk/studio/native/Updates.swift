import AppKit

extension Studio {
  @objc func showUpdates() { updates.present() }
  var restartAllowed: Bool {
    !busy && !dirty && center == nil && preview == nil && inspectionID.isEmpty
      && submission == nil && welcome == nil && dir.isEmpty && (simple == nil || simple?.stage == 0)
  }
}

final class StudioUpdates {
  unowned let app: Studio
  let version =
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  let panel = NSPanel(
    contentRect: NSRect(x: 0, y: 0, width: 434, height: 202), styleMask: [.titled, .closable],
    backing: .buffered, defer: false)
  let root = Surface()
  let bar = NSProgressIndicator()
  var label: NSTextField!
  var check: Control!
  var restart: Control!
  var worker: Engine?
  var clock: Timer?
  var checking = false
  var ready = ""
  var percent = 0
  #if STUDIO_TEST
    var exercise = false, manual = false, observed = false
  #endif

  init(_ parent: Studio) {
    app = parent
    panel.isReleasedWhenClosed = false
    panel.title = "工作室更新"
    panel.contentView = root
    root.fill(gray(22))
    root.label("乐境工作室", 24, 20, 200, 19, ink, true)
    let value = root.label("当前版本  " + version, 224, 26, 186, 13, dim)
    value.alignment = .right
    label = root.label("正在检查更新…", 24, 68, 386, 14)
    root.add(bar, 24, 100, 386, 12)
    bar.isIndeterminate = false
    bar.minValue = 0
    bar.maxValue = 100
    check = root.button("检查更新", "arrow.clockwise", 278, 142, 132, true) { [weak self] in
      self?.beginCheck()
    }
    restart = root.button("重启使用新版", "arrow.clockwise", 250, 142, 160, true) { [weak self] in
      self?.switchVersion()
    }
    restart.isHidden = true
    panel.center()
  }
  func begin() {
    #if STUDIO_TEST
      if app.example != nil {
        guard ProcessInfo.processInfo.environment["STUDIO_WELCOME_CASE"] == "update" else { return }
        exercise = true
      }
    #endif
    clock = Timer.scheduledTimer(withTimeInterval: 1800, repeats: true) { [weak self] _ in
      guard let self = self, self.ready.isEmpty else { return }
      self.beginCheck()
    }
    beginCheck()
  }
  func stop() {
    clock?.invalidate()
    worker?.close()
    worker = nil
  }
  func present() {
    panel.makeKeyAndOrderFront(nil)
    if ready.isEmpty { beginCheck() } else { showReady() }
  }
  func beginCheck() {
    if checking { return }
    if worker == nil {
      let e = Engine()
      do {
        try e.launch()
        worker = e
      } catch {
        label.stringValue = "无法启动更新服务"
        return
      }
    }
    checking = true
    check.isEnabled = false
    label.stringValue = "正在检查更新…"
    bar.isHidden = false
    bar.doubleValue = 0
    worker?.call(
      ["op": "updateCheck", "progress": true],
      progress: { [weak self] step in
        guard let self = self, let count = step["completed"] as? Int else { return }
        self.percent = count
        self.bar.doubleValue = Double(count)
        self.label.stringValue =
          (step["label"] as? String ?? "")
          + (count > 0 && count < 100 ? "   " + String(count) + "%" : "")
        #if STUDIO_TEST
          if count > 0 && count < 100 { self.observed = true }
        #endif
      }
    ) { [weak self] result in
      guard let self = self else { return }
      self.checking = false
      self.check.isEnabled = true
      self.bar.isHidden = true
      self.ready = result["target"] as? String ?? ""
      if self.ready.isEmpty {
        self.label.stringValue = result["error"] as? String ?? "已是最新版本"
      } else {
        self.showReady()
      }
      #if STUDIO_TEST
        self.record(result)
      #endif
    }
  }
  func showReady() {
    check.isHidden = true
    restart.isHidden = false
    restart.isEnabled = app.restartAllowed
    label.stringValue = "版本 " + ready + " 已就绪，下次启动时自动更新"
    bar.isHidden = false
    bar.doubleValue = 100
    NSApp.mainMenu?.items.first?.submenu?.item(withTitle: "检查更新…")?.title = "更新已就绪 · " + ready
  }
  func switchVersion() {
    guard app.restartAllowed, !ready.isEmpty, !checking else {
      showReady()
      return
    }
    app.busy = true
    restart.isEnabled = false
    app.main.ignoresMouseEvents = true
    label.stringValue = "正在启动新版…"
    worker?.call(["op": "updateRestart"]) { [weak self] result in
      guard let self = self else { return }
      self.app.busy = false
      self.app.main.ignoresMouseEvents = false
      if result["launched"] as? Bool == true {
        NSApp.terminate(nil)
        return
      }
      self.ready = ""
      self.check.isHidden = false
      self.restart.isHidden = true
      self.label.stringValue = "新版启动失败，已保留当前版本"
    }
  }
  #if STUDIO_TEST
    func record(_ result: Record) {
      guard exercise, let path = app.example else { return }
      if !manual {
        manual = true
        app.showUpdates()
        if !ready.isEmpty { beginCheck() }
        return
      }
      let menu =
        NSApp.mainMenu?.items.first?.submenu?.items.contains(where: {
          $0.action == #selector(Studio.showUpdates)
        }) ?? false
      app.dirty = true
      let safe = !app.restartAllowed
      app.dirty = false
      let row: Record = [
        "version": version, "state": result["state"] as? String ?? "failed", "target": ready,
        "menu": menu, "automatic": true, "manual": panel.isVisible, "progress": observed,
        "protected": safe,
      ]
      if let image = root.bitmapImageRepForCachingDisplay(in: root.bounds) {
        root.cacheDisplay(in: root.bounds, to: image)
        try? image.representation(using: .png, properties: [:])?.write(
          to: path.appendingPathComponent("updates-" + version + ".png"))
      }
      do {
        try writeTrialFile(Data(json(row).utf8), to: path.appendingPathComponent("update.json"))
      } catch { app.failTest(error.localizedDescription) }
      stop()
      app.engine.close()
      exit(0)
    }
  #endif
}
