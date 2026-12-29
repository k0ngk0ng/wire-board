using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed partial class Studio
{
    readonly string studioVersion = typeof(Studio).Assembly.GetName().Version.ToString(3);
    ToolStripMenuItem updateItem;
    Form updatePanel;
    Engine updateWorker;
    Label updateNote;
    Button updateCheck, updateRestart;
    ProgressBar updateBar;
    Timer updateTimer;
    string prepared = "";
    bool checkingUpdate;
#if STUDIO_TEST
    bool updateExercise, manualUpdate, sawProgress;
#endif
    bool CanRestart()
    {
        return !busy && !dirty && !centerDirty && center == null && preview == null && checkId == "" &&
               submission == null && welcome == null && dir == "" && (simple == null || !simple.InProgress);
    }
    void BeginUpdates()
    {
#if STUDIO_TEST
        if (Trial != null)
        {
            if (Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE") != "update")
                return;
            updateExercise = true;
        }
#endif
        updatePanel = new Form { Text = "工作室更新",
                                 ClientSize = new Size(448, 209),
                                 Font = Font,
                                 BackColor = Gray(22),
                                 ForeColor = Color.White,
                                 MaximizeBox = false,
                                 MinimizeBox = false,
                                 ShowInTaskbar = false,
                                 StartPosition = FormStartPosition.CenterParent,
                                 FormBorderStyle = FormBorderStyle.FixedDialog };
        updatePanel.FormClosing += delegate(object sender, FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                updatePanel.Hide();
            }
        };
        Label(updatePanel, "乐境工作室", 24, 18, 178, 15, true);
        var version = Label(updatePanel, "当前版本  " + studioVersion, 206, 27, 218, 10, false);
        version.TextAlign = ContentAlignment.TopRight;
        version.ForeColor = Gray(179);
        updateNote = Label(updatePanel, "正在检查更新…", 24, 72, 400, 10, false);
        updateBar = new ProgressBar { Left = 24, Top = 110, Width = 400, Height = 10, Maximum = 100 };
        updatePanel.Controls.Add(updateBar);
        updateCheck = Button(updatePanel, "检查更新", 287, 148, 137, true, delegate { CheckUpdate(); });
        updateRestart = Button(updatePanel, "重启使用新版", 264, 148, 160, true, delegate { SwitchVersion(); });
        updateRestart.Visible = false;
        updateTimer = new Timer { Interval = 1800000 };
        updateTimer.Tick += delegate
        {
            if (prepared == "")
                CheckUpdate();
        };
        updateTimer.Start();
        CheckUpdate();
    }
    void StopUpdates()
    {
        if (updateTimer != null)
            updateTimer.Dispose();
        if (updateWorker != null)
            updateWorker.Dispose();
        if (updatePanel != null)
            updatePanel.Dispose();
    }
    void ShowUpdates()
    {
        if (updatePanel == null || updatePanel.IsDisposed)
            return;
        if (!updatePanel.Visible)
            updatePanel.Show(this);
        updatePanel.Activate();
        if (prepared == "")
            CheckUpdate();
        else
            UpdateReady();
    }
    void UpdateReady()
    {
        updateCheck.Visible = false;
        updateRestart.Visible = true;
        updateRestart.Enabled = CanRestart();
        updateItem.Text = "更新已就绪 · " + prepared;
        updateNote.Text = "版本 " + prepared + " 已就绪，下次启动时自动更新";
        updateBar.Visible = true;
        updateBar.Value = 100;
    }
    async void CheckUpdate()
    {
        if (checkingUpdate)
            return;
        checkingUpdate = true;
        updateCheck.Enabled = false;
        updateBar.Visible = true;
        updateBar.Value = 0;
        updateNote.Text = "正在检查更新…";
        Data result;
        try
        {
            if (updateWorker == null)
                updateWorker = new Engine();
            var meter = new Progress<Data>(delegate(Data row) {
                if (IsDisposed || !checkingUpdate)
                    return;
                int count = (int)row["completed"];
                updateBar.Value = count;
                updateNote.Text = (string)row["label"] + (count > 0 && count < 100 ? "   " + count + "%" : "");
#if STUDIO_TEST
                if (count > 0 && count < 100)
                    sawProgress = true;
#endif
            });
            result = await updateWorker.Send(new Data { { "op", "updateCheck" }, { "progress", true } }, meter);
        }
        catch (Exception)
        {
            result = new Data { { "error", "无法检查更新，请稍后重试" } };
        }
        if (IsDisposed || updatePanel.IsDisposed)
            return;
        checkingUpdate = false;
        updateCheck.Enabled = true;
        updateBar.Visible = false;
        prepared = result.ContainsKey("target") ? (string)result["target"] : "";
        if (prepared != "")
            UpdateReady();
        else
            updateNote.Text = result.ContainsKey("error") ? (string)result["error"] : "已是最新版本";
#if STUDIO_TEST
        if (updateExercise)
            RecordUpdate(result);
#endif
    }
    async void SwitchVersion()
    {
        if (!CanRestart() || checkingUpdate || prepared == "")
        {
            UpdateReady();
            return;
        }
        busy = true;
        Enabled = false;
        updateRestart.Enabled = false;
        updateNote.Text = "正在启动新版…";
        bool switched = false;
        try
        {
            var reply = await updateWorker.Send(new Data { { "op", "updateRestart" } });
            switched = reply.ContainsKey("launched") && (bool)reply["launched"];
        }
        catch (Exception)
        {
            switched = false;
        }
        busy = false;
        Enabled = true;
        if (switched)
        {
            Close();
            return;
        }
        prepared = "";
        updateCheck.Visible = true;
        updateRestart.Visible = false;
        updateItem.Text = "检查更新…";
        updateNote.Text = "新版启动失败，已保留当前版本";
    }
#if STUDIO_TEST
    void RecordUpdate(Data result)
    {
        if (!manualUpdate)
        {
            manualUpdate = true;
            updateItem.PerformClick();
            if (prepared != "")
                CheckUpdate();
            return;
        }
        dirty = true;
        bool safe = !CanRestart();
        dirty = false;
        var row = new Data {
            { "version", studioVersion }, { "state", result.ContainsKey("state") ? result["state"] : "failed" },
            { "target", prepared },       { "menu", updateItem.OwnerItem != null },
            { "automatic", true },        { "manual", updatePanel.Visible },
            { "progress", sawProgress },  { "protected", safe }
        };
        using (var image = new Bitmap(updatePanel.Width, updatePanel.Height))
        {
            updatePanel.DrawToBitmap(image, new Rectangle(0, 0, image.Width, image.Height));
            image.Save(Path.Combine(Trial, "updates-" + studioVersion + ".png"),
                       System.Drawing.Imaging.ImageFormat.Png);
        }
        var tmp = Path.Combine(Trial, "next.json");
        File.WriteAllText(tmp, Engine.Json.Serialize(row));
        File.Move(tmp, Path.Combine(Trial, "update.json"));
        Close();
    }
#endif
}
}
