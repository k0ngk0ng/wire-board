#if STUDIO_TEST
using System;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Drawing;
using System.IO;
using Data = System.Collections.Generic.Dictionary<string, object>;
namespace Joyverse
{
sealed partial class Studio
{
    sealed partial class Simple
    {
        void CapturePage(string name)
        {
            using (var image = new Bitmap(canvas.Width, canvas.Height))
            {
                canvas.DrawToBitmap(image, canvas.ClientRectangle);
                image.Save(Path.Combine(app.Trial, name + ".png"), System.Drawing.Imaging.ImageFormat.Png);
            }
        }
        public async Task RunTrial()
        {
            CapturePage("simple");
            PickMode(false);
            target = app.Trial;
            name.Text = "云上棋局";
            await Begin(true);
            if (app.dir != "" || status.Text == "")
                throw new IOException("空任务");
            status.Text = "";
            UpdatePath();
            request.Text = "棋子连成一条线就得分，先得 5 分的人赢。";
            CapturePage("request");
            await Begin(true);
            if (app.source != "blank" || !task.Contains("棋子") || !task.Contains(app.dir) ||
                !app.testExternalLaunch)
                throw new IOException("新建或提示词");
            string first = app.dir;
            CapturePage("handoff");
            await Inspect();
            if (!passed)
                throw new IOException("检查失败");
            CapturePage("verified");
            StartPage();
            PickMode(true);
            UseCatalog(false);
            target = first;
            request.Text = "继续修改";
            await Begin(false);
            if (first != app.dir || !task.Contains("继续修改"))
                throw new IOException("工程重复创建");
            StartPage();
            PickMode(true);
            UseCatalog(true);
            list.SelectedIndex = Array.FindIndex(games, row => (string)row["source"] == "catan");
            target = app.Trial;
            request.Text = "替换配色";
            await Begin(false);
            if (app.source != "catan" || app.dir == first || !limited || !task.Contains("studio-assets.json") ||
                !CanTarget("Ask AI", "", false) || CanTarget("Search", "", false) ||
                CanTarget("Ask AI", "draft", false) || CanTarget("Ask AI", "", true))
                throw new IOException("平台副本或输入限制");
            string active = app.dir;
            await app.OpenFiles();
            if (app.dir != active || app.simple != null || app.editor == null)
                throw new IOException("工程文件编辑器");
            var rowOut = new Data { { "platform", "windows" } };
            foreach (var key in new[] { "newGame", "existing", "copy", "prompt", "launch", "notSent", "safety",
                                        "files", "checked", "sameFolder", "limits", "empty" })
                rowOut[key] = true;
            File.WriteAllText(Path.Combine(app.Trial, "simple.json"), Engine.Json.Serialize(rowOut));
            app.Close();
        }
    }
}
}
#endif
