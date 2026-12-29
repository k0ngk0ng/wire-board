import AppKit
import ApplicationServices

func canTarget(_ hint: String, _ current: String, _ secret: Bool) -> Bool {
  let title = hint.lowercased()
  let positive = [
    "ask", "chat", "agent", "prompt", "message", "what would you", "describe", "提问", "询问", "对话",
    "消息", "输入指令", "向 ai", "描述任务", "让 codex", "想要",
  ]
  let excluded = ["find", "search", "password", "terminal", "editor code", "搜索", "密码", "终端", "查找"]
  return !secret && current.isEmpty && positive.contains { title.contains($0) }
    && !excluded.contains { title.contains($0) }
}
extension Simple {
  func copyTask() {
    guard !task.isEmpty else { return }
    if app.example == nil {
      NSPasteboard.general.clearContents()
      guard NSPasteboard.general.setString(task, forType: .string) else {
        notice("复制失败，可在预览中手动选择提示词")
        return
      }
    }
    notice("提示词已复制。在 AI 对话框按 ⌘V 粘贴，确认后发送。")
  }
  func handoff(_ choice: Destination) {
    copyTask()
    guard app.example == nil else {
      app.launch(choice)
      return
    }
    guard let target = choice.app, choice.tool == nil else {
      app.launch(choice)
      return
    }
    guard !app.inProject(target), FileManager.default.fileExists(atPath: target.path) else {
      notice("找不到所选应用。提示词已复制，请重新选择工具。")
      return
    }
    let folder = URL(fileURLWithPath: app.dir, isDirectory: true)
    let text = task
    let token = UUID()
    handoffID = token
    NSWorkspace.shared.open(
      [folder], withApplicationAt: target, configuration: NSWorkspace.OpenConfiguration()
    ) { [weak self] running, error in
      DispatchQueue.main.async {
        guard let self = self, self.handoffID == token else { return }
        guard let running = running, error == nil,
          running.bundleURL?.resolvingSymlinksInPath() == target.resolvingSymlinksInPath()
        else {
          self.notice("无法确认 AI 窗口。提示词已复制，请在新对话中按 ⌘V。")
          return
        }
        guard AXIsProcessTrusted() else {
          self.notice("提示词已复制。请在 AI 对话框按 ⌘V，确认后发送。")
          return
        }
        self.fillDraft(running, folder, text, token, 16)
      }
    }
  }
  func fillDraft(
    _ running: NSRunningApplication, _ folder: URL, _ text: String, _ token: UUID, _ attempts: Int
  ) {
    guard attempts > 0, app.simple === self, handoffID == token, !running.isTerminated,
      app.dir == folder.path, task == text
    else { return }
    func value(_ object: AXUIElement, _ key: String) -> CFTypeRef? {
      var raw: CFTypeRef?
      return AXUIElementCopyAttributeValue(object, key as CFString, &raw) == .success ? raw : nil
    }
    func element(_ object: AXUIElement, _ key: String) -> AXUIElement? {
      guard let v = value(object, key), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
      return (v as! AXUIElement)
    }
    let process = AXUIElementCreateApplication(running.processIdentifier)
    AXUIElementSetMessagingTimeout(process, 0.25)
    if running.isActive, let window = element(process, kAXFocusedWindowAttribute),
      let input = element(process, kAXFocusedUIElementAttribute),
      let role = value(input, kAXRoleAttribute) as? String,
      [kAXTextAreaRole, kAXTextFieldRole].contains(role),
      let current = value(input, kAXValueAttribute) as? String
    {
      let title = value(window, kAXTitleAttribute) as? String ?? ""
      let document = value(window, kAXDocumentAttribute) as? String ?? ""
      let hint = [kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXTitleAttribute]
        .compactMap { value(input, $0) as? String }.joined(separator: " ")
      let secret = (value(input, kAXSubroleAttribute) as? String) == kAXSecureTextFieldSubrole
      var editable: DarwinBoolean = false
      if title.contains(folder.lastPathComponent) || URL(string: document)?.path == folder.path,
        canTarget(hint, current, secret),
        AXUIElementIsAttributeSettable(input, kAXValueAttribute as CFString, &editable) == .success,
        editable.boolValue,
        running.isActive, let focused = element(process, kAXFocusedUIElementAttribute),
        CFEqual(focused, input),
        (value(input, kAXValueAttribute) as? String) == "",
        AXUIElementSetAttributeValue(input, kAXValueAttribute as CFString, text as CFString)
          == .success
      {
        if value(input, kAXValueAttribute) as? String == text { notice("提示词已填入，请在 AI 中确认并发送。") }
        return
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
      self?.fillDraft(running, folder, text, token, attempts - 1)
    }
  }
}
