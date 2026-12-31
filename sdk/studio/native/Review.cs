using System.Collections.Generic;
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
    HashSet<int> observed=new HashSet<int>();
    bool coverVerified;
    async Task ExerciseReview(Data result)
    {
        if(app.Trial!=null && Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE")=="login"){
            await Task.Delay(300);
            if(name.Focused||password.Focused||send.Visible||!summary.Text.Contains("沿用模板封面"))throw new IOException("unexpected login focus");
            using(var image=new Bitmap(view.Width,view.Height)){
                view.DrawToBitmap(image,view.ClientRectangle);
                image.Save(Path.Combine(app.Trial,"login.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            account.PerformClick();
            if(!name.Visible||!password.Visible)throw new IOException("login unavailable");
            File.WriteAllText(Path.Combine(app.Trial,"login.json"),Engine.Json.Serialize(new Data{{"passed",true},{"focus",false},{"submitted",false}}));
            Close();
            app.Close();
            return;
        }
        if(app.Trial==null||Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE")!="review")return;
        await Task.Delay(300);
        bool signedIn=(string)result["user"]!="";
        if(testReceipt!=null)
        {
            if(signedIn)throw new IOException("未退出");
            var report=new Data{{"switched",app.Switched(folder)},{"stages",observed.Count},{"cover",coverVerified},{"platform","windows"},{"status",testStatus},{"loggedOut",true},{"digest",testReceipt},{"doubleSubmit",send.Enabled}};
            File.WriteAllText(Path.Combine(app.Trial,"review.json"),Engine.Json.Serialize(report));
            Close();
            app.Close();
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
            if(!name.Visible)account.PerformClick();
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
        else if((bool)result["needsCover"]){
            if(send.Enabled)throw new IOException("未拦截无封面");
            await SetCover(Environment.GetEnvironmentVariable("STUDIO_TEST_COVER"));
        }
        else if(send.Enabled)
        {
            coverVerified=(int)result["artCount"]==1&&(string)result["relationship"]=="new";
            send.PerformClick();
            send.PerformClick();
            await app.SwitchGame();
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
    Engine reviewEngine;
    Review submission;
    string taskTitle="";
    void UpdateCaption()
    {
        Text=(dir==""?"乐境工作室":ProjectTitle+" — 乐境工作室")+(taskTitle==""?"":"    ·    "+taskTitle);
    }
    public void TaskStatus(string message){taskTitle=message;UpdateCaption();}
    public bool CanUpdate(string path){return !busy && !dirty && center==null && path==dir;}
    public void ShowReviewMessage(string path,string message){if(path==dir)Log(message);}
    public async Task UpdateCover(string path){if(simple==null&&CanUpdate(path)&&Trial==null)await RefreshFiles();}
    public async Task OpenCopy(string path){await OpenProject("open",new Data{{"dir",path}});}
    async Task OpenReview()
    {
        if(submission!=null && (submission.Working||(!submission.Board&&submission.Folder==dir)||dir=="")){
            PresentSubmission();
            if(!submission.Working)await submission.LoadReview();
            return;
        }
        if(dialog||busy||dir=="")return;
        if(sourceOnly){ShowConsole(true);return;}
        if(centerDirty){MessageBox.Show(this,"请先保存项目配置");return;}
        if(center==null&&!await Save())return;
        if(center!=null)CloseCenter();
        if(submission!=null)submission.Close();
        try{
            if(reviewEngine==null)reviewEngine=new Engine();
            submission=new Review(this,reviewEngine,dir);
            submission.FormClosed+=delegate{submission=null;TaskStatus("");};
            submission.Show();
        }catch(Exception error){MessageBox.Show(this,error.Message);}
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
    bool working,submitting,signingIn;
    readonly ProgressBar bar;
    readonly Timer timer;
    readonly Label summary,historyTitle;
    readonly List<Label> captions=new List<Label>();
    readonly Button cover,copyGame;
    string phase;
    DateTime started;
    public bool Working {get{return working;}}
    public string Folder {get{return folder;}}
    string user="",digest="";
    public Review(Studio studio,Engine worker,string dir)
    {
        app=studio;
        engine=worker;
        folder=dir;
        Text="提交审核";
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MinimizeBox=true;
        MaximizeBox=false;
        ShowInTaskbar=true;
        Font=app.Font;
        ClientSize=new Size(610,577);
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
        summary=Studio.Label(view,"",26,158,420,10,false);
        summary.ForeColor=Studio.Gray(180);
        cover=Studio.Button(view,"选择封面",462,148,122,false,async delegate{await PickCover();});
        copyGame=Studio.Button(view,"另存为新作",462,148,122,false,async delegate{await Fork();});
        cover.Visible=copyGame.Visible=false;
        state=Studio.Label(view,"",26,205,558,11,true);
        bar=new ProgressBar{Left=26,Top=237,Width=558,Height=12,Minimum=0,Maximum=7,Visible=false};
        view.Controls.Add(bar);
        timer=new Timer{Interval=1000};
        timer.Tick+=delegate{Tick();};
        historyTitle=Studio.Label(view,"审核记录",26,275,240,10,true);
        historyTitle.ForeColor=Studio.Gray(180);
        reload=Studio.Button(view,"刷新",489,267,95,false,async delegate{await LoadReview();});
        history=new TextBox{Left=26,Top=317,Width=558,Height=122,Multiline=true,ReadOnly=true,
            ScrollBars=ScrollBars.Vertical,BorderStyle=BorderStyle.FixedSingle,BackColor=Studio.Gray(35),
            ForeColor=Studio.Gray(230),AccessibleName="审核记录"};
        view.Controls.Add(history);
        hint=Studio.Label(view,"确认后将上传完整工程，包括源码、素材和 AI 任务书。",26,456,558,10,false);
        actionHint=Studio.Label(view,"本机检查和平台复验全部通过后，自动提交给审核员。",26,479,558,10,false);
        hint.ForeColor=actionHint.ForeColor=Studio.Gray(180);
        back=Studio.Button(view,"返回开发",26,523,128,false,delegate{Close();});
        send=Studio.Button(view,"确认并提交审核",390,523,194,true,async delegate{await Submit();});
        send.Visible=send.Enabled=hint.Visible=actionHint.Visible=false;
        CancelButton=back;
        Fields();
        FormClosing+=(sender,args)=>{if(working){args.Cancel=true;Hide();app.Activate();}};
        FormClosed+=delegate{timer.Dispose();};
        Shown+=async delegate{await LoadReview();};
    }
    TextBox Entry(int x,string caption)
    {
        var captionLabel=Studio.Label(view,caption,x,168,199,9,false);captionLabel.ForeColor=Studio.Gray(180);captions.Add(captionLabel);
        var field=new TextBox{Left=x,Top=190,Width=207,BorderStyle=BorderStyle.FixedSingle,
            AccessibleName=caption,BackColor=Studio.Gray(38),ForeColor=Color.White};
        view.Controls.Add(field);
        return field;
    }
    void Fields()
    {
        bool guest=user=="",form=guest&&signingIn;
        author.Text="已登录   "+user;
        author.Visible=!guest;
        name.Visible=password.Visible=form;
        foreach(var caption in captions)caption.Visible=form;
        details.Visible=historyTitle.Visible=history.Visible=reload.Visible=!guest;
        int height=guest?(form?310:245):577;
        ClientSize=new Size(610,height);
        state.Top=guest?118:205;
        summary.Top=guest?68:158;
        back.Top=height-54;
        account.SetBounds(guest?414:462,guest?height-54:101,guest?170:122,36);
        account.Text=guest?(form?"登录":"登录乐境账号…"):"退出账号";
        account.BackColor=guest?Color.FromArgb(0,160,208):Studio.Gray(41);
        account.ForeColor=Studio.Gray(guest?10:240);
        AcceptButton=form?account:null;
        if(!form)ActiveControl=null;
    }
    void LockControls(bool value)
    {
        working=value;
        account.Enabled=reload.Enabled=name.Enabled=password.Enabled=cover.Enabled=copyGame.Enabled=!value;
        back.Text=working?"后台运行":"返回开发";
        send.Visible=send.Enabled=hint.Visible=actionHint.Visible=false;
    }
    void Tick()
    {
        state.Text=phase+"   ·   "+(long)(DateTime.UtcNow-started).TotalSeconds+" 秒";
    }
    void Stage(Data info)
    {
        if(!submitting||IsDisposed)return;
        phase=(string)info["label"];
        bar.Value=(int)info["completed"];
        app.TaskStatus(title.Text+" · "+phase);
        Tick();
#if STUDIO_TEST
        if(app.Trial!=null)
        {
            observed.Add(bar.Value);
            if(bar.Value==3){
                using(var image=new Bitmap(view.Width,view.Height)){
                    view.DrawToBitmap(image,view.ClientRectangle);
                    image.Save(Path.Combine(app.Trial,"review-progress.png"));
                }
            }
        }
#endif
    }
    void Finish(string label,bool failed=false)
    {
        timer.Stop();
        state.Text=label;
        if(submitting)
        {
            if(!failed)bar.Value=bar.Maximum;
            submitting=false;
            app.TaskStatus(title.Text+" · "+label);
        }
        else bar.Visible=false;
        LockControls(false);
    }
    async Task<Data> Request(string op,string label,Data data)
    {
        LockControls(true);
        phase=label;
        if(submitting)Tick();else state.Text=label;
        data["op"]=op;
        data["dir"]=folder;
        bool resultUserExpired=false;
        try
        {
            var result=await engine.Send(data,new Progress<Data>(Stage));
            resultUserExpired=result.ContainsKey("user")&&(string)result["user"]=="";
            if(!(bool)result["ok"])throw new IOException((string)result["error"]);
            return result;
        }
        catch(Exception error)
        {
            Finish(user==""?error.Message:"未完成，请查看详情",true);
            history.Text=error.Message;
            if(Board){summary.Text="刷新失败，可稍后重试。";back.Text="回到工作室";if(resultUserExpired){user="";signingIn=false;Fields();}}
            else app.ShowReviewMessage(folder,error.Message);
            if(app.Trial!=null)throw;
            return null;
        }
    }
    public async Task LoadReview()
    {
        if(Board){await ShowBoard();return;}
        var result=await Request("review","正在读取审核记录…",new Data());
        if(result==null)return;
        user=(string)result["user"];
        if(result.ContainsKey("waiting")&&(bool)result["waiting"]){await Accepted(result);return;}
        digest=(string)result["digest"];
        string relation=(string)result["relationship"];
        var mode=relation=="owner"?"更新作品":relation=="taken"?"其他作者的作品":relation=="new"?"发布新作":"提交审核";
        title.Text=mode+"    "+result["title"]+"   v"+result["version"];
        details.Text=result["id"]+"    ·    SHA-256   "+digest.Substring(0,16);
        Fields();
        bool needs=(bool)result["needsCover"];
        string coverMode=(string)result["coverMode"];
        string coverName=needs?"还需添加封面":coverMode=="template"?"沿用模板封面":coverMode=="published"?"沿用已上架封面":"已选择封面";
        int size=((int)result["zipBytes"]+1023)/1024;
        string total=size<1024?size+" KB":(size/1024m).ToString("0.0")+" MB";
        summary.Text=coverName+((int)result["artCount"]>0?"    ·    登记素材 "+result["artCount"]+" 项":"")+"    ·    工程大小 "+total;
        string text=(string)result["history"];
        history.Text=text==""?(user==""?"登录后可查看此作品的审核记录":"暂无提交记录"):text.Replace("\n","\r\n");
        Finish((string)result["message"]);
        if(result.ContainsKey("artworkNotices"))history.Text=((string)result["artworkNotices"]).Replace("\n","\r\n")+"\r\n\r\n"+history.Text;
        send.Visible=send.Enabled=(bool)result["canSubmit"];
        copyGame.Visible=relation=="taken";
        cover.Visible=user!=""&&relation!="taken"&&(send.Enabled||needs);
        hint.Visible=actionHint.Visible=send.Enabled;
        actionHint.Text=(bool)result["pipeline"]?"GitHub 托管运行器临时处理原包，隔离复验通过后进入人工审核。":"本机检查和平台复验全部通过后，自动提交给审核员。";

#if STUDIO_TEST
        await ExerciseReview(result);
#endif
    }
    async Task PickCover()
    {
        if(!app.CanUpdate(folder)){MessageBox.Show(this,"请回到此工程并保存改动");return;}
        using(var picker=new OpenFileDialog{Title="选择封面 · 最大 8 MB",Filter="图片|*.jpg;*.jpeg;*.png;*.webp"}){
            if(picker.ShowDialog()!=DialogResult.OK)return;
            var fields=Studio.ArtworkTerms(this);
            if(fields!=null)await SetCover(picker.FileName,fields);
        }
    }
    async Task SetCover(string file,Data fields=null)
    {
        var data=fields??new Data{{"license","MITNC-1.0"}};
        data["archive"]=file;
        data["intent"]="cover";
        data["base"]=digest;
        if(await Request("image","正在登记封面…",data)==null)return;
        await app.UpdateCover(folder);
        await LoadReview();
    }
    async Task Fork()
    {
        if(!app.CanUpdate(folder)){MessageBox.Show(this,"请回到此工程并保存改动");return;}
        using(var picker=new FolderBrowserDialog{Description="为新作选择保存位置"}){
            if(picker.ShowDialog()!=DialogResult.OK)return;
            var copy=await Request("fork","正在创建独立副本…",new Data{{"archive",picker.SelectedPath},{"base",digest}});
            if(copy==null)return;
            Finish("已创建新作");
            Close();
            await app.OpenCopy((string)copy["root"]);
        }
    }
    async Task Sign()
    {
        if(working)return;
        bool login=user=="";
        if(login&&!signingIn){signingIn=true;Fields();return;}
        var fields=login?new Data{{"name",name.Text},{"password",password.Text}}:new Data();
        password.Clear();
        var result=await Request(login?"login":"logout",login?"正在登录…":"正在退出…",fields);
        if(result==null)return;
        user=login?(string)result["user"]:"";
        signingIn=false;
        Fields();
        history.Clear();
        await LoadReview();
    }
    async Task Submit()
    {
        if(working||!send.Enabled)return;
        if(!app.CanUpdate(folder)){MessageBox.Show(this,"请回到此工程并保存改动后再提交");return;}
        started=DateTime.UtcNow;
        submitting=true;
        bar.Value=0;
        bar.Visible=true;
        timer.Start();
        if(await Request("check","核对工程…",new Data{{"progress",true},{"base",digest}})==null)return;
        var verified=await Request("verifyOnline","正在上传已检查的原包…",new Data{{"base",digest}});
        if(verified==null)return;
        if((string)verified["status"]=="checked")
        {
            verified=await Request("submit","正在核对构建结果并提交审核…",new Data{{"base",digest}});
            if(verified==null)return;
        }
        if(verified.ContainsKey("waiting")&&(bool)verified["waiting"]){await Accepted(verified);return;}
        await LoadReview();
    }
}
}
