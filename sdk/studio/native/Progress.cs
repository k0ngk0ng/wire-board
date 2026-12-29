using System;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed partial class Studio
{
    public string WaitingId
    {
        get {
            return simple == null ? "" : simple.WaitingId;
        }
    }
    public void UpdateWaiting(Data row, string id)
    {
        if (simple != null && id != "" && simple.WaitingId == id)
            simple.Receive(row);
    }
    void PresentSubmission()
    {
        submission.Show();
        submission.WindowState = FormWindowState.Normal;
        submission.Activate();
    }
    async void ShowTransfer()
    {
        if (submission != null && (submission.Working || submission.Board))
        {
            PresentSubmission();
            if (!submission.Working)
                await submission.LoadReview();
            return;
        }
        if (submission != null)
            submission.Close();
        try
        {
            if (reviewEngine == null)
                reviewEngine = new Engine();
            submission = new Review(this, reviewEngine, "");
            submission.Board = true;
            submission.FormClosed += delegate
            {
                submission = null;
                TaskStatus("");
            };
            submission.Show();
        }
        catch (Exception e)
        {
            MessageBox.Show(this, e.Message);
        }
    }
    public bool CanWait(string folder)
    {
        return folder == dir && CanUpdate(folder) && checkId == "" && !centerDirty;
    }
    public void ShowWaiting(string folder, Data row)
    {
        if (busy || dirty || centerDirty || checkId != "")
        {
            ShowTransfer();
            return;
        }
        if (preview != null)
            preview.Close();
        if (simple == null)
            ShowGuide();
        if (simple == null)
            return;
        dir = folder;
        ProjectTitle = (string)row["title"];
        TaskStatus("");
        simple.Waiting(folder, row);
    }
    sealed partial class Simple
    {
        public string WaitingId = "";
        Button progressButton;
        int waitToken, stepNumber;
        bool refreshing;
        async void CheckSelected()
        {
            if (!modifying || catalog || target == "" || locked || stepNumber != 1)
                return;
            string folder = target;
            try
            {
                var row = await app.engine.Send(new Data { { "op", "waitState" }, { "dir", folder } });
                if (IsDisposed || app.simple != this || stepNumber != 1 || !modifying || catalog || locked ||
                    target != folder || Blocked)
                    return;
                if (row.ContainsKey("waiting") && (bool)row["waiting"])
                    app.ShowWaiting(folder, row);
            }
            catch (Exception e)
            {
                Notice(e.Message);
            }
        }
        public void Waiting(string folder, Data row)
        {
            target = folder;
            handoffId++;
            WaitingId = (string)row["id"];
            Render(row);
            RefreshProgress(false);
        }
        void Render(Data row)
        {
            waitToken++;
            bool active = (bool)row["waiting"];
            string code = (string)row["status"];
            ScreenTitle(active ? "等待审核通过" : (string)row["label"], 0);
            InProgress = true;
            stepNumber = 4;
            Caption(app.ProjectTitle + "    v" + row["version"], 38, 132, 738, 14, Gray(236), true);
            if (active)
            {
                int index = code == "queued" ? 0 : code == "running" ? 1 : 2;
                string[] steps = { "已排队", "平台复验", "人工审核", "上架" };
                for (int i = 0; i < 4; i++)
                {
                    int x = 39 + i * 192;
                    canvas.Controls.Add(new Panel { Left = x, Top = 218, Width = 180, Height = 5,
                                                    BackColor = i <= index ? Blue : Gray(53) });
                    Caption((i < index ? "✓  " : "") + steps[i], x, 239, 175, 11, i == index ? Blue : Gray(232),
                            i == index);
                }
                string hint = code == "pending"   ? "平台复验已通过，正在等待人工审核。"
                              : code == "running" ? "正在验证这个版本，无需重新提交。"
                                                  : "游戏已提交，正在等待平台复验。";
                Caption(hint, 38, 308, 765, 12, Gray(237), true);
                Caption("审核期间暂停修改这款游戏。你可以做其他游戏，也可以关闭工作室。", 38, 350, 760, 10,
                        Gray(181), false);
                ActionButton("刷新进度", 38, 478, 153, false, delegate { RefreshProgress(true); });
            }
            else
            {
                string message = (string)row["reason"];
                if (message == "")
                    message = "这个版本已完成审核，可以继续开发新版本。";
                canvas.Controls.Add(new TextBox { Multiline = true, ReadOnly = true, Left = 38, Top = 200,
                                                  Width = 764, Height = 166, Text = message,
                                                  ForeColor = Gray(240), BackColor = Gray(31),
                                                  ScrollBars = ScrollBars.Vertical });
                ActionButton("继续修改", 38, 478, 153, true, delegate {
                    WaitingId = "";
                    Existing(target);
                });
            }
            ActionButton("审核记录", 206, 478, 134, false, delegate { app.ShowTransfer(); });
            ActionButton(active ? "做其他游戏" : "回到首页", 618, 478, 187, active, delegate { StartPage(); });
        }
        public async void Receive(Data row)
        {
            if (IsDisposed || WaitingId == "" || stepNumber != 4)
                return;
            if ((string)row["user"] == "")
            {
                Notice("请登录提交时的账号，查看最新进度。");
                return;
            }
            if (row.ContainsKey("id") && (string)row["id"] == WaitingId)
            {
                Render(row);
                if ((bool)row["waiting"])
                {
                    Notice("每 20 秒自动刷新");
                    Schedule();
                }
            }
            else
            {
                string folder = target;
                try
                {
                    var local = await app.engine.Send(new Data { { "op", "waitState" }, { "dir", folder } });
                    if (IsDisposed || stepNumber != 4 || target != folder)
                        return;
                    if ((bool)local["waiting"])
                        Notice("请使用提交时的账号查看进度。");
                    else
                    {
                        WaitingId = "";
                        Existing(folder);
                    }
                }
                catch (Exception e)
                {
                    Notice(e.Message);
                }
            }
        }
        async void Schedule()
        {
            int token = waitToken;
            await Task.Delay(20000);
            if (IsDisposed || stepNumber != 4 || token != waitToken || app.simple != this)
                return;
            if (app.submission != null && app.submission.Visible)
                Schedule();
            else
                RefreshProgress(false);
        }
        async void RefreshProgress(bool manual)
        {
            if (stepNumber != 4 || WaitingId == "" || refreshing)
                return;
            refreshing = true;
            string id = WaitingId;
            int token = ++waitToken;
            try
            {
                if (app.reviewEngine == null)
                    app.reviewEngine = new Engine();
                var result = await app.reviewEngine.Send(new Data { { "op", "progress" }, { "id", id } });
                if (IsDisposed || token != waitToken || WaitingId != id || stepNumber != 4)
                    return;
                if (!(bool)result["ok"])
                {
                    Notice((string)result["error"]);
                    Schedule();
                    return;
                }
                Receive(result);
                if (manual && (string)result["user"] == "")
                    app.ShowTransfer();
            }
            catch (Exception e)
            {
                Notice(e.Message);
            }
            finally
            {
                refreshing = false;
            }
        }
    }
}
sealed partial class Review
{
    int pollId;
    public bool Board;
    async Task Accepted(Data row)
    {
        Finish((string)row["label"]);
        cover.Visible = copyGame.Visible = send.Visible = send.Enabled = false;
        Board = true;
        back.Text = "做其他游戏";
#if STUDIO_TEST
        if (app.Trial != null && Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE") == "review")
        {
            var proof = new Data { { "switched", app.Switched(folder) }, { "stages", observed.Count },
                                   { "cover", coverVerified },           { "platform", "windows" },
                                   { "status", row["status"] },          { "digest", row["digest"] },
                                   { "doubleSubmit", send.Enabled } };
            await app.TestWait(folder, row, proof);
            return;
        }
#endif
        if (app.CanWait(folder))
        {
            Close();
            app.ShowWaiting(folder, row);
        }
        else if (Visible)
            await LoadReview();
        else
            Close();
    }
    async Task ShowBoard()
    {
        int token = ++pollId;
        string id = app.WaitingId;
        Text = title.Text = "审核进度";
        details.Text = "每个版本的审核结果都可以在这里查看。";
        summary.Text = "正在读取审核进度…";
        copyGame.Visible = cover.Visible = false;
        var result = await Request("progress", "正在刷新…", new Data { { "id", id } });
        if (result == null || token != pollId || IsDisposed)
            return;
        user = (string)result["user"];
        Fields();
        historyTitle.Text = "我的提交";
        history.Text = ((string)result["history"]).Replace("\n", "\r\n");
        if (history.Text == "" && user != "")
            history.Text = "还没有提交过游戏。";
        Finish((string)result["message"]);
        back.Text = "回到工作室";
        int count = (int)result["count"];
        summary.Text = user == ""  ? "查看所有已提交的游戏，无需重新检查。"
                       : count > 0 ? "审核完成前可继续制作其他游戏。"
                                   : "可从首页的「修改游戏」继续创作。";
        app.UpdateWaiting(result, id);
#if STUDIO_TEST
        await TestBoard(result);
#endif
        if (count > 0)
            WaitForRefresh(token);
    }
    async void WaitForRefresh(int token)
    {
        await Task.Delay(20000);
        if (!IsDisposed && Visible && token == pollId && !working && user != "")
            await LoadReview();
    }
}
}
