using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using Data = System.Collections.Generic.Dictionary<string,object>;
namespace Joyverse
{
sealed partial class Review
{
#if STUDIO_TEST
    string testReceipt,testStatus;
    async Task ExerciseReview(Data result)
    {
        if(app.Trial==null||Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE")!="review")return;
        await Task.Delay(300);
        bool signedIn=(string)result["user"]!="";
        if(testReceipt!=null)
        {
            if(signedIn)throw new IOException("未退出");
            var report=new Data{{"platform","windows"},{"status",testStatus},{"loggedOut",true},{"digest",testReceipt},{"doubleSubmit",send.Enabled}};
            File.WriteAllText(Path.Combine(app.Trial,"review.json"),Engine.Json.Serialize(report));
            Close();
            return;
        }
        string shot=!signedIn?"login":((string)result["status"]=="pending"||(string)result["status"]=="queued")?"pending":"confirm";
        using(var image=new Bitmap(view.Width,view.Height))
        {
            view.DrawToBitmap(image,view.ClientRectangle);
            image.Save(Path.Combine(app.Trial,"review-"+shot+".png"));
        }
        if(!signedIn)
        {
            name.Text=Environment.GetEnvironmentVariable("STUDIO_TEST_AUTHOR");
            password.Text=Environment.GetEnvironmentVariable("STUDIO_TEST_PASSWORD");
            account.PerformClick();
        }
        else if(shot=="pending"&&!send.Enabled)
        {
            testReceipt=(string)result["digest"];
            testStatus=(string)result["status"];
            account.PerformClick();
        }
        else if(send.Enabled)
        {
            send.PerformClick();
            send.PerformClick();
        }
        else throw new IOException("无法提交");
    }
#endif
}
}

namespace Joyverse
{
sealed partial class Studio
{
    async Task OpenReview()
    {
        if(dialog||busy||dir=="")return;
        if(centerDirty)
        {
            MessageBox.Show(this,"请先保存项目配置，再提交审核。","乐境工作室");
            return;
        }
        if(center==null&&!await Save())return;
        if(preview!=null)preview.Close();
        dialog=true;
        try
        {
            using(var sheet=new Review(this,engine,dir))sheet.ShowDialog(this);
        }
        finally {dialog=false;}
        if(center!=null)
        {
            var result=await Run("overview",null);
            if(result!=null)RenderCenter(result);
        }
    }
}
sealed partial class Review : Form
{
    readonly Studio app;
    readonly Engine engine;
    readonly string folder;
    readonly Panel view;
    readonly TextBox name,password,history;
    readonly Label title,details,state,author,hint,actionHint;
    readonly Button account,send,reload,back;
    bool working;
    string user="",digest="";
    public Review(Studio studio,Engine worker,string dir)
    {
        app=studio;
        engine=worker;
        folder=dir;
        Text="提交审核";
        StartPosition=FormStartPosition.CenterParent;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MinimizeBox=false;
        MaximizeBox=false;
        ShowInTaskbar=false;
        Font=app.Font;
        ClientSize=new Size(610,498);
        view=new Panel{Dock=DockStyle.Fill,BackColor=Studio.Gray(23)};
        Controls.Add(view);
        title=Studio.Label(view,app.ProjectTitle,26,19,558,16,true);
        details=Studio.Label(view,"",26,60,558,10,false);
        details.ForeColor=Studio.Gray(180);
        name=Entry(26,"乐境账号");
        password=Entry(244,"密码");
        password.UseSystemPasswordChar=true;
        author=Studio.Label(view,"",26,110,415,11,true);
        account=Studio.Button(view,"登录",462,101,122,false,async delegate{await Sign();});
        state=Studio.Label(view,"",26,158,558,11,true);
        Studio.Label(view,"审核记录",26,211,240,10,true).ForeColor=Studio.Gray(180);
        reload=Studio.Button(view,"刷新",489,201,95,false,async delegate{await LoadReview();});
        history=new TextBox{Left=26,Top=248,Width=558,Height=122,Multiline=true,ReadOnly=true,
            ScrollBars=ScrollBars.Vertical,BorderStyle=BorderStyle.FixedSingle,BackColor=Studio.Gray(35),
            ForeColor=Studio.Gray(230),AccessibleName="审核记录"};
        view.Controls.Add(history);
        hint=Studio.Label(view,"确认后将上传完整工程，包括源码、素材和 AI 任务书。",26,385,558,10,false);
        actionHint=Studio.Label(view,"本机检查和平台复验全部通过后，自动提交给审核员。",26,408,558,10,false);
        hint.ForeColor=actionHint.ForeColor=Studio.Gray(180);
        back=Studio.Button(view,"返回开发",26,442,114,false,delegate{Close();});
        send=Studio.Button(view,"确认并提交审核",390,442,194,true,async delegate{await Submit();});
        send.Enabled=false;
        CancelButton=back;
        Fields();
        FormClosing+=(sender,args)=>{args.Cancel=working;};
        Shown+=async delegate{await LoadReview();};
    }
    TextBox Entry(int x,string caption)
    {
        Studio.Label(view,caption,x,84,199,9,false).ForeColor=Studio.Gray(180);
        var field=new TextBox{Left=x,Top=105,Width=207,BorderStyle=BorderStyle.FixedSingle,
            AccessibleName=caption,BackColor=Studio.Gray(38),ForeColor=Color.White};
        view.Controls.Add(field);
        return field;
    }
    void Fields()
    {
        bool login=user=="";
        author.Text="已登录   "+user;
        author.Visible=!login;
        name.Visible=password.Visible=login;
        foreach(Control c in view.Controls)if(c is Label&&c.Top==84)c.Visible=login;
        account.Text=login?"登录":"退出账号";
        AcceptButton=login?account:null;
    }
    void LockControls(bool value)
    {
        working=value;
        account.Enabled=reload.Enabled=back.Enabled=name.Enabled=password.Enabled=!value;
        send.Visible=send.Enabled=false;
    }
    async Task<Data> Request(string op,string label,Data data)
    {
        LockControls(true);
        state.Text=label;
        data["op"]=op;
        data["dir"]=folder;
        try
        {
            var result=await engine.Send(data);
            if(!(bool)result["ok"])throw new IOException((string)result["error"]);
            return result;
        }
        catch(Exception error)
        {
            LockControls(false);
            state.Text="未完成 · 请检查后刷新";
            history.Text=error.Message;
            app.Log(error.Message);
            if(app.Trial!=null)throw;
            return null;
        }
    }
    async Task LoadReview()
    {
        var result=await Request("review","正在读取审核记录…",new Data());
        if(result==null)return;
        user=(string)result["user"];
        digest=(string)result["digest"];
        title.Text=result["title"]+"   v"+result["version"];
        details.Text=result["id"]+"    ·    SHA-256   "+digest.Substring(0,16);
        Fields();
        state.Text=(string)result["message"];
        string text=(string)result["history"];
        history.Text=text==""?(user==""?"登录后可查看此作品的审核记录":"暂无提交记录"):text.Replace("\n","\r\n");
        LockControls(false);
        send.Visible=send.Enabled=(bool)result["canSubmit"];
        hint.Visible=actionHint.Visible=send.Enabled;
        actionHint.Text=(bool)result["pipeline"]?"GitHub 托管运行器将临时处理原包，隔离复验通过后自动进入人工审核。":"本机检查和平台复验全部通过后，自动提交给审核员。";
        if(user=="")name.Focus();
#if STUDIO_TEST
        await ExerciseReview(result);
#endif
    }
    async Task Sign()
    {
        if(working)return;
        bool login=user=="";
        var fields=login?new Data{{"name",name.Text},{"password",password.Text}}:new Data();
        password.Clear();
        var result=await Request(login?"login":"logout",login?"正在登录…":"正在退出…",fields);
        if(result==null)return;
        user=login?(string)result["user"]:"";
        Fields();
        history.Clear();
        if(result.ContainsKey("warning"))app.Log((string)result["warning"]);
        await LoadReview();
    }
    async Task Submit()
    {
        if(working||!send.Enabled)return;
        if(await Request("check","正在本机编译并测试对局…",new Data())==null)return;
        var verified=await Request("verifyOnline","正在上传已检查的原包…",new Data{{"base",digest}});
        if(verified==null)return;
        if((string)verified["status"]=="checked")
        {
            var receipt=await Request("submit","正在核对构建结果并提交审核…",new Data{{"base",digest}});
            if(receipt==null)return;
            app.Log("平台已接收此版本，请在提交审核窗口查看进度。\nSHA-256\n"+digest);
        }
        else app.Log("平台已接收原包，可稍后刷新审核记录。\nSHA-256\n"+digest);
        await LoadReview();
    }
}
}
