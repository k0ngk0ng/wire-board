#if STUDIO_TEST
  import AppKit

  extension Simple {
    func capture(_ name: String) {
      guard let folder = app.example,
        let image = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)
      else { return }
      canvas.cacheDisplay(in: canvas.bounds, to: image)
      try? image.representation(using: .png, properties: [:])?.write(
        to: folder.appendingPathComponent(name + ".png"))
    }
    func runTrial() {
      guard let trial = app.example else { return }
      capture("simple")
      pick(false)
      target = trial.path
      name.stringValue = "云上棋局"
      begin(true)
      guard app.dir.isEmpty, !status.stringValue.isEmpty else {
        app.failTest("空任务")
        return
      }
      status.stringValue = ""
      updatePath()
      request.string = "棋子连成一条线就得分，先得 5 分的人赢。"
      capture("request")
      begin(true)
    }
    func testPrompt() {
      guard let trial = app.example else { return }
      if firstDir.isEmpty {
        guard app.source == "blank", task.contains("棋子"), task.contains(app.dir),
          app.testExternalLaunch
        else {
          app.failTest("新建或提示词")
          return
        }
        firstDir = app.dir
        capture("handoff")
        inspect()
      } else if app.source == "blank" {
        guard firstDir == app.dir, task.contains("继续修改") else {
          app.failTest("修改路径")
          return
        }
        start()
        pick(true)
        useCatalog(true)
        list.selectItem(at: app.games.firstIndex(where: { $0["source"] as? String == "catan" })!)
        target = trial.path
        request.string = "替换配色"
        begin(false)
      } else {
        guard app.source == "catan", firstDir != app.dir, limited,
          task.contains("studio-assets.json"), !app.dir.isEmpty, canTarget("Ask AI", "", false),
          !canTarget("Search", "", false), !canTarget("Ask AI", "draft", false),
          !canTarget("Ask AI", "", true)
        else {
          app.failTest("平台副本或输入限制")
          return
        }
        let active = app.dir
        app.openFiles()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
          guard self.app.dir == active, self.app.simple == nil, self.app.workspace != nil else {
            self.app.failTest("工程文件编辑器")
            return
          }
          let row: Record = [
            "newGame": true, "existing": true, "copy": true, "prompt": true, "launch": true,
            "notSent": true, "safety": true, "files": true, "checked": true, "sameFolder": true,
            "limits": true, "empty": true, "platform": "macos",
          ]
          try? Data(json(row).utf8).write(to: trial.appendingPathComponent("simple.json"))
          self.app.engine.close()
          exit(0)
        }
      }
    }
    func testVerified() {
      capture("verified")
      start()
      pick(true)
      useCatalog(false)
      target = firstDir
      request.string = "继续修改"
      begin(false)
    }
  }
#endif
