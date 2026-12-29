using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed partial class Studio
{
    Simple simple;
    void BeginStudio()
    {
#if STUDIO_TEST
        if (Trial != null && Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE") != "simple")
        {
            BeginWelcome();
            return;
        }
#endif
        ShowGuide();
    }
    void GuideMenus(bool active)
    {
        foreach (ToolStripMenuItem item in MainMenuStrip.Items)
        {
            if (item.Text == "工程" || item.Text == "编辑" || item.Text == "开发")
                item.Visible = !active;
            if (item.Text == "工程文件")
                item.DropDownItems[0].Visible = !active;
        }
    }
    void ShowGuide()
    {
        if (busy || simple != null || welcome != null || templates == null || checkId != "")
            return;
        if (dirty || centerDirty || center != null)
        {
            MessageBox.Show(this, "请先保存改动并关闭项目设置。");
            return;
        }
        string folder = dir;
        Home();
        home.Visible = false;
        simple = new Simple(this);
        root.Controls.Add(simple);
        simple.BringToFront();
        GuideMenus(true);
        if (folder != "")
            simple.Existing(folder);
    }
    async Task OpenFiles()
    {
        if (busy || checkId != "" || simple == null)
            return;
        if(simple.WaitingId!=""){ShowTransfer();return;}
        string folder = dir;
        var old = simple;
        simple = null;
        old.Dispose();
        home.Visible = true;
        GuideMenus(false);
        Home();
        if (folder != "")
            await OpenProject("open", new Data { { "dir", folder } });
    }
    sealed partial class Simple : Panel
    {
        readonly Studio app;
        readonly Panel canvas = new Panel();
        readonly Data[] games;
        readonly TextBox name = new TextBox(), request = new TextBox();
        readonly ComboBox list = new ComboBox(), tools = new ComboBox();
        Label status, location;
        string target = "", task = "", selected = "", lastFolder = "";
        bool modifying, catalog, locked, limited, passed, selecting;
        Destination[] choices;
        public bool InProgress { get; private set; }
        string Preferences
        {
            get {
                return Path.Combine(app.Trial ?? Path.GetDirectoryName(app.settings), "guide.txt");
            }
        }
        bool Blocked
        {
            get {
                return app.busy || app.checkId != "";
            }
        }
        public Simple(Studio parent)
        {
            app = parent;
            Dock = DockStyle.Fill;
            BackColor = Gray(14);
            canvas.Size = new Size(842, 548);
            canvas.BackColor = Gray(24);
            Controls.Add(canvas);
            Resize += delegate
            {
                canvas.Left = (Width - canvas.Width) / 2;
                canvas.Top = (Height - canvas.Height) / 2;
            };
            games = app.templates
                        .Where(row => !new[] { "blank", "turnbased", "realtime" }.Contains((string)row["source"]))
                        .ToArray();
            foreach (var input in new TextBox[] { name, request })
            {
                input.BorderStyle = BorderStyle.FixedSingle;
                input.BackColor = Gray(36);
                input.ForeColor = Gray(240);
                input.Font = FontOf(12, false);
            }
            name.AccessibleName = "游戏名";
            request.AccessibleName = "游戏需求";
            request.Multiline = true;
            request.AcceptsReturn = true;
            request.ScrollBars = ScrollBars.Vertical;
            foreach (var combo in new ComboBox[] { tools, list })
            {
                combo.DropDownStyle = ComboBoxStyle.DropDownList;
                combo.BackColor = Gray(41);
                combo.ForeColor = Gray(240);
                combo.FlatStyle = FlatStyle.Flat;
            }
            list.AccessibleName = "选择游戏";
            tools.AccessibleName = "选择 AI 或开发工具";
            list.SelectedIndexChanged += delegate
            {
                if (selecting)
                    return;
                if (!catalog && list.SelectedIndex >= 0 && list.SelectedIndex < app.recent.Count)
                    target = app.recent[list.SelectedIndex];
                UpdatePath();
            };
            try
            {
                if (File.Exists(Preferences))
                {
                    var lines = File.ReadAllLines(Preferences);
                    if (lines.Length >= 2)
                    {
                        selected = lines[0];
                        lastFolder = lines[1];
                    }
                }
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
            StartPage();
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                name.Dispose();
                request.Dispose();
                list.Dispose();
                tools.Dispose();
            }
            base.Dispose(disposing);
        }
        Label Caption(string text, int x, int y, int w, float size, Color color, bool bold)
        {
            var label = Studio.Label(canvas, text, x, y, w, size, bold);
            label.ForeColor = color;
            return label;
        }
        Button ActionButton(string title, int x, int y, int w, bool main, EventHandler action)
        {
            return Studio.Button(canvas, title, x, y, w, main, action);
        }
        void ScreenTitle(string heading, int step)
        {
            stepNumber=step;
            InProgress = step != 0;
            canvas.SuspendLayout();
            foreach (Control item in new Control[] { name, request, list, tools })
                canvas.Controls.Remove(item);
            foreach (Control child in canvas.Controls.Cast<Control>().ToArray())
                child.Dispose();
            Caption("乐境工作室", 38, 26, 200, 11, Blue, true);
            if (step > 0)
            {
                string[] labels = { "1  写下想法", "2  交给 AI", "3  试玩与提交" };
                for (int i = 0; i < 3; i++)
                    Caption(labels[i], 456 + i * 118, 27, 118, 10, i + 1 == step ? Blue : Gray(167),
                            i + 1 == step);
            }
            Caption(heading, 38, 70, 760, 20, Gray(245), true);
            status = Caption("", 38, 436, 766, 10, Gray(188), false);
            canvas.ResumeLayout();
        }
        public void Notice(string message)
        {
            if (!IsDisposed && status != null)
                status.Text = message;
        }
        public void StartPage()
        {
            if (Blocked)
                return;
            if (app.preview != null)
                app.preview.Close();
            waitToken++;WaitingId="";refreshing=false;
            handoffId++;
            app.dir = app.ProjectTitle = app.source = "";
            app.UpdateCaption();
            name.Text = request.Text = target = task = "";
            locked = limited = passed = false;
            ScreenTitle("这次想做什么？", 0);
            Caption("选一个起点，用自己的话告诉 AI 你的想法。", 38, 125, 730, 12, Gray(178), false);
            for (int i = 0; i < 2; i++)
            {
                bool edit = i == 1;
                var tile = ActionButton("", 38 + i * 393, 186, 373, false, delegate { PickMode(edit); });
                tile.Height = 235;
                tile.Cursor = Cursors.Hand;
                tile.BackColor = edit ? Gray(35) : Color.FromArgb(15, 51, 64);
                tile.AccessibleName = edit ? "修改游戏" : "新建游戏";
                var lines = new[] { edit ? "✎" : "＋", tile.AccessibleName,
                                    edit ? "继续已有作品，或改编平台游戏。" : "从零开始，做一个自己的游戏。",
                                    edit ? "选择游戏  →" : "开始创作  →" };
                for (int j = 0; j < 4; j++)
                {
                    var line = Studio.Label(tile, lines[j], 26, new[] { 20, 84, 133, 181 }[j], 336,
                                            new float[] { 25, 17, 11, 11 }[j], j != 2);
                    line.ForeColor = j == 0 || j == 3 ? Blue : Gray(j == 2 ? 188 : 240);
                    line.BackColor = Color.Transparent;
                    line.Height = j == 0 ? 53 : 38;
                    line.Click += delegate
                    {
                        tile.PerformClick();
                    };
                }
            }
            progressButton=ActionButton(app.submission!=null&&app.submission.Working?"查看提交进度":"审核进度",639,20,165,false,delegate{app.ShowTransfer();});
        }
        void PickMode(bool edit)
        {
            if (Blocked)
                return;
            modifying = edit;
            locked = false;
            catalog = edit && app.recent.Count == 0;
            target = edit && !catalog ? "" : lastFolder;
            BuildList();
            EditPage();
        }
        public void Existing(string folder)
        {
            modifying = true;
            locked = false;
            catalog = false;
            target = folder;
            BuildList();
            EditPage();
        }
        void UseCatalog(bool value)
        {
            if (Blocked)
                return;
            catalog = value;
            target = value ? lastFolder : "";
            BuildList();
            EditPage();
        }
        void BuildList()
        {
            selecting = true;
            list.Items.Clear();
            if (catalog)
            {
                foreach (var row in games)
                    list.Items.Add((string)row["title"] + ((bool)row["sourceOnly"] ? " · 仅可修改" : ""));
                list.SelectedIndex = 0;
            }
            else
            {
                foreach (var p in app.recent)
                    list.Items.Add(app.RecentTitle(p));
                if (String.IsNullOrEmpty(target) || !app.recent.Contains(target))
                {
                    list.Items.Add(target == "" ? "选择本地游戏" : app.RecentTitle(target));
                    list.SelectedIndex = list.Items.Count - 1;
                }
                else
                    list.SelectedIndex = Math.Max(0, app.recent.IndexOf(target));
            }
            selecting = false;
        }
        void UpdatePath()
        {
            CheckSelected();
            if (location == null || location.IsDisposed)
                return;
            bool create = !locked && (!modifying || catalog);
            location.Text = target == "" ? (create ? "首次创建时选择保存位置" : "请选择游戏所在的文件夹")
                                         : (create ? "保存到  " : "位置  ") + target;
            if (catalog && list.SelectedIndex >= 0)
                Notice((bool)games[list.SelectedIndex]["sourceOnly"]
                           ? "将创建个人副本。该游戏暂时只能修改，不能试玩或提交。"
                           : "将创建自己的副本，平台原作不受影响。");
        }
        void EditPage()
        {
            if (Blocked)
                return;
            handoffId++;
            ScreenTitle(modifying ? "想把游戏改成什么样？" : "你的游戏是什么样的？", 1);
            if (locked)
                Caption(app.ProjectTitle, 38, 137, 700, 14, Gray(242), true);
            else if (!modifying)
            {
                Caption("游戏名", 38, 141, 100, 11, Gray(239), true);
                name.SetBounds(146, 134, 656, 32);
                canvas.Controls.Add(name);
            }
            else
            {
                ActionButton("我的游戏", 38, 131, 110, !catalog, delegate { UseCatalog(false); });
                ActionButton("平台游戏", 156, 131, 110, catalog, delegate { UseCatalog(true); });
                list.SetBounds(286, 135, 517, 34);
                canvas.Controls.Add(list);
            }
            location = Caption("", 38, 183, 581, 10, Gray(176), false);
            UpdatePath();
            if (!locked)
                ActionButton(
                    modifying && !catalog ? "打开文件夹…" : "选择保存位置…", 635, 173, 168, false, delegate {
                        if (Blocked)
                            return;
                        string folder = app.Pick(modifying && !catalog ? "选择游戏文件夹" : "在这里创建游戏");
                        if (folder == null)
                            return;
                        target = folder;
                        if (!catalog && modifying)
                            BuildList();
                        UpdatePath();
                    });
            Caption(modifying ? "告诉 AI 想改哪里" : "告诉 AI 怎么玩", 38, 227, 256, 12, Gray(238), true);
            Caption(modifying ? "例如，把第一关改简单一些，加入新手提示。"
                              : "例如，点击星星得分，60 秒内拿到 30 分就获胜。",
                    300, 230, 500, 10, Gray(177), false);
            request.SetBounds(38, 264, 766, 144);
            canvas.Controls.Add(request);
            ActionButton("返回", 38, 477, 94, false, delegate { StartPage(); });
            var order =
                new[] { "Codex",    "Cursor",     "Claude Code",      "Windsurf",           "Trae",
                        "Kiro",     "Qoder",      "DeepSeek Harness", "Visual Studio Code", "Zed",
                        "OpenCode", "Gemini CLI", "Codex CLI",        "Claude Code CLI",    "文件资源管理器" };
            choices = app.Destinations()
                          .Where(row => order.Contains(row.Name))
                          .OrderBy(row => Array.IndexOf(order, row.Name))
                          .ToArray();
            tools.Items.Clear();
            foreach (var row in choices)
                tools.Items.Add(row.Name == "文件资源管理器" ? "打开文件夹" : row.Name);
            if (choices.Length > 0)
                tools.SelectedIndex = Math.Max(0, Array.FindIndex(choices, row => row.Name == selected));
            tools.SetBounds(155, 481, 233, 32);
            canvas.Controls.Add(tools);
            ActionButton("仅复制提示词", 410, 477, 158, false, async delegate { await Begin(false); });
            ActionButton(choices.Length == 1 && choices[0].Name == "文件资源管理器" ? "复制并打开文件夹"
                                                                                    : "用 AI 打开",
                         583, 477, 221, true, async delegate { await Begin(true); });
        }
        async Task Begin(bool launch)
        {
            if (Blocked)
                return;
            if (request.Text.Trim() == "")
            {
                Notice("先写下你想做的游戏或修改。");
                return;
            }
            if (!modifying && name.Text.Trim() == "")
            {
                Notice("请填写游戏名。");
                return;
            }
            selected = tools.SelectedIndex < 0 ? "" : choices[tools.SelectedIndex].Name;
            bool create = !locked && (!modifying || catalog);
            if (target == "")
            {
                var folder = app.Pick(create ? "在这里创建游戏" : "选择游戏文件夹");
                if (folder == null)
                    return;
                target = folder;
                UpdatePath();
            }
            var fields = new Data { { "dir", target } };
            if (create)
            {
                if (catalog)
                    fields["source"] = games[list.SelectedIndex]["source"];
                else
                {
                    fields["source"] = "blank";
                    fields["welcome"] = new Data { { "title", name.Text.Trim() }, { "brief", "" } };
                }
            }
            Notice("正在准备游戏和提示词…");
            var row = await app.Run(create ? "create" : "open", fields);
            if (row == null)
                return;
            if (create)
                lastFolder = target;
            target = app.dir = (string)row["root"];
            app.ProjectTitle = (string)row["name"];
            app.source = (string)row["source"];
            app.UpdateCaption();
            limited = (bool)row["sourceOnly"] || app.source == "realtime";
            locked = true;
            app.recent.Remove(target);
            app.recent.Insert(0, target);
            if (app.Trial == null)
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(app.settings));
                    File.WriteAllLines(app.settings, app.recent.Take(7));
                    File.WriteAllLines(Preferences, new[] { selected, lastFolder });
                }
                catch (IOException)
                {
                }
                catch (UnauthorizedAccessException)
                {
                }
            }
            await Generate(launch, false);
        }
        async Task Generate(bool launch, bool repair)
        {
            string goal = (repair      ? "根据检查结果修复，保留原需求。"
                           : modifying ? "修改当前游戏，保留未提及的玩法。"
                                       : "实现这个新游戏，替换空白演示。") +
                          "\n" + request.Text;
            var response = await app.Run("prompt", new Data { { "intent", repair ? "fix" : "develop" },
                                                              { "goal", goal },
                                                              { "path", "studio.json" } });
            if (response == null)
                return;
            task = (string)response["text"];
            passed = false;
            Delivery();
            var destination = choices.FirstOrDefault(item => item.Name == selected);
            if (launch && destination != null)
                Handoff(destination);
            else
                CopyTask();
        }
        void Delivery()
        {
            ScreenTitle("接下来，让 AI 帮你完成", 2);
            Caption(app.ProjectTitle, 38, 124, 720, 12, Blue, true);
            var lines =
                new[] { selected == "" || selected == "文件资源管理器"
                            ? "在自己的 AI 开发工具里打开下方文件夹。"
                            : "在 " + selected + " 中确认已打开下方游戏文件夹。",
                        "确认提示词后发送。如果输入框是空的，按 Ctrl+V 粘贴。", "等 AI 改完并保存，回到这里。" };
            for (int i = 0; i < 3; i++)
            {
                int y = 172 + i * 53;
                Caption((i + 1).ToString(), 38, y, 36, 13, Blue, true);
                Caption(lines[i], 80, y, 718, 12, Gray(234), false);
            }
            Caption(app.dir, 38, 338, 750, 10, Gray(178), false);
            ActionButton("打开文件夹", 38, 378, 147, false, delegate {
                var folder = app.Destinations().FirstOrDefault(d => d.Name == "文件资源管理器");
                if (folder != null)
                    app.LaunchDestination(folder);
            });
            ActionButton("查看提示词",201,378,144,false,delegate{
                using(var window=new Form{Text="发给 AI 的提示词",ClientSize=new Size(630,410),BackColor=Gray(23),StartPosition=FormStartPosition.CenterParent}){
                    var text=new TextBox{Multiline=true,ReadOnly=true,BackColor=Gray(33),ForeColor=Gray(238),ScrollBars=ScrollBars.Vertical,Text=task.Replace("\n","\r\n"),Left=20,Top=20,Width=590,Height=316};
                    window.Controls.Add(text);
                    Studio.Button(window,"复制提示词",445,355,165,true,delegate{
                CopyTask();
                window.Close();});
                    window.ShowDialog(app);
        }
    });
    ActionButton("再次复制", 361, 378, 140, false, delegate { CopyTask(); });
    ActionButton("修改需求", 38, 477, 132, false, delegate { EditPage(); });
    if (limited)
    {
        Caption("此游戏还不能在工作室内试玩或提交。", 38, 303, 753, 10, Gray(179), false);
        ActionButton("返回首页", 580, 477, 224, true, delegate { StartPage(); });
    }
    else
        ActionButton("AI 已改完，检查游戏", 544, 477, 260, true, async delegate { await Inspect(); });
}
async Task Inspect()
{
    if (Blocked || limited)
        return;
    if (app.preview != null)
        app.preview.Close();
    var begin = await app.Run("startCheck", null);
    if (begin == null)
        return;
    app.checkId = (string)begin["id"];
    app.stopCheck = false;
    ScreenTitle("正在检查游戏", 3);
    Caption(app.ProjectTitle, 38, 128, 740, 13, Blue, true);
    var meter = new ProgressBar { Left = 38, Top = 240, Width = 760, Height = 17, Maximum = 6 };
    canvas.Controls.Add(meter);
    ActionButton("取消检查", 38, 477, 132, false, delegate { app.stopCheck = true; });
    try
    {
        while (!IsDisposed)
        {
            await Task.Delay(220);
            if (IsDisposed)
                return;
            var row = await app.engine.Send(new Data { { "op", app.stopCheck ? "cancelCheck" : "checkStatus" },
                                                       { "id", app.checkId },
                                                       { "dir", app.dir } });
            if (!(bool)row["ok"])
                throw new IOException((string)row["error"]);
            string message = (string)row["label"];
            meter.Value = (int)row["completed"];
            Notice(message + " · " + row["seconds"] + " 秒");
            if (!(bool)row["done"])
                continue;
            if ((bool)row["cancelled"])
            {
                Delivery();
                Notice("已取消检查");
                return;
            }
            passed = (bool)row["passed"];
            Complete(message);
            return;
        }
    }
    catch (Exception e)
    {
        if (!IsDisposed)
        {
            passed = false;
            Complete(e.Message);
        }
    }
    finally
    {
        app.checkId = "";
    }
}
void Complete(string detail)
{
    ScreenTitle(passed ? "检查通过，先玩一局吧" : "有些地方需要调整", 3);
    Caption(app.ProjectTitle, 38, 144, 727, 15, Blue, true);
    Caption(passed ? "先试试玩法。满意后再提交审核，确认前不会上传。" : "把检查结果交给 AI，改好后再检查一次。",
            38, 205, 767, 12, Gray(240), false);
    if (passed)
    {
        ActionButton("试玩游戏", 38, 294, 180, true, delegate { app.Play(); });
        ActionButton("提交审核", 234, 294, 180, false, async delegate { await app.OpenReview(); });
    }
    else
    {
        ActionButton("请 AI 修复", 38, 294, 180, true, async delegate { await Generate(true, true); });
        ActionButton("查看详情", 232, 294, 152, false, delegate { MessageBox.Show(app, detail, "检查详情"); });
    }
    ActionButton("继续修改", 38, 477, 138, false, delegate { EditPage(); });
    ActionButton("重新检查", 198, 477, 138, false, async delegate { await Inspect(); });
    ActionButton("返回首页", 644, 477, 160, false, delegate { StartPage(); });
}
}
}
}
