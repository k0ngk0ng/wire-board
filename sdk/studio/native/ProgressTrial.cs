#if STUDIO_TEST
using System;
using System.IO;
using System.Drawing;
using System.Threading.Tasks;
using Data = System.Collections.Generic.Dictionary<string, object>;
namespace Joyverse
{
sealed partial class Studio
{
    public Data Receipt;
    public async Task TestWait(string folder, Data result, Data proof)
    {
        if (!Switched(folder) || !(bool)result["waiting"])
            throw new IOException("提交打断了其他工程");
        Receipt = proof;
        submission.Close();
        var locked = await engine.Send(new Data { { "op", "open" }, { "dir", folder } });
        if ((bool)locked["ok"] || !(bool)locked["waiting"])
            throw new IOException("已提交作品仍可编辑");
        ShowWaiting(folder, locked);
        await Task.Delay(450);
        if (simple == null || simple.WaitingId != (string)result["id"])
            throw new IOException("没有进入等待页");
        simple.CheckWait();
    }
    sealed partial class Simple
    {
        public void CheckWait()
        {
            CapturePage("review-pending");
            StartPage();
            if (app.dir != "" || !progressButton.Visible)
                throw new IOException("首页缺少入口");
            progressButton.PerformClick();
        }
    }
}
sealed partial class Review
{
    async Task TestBoard(Data result)
    {
        var proof = app.Receipt;
        if (proof == null)
            return;
        if (user == "" || send.Visible || send.Enabled || (int)result["count"] < 1 ||
            (string)result["history"] == "")
            throw new IOException("找不到已提交的工程");
        await Task.Delay(250);
        using (var image = new Bitmap(view.Width, view.Height))
        {
            view.DrawToBitmap(image, view.ClientRectangle);
            image.Save(Path.Combine(app.Trial, "review-reopened.png"), System.Drawing.Imaging.ImageFormat.Png);
        }
        await engine.Send(new Data { { "op", "logout" } });
        var guest = await engine.Send(new Data { { "op", "progress" } });
        if ((string)guest["user"] != "" || (string)guest["history"] != "")
            throw new IOException("退出后泄漏");
        foreach (string key in new[] { "reopened", "direct", "readOnly", "loggedOut" })
            proof[key] = true;
        File.WriteAllText(Path.Combine(app.Trial, "review.json"), Engine.Json.Serialize(proof));
        Close();
        app.Close();
    }
}
}
#endif
