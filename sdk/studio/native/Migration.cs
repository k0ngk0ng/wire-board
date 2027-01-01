using System;
using System.Drawing;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed partial class Studio
{
    async Task UpgradeFixedSDK()
    {
        if (busy || dir == "") return;
        if (checkId != "" && checkDir == dir) { MessageBox.Show(this, "请先完成或取消当前工程的检查。"); return; }
        if (preview != null) { MessageBox.Show(this, "请先关闭试运行窗口。"); return; }
        if (center != null) { MessageBox.Show(this, "请先保存并关闭项目设置。"); return; }
        if (simple != null && simple.WaitingId != "") { ShowTransfer(); return; }
        if (!await Save()) return;
        string directory = dir;
        var data = await Run("migration_preview", null);
        if (data != null && dir == directory) await ReviewSDKMigration(data, directory);
    }

    DialogResult MigrationDialog(string title, string diff, bool chooseUndo)
    {
        using (var dialog = new Form { Text = title, Width = 920, Height = 660, MinimumSize = new Size(720, 480), StartPosition = FormStartPosition.CenterParent, BackColor = Gray(22), ForeColor = Color.White, Font = FontOf(10, false), ShowInTaskbar = false })
        {
            var actions = new Panel { Dock = DockStyle.Bottom, Height = 58, BackColor = Gray(28) };
            var explanation = new Label { Dock = DockStyle.Top, Height = 48, Padding = new Padding(14), Text = "仅更新已核对的 SDK 固定文件。任务书、版本、作者规则、游戏、素材和测试保持原样。" };
            var text = new TextBox { Dock = DockStyle.Fill, ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Both, WordWrap = false, BackColor = Gray(18), ForeColor = Gray(230), Font = new Font("Consolas", 10), BorderStyle = BorderStyle.None, Text = diff.Replace("\r", "").Replace("\n", "\r\n") };
            dialog.Controls.Add(text);
            dialog.Controls.Add(explanation);
            dialog.Controls.Add(actions);
            var confirm = Button(actions, title.StartsWith("撤销", StringComparison.Ordinal) ? "确认撤销" : "应用升级", 14, 10, 126, true, delegate { dialog.DialogResult = DialogResult.OK; });
            if (chooseUndo) Button(actions, "查看撤销差异", 154, 10, 152, false, delegate { dialog.DialogResult = DialogResult.Retry; });
            var cancel = Button(actions, "取消", chooseUndo ? 320 : 154, 10, 112, false, delegate { dialog.DialogResult = DialogResult.Cancel; });
            dialog.AcceptButton = confirm;
            dialog.CancelButton = cancel;
            return dialog.ShowDialog(this);
        }
    }

    async Task ReviewSDKMigration(Data data, string directory)
    {
        var plan = (Data)data["plan"];
        var changes = ((System.Collections.IEnumerable)plan["changes"]).Cast<Data>().ToArray();
        bool canUndo = data.ContainsKey("undoAvailable") && (bool)data["undoAvailable"];
        if (changes.Length == 0)
        {
            if (canUndo) await ReviewSDKUndo(data, directory);
            else MessageBox.Show(this, data.ContainsKey("undoNotice") ? (string)data["undoNotice"] : "SDK 固定文件已是当前版本。", "乐境工作室");
            return;
        }
        var choice = MigrationDialog("升级固定 SDK 文件 · " + changes.Length + " 项", (string)data["diff"], canUndo);
        if (choice == DialogResult.OK && dir == directory)
        {
            var result = await Run("migration_apply", new Data { { "dir", directory }, { "base", plan["sourceDigest"] } });
            if (result != null) await FinishSDKMigration(result);
        }
        else if (choice == DialogResult.Retry && canUndo) await ReviewSDKUndo(data, directory);
    }

    async Task ReviewSDKUndo(Data data, string directory)
    {
        var undo = (Data)data["undo"];
        if (MigrationDialog("撤销本次 SDK 固定文件升级", (string)data["undoDiff"], false) == DialogResult.OK && dir == directory)
        {
            var result = await Run("migration_undo", new Data { { "dir", directory }, { "base", undo["sourceDigest"] } });
            if (result != null) await FinishSDKMigration(result);
        }
    }

    async Task FinishSDKMigration(Data data)
    {
        string message = (string)data["message"];
        if (simple != null) simple.FixedSDKChanged(message);
        else { await RefreshFiles(); Log(message); }
    }

    sealed partial class Simple
    {
        public void FixedSDKChanged(string message)
        {
            bool complete = passed && stepNumber == 3;
            passed = false;
            if (complete) Complete(message);
            Notice(message);
        }
    }
}
}
