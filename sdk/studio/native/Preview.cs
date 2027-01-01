using System;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed class Preview : Form
{
    readonly Studio studio;
    readonly WebView2 board = new WebView2();
    readonly Label message;
    readonly bool realtime;
    readonly Button startGame;
    bool sound;
    readonly Data first;
    int version;
    public Preview(Studio s, Data initial)
    {
        studio = s;
        first = initial;
        Text = "试运行 · " + s.ProjectTitle;
        StartPosition = FormStartPosition.CenterParent;
        Width = 1100;
        Height = 790;
        MinimumSize = new Size(700, 570);
        BackColor = Studio.Gray(18);
        ForeColor = Color.White;
        Icon = s.Icon;
        Panel bar = new Panel { Height = 54, Dock = DockStyle.Top };
        realtime = first.ContainsKey("realtime") && (bool)first["realtime"];
        if (!realtime)
            Studio.Button(bar, "电脑走一步", 12, 9, 124, true, async delegate { await Bot(); });
        else if ((bool)first["preparation"])
            startGame = Studio.Button(bar, "开始对局", 12, 9, 124, true, async delegate {
                if (board.CoreWebView2 != null)
                    await board.CoreWebView2.ExecuteScriptAsync("window.beginMatch()");
            });
        Studio.Button(bar, "开启声音", 150, 9, 104, false, async (sender, e) => {
            if (board.CoreWebView2 == null) return;
            sound = !sound;
            ((Button)sender).Text = sound ? "静音" : "开启声音";
            await board.CoreWebView2.ExecuteScriptAsync(sound ? "window.previewSound(true)" : "window.previewSound(false)");
        });
        message = Studio.Label(bar, "正在加载游戏…", 270, 16, 400, 11, false);
        board.Dock = DockStyle.Fill;
        Controls.Add(board);
        Controls.Add(bar);
        Shown += async delegate
        {
            try
            {
                string profile =
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                 "JoyverseStudio", "Preview");
#if STUDIO_TEST
                if (studio.Trial != null)
                    profile = Path.Combine(studio.Trial, "preview");
#endif
                Directory.CreateDirectory(profile);
                var env = await CoreWebView2Environment.CreateAsync(null, profile);
                await board.EnsureCoreWebView2Async(env);
                var web = board.CoreWebView2;
                var settings = web.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.AreHostObjectsAllowed = false;
                settings.AreDefaultScriptDialogsEnabled = false;
                settings.IsStatusBarEnabled = false;
                web.NavigationStarting += (sender, e) =>
                {
                    if (e.Uri != "about:blank" &&
                        !e.Uri.StartsWith("data:text/html", StringComparison.OrdinalIgnoreCase))
                        e.Cancel = true;
                };
                web.NewWindowRequested += (sender, e) =>
                { e.Handled = true; };
                web.DownloadStarting += (sender, e) =>
                { e.Cancel = true; };
                web.PermissionRequested += (sender, e) =>
                { e.State = CoreWebView2PermissionState.Deny; };
                web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                web.WebResourceRequested += (sender, e) =>
                {
                    string u = e.Request.Uri;
                    if (!u.StartsWith("about:") && !u.StartsWith("data:") && !u.StartsWith("blob:"))
                        e.Response = env.CreateWebResourceResponse(null, 403, "Blocked", "");
                };
                web.WebMessageReceived += Receive;
                board.NavigateToString("<!doctype html><html><body><script>" +
                                       File.ReadAllText(Path.Combine(Engine.Root, "stage.js")) +
                                       "</script></body></html>");
            }
            catch (Exception e)
            {
                Problem(e.Message);
            }
        };
    }
    void Problem(string error)
    {
        message.Text = error;
        studio.Log(error);
    }
    void Draw(Data result)
    {
        if (result == null || IsDisposed)
            return;
        Data room = (Data)result["room"];
        version = Convert.ToInt32(room["version"]);
        string phase = (string)room["status"];
        if (startGame != null) startGame.Visible = phase == "waiting";
        message.Text = phase == "finished" ? "对局结束"
                     : phase == "waiting" ? "对局准备"
                     : realtime ? "试运行中"
                     : "第 " + version + " 手    玩家 " + (Convert.ToInt32(room["you"]) + 1);
        board.CoreWebView2.PostWebMessageAsJson(Engine.Json.Serialize(result));
    }
    async Task Bot()
    {
        if (version > 0)
            Draw(await studio.Run("bot", new Data { { "version", version } }));
    }
    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            string text = e.TryGetWebMessageAsString();
            if (text.Length > 100000 || IsDisposed)
                return;
            var data = Engine.Json.Deserialize<Data>(text);
            switch ((string)data["type"])
            {
            case "ready":
                Draw(first);
                break;
            case "error":
                Problem((string)data["message"]);
                break;
            case "sync":
                if (!data.ContainsKey("request") || !data.ContainsKey("version")) return;
                int serial = Convert.ToInt32(data["request"]);
                if (serial <= 0) return;
                var sync = await studio.PreviewRequest(this, new Data { { "op", "sync" }, { "version", data["version"] } });
                if (IsDisposed || sync == null) return;
                var synced = new Data { { "request", serial }, { "ok", sync["ok"] }, { "value", sync } };
                await board.CoreWebView2.ExecuteScriptAsync("window.previewSynced(" + Engine.Json.Serialize(synced) + ")");
                break;
            case "action":
            case "prepare":
            case "timer":
            case "begin":
                if (Convert.ToInt32(data["version"]) != version) return;
                var request = new Data { { "op", data["type"] }, { "version", version } };
                if (data.ContainsKey("action")) request["action"] = data["action"];
                var answer = await studio.PreviewRequest(this, request);
                if (IsDisposed || answer == null) return;
                if (!(bool)answer["ok"]) {
                    message.Text = (string)answer["error"];
                    await board.CoreWebView2.ExecuteScriptAsync("window.previewFailed()");
                } else Draw(answer);
                break;
#if STUDIO_TEST
            case "drawn":
                if (studio.Trial == null || Convert.ToInt32(data["version"]) != version)
                    return;
                if (version == 1)
                {
                    await Bot();
                    return;
                }
                if (version == 2 && !studio.Capturing)
                {
                    studio.Capturing = true;
                    await Task.Delay(800);
                    using (var image = File.Create(Path.Combine(studio.Trial, "game.png")))
                        await board.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,
                                                                     image);
                    studio.Finish(version);
                }
                break;
#endif
            }
        }
        catch (Exception ex)
        {
            Problem(ex.Message);
        }
    }
}
}
