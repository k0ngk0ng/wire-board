import AppKit

extension Studio {
  func projectActions(_ path: String, _ y: CGFloat) {
    let button = side.add(NSPopUpButton(frame: .zero, pullsDown: true), 169, y + 2, 35, 30)
    button.isBordered = false
    button.addItem(withTitle: "…")
    button.setAccessibilityLabel("管理 " + projectName(path))
    button.toolTip = "管理工程"
    for (name, action) in [
      ("从列表移除", #selector(removeRecent(_:))), ("移到废纸篓…", #selector(trashRecent(_:))),
    ] {
      let item = NSMenuItem(title: name, action: action, keyEquivalent: "")
      item.target = self
      item.representedObject = path
      button.menu?.addItem(item)
    }
  }
  func forget(_ path: String) {
    let items = recent().filter { $0 != path }
    #if STUDIO_TEST
      if example != nil {
        testRecent = items
        home()
        return
      }
    #endif
    UserDefaults.standard.set(items, forKey: "studio.recent")
    home()
  }
  @objc func removeRecent(_ sender: NSMenuItem) {
    if let path = sender.representedObject as? String { forget(path) }
  }
  func canRecycle(_ path: String) -> Bool {
    let url = URL(fileURLWithPath: path).standardizedFileURL
    let real = url.resolvingSymlinksInPath()
    let home = FileManager.default.homeDirectoryForCurrentUser.resolvingSymlinksInPath()
    guard url.path == path, real.path == url.path, real.pathComponents.count > 3,
      home.path != real.path, !home.path.hasPrefix(real.path + "/"),
      (try? real.resourceValues(forKeys: [.isDirectoryKey, .volumeIsLocalKey])).map({
        $0.isDirectory == true && $0.volumeIsLocal == true
      }) == true,
      (try? real.appendingPathComponent("studio.json").resourceValues(forKeys: [
        .isRegularFileKey, .isSymbolicLinkKey,
      ])).map({ $0.isRegularFile == true && $0.isSymbolicLink != true }) == true
    else { return false }
    if !inspectionDir.isEmpty {
      let task =
        URL(fileURLWithPath: inspectionDir).resolvingSymlinksInPath().path.lowercased() + "/"
      let target = real.path.lowercased() + "/"
      if task.hasPrefix(target) || target.hasPrefix(task) { return false }
    }
    if let job = submission, job.working {
      let source = URL(fileURLWithPath: job.folder).resolvingSymlinksInPath().path.lowercased()
      let dest = real.path.lowercased()
      if source == dest || source.hasPrefix(dest + "/") || dest.hasPrefix(source + "/") {
        return false
      }
    }
    return true
  }
  @discardableResult func recycle(_ path: String) throws -> URL {
    guard recent().contains(path), canRecycle(path) else {
      throw CocoaError(.fileWriteNoPermission)
    }
    var dest: NSURL?
    try FileManager.default.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: &dest)
    if let job = submission, job.folder == path { job.dismiss() }
    forget(path)
    guard let result = dest else { throw CocoaError(.fileNoSuchFile) }
    return result as URL
  }
  @objc func trashRecent(_ sender: NSMenuItem) {
    guard let path = sender.representedObject as? String else { return }
    guard canRecycle(path) else {
      alert("工程不存在、路径不安全或正在检查、提交。可以仅从列表移除。")
      return
    }
    let confirm = NSAlert()
    confirm.messageText = "将「" + projectName(path) + "」移到废纸篓？"
    confirm.informativeText = path + "\n\n整个本地文件夹及其快照将被移走，线上作品不受影响。"
    confirm.addButton(withTitle: "取消")
    confirm.addButton(withTitle: "移到废纸篓")
    guard confirm.runModal() == .alertSecondButtonReturn else { return }
    do { try recycle(path) } catch { alert("无法移到废纸篓。" + error.localizedDescription) }
  }
}
