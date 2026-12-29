import AppKit

struct Destination {
  let name: String
  let app: URL?
  let tool: URL?
  init(_ name: String, _ app: URL? = nil, _ tool: URL? = nil) {
    self.name = name
    self.app = app
    self.tool = tool
  }
}
extension Studio {
  func destinations() -> [Destination] {
    let fm = FileManager.default
    let home = fm.homeDirectoryForCurrentUser
    var items = [Destination("Finder")]
    let catalog = [
      ("Codex", "Codex", "com.openai.codex"),
      ("Claude Code", "Claude Code", "com.anthropic.claudecode"),
      ("DeepSeek Harness", "DeepSeek Harness", ""),
      ("Windsurf", "Windsurf", "com.exafunction.windsurf"),
      ("Trae", "Trae", ""), ("Qoder", "Qoder", ""), ("Kiro", "Kiro", ""),
      ("Visual Studio Code", "Visual Studio Code", "com.microsoft.VSCode"),
      ("Cursor", "Cursor", "com.todesktop.230313mzl4w4u92"), ("Zed", "Zed", "dev.zed.Zed"),
      ("iTerm2", "iTerm", "com.googlecode.iterm2"), ("终端", "Terminal", "com.apple.Terminal"),
      ("Warp", "Warp", "dev.warp.Warp-Stable"), ("Ghostty", "Ghostty", "com.mitchellh.ghostty"),
      ("WezTerm", "WezTerm", "com.github.wez.wezterm"), ("Alacritty", "Alacritty", "org.alacritty"),
    ]
    for (name, file, bundle) in catalog {
      let paths = ["/Applications", home.path + "/Applications", "/System/Applications/Utilities"]
        .map { URL(fileURLWithPath: $0 + "/" + file + ".app") }
      if let app = paths.first(where: { fm.fileExists(atPath: $0.path) })
        ?? (bundle.isEmpty
          ? nil : NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle)),
        !inProject(app)
      {
        items.append(Destination(name, app))
      }
    }
    var bins = [".local/bin", ".claude/local", "bin", ".bun/bin", ".volta/bin", ".cargo/bin"].map {
      home.appendingPathComponent($0)
    }
    let nvm = home.appendingPathComponent(".nvm/versions/node")
    if let versions = try? fm.contentsOfDirectory(
      at: nvm, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
    {
      bins += versions.sorted {
        $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedDescending
      }.map { $0.appendingPathComponent("bin") }
    }
    let paths = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(
      String.init)
    bins += (["/opt/homebrew/bin", "/usr/local/bin"] + paths.filter { $0.hasPrefix("/") }).map {
      URL(fileURLWithPath: $0)
    }
    for (label, names) in [
      ("Codex", ["codex"]), ("Claude Code", ["claude"]),
      (
        "DeepSeek Harness",
        ["deepseek-harness", "deepseek", "deepseek-code", "deepseek-tui", "deepseek-cli"]
      ), ("OpenCode", ["opencode"]), ("Gemini CLI", ["gemini"]),
    ] {
      let candidates = names.flatMap { file in bins.map { $0.appendingPathComponent(file) } }
      if let url = candidates.first(where: { canRun($0) }) {
        let name = items.contains(where: { $0.name == label }) ? label + " CLI" : label
        items.append(Destination(name, nil, url))
      }
    }
    if let path = UserDefaults.standard.string(forKey: "studio.customTool") {
      let url = URL(fileURLWithPath: path)
      if canRun(url) && !items.contains(where: { $0.tool == url }) {
        items.append(Destination(url.lastPathComponent, nil, url))
      }
    }
    return items
  }
  func inProject(_ url: URL) -> Bool {
    if dir.isEmpty { return false }
    let project = URL(fileURLWithPath: dir).resolvingSymlinksInPath().standardizedFileURL.path
    let path = url.resolvingSymlinksInPath().standardizedFileURL.path
    return path == project || path.hasPrefix(project + "/")
      || url.standardizedFileURL.path.hasPrefix(project + "/")
  }
  func canRun(_ url: URL) -> Bool {
    (!inProject(url) && FileManager.default.isExecutableFile(atPath: url.path)
      && (try? url.resolvingSymlinksInPath().resourceValues(forKeys: [.isRegularFileKey])
        .isRegularFile) == true)
  }
  @objc func openWith() {
    afterSave {
      let menu = NSMenu(title: "打开方式")
      for item in self.destinations() {
        let action = NSMenuItem(
          title: item.name, action: #selector(self.launchDestination(_:)), keyEquivalent: "")
        action.target = self
        action.representedObject = item
        if let app = item.app {
          action.image = NSWorkspace.shared.icon(forFile: app.path)
        } else {
          action.image = NSImage(
            systemSymbolName: item.tool == nil ? "folder" : "terminal",
            accessibilityDescription: nil)
        }
        action.image?.size = NSSize(width: 16, height: 16)
        menu.addItem(action)
      }
      menu.addItem(.separator())
      for (label, action) in [
        ("其他应用…", #selector(self.pickApp)), ("添加命令行工具…", #selector(self.pickCLI)),
      ] {
        let item = menu.addItem(withTitle: label, action: action, keyEquivalent: "")
        item.target = self
      }
      menu.popUp(positioning: nil, at: NSPoint(x: 348, y: 46), in: self.header)
    }
  }
  @objc func pickApp() { external() }
  @objc func pickCLI() {
    let panel = NSOpenPanel()
    panel.prompt = "使用此工具"
    panel.showsHiddenFiles = true
    if panel.runModal() == .OK, let url = panel.url {
      guard canRun(url) else {
        alert("请选择工程目录外已安装的可执行文件")
        return
      }
      UserDefaults.standard.set(url.path, forKey: "studio.customTool")
      launch(Destination(url.lastPathComponent, nil, url))
    }
  }
  @objc func launchDestination(_ sender: NSMenuItem) {
    if let item = sender.representedObject as? Destination { launch(item) }
  }
  func launch(_ item: Destination) {
    #if STUDIO_TEST
      if example != nil {
        testExternalLaunch = true
        return
      }
    #endif
    let workspace = NSWorkspace.shared
    var url = URL(fileURLWithPath: dir, isDirectory: true)
    var app = item.app
    if let tool = item.tool {
      guard canRun(tool) else {
        alert("命令行工具不可用")
        return
      }
      app = workspace.urlForApplication(withBundleIdentifier: "com.apple.Terminal")
      guard app != nil else {
        alert("找不到系统终端")
        return
      }
      do {
        url = try launchFile(tool, dir)
      } catch {
        alert(error.localizedDescription)
        return
      }
    }
    if let app = app {
      let tmp = item.tool == nil ? nil : url
      workspace.open([url], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration())
      { _, err in
        if let error = err {
          if let file = tmp { try? FileManager.default.removeItem(at: file) }
          DispatchQueue.main.async { self.alert(error.localizedDescription) }
        }
      }
    } else {
      folder()
    }
  }
  func launchFile(_ tool: URL, _ project: String) throws -> URL {
    func quote(_ v: String) -> String { "'" + v.replacingOccurrences(of: "'", with: "'\\''") + "'" }
    let fm = FileManager.default
    let url = (example ?? fm.temporaryDirectory).appendingPathComponent(
      "Studio-" + UUID().uuidString + ".command")
    let text =
      "set -e\n/bin/rm -f " + quote(url.path) + "\ncd -- " + quote(project) + "\nexport PATH="
      + quote(tool.deletingLastPathComponent().path)
      + ":/opt/homebrew/bin:/usr/local/bin:\"$PATH\"\nexec " + quote(tool.path) + "\n"
    try Data(text.utf8).write(to: url, options: .withoutOverwriting)
    do { try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path) } catch {
      try? fm.removeItem(at: url)
      throw error
    }
    return url
  }
}
