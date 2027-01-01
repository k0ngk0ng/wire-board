using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Drawing;
using System.Windows.Forms;
using System.Text.RegularExpressions;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed partial class Studio : Form
{
    public static Color Gray(int n)
    {
        return Color.FromArgb(n, n, n);
    }
    static readonly Color Blue = Color.FromArgb(0, 160, 208);
    readonly Engine engine = new Engine();
    readonly Panel root = new Panel { Dock = DockStyle.Fill };
    readonly List<string> recent = new List<string>();
    readonly UTF8Encoding utf8 = new UTF8Encoding(false);
    readonly string settings =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                     "JoyverseStudio", "recent.txt");
    Data[] templates;
    string dir = "", file = "", stamp = "", saved = "", source = "";
    string[] names;
    public string ProjectTitle = "";
    bool busy, dirty, updating, dialog;
    Panel home, desk;
    FlowLayoutPanel cards;
    ListBox files;
    TextBox search, goal, output;
    RichTextBox editor;
    ComboBox intent;
    Label pathLabel, heading, indicator;
    Preview preview;
    public string Trial;
    public bool Capturing;
    readonly Data test = new Data();
    [STAThread]
    public static void Main()
    {
#if STUDIO_TEST
        string testFolder = Environment.GetEnvironmentVariable("STUDIO_CHECK_DIR");
        if (!String.IsNullOrEmpty(testFolder))
        {
            Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e)
            {
                File.WriteAllText(Path.Combine(testFolder, "error.txt"), e.Exception.ToString());
                Environment.Exit(2);
            };
            File.WriteAllText(Path.Combine(testFolder, "started.txt"), "started");
        }
#endif
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            using (var app = new Studio())
            {
                Application.Run(app);
            }
        }
        catch (Exception e)
        {
#if STUDIO_TEST
            string check = Environment.GetEnvironmentVariable("STUDIO_CHECK_DIR");
            if (!String.IsNullOrEmpty(check))
            {
                File.WriteAllText(Path.Combine(check, "error.txt"), e.ToString());
                return;
            }
#endif
            MessageBox.Show(e.Message, "乐境工作室");
        }
    }
    static Font FontOf(float size, bool bold)
    {
        return new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular);
    }
    static Panel PanelIn(Control parent, DockStyle dock, int width, int height, int shade)
    {
        var element = new Panel { Dock = dock, Width = width, Height = height, BackColor = Gray(shade) };
        parent.Controls.Add(element);
        return element;
    }
    public static Label Label(Control parent, string text, int x, int y, int width, float size, bool bold)
    {
        var label = new Label { Left = x,
                                Top = y,
                                Width = width,
                                Height = (int)(size * 2.3),
                                Text = text,
                                Font = FontOf(size, bold),
                                AutoEllipsis = true,
                                UseMnemonic = false,
                                ForeColor = Gray(232) };
        parent.Controls.Add(label);
        return label;
    }
    public static Button Button(Control parent, string name, int x, int y, int width, bool active,
                                EventHandler click)
    {
        var button = new Button { Text = name,
                                  Left = x,
                                  Top = y,
                                  Width = width,
                                  Height = 36,
                                  BackColor = active ? Blue : Gray(41),
                                  ForeColor = active ? Gray(10) : Gray(240),
                                  FlatStyle = FlatStyle.Flat,
                                  Cursor = Cursors.Hand,
                                  Font = FontOf(10, true),
                                  AutoEllipsis = true };
        button.FlatAppearance.BorderSize = 0;
        button.Click += click;
        parent.Controls.Add(button);
        return button;
    }
    static ToolStripMenuItem MenuGroup(MenuStrip menu, string label)
    {
        var group = new ToolStripMenuItem(label) { ForeColor = Gray(230) };
        menu.Items.Add(group);
        return group;
    }
    static void Item(ToolStripMenuItem menu, string label, Keys key, EventHandler action)
    {
        var item = new ToolStripMenuItem(label, null, action) { ShortcutKeys = key };
        menu.DropDownItems.Add(item);
    }
    public Studio()
    {
#if STUDIO_TEST
        Trial = Environment.GetEnvironmentVariable("STUDIO_CHECK_DIR");
#endif
        Width = 1260;
        Height = 824;
        MinimumSize = new Size(980, 660);
        StartPosition = FormStartPosition.CenterScreen;
        Text = "乐境工作室";
        Font = FontOf(10, false);
        BackColor = Gray(19);
        ForeColor = Color.White;
        DoubleBuffered = true;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(root);
        var menu = new MenuStrip { BackColor = Gray(19), ForeColor = Gray(235), Font = FontOf(10, false) };
        var project = MenuGroup(menu, "工程");
        Item(project, "新建空白工程…", Keys.Control | Keys.N, delegate { CreateStarter("blank"); });
        Item(project, "我的游戏", Keys.None, delegate { Home(); });
        Item(project,"入门向导",Keys.None,delegate{ShowWelcome();});
        Item(project, "项目中心", Keys.Control | Keys.J, async delegate { await ShowCenter(); });
        Item(project, "打开方式…", Keys.Control | Keys.Shift | Keys.O, async delegate { await OpenWith(); });
        Item(project, "打开工程…", Keys.Control | Keys.O, delegate { OpenFolder(); });
        Item(project, "导入工程包…", Keys.Control | Keys.I, delegate { Import(); });
        Item(project, "新建源码文件…", Keys.Control | Keys.Shift | Keys.N, delegate { NewSource(); });
        Item(project, "添加图片…", Keys.None, delegate { ImageFile(); });
        Item(project, "保存文件", Keys.Control | Keys.S, async delegate { await Save(); });
        Item(project, "重新载入", Keys.Control | Keys.R, async delegate { await RefreshFiles(); });
        Item(project, "导出工程包…", Keys.Control | Keys.E, delegate { Export(); });
        Item(project, "退出", Keys.Alt | Keys.F4, delegate { Close(); });
        var edit = MenuGroup(menu, "编辑");
        Item(edit, "撤销", Keys.None, delegate {
            if (editor != null)
                editor.Undo();
        });
        Item(edit, "重做", Keys.None, delegate {
            if (editor != null)
                editor.Redo();
        });
        Item(edit, "全选", Keys.None, delegate {
            if (editor != null)
                editor.SelectAll();
        });
        Item(edit, "查找文件", Keys.Control | Keys.P, delegate {
            if (search != null)
                search.Focus();
        });
        var develop = MenuGroup(menu, "开发");
        Item(develop,"显示或收起 AI 协作",Keys.Control | Keys.Shift | Keys.I,delegate{if(dir!=""&&desk!=null)ShowAI(!assistantPane.Visible);});
        Item(develop, "复制 AI 任务", Keys.Control | Keys.K, delegate { TaskPrompt(); });
        Item(develop, "本机检查", Keys.Control | Keys.B, delegate { Verify(); });
        Item(develop, "试运行", Keys.F5, delegate { Play(); });
        Item(develop, "提交审核…", Keys.None, async delegate { await OpenReview(); });
        Item(develop,"查看提交进度",Keys.None,delegate{ShowTransfer();});
        var guideMenu=MenuGroup(menu,"工程文件");
        Item(guideMenu,"返回创作向导",Keys.None,delegate{ShowGuide();});
        Item(guideMenu,"我的游戏与工程文件…",Keys.None,async delegate{await OpenFiles();});
        Item(guideMenu,"升级固定SDK文件…",Keys.None,async delegate{await UpgradeFixedSDK();});
        Item(guideMenu,"审核进度",Keys.None,delegate{ShowTransfer();});
        var help=MenuGroup(menu,"帮助");
        updateItem=new ToolStripMenuItem("检查更新…",null,delegate{ShowUpdates();});
        help.DropDownItems.Add(updateItem);
        MainMenuStrip = menu;
        Controls.Add(menu);
        Opacity=0;
        Shown += async delegate
        {
            var started = await engine.Send(new Data{{"op","updateStart"}});
            if(started.ContainsKey("launched")&&(bool)started["launched"]){
                Close();
                return;
            }
            if(!(bool)started["ok"]&&Environment.GetEnvironmentVariable("JOYVERSE_STUDIO_HANDOFF")!=null){Close();return;}
            Opacity=1;
            var response = await Run("list", null);
            if (response == null)
            {
                Close();
                return;
            }
            templates = ((System.Collections.IEnumerable)response["templates"]).Cast<Data>().ToArray();
            if (Trial == null && File.Exists(settings))
                recent.AddRange(File.ReadAllLines(settings).Take(7));
            Home();
            BeginStudio();
            BeginUpdates();
#if STUDIO_TEST
            if (Trial != null)
                await Exercise();
#endif
        };
        Activated += async delegate
        {
            if (simple==null && !dialog && !busy && !dirty && Trial == null && center == null && preview == null && dir != "" && editor != null)
                await RefreshFiles();
        };
        FormClosing += (sender, e) =>
        {
            if(submission!=null && submission.Working){ShowTransfer();e.Cancel=true;return;}
            if(checkId!=""&&MessageBox.Show(this,"关闭会停止正在进行的本机检查。继续退出吗？","本机检查",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes){e.Cancel=true;return;}
            if (busy || !Discard())
                e.Cancel = true;
        };
        FormClosed += delegate
        {
            StopUpdates();
            if(reviewEngine!=null)reviewEngine.Dispose();
            engine.Dispose();
        };
    }
    public void Log(string message)
    {
        if(simple!=null){simple.Notice(message);return;}
        if (output != null && !output.IsDisposed)
        {
            outputTitle.Text="输出";
            ShowConsole(true);
            output.Text = message.Replace("\r", "").Replace("\n", "\r\n");
            output.SelectionStart = 0;
            output.ScrollToCaret();
        }
    }
    internal async Task<Data> PreviewRequest(Preview from, Data request)
    {
        if (preview != from) return null;
        request["dir"] = dir;
        return await engine.Send(request);
    }
    public async Task<Data> Run(string op, Data request)
    {
        if (busy)
            return null;
        busy = true;
        UseWaitCursor = true;
        if (request == null)
            request = new Data();
        request["op"] = op;
        if (!request.ContainsKey("dir"))
            request["dir"] = dir;
        try
        {
            Data result = await engine.Send(request);
            if(result.ContainsKey("waiting")&&(bool)result["waiting"]&&result.ContainsKey("root")){
                busy=false;
                ShowWaiting((string)result["root"],result);
                return null;
            }
            if (!(bool)result["ok"])
                throw new IOException((string)result["error"]);
            return result;
        }
        catch (Exception e)
        {
            Log(e.Message);
            if (Trial != null)
                throw;
            if (center != null || dir == "" || op == "restore" || op == "save" || op == "open" || op == "import" || op == "create")
                MessageBox.Show(this, e.Message, "乐境工作室");
            return null;
        }
        finally
        {
            busy = false;
            UseWaitCursor = false;
        }
    }
    bool Discard()
    {
        return !dirty && !centerDirty || MessageBox.Show(this, "当前文件尚未保存。丢弃本次编辑吗？", "乐境工作室",
                                         MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                                         MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }
    void Home()
    {
        if (busy || center != null || !Discard() || templates == null)
            return;
        if (preview != null)
            preview.Close();
        dir = file = "";
        dirty = false;
        UpdateCaption();
        if (home != null)
            home.Dispose();
        if (desk != null)
        {
            desk.Dispose();
            desk = null;
            editor = null;
            output = null;
        }
        home = PanelIn(root, DockStyle.Fill, 1, 1, 18);
        cards = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true,
                                      Padding = new Padding(20, 0, 0, 20), BackColor = Gray(18) };
        home.Controls.Add(cards);
        var head = PanelIn(home, DockStyle.Top, 1, 98, 18);
        Label(head, "新建游戏", 25, 18, 140, 17, true);
        Button(head,"空白工程",165,16,145,true,delegate{CreateStarter("blank");});
        Button(head,"回合制工程",326,16,151,false,delegate{CreateStarter("turnbased");});
        Button(head,"即时游戏",493,16,192,false,delegate{CreateStarter("realtime");});
        Button(head,"创作向导",695,16,108,false,delegate{ShowGuide();});
        Label(head, "从现有游戏创建    "+(templates.Length-3), 28, 63, 308, 11, true).ForeColor = Gray(178);
        var side = PanelIn(home, DockStyle.Left, 220, 1, 10);
        Label(side, "乐境工作室", 18, 23, 188, 16, true);
        Label(side, "JOYVERSE   /   STUDIO", 21, 64, 190, 9, true).ForeColor = Blue;
        Button(side, "打开工程", 17, 110, 186, true, delegate { OpenFolder(); });
        Button(side, "导入 ZIP", 17, 158, 186, false, delegate { Import(); });
        guideButton=Button(side,"入门向导",17,206,186,false,delegate{ShowWelcome();});
        Label(side, "我的游戏", 19, 266, 175, 10, true).ForeColor = Gray(168);
        int y = 301;
        foreach (string p in recent.Take(7))
        {
            string folder = p;
            ProjectActions(side,folder,y);
            Button(side, RecentTitle(folder), 17, y, 148, false,
                   async delegate { await OpenProject("open", new Data { { "dir", folder } }); });
            y += 45;
        }
        foreach (Data row in templates)
        {
            var tile = new Panel { BackColor = Gray(31), Margin = new Padding(8), Cursor = Cursors.Hand };
            string id = (string)row["source"];
            if (id=="blank"||id=="turnbased"||id=="realtime") {tile.Dispose();continue;}
            var pic =
                new PictureBox { SizeMode = PictureBoxSizeMode.StretchImage, Cursor = Cursors.Hand,
                                 Image = TemplateArt(id,(string)row["title"]) };
            pic.Disposed += delegate
            {
                pic.Image.Dispose();
            };
            tile.Controls.Add(pic);
            var title = Label(tile, (string)row["title"], 14, 0, 190, 12, true);
            var note = Label(tile, (bool)row["sourceOnly"] ? "源码工程" : (bool)row["limited"] ? "可编辑" : "可试运行", 14, 0, 130, 9, false);
            note.ForeColor = Gray(180);
            EventHandler choose = async delegate
            {
                string dest = Pick("选择新工程的上级文件夹");
                if (dest != null)
                    await OpenProject("create", new Data { { "source", id }, { "dir", dest } });
            };
            pic.Click += choose;
            tile.Click += choose;
            title.Click += choose;
            note.Click += choose;
            var add = Button(tile, "+", 0, 0, 36, false, choose);
            tile.SizeChanged += delegate
            {
                pic.Width = tile.Width;
                pic.Height = tile.Height - 74;
                title.Top = pic.Height + 9;
                note.Top = pic.Height + 40;
                add.Location = new Point(tile.Width - 50, pic.Height + 17);
            };
            tile.Tag=row["title"]+" "+id;
            help.SetToolTip(note,(string)row["limitation"]);
            cards.Controls.Add(tile);
        }
        var lookup=new TextBox{Top=60,Width=212,ForeColor=Gray(233),BackColor=Gray(35),BorderStyle=BorderStyle.FixedSingle,AccessibleName="搜索游戏"};
        var searchLabel=Label(head,"搜索游戏",0,63,80,10,false);
        searchLabel.ForeColor=Gray(174);
        head.Controls.Add(lookup);
        Action position=delegate{lookup.Left=head.Width-239;searchLabel.Left=lookup.Left-78;};
        head.Resize+=delegate{position();};
        position();
        lookup.TextChanged+=delegate{
            cards.SuspendLayout();
            foreach(Control tile in cards.Controls)tile.Visible=((string)tile.Tag).IndexOf(lookup.Text,StringComparison.OrdinalIgnoreCase)>=0;
            cards.ResumeLayout();
        };
        cards.Resize += delegate
        {
            ResizeTiles();
        };
        ResizeTiles();
    }
    void ResizeTiles()
    {
        int count = cards.Width > 1120 ? 4 : 3;
        int w = Math.Max(180, (cards.Width - 65) / count - 16);
        foreach (Control card in cards.Controls)
            card.Size = new Size(w, w * 285 / 480 + 74);
    }
    string Pick(string caption)
    {
        dialog = true;
        try
        {
            using (var chooser = new FolderBrowserDialog { Description = caption, ShowNewFolderButton = true })
            {
                if (chooser.ShowDialog(this) == DialogResult.OK)
                    return chooser.SelectedPath;
            }
        }
        finally
        {
            dialog = false;
        }
        return null;
    }
    async void OpenFolder()
    {
        string folder = Pick("选择包含 studio.json 的工程文件夹");
        if (folder != null)
            await OpenProject("open", new Data { { "dir", folder } });
    }
    async void Import()
    {
        dialog = true;
        try
        {
            using (var zip = new OpenFileDialog { Filter = "游戏工程 (*.zip)|*.zip", CheckFileExists = true })
            {
                if (zip.ShowDialog(this) != DialogResult.OK)
                    return;
                string folder = Pick("选择新工程的上级文件夹");
                if (folder != null)
                    await OpenProject("import", new Data { { "dir", folder }, { "archive", zip.FileName } });
            }
        }
        finally
        {
            dialog = false;
        }
    }
    async Task OpenProject(string op, Data data)
    {
        if (busy || !Discard())
            return;
        var result = await Run(op, data);
        if (result == null)
            return;
        if (preview != null)
            preview.Close();
        var tool=welcome!=null&&op=="create"?welcome.SelectedTool:null;
        FinishWelcome();
        CloseCenter();
        dir = (string)result["root"];
        dirty = false;
        file = "";
        if (Trial == null)
        {
            recent.Remove(dir);
            recent.Insert(0, dir);
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(settings));
                File.WriteAllLines(settings, recent.Take(7));
            }
            catch (IOException)
            {
            }
        }
        if(simple!=null){simple.Existing(dir);return;}
        Workbench();
        await Display(result);
        if(tool!=null) LaunchDestination(tool);
    }
    void External()
    {
        if (dir == "")
            return;
        dialog = true;
        try
        {
            using (var app = new OpenFileDialog { Title = "选择开发工具或 AI 编辑器",
                                                  Filter = "应用程序 (*.exe)|*.exe", CheckFileExists = true })
            {
                if (app.ShowDialog(this) == DialogResult.OK)
                    Process.Start(
                        new ProcessStartInfo(app.FileName, "\"" + dir + "\"") { UseShellExecute = false, WorkingDirectory=dir });
            }
        }
        catch (Exception e)
        {
            Log(e.Message);
        }
        finally
        {
            dialog = false;
        }
    }
    TextBox Field(Control parent, int top, int height, bool read)
    {
        var box = new TextBox { Left = 15,
                                Top = top,
                                Width = 236,
                                Height = height,
                                Multiline = true,
                                ReadOnly = read,
                                BorderStyle = BorderStyle.FixedSingle,
                                BackColor = Gray(35),
                                ForeColor = Gray(234),
                                ScrollBars = ScrollBars.Vertical };
        parent.Controls.Add(box);
        return box;
    }
    async Task Display(Data data)
    {
        ProjectTitle = (string)data["name"];
        UpdateCaption();
        heading.Text = ProjectTitle;
        source = (string)data["source"];
        var edit = (System.Collections.IEnumerable)data["editable"] ?? new object[0];
        names = edit.Cast<string>()
                    .Concat(((System.Collections.IEnumerable)data["files"]).Cast<string>())
                    .Distinct()
                    .ToArray();
        changed=new HashSet<string>(((System.Collections.IEnumerable)data["changed"]).Cast<string>());
        groups=((System.Collections.IEnumerable)data["groups"]).Cast<Data>().ToArray();
        sourceOnly=(bool)data["sourceOnly"];
        versionLabel.Text="v"+data["version"]+(sourceOnly?"    ·    源码工程":"");
        string limitation=(string)data["limitation"];
        if(limitation!=""){
            output.Text=limitation;
            indicator.Text=sourceOnly?"源码工程 · 查看输出":"原版有限制 · 查看输出";
            help.SetToolTip(indicator,limitation);
        }
        previewGame.Enabled=submitGame.Enabled=!sourceOnly;
        checkFiles.Enabled=previewGame.Enabled && checkId=="";
        filterChanges.Text="改动 "+changed.Count;
        SetChanged(filterEdits);
        string start="games/"+source+"/server/module.go";
        string fallback=names.FirstOrDefault(path=>path.StartsWith("games/"+source+"/server/")&&path.EndsWith(".go"))??"studio.json";
        await Read(names.Contains(file)?file:names.Contains(start)?start:fallback);
    }
    void SelectFile()
    {
        updating = true;
        files.SelectedIndex = -1;
        for (int index = 0; index < files.Items.Count; index++)
            if (((Entry)files.Items[index]).Name == file)
            {
                files.SelectedIndex = index;
                break;
            }
        updating = false;
    }
    async Task Read(string path)
    {
        var response = await Run("read", new Data { { "path", path } });
        if (response == null)
            return;
        string key = (string)response["key"];
        if (file != path || key != stamp || dirty)
        {
            updating = true;
            file = path;
            stamp = key;
            editor.Text = (string)response["text"];
            saved = editor.Text;
            dirty = false;
            editor.ReadOnly = !(bool)response["editable"];
            if (saved.Length < 65000)
            {
                foreach (Match match in Regex.Matches(
                             saved, @"\b(func|package|return|type|struct|const|let|export|import|from|" +
                                    @"function|interface|if|switch|else|case|true|false|nil|for|range)\b|\b[" +
                                    @"A-Z][a-zA-Z0-9_]+\b|""[^""\n]*"""))
                {
                    editor.Select(match.Index, match.Length);
                    editor.SelectionColor = match.Value[0] == '"'          ? Color.Aquamarine
                                            : Char.IsUpper(match.Value[0]) ? Blue
                                                                           : Color.Plum;
                }
            }
            editor.Select(0, 0);
            editor.ClearUndo();
            editor.ScrollToCaret();
            updating = false;
        }
        SelectFile();
        ShowFile();
    }
    async Task RefreshFiles()
    {
        if (busy || center != null || dir == "" || !Discard())
            return;
        var result = await Run("open", null);
        if (result != null)
            await Display(result);
    }
    async Task<bool> Save()
    {
        if (busy || center != null || dir == "")
            return false;
        if (!dirty)
            return true;
        string text = editor.Text;
        var result = await Run("save", new Data { { "path", file }, { "base", stamp }, { "body", text } });
        if (result == null)
            return false;
        stamp = (string)result["key"];
        saved = text;
        dirty = editor.Text != saved;
        ShowFile();
        Log("已保存 " + file);
        return !dirty;
    }
    async Task<bool> CopyTask()
    {
        if (!await Save())
            return false;
        var r = await Run(
            "prompt", new Data { { "intent", new string[] { "develop", "fix", "test" }[intent.SelectedIndex] },
                                 { "goal", goal.Text },
                                 { "path", file } });
        if (r == null)
            return false;
        var text = (string)r["text"];
        if (Trial == null)
            try
            {
                Clipboard.SetText(text);
            }
            catch (Exception)
            {
                Log(text);
                return false;
            }
        Log("已生成任务，粘贴到你自己的 AI 中即可。\n\n" + text);
        return text.Contains("server/module.go");
    }
    async void TaskPrompt()
    {
        await CopyTask();
    }
    async void NewSource()
    {
        if (!await Save())
            return;
        dialog = true;
        try
        {
            using (var window = new Form { Text = "新建源码文件", ClientSize = new Size(440, 150),
                                           StartPosition = FormStartPosition.CenterParent, BackColor = Gray(24),
                                           FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false,
                                           MinimizeBox = false })
            {
                Label(window, "输入文件路径，如 server/rules.go 或 web/Panel.tsx", 16, 14, 412, 10, false);
                var name = new TextBox { Left = 16, Top = 48, Width = 403, Text = "web/Panel.tsx",
                                         Font = FontOf(11, false) };
                window.Controls.Add(name);
                window.AcceptButton = Button(window, "创建", 318, 96, 100, true,
                                             delegate { window.DialogResult = DialogResult.OK; });
                if (window.ShowDialog(this) != DialogResult.OK)
                    return;
                var result = await Run("add", new Data { { "path", name.Text } });
                if (result != null)
                {
                    file = (string)result["path"];
                    stamp = "";
                    search.Text = "";
                    await RefreshFiles();
                }
            }
        }
        finally
        {
            dialog = false;
        }
    }
    internal static Data ArtworkTerms(IWin32Window owner)
    {
        using (var form = new Form { Text = "图片许可", StartPosition = FormStartPosition.CenterParent,
            FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
            ClientSize = new Size(480, 302), BackColor = Gray(19), ForeColor = Gray(240) })
        {
            Label(form, "请确认可以随工程分发这张图片。", 18, 18, 448, 10, false);
            var terms = new ComboBox { Left = 18, Top = 51, Width = 444, DropDownStyle = ComboBoxStyle.DropDownList };
            terms.Items.AddRange(new object[] { "按 MITNC-1.0 分发", "保留原权利声明" });
            form.Controls.Add(terms);
            Label(form, "图片来源（最多 512 字）", 18, 88, 440, 10, false);
            var origin = new TextBox { Left = 18, Top = 115, Width = 444 };
            form.Controls.Add(origin);
            Label(form, "原权利声明（最多 1500 字）", 18, 148, 440, 10, false);
            var notice = new TextBox { Left = 18, Top = 175, Width = 444, Height = 65,
                Multiline = true, ScrollBars = ScrollBars.Vertical };
            form.Controls.Add(notice);
            terms.SelectedIndexChanged += delegate { origin.Enabled = notice.Enabled = terms.SelectedIndex == 1; };
            terms.SelectedIndex = 0;
            Button(form, "取消", 212, 252, 113, false, delegate { form.DialogResult = DialogResult.Cancel; });
            Button(form, "确认登记", 338, 252, 124, true, delegate { form.DialogResult = DialogResult.OK; });
            if (form.ShowDialog(owner) != DialogResult.OK) return null;
            if (terms.SelectedIndex == 0) return new Data { { "license", "MITNC-1.0" } };
            return new Data { { "license", "LicenseRef-User-Provided" }, { "artworkSource", origin.Text },
                              { "artworkNotice", notice.Text } };
        }
    }
    async void ImageFile()
    {
        if (!await Save())
            return;
        dialog = true;
        try
        {
            using (var picker = new OpenFileDialog { Title = "选择图片",
                                                     Filter = "图片|*.png;*.jpg;*.jpeg;*.webp" })
            {
                if (picker.ShowDialog(this) != DialogResult.OK)
                    return;
                var data = ArtworkTerms(this);
                if (data == null) return;
                data["archive"] = picker.FileName;
                var result = await Run("image", data);
                if (result != null)
                {
                    Log("图片已登记到 studio.json\n" + result["path"]);
                    await RefreshFiles();
                }
            }
        }
        finally
        {
            dialog = false;
        }
    }
    async void Play()
    {
        if (!await Save())
            return;
        if (preview != null)
            preview.Close();
        Log("正在构建本机预览…");
        var result = await Run("play", null);
        if (result == null)
            return;
        preview = new Preview(this, result);
        preview.FormClosed += async delegate
        {
            preview = null;
            try { await engine.Send(new Data { { "op", "stop" }, { "dir", dir } }); }
            catch (Exception e) { if (!IsDisposed) Log(e.Message); }
        };
        preview.Show(this);
        Log("已在独立窗口试运行当前工程。修改后再次点击试运行即可重新构建。");
    }
    async void Verify(){await Inspect();}
    async void Export()
    {
        if (!await Save())
            return;
        dialog = true;
        try
        {
            using (var picker = new SaveFileDialog { FileName = "Joyverse-" + source + ".zip",
                                                     Filter = "游戏工程 (*.zip)|*.zip" })
            {
                if (picker.ShowDialog(this) != DialogResult.OK)
                    return;
                var result = await Run("export", new Data { { "archive", picker.FileName } });
                if (result != null)
                    Log("已导出工程包\n" + picker.FileName + "\n\nSHA-256\n" + result["digest"]);
            }
        }
        finally
        {
            dialog = false;
        }
    }
#if STUDIO_TEST
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool PrintWindow(IntPtr window, IntPtr destination, uint flags);
    void Shot(string name)
    {
        using (var image = new Bitmap(ClientSize.Width, ClientSize.Height))
        {
            using (var g = Graphics.FromImage(image))
            {
                IntPtr dc = g.GetHdc();
                try
                {
                    if (!PrintWindow(Handle, dc, 3))
                        throw new IOException("窗口截图失败");
                }
                finally
                {
                    g.ReleaseHdc(dc);
                }
            }
            image.Save(Path.Combine(Trial, name + ".png"));
        }
    }
    public bool Switched(string path){return dir!=path&&source=="blank";}
    public async Task SwitchGame(){Home();await OpenProject("create",new Data{{"dir",Trial},{"source","blank"}});}
    async Task Exercise()
    {
        try
        {
            await Task.Delay(500);
            var scenario=Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE")??"new";
            if(scenario=="trash")
            {
                if(welcome!=null)welcome.SkipButton.PerformClick();
                await OpenProject("create",new Data{{"dir",Trial},{"source","blank"}});
                var folder=dir;
                Home();
                if(!CanRecycle(folder)||CanRecycle(Trial))throw new IOException("目标判断失败");
                recent.Add(folder);
                Forget(folder);
                if(recent.Contains(folder)||!Directory.Exists(folder))throw new IOException("移除误删");
                recent.Add(folder);
                var marker=Guid.NewGuid().ToString("N");
                File.WriteAllText(Path.Combine(folder,marker),marker);
                File.WriteAllText(Path.Combine(Trial,"target.json"),Engine.Json.Serialize(new Data{{"path",folder},{"marker",marker}}));
                Recycle(folder);
                if(Directory.Exists(folder)||recent.Contains(folder))throw new IOException("未移到回收站");
                File.WriteAllText(Path.Combine(Trial,"removed.json"),Engine.Json.Serialize(new Data{{"removed",true},{"safe",true}}));
                Close();
                return;
            }
            if(scenario=="simple"){await simple.RunTrial();return;}
            if(scenario=="update")return;
            if(scenario=="login"){
                if(welcome!=null)welcome.SkipButton.PerformClick();
                await OpenProject("create",new Data{{"source","starfort"},{"dir",Trial}});
                await OpenReview();
                return;
            }
            if(scenario=="review")
            {
                if (welcome!=null)welcome.SkipButton.PerformClick();
                await OpenProject("create", new Data { { "source", "turnbased" }, { "dir", Trial } });
                await OpenReview();
                return;
            }
            if(scenario!="new")
            {
                if((welcome!=null)!=(scenario=="skip"))throw new IOException("自动启动条件错误");
                if(welcome==null)guideButton.PerformClick();
                if(welcome==null)throw new IOException("无法重开向导");
                welcome.SkipButton.PerformClick();
                if(welcome!=null||!WelcomeDone()||dir!="")throw new IOException("跳过时写入工程或没有记住偏好");
                File.WriteAllText(Path.Combine(Trial,scenario+".json"),Engine.Json.Serialize(new Data{{"passed",true},{"platform","windows"}}));
                Close();
                return;
            }
            var guide=welcome;
            test["firstRun"]=guide!=null&&!WelcomeDone()&&guide.Step==0&&guide.Source=="blank";
            Shot("welcome");
            guide.Choose(3);
            bool realtime=guide.Source=="realtime" && !guide.Limited;
            guide.Choose(2);
            bool existing=guide.Source=="gomoku";
            guide.Choose(1);
            test["templateChoice"]=realtime&&existing&&guide.Source=="turnbased";
            guide.Choose(0);
            guide.Next.PerformClick();
            guide.NameField.Text="  ";
            guide.Next.PerformClick();
            bool invalid=guide.Step==1&&!WelcomeDone();
            guide.NameField.Text="星河对弈";
            guide.Brief.Text="两人轮流占领星点，先连成一线者获胜。\r\n先补齐越界和重复落子的测试。";
            guide.Next.PerformClick();
            test["validations"]=invalid&&guide.Step==1&&!WelcomeDone();
            string parent=Path.Combine(Trial,"我的游戏 Projects");
            Directory.CreateDirectory(parent);
            guide.SelectFolder(parent);
            guide.Back.PerformClick();
            guide.Next.PerformClick();
            test["back"]=guide.NameField.Text=="星河对弈"&&guide.Brief.Text.Contains("重复落子")&&guide.Folder==parent&&!WelcomeDone();
            await Task.Delay(250);
            Shot("details");
            guide.Next.PerformClick();
            if(guide.Step!=2||WelcomeDone()||guide.SelectedTool!=null)throw new IOException("向导提前完成");
            await Task.Delay(250);
            Shot("tools");
            var tools=guide.Controls.Find("welcomeTools",true).Single();
            tools.Controls.OfType<Button>().Single(b=>b.Text=="文件资源管理器").PerformClick();
            if(guide.SelectedTool==null || guide.Next.Text!="创建并打开"||testExternalLaunch)throw new IOException("工具选择错误");
            tools=guide.Controls.Find("welcomeTools",true).Single();
            tools.Controls.OfType<Button>().Single(b=>b.Text=="工作室编辑器").PerformClick();
            test["toolSelection"]=guide.SelectedTool==null;
            guide.Next.PerformClick();
            for(int i=0;i<180 && (busy||dir==""||editor==null);i++)await Task.Delay(80);
            var meta=Engine.Json.Deserialize<Data>(File.ReadAllText(Path.Combine(dir,"studio.json")));
            test["blankProject"]=welcome==null && WelcomeDone() && ProjectTitle=="星河对弈" && ((string)meta["brief"]).Contains("重复落子") && File.Exists(Path.Combine(dir,"AGENTS.md")) && File.Exists(Path.Combine(dir,"games","blank","server","module_test.go"));
            test["localOnly"]=!testExternalLaunch;
            await Task.Delay(300);
            Shot("blank");
            Home();
            await Task.Delay(300);
            Shot("home");
            await OpenProject("create", new Data { { "source", "gomoku" }, { "dir", Trial } });
            test["created"] = File.Exists(Path.Combine(dir, "AGENTS.md"));
            test["openWith"] = Destinations().Select(item => item.Name).ToArray();
            test["toolsSafe"] = TestDestinations();
            await ShowCenter();
            await Task.Delay(400);
            Shot("center");
            test["center"] = center != null;
            centerTitle.Text="工作室验收";
            await saveSettings();
            test["savedSettings"]=ProjectTitle=="工作室验收" && center==null;

            goal.Text = "在棋盘上显示上一步的落点，并增加边界测试。";
            editor.AppendText("\n");
            test["edited"] = await Save();
            string current = Path.Combine(dir, file);
            File.AppendAllText(current, "\n\n", utf8);
            await RefreshFiles();
            test["external"] = editor.Text.EndsWith("\n\n\n");
            ShowConsole(false);
            ShowAI(true);
            test["fileGroups"]=groups.Length>=4 && editor.Lines.Length>4;
            await Task.Delay(150);
            Shot("editor");
            Size previousSize=Size;
            ShowAI(false);
            test["toggleAI"]=!assistantPane.Visible && goal.Text.Contains("边界测试");
            Size=MinimumSize;
            SetChanged(true);
            test["changedOnly"]=files.Items.Cast<Entry>().Count(row=>!row.IsGroup)==changed.Count && changed.Contains(file);
            await Task.Delay(200);
            Shot("compact");
            SetChanged(false);
            Size=previousSize;
            test["normalCheck"]=await Inspect();
            test["prompt"]=await CopyTask();
            await Task.Delay(200);
            Play();
        }
        catch (Exception e)
        {
            File.WriteAllText(Path.Combine(Trial, "error.txt"), e.ToString());
            Close();
        }
    }
    public void Finish(int version)
    {
        test["board"] = true;
        test["version"] = version;
        test["platform"] = "windows";
        test["templates"] = templates.Length;
        File.WriteAllText(Path.Combine(Trial, "ui.json"), Engine.Json.Serialize(test));
        BeginInvoke((Action)Close);
    }
#endif
}
}
