using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Windows.Automation;
using System.Windows.Forms;
namespace Joyverse
{
sealed partial class Studio
{
    static bool CanTarget(string hint, string current, bool secret)
    {
        string title = hint.ToLowerInvariant();
        var positive =
            new[] { "ask",  "chat", "agent", "prompt",   "message", "what would you", "describe", "提问",
                    "询问", "对话", "消息",  "输入指令", "向 ai",   "描述任务",       "让 codex", "想要" };
        var excluded =
            new[] { "find", "search", "password", "terminal", "editor code", "搜索", "密码", "终端", "查找" };
        return !secret && current == "" && positive.Any(title.Contains) && !excluded.Any(title.Contains);
    }
    sealed partial class Simple
    {
        int handoffId;
        bool CopyTask()
        {
            try
            {
                if (app.Trial == null)
                    Clipboard.SetText(task);
                Notice("提示词已复制。在 AI 对话框按 Ctrl+V 粘贴，确认后发送。");
                return true;
            }
            catch (Exception)
            {
                Notice("剪贴板不可用。请打开提示词预览后手动复制。");
                return false;
            }
        }
        async void Handoff(Destination choice)
        {
            if (!CopyTask())
                return;
            var token = ++handoffId;
            app.LaunchDestination(choice);
            if (app.Trial != null || choice.Format != "\"{folder}\"" || choice.Name == "文件资源管理器")
                return;
            string folder = app.dir, content = task;
            for (int i = 0; i < 16; i++)
            {
                await Task.Delay(450);
                if (IsDisposed || app.simple != this || app.dir != folder || token != handoffId ||
                    content != task)
                    return;
                bool filled = await Task.Run(delegate {
                    try
                    {
                        var input = AutomationElement.FocusedElement;
                        if (input == null || input.Current.IsPassword || !input.Current.HasKeyboardFocus ||
                            input.Current.ControlType != ControlType.Edit)
                            return false;
                        using (var process = Process.GetProcessById(input.Current.ProcessId))
                        {
                            if (!String.Equals(process.MainModule.FileName, choice.Program,
                                               StringComparison.OrdinalIgnoreCase))
                                return false;
                        }
                        var top = input;
                        var walker = TreeWalker.ControlViewWalker;
                        for (int depth = 0;
                             depth < 32 && top != null && top.Current.ControlType != ControlType.Window; depth++)
                            top = walker.GetParent(top);
                        if (top == null || top.Current.ControlType != ControlType.Window ||
                            top.Current.ProcessId != input.Current.ProcessId ||
                            !top.Current.Name.Contains(Path.GetFileName(folder)))
                            return false;
                        object raw;
                        if (!input.TryGetCurrentPattern(ValuePattern.Pattern, out raw))
                            return false;
                        var value = (ValuePattern)raw;
                        if (value.Current.IsReadOnly ||
                            !CanTarget(input.Current.Name + " " + input.Current.HelpText, value.Current.Value,
                                       input.Current.IsPassword))
                            return false;
                        if (token != handoffId || !input.Current.HasKeyboardFocus ||
                            !Automation.Compare(input, AutomationElement.FocusedElement) ||
                            value.Current.Value != "")
                            return false;
                        value.SetValue(content);
                        return value.Current.Value == content;
                    }
                    catch (Exception)
                    {
                        return false;
                    }
                });
                if (filled)
                {
                    if (!IsDisposed && app.simple == this && token == handoffId)
                        Notice("提示词已填入，请在 AI 中确认并发送。");
                    return;
                }
            }
        }
    }
}
}
