#if STUDIO_TEST
  import AppKit
  extension Studio {
    func testWait(_ folder: String, _ result: Record, _ review: Review) {
      guard reviewTrial, let path = example else { return }
      guard dir != folder, source == "blank", review.observed.count >= 5, review.coverVerified,
        result["waiting"] as? Bool == true, let id = result["id"] as? String,
        let digest = result["digest"] as? String
      else {
        failTest("提交打断了其他工程或缺少回执")
        return
      }
      checkState["receipt"] =
        [
          "switched": true, "stages": review.observed.count, "cover": review.coverVerified,
          "digest": digest, "status": result["status"] as? String ?? "", "platform": "macos",
          "doubleSubmit": review.send.isEnabled,
        ] as Record
      review.dismiss()
      engine.call(["op": "open", "dir": folder]) { locked in
        guard locked["waiting"] as? Bool == true, locked["ok"] as? Bool == false else {
          self.failTest("已提交作品仍可编辑")
          return
        }
        self.showWaiting(folder, locked)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
          guard let page = self.simple, page.waitingID == id, page.stage == 4,
            let img = page.canvas.bitmapImageRepForCachingDisplay(in: page.canvas.bounds)
          else {
            self.failTest("没有进入等待页")
            return
          }
          page.canvas.cacheDisplay(in: page.canvas.bounds, to: img)
          try? img.representation(using: .png, properties: [:])?.write(
            to: path.appendingPathComponent("review-pending.png"))
          page.start()
          guard self.dir.isEmpty, let button = page.progressButton else {
            self.failTest("首页没有进度入口")
            return
          }
          button.performClick(nil)
        }
      }
    }
  }
  extension Review {
    func testBoard(_ result: Record) {
      guard app.reviewTrial, let path = app.example, var row = app.checkState["receipt"] as? Record
      else { return }
      guard !user.isEmpty, !send.isEnabled, send.isHidden, (result["count"] as? Int ?? 0) > 0,
        !(result["history"] as? String ?? "").isEmpty
      else {
        app.failTest("找不到已提交的工程")
        return
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
        guard let img = self.view.bitmapImageRepForCachingDisplay(in: self.view.bounds) else {
          return
        }
        self.view.cacheDisplay(in: self.view.bounds, to: img)
        try? img.representation(using: .png, properties: [:])?.write(
          to: path.appendingPathComponent("review-reopened.png"))
        self.app.reviewEngine?.call(["op": "logout"]) { _ in
          self.app.reviewEngine?.call(["op": "progress"]) { loggedOut in
            guard loggedOut["user"] as? String == "", loggedOut["history"] as? String == "" else {
              self.app.failTest("退出后泄漏")
              return
            }
            for key in ["reopened", "direct", "readOnly", "loggedOut"] { row[key] = true }
            try? Data(json(row).utf8).write(to: path.appendingPathComponent("review.json"))
            self.app.reviewEngine?.close()
            self.app.engine.close()
            exit(0)
          }
        }
      }
    }
  }
#endif
