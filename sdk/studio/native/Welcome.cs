using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Collections.Generic;
using Data = System.Collections.Generic.Dictionary<string,object>;

namespace Joyverse
{
sealed partial class Studio
{
    Welcome welcome;
    Button guideButton;
#if STUDIO_TEST
    bool testExternalLaunch;
#endif
    string WelcomeMarker()
    {
        return Path.Combine(Trial ?? Path.GetDirectoryName(settings),"welcome.done");
    }
    bool WelcomeDone()
    {
        return File.Exists(WelcomeMarker());
    }
    void BeginWelcome()
    {
        bool returning=recent.Count!=0;
#if STUDIO_TEST
        if(Trial!=null) returning=Environment.GetEnvironmentVariable("STUDIO_WELCOME_CASE")=="upgrade";
#endif
        if(!returning&&!WelcomeDone())ShowWelcome();
    }
    void ShowWelcome()
    {
        if(busy||center!=null||welcome!=null||templates==null)return;
        if(dir!="")Home();
        if(dir!="")return;
        welcome=new Welcome(this);
        home.Visible=false;
        MainMenuStrip.Enabled=false;
        root.Controls.Add(welcome);
        welcome.BringToFront();
        welcome.Next.Focus();
    }
    void FinishWelcome()
    {
        if(welcome==null)return;
        welcome.Dispose();
        welcome=null;
        MainMenuStrip.Enabled=true;
        home.Visible=true;
        try{
            var path=WelcomeMarker();
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path,"1");
        }catch(Exception ex){
            MessageBox.Show(this,"无法保存向导偏好，下次启动可能再次显示。\n"+ex.Message,"乐境工作室");
        }
    }

    sealed class Welcome:Panel
    {
        readonly Studio app;
        readonly Panel card,rail,page;
        readonly Data[] games;
        readonly ComboBox template;
        readonly ToolTip tooltip=new ToolTip();
        public readonly TextBox NameField,Brief;
        public Button Next,Back,SkipButton;
        public int Step;
        int choice;
        public string Folder="";
        public Destination SelectedTool;
        Label message,path;
        public string Source
        {
            get{
                return choice==2?(string)games[template.SelectedIndex]["source"]:new[]{"blank","turnbased","","realtime"}[choice];
            }
        }
        Data Current
        {
            get{return app.templates.First(row=>(string)row["source"]==Source);}
        }
        public bool Limited
        {
            get{return (bool)Current["limited"];}
        }
        public Welcome(Studio studio)
        {
            app=studio;
            BackColor=Gray(12);
            Dock=DockStyle.Fill;
            AutoScroll=true;
            card=new Panel{Size=new Size(924,562),BackColor=Gray(25)};
            Controls.Add(card);
            rail=new Panel{Size=new Size(310,562),BackColor=Gray(32)};
            page=new Panel{Left=310,Width=614,Height=562,BackColor=Gray(25)};
            card.Controls.Add(rail);
            card.Controls.Add(page);
            Resize+=delegate{
                card.Location=new Point(Math.Max(0,(ClientSize.Width-924)/2),Math.Max(0,(ClientSize.Height-562)/2));
            };
            games=app.templates.Where(row=>!new[]{"blank","turnbased","realtime"}.Contains((string)row["source"])).ToArray();
            template=app.Selector(page,144,80,434,games.Select(t=>t["title"]+((bool)t["limited"]?" · 仅供编辑":"")).ToArray());
            template.AccessibleName="选择游戏模板";
            NameField=new TextBox{Left=36,Top=162,Width=542,Font=FontOf(12,false),ForeColor=Color.White,
                BackColor=Gray(40),BorderStyle=BorderStyle.FixedSingle,AccessibleName="游戏名称"};
            Brief=new TextBox{Left=36,Top=327,Width=542,Height=98,Multiline=true,AcceptsReturn=true,ScrollBars=ScrollBars.Vertical,
                BackColor=Gray(40),ForeColor=Color.White,BorderStyle=BorderStyle.FixedSingle,Font=FontOf(10,false),AccessibleName="AI 任务书"};
            Render();
        }
        protected override void Dispose(bool disposing)
        {
            if(disposing){
                NameField.Dispose();
                Brief.Dispose();
                template.Dispose();
                tooltip.Dispose();
            }
            base.Dispose(disposing);
        }
        public void Choose(int index)
        {
            if(app.busy)return;
            choice=index;
            Render();
        }
        public void SelectFolder(string folder)
        {
            Folder=folder;
            path.Text=folder.Length>43?"…  /  "+Path.GetFileName(folder):folder;
            tooltip.SetToolTip(path,folder);
            message.Text="";
        }
        static int LengthOf(string value)
        {
            return value.Count(c=>!Char.IsLowSurrogate(c));
        }
        async void Advance()
        {
            if(app.busy)return;
            if(Step==1){
                int size=LengthOf(NameField.Text.Trim());
                if(size<1||size>32){
                    message.Text="请填写 1 至 32 个字的游戏名称。";
                    NameField.Focus();
                    return;
                }
                if(LengthOf(Brief.Text)>4000){
                    message.Text="请将 AI 任务书缩短到 4000 字以内。";
                    Brief.Focus();
                    return;
                }
                if(Folder==""){
                    message.Text="请选择工程的保存位置。";
                    return;
                }
            }
            if(Step==2){
                await app.OpenProject("create",new Data{{"source",Source},{"dir",Folder},
                    {"welcome",new Data{{"title",NameField.Text},{"brief",Brief.Text.Replace("\r\n","\n")}}}});
                return;
            }
            Step++;
            Render();
            if(Step==1)NameField.Focus();
        }
        void Render()
        {
            page.Controls.Remove(NameField);
            page.Controls.Remove(Brief);
            page.Controls.Remove(template);
            foreach(var v in page.Controls.Cast<Control>().Concat(rail.Controls.Cast<Control>()).ToArray())v.Dispose();
            var logo=new PictureBox{Left=32,Top=32,Width=44,Height=44,SizeMode=PictureBoxSizeMode.Zoom,Image=app.Icon.ToBitmap()};
            logo.Disposed+=delegate {logo.Image.Dispose();};
            rail.Controls.Add(logo);
            Label(rail,"乐境工作室",87,26,213,16,true);
            Label(rail,"JOYVERSE   /   STUDIO",88,62,207,9,true).ForeColor=Blue;
            string[] names={"选择起点","设置工程","打开方式"};
            for(int i=0;i<3;i++){
                int top=131+63*i;
                var dot=Label(rail,i<Step?"✓":(i+1).ToString(),34,top,30,11,true);
                dot.Height=30;
                dot.TextAlign=ContentAlignment.MiddleCenter;
                dot.ForeColor=i<=Step?Gray(12):Gray(220);
                dot.BackColor=i<=Step?Blue:Gray(57);
                using(var circle=new System.Drawing.Drawing2D.GraphicsPath()){
                    circle.AddEllipse(0,0,30,30);
                    dot.Region=new Region(circle);
                }
                Label(rail,names[i],80,top+3,196,12,i==Step).ForeColor=i==Step?Gray(247):Gray(180);
                if(i<2)rail.Controls.Add(new Panel{Left=48,Top=top+35,Width=2,Height=23,BackColor=i<Step?Blue:Gray(64)});
            }
            string cover=Step>0 && choice==2?Source:new[]{"gomoku","chess","nineball"}[Step];
            var art=new PictureBox{Left=0,Top=378,Width=310,Height=184,SizeMode=PictureBoxSizeMode.Zoom,
                Image=Image.FromFile(Path.Combine(Engine.Root,"templates",cover+".png"))};
            art.Disposed+=delegate{art.Image.Dispose();};
            rail.Controls.Add(art);
            Label(page,new[]{"创建你的第一款游戏","给游戏起个名字","用什么打开工程？"}[Step],36,28,540,19,true);
            page.Controls.Add(new Panel{Left=36,Top=479,Width=542,Height=1,BackColor=Gray(54)});
            SkipButton=Button(page,"跳过向导",36,503,98,false,delegate{if(!app.busy)app.FinishWelcome();});
            Back=Button(page,"上一步",324,503,106,false,delegate{if(!app.busy&&Step>0){Step--; Render();}});
            Back.Visible=Step!=0;
            Next=Button(page,Step==2?(SelectedTool==null?"创建工程":"创建并打开"):"下一步",442,503,136,true,delegate{Advance();});
            if(Step==0)StartPage();
            if(Step==1)DetailsPage();
            if(Step==2)ToolsPage();
        }
        void Option(int index,string title,string detail)
        {
            var selected=index==choice;
            var item=Button(page,"",36,94+index*80,542,false,delegate{Choose(index);});
            item.Height=69;
            item.FlatAppearance.BorderSize=selected?2:1;
            item.FlatAppearance.BorderColor=selected?Blue:Gray(54);
            item.BackColor=selected?Gray(40):Gray(33);
            item.AccessibleName=title+"，"+detail+(selected?"，已选中":"");
            var mark=Label(item,selected?"●":"○",19,19,34,14,true);
            mark.ForeColor=selected?Blue:Gray(180);
            Label(item,title,59,9,467,11,true);
            Label(item,detail,59,36,467,10,false).ForeColor=Gray(181);
            foreach(Control c in item.Controls)c.Click+=delegate{Choose(index);};
        }
        void StartPage()
        {
            Option(0,"空白工程","保留平台接口、测试骨架和 AI 指引，自己定义玩法。");
            Option(1,"回合制示例","从双人取石开始，试试轮流操作和电脑对战。");
            Option(2,"从现有游戏改编","选择一款游戏，复制完整的规则、界面和素材。");
            Option(3,"即时游戏框架","仅供编辑，暂不支持试运行和提交。");
            Label(page,"已有工程？",36,431,92,10,false).ForeColor=Gray(180);
            Button(page,"打开文件夹",126,424,141,false,delegate{app.OpenFolder();});
            Button(page,"导入 ZIP",279,424,130,false,delegate{app.Import();});
        }
        void DetailsPage()
        {
            if(choice==2){
                Label(page,"游戏模板",36,84,111,10,false).ForeColor=Gray(180);
                page.Controls.Add(template);
            } else Label(page,(string)Current["title"],36,84,535,10,true).ForeColor=Blue;
            Label(page,"游戏名称",36,131,510,11,true);
            page.Controls.Add(NameField);
            Label(page,"保存位置",36,210,98,11,true);
            Label(page,"将在所选目录内新建独立文件夹",133,213,421,9,false).ForeColor=Gray(180);
            path=Label(page,"尚未选择文件夹",36,246,403,10,false);
            path.ForeColor=Gray(190);
            Button(page,"选择文件夹…",450,238,128,false,delegate{
                string chosen=app.Pick("选择保存位置");
                if(chosen!=null)SelectFolder(chosen);
            });
            Label(page,"AI 任务书",36,296,92,11,true);
            Label(page,"选填，随工程保存。请勿填写密钥。",133,299,438,9,false).ForeColor=Gray(180);
            page.Controls.Add(Brief);
            message=Label(page,"",36,441,542,10,true);
            if(Folder!="")SelectFolder(Folder);
        }
        void ToolsPage()
        {
            Label(page,NameField.Text.Trim()+"   /   "+Current["title"],36,82,542,10,false).ForeColor=Gray(185);
            var holder=new Panel{Name="welcomeTools",Left=36,Top=125,Width=542,Height=232,AutoScroll=true};
            page.Controls.Add(holder);
            var items=app.Destinations();
            if(SelectedTool!=null)SelectedTool=items.FirstOrDefault(d=>d.Name==SelectedTool.Name&&d.Program==SelectedTool.Program);
            items.Insert(0,null);
            Next.Text=SelectedTool==null?"创建工程":"创建并打开";
            for(int i=0;i<items.Count;i++){
                var tool=items[i];
                var label=tool==null?"工作室编辑器":tool.Name;
                var button=Button(holder,label,i%2*266,i/2*55,256,SelectedTool==tool,delegate{
                    if(!app.busy){SelectedTool=tool;Render();}
                });
                button.Height=45;
                if(tool==SelectedTool)holder.ScrollControlIntoView(button);
                button.AccessibleName=label+(SelectedTool==tool?"，已选中":"");
            }
            Label(page,Limited?"此模板目前仅供编辑":"试运行   →   检查   →   导出 ZIP",36,374,542,12,true);
            Label(page,"可随时切换「打开方式」。使用「复制 AI 任务」后再交给自己的 AI。",36,415,542,10,false).ForeColor=Gray(182);
        }
    }
}
}
