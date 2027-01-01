using System;
using System.IO;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Data = System.Collections.Generic.Dictionary<string,object>;

namespace Joyverse
{
sealed partial class Studio
{
    [System.Runtime.InteropServices.DllImport("uxtheme.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,ExactSpelling=true)]
    static extern int SetWindowTheme(IntPtr handle,string app,string id);
    static void MatchTheme(Control control){
        if(!SystemInformation.HighContrast)SetWindowTheme(control.Handle,"DarkMode_Explorer",null);
    }
    Panel assistantPane, outputPane,numberPane;
    Button showAI,filterAll,filterChanges,checkFiles,previewGame,submitGame,cancelCheck,saveFile;
    Label versionLabel,assistantFile,details,language,outputTitle;
    ProgressBar checkProgress;
    Data[] groups;
    readonly HashSet<string> collapsed=new HashSet<string>();
    HashSet<string> changed=new HashSet<string>();
    string checkId="",checkDir="",checkName="";
    bool filterEdits,sourceOnly,stopCheck;
    readonly ToolTip help=new ToolTip();

    sealed class Entry
    {
        public string Name,Label;
        public bool IsGroup;
        public override string ToString(){return Label;}
    }

    static Image TemplateArt(string id,string title)
    {
        string path=Path.Combine(Engine.Root,"templates",id+".png");
        if(File.Exists(path))return Image.FromFile(path);
        var tile=new Bitmap(480,285);
        using(var g=Graphics.FromImage(tile))
        using(var font=FontOf(20,true))
        using(var brush=new SolidBrush(Blue))
        using(var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center})
        {
            g.Clear(Gray(32));
            g.DrawString(title,font,brush,new RectangleF(14,12,452,261),format);
        }
        return tile;
    }
    void Workbench()
    {
        if(home!=null){home.Dispose();home=null;}
        if(desk!=null)desk.Dispose();
        groups=new Data[0];
        collapsed.Clear();
        foreach(var key in new[]{"engine","tests","assets","api","project"})collapsed.Add(key);
        filterEdits=false;
        desk=PanelIn(root,DockStyle.Fill,1,1,22);
        var stage=PanelIn(desk,DockStyle.Fill,1,1,24);
        assistantPane=PanelIn(desk,DockStyle.Right,288,1,19);
        assistantPane.Visible=false;
        var left=PanelIn(desk,DockStyle.Left,244,1,19);
        var bar=PanelIn(desk,DockStyle.Top,1,60,12);
        var back=Button(bar,"‹",12,12,36,false,delegate{Home();});
        help.SetToolTip(back,"返回我的游戏");
        heading=Label(bar,"",62,7,170,12,true);
        versionLabel=Label(bar,"",62,33,172,9,false);
        versionLabel.ForeColor=Gray(175);
        Button(bar,"打开方式  ▾",244,12,118,false,async delegate{await OpenWith();});
        var tools=PanelIn(bar,DockStyle.Right,570,1,12);
        Button(tools,"项目设置",4,12,100,false,async delegate{await ShowCenter();});
        showAI=Button(tools,"AI 协作",113,12,96,false,delegate{ShowAI(!assistantPane.Visible);});
        tools.Controls.Add(new Panel{Left=223,Top=20,Width=1,Height=20,BackColor=Gray(60)});
        checkFiles=Button(tools,"检查",239,12,82,false,delegate{Verify();});
        previewGame=Button(tools,"▶  试运行",330,12,108,true,delegate{Play();});
        submitGame=Button(tools,"提交审核",447,12,107,false,async delegate{await OpenReview();});
        Label(left,"工程文件",16,14,98,11,true);
        help.SetToolTip(Button(left,"新建",120,8,52,false,delegate{NewSource();}),"新建源码文件");
        help.SetToolTip(Button(left,"图片",180,8,52,false,delegate{ImageFile();}),"添加图片");
        Label(left,"查找",14,56,44,10,false).ForeColor=Gray(176);
        search=new TextBox{Left=57,Top=54,Width=174,BackColor=Gray(33),BorderStyle=BorderStyle.FixedSingle,ForeColor=Color.White,AccessibleName="查找文件"};
        search.TextChanged+=delegate{Filter();};
        left.Controls.Add(search);
        filterAll=Button(left,"全部文件",13,90,110,false,delegate{SetChanged(false);});
        filterChanges=Button(left,"改动",124,90,107,false,delegate{SetChanged(true);});
        files=new ListBox{BackColor=Gray(19),ForeColor=Gray(220),IntegralHeight=false,BorderStyle=BorderStyle.None,Font=FontOf(9.5f,false),DrawMode=DrawMode.OwnerDrawFixed,ItemHeight=28};
        left.Controls.Add(files);
        files.SetBounds(6,137,left.Width-12,Math.Max(1,left.Height-145));
        files.Anchor=AnchorStyles.Top|AnchorStyles.Bottom|AnchorStyles.Left|AnchorStyles.Right;
        files.DrawItem+=DrawFile;
        files.SelectedIndexChanged+=async delegate{
            if(updating || files.SelectedIndex<0)return;
            var selected=(Entry)files.SelectedItem;
            string next=selected.Name;
            if(selected.IsGroup){
                if(!collapsed.Remove(next))collapsed.Add(next);
                Filter();
                return;
            }
            if(next==file)return;
            if(busy||!Discard()){SelectFile();return;}
            await Read(next);
        };
        var page=PanelIn(stage,DockStyle.Fill,1,1,24);
        outputPane=PanelIn(stage,DockStyle.Bottom,1,176,17);
        outputPane.Visible=false;
        var foot=PanelIn(stage,DockStyle.Bottom,1,36,31);
        var pathBar=PanelIn(stage,DockStyle.Top,1,46,28);
        pathLabel=Label(pathBar,"",17,11,Math.Max(1,pathBar.Width-170),10,true);
        saveFile=Button(pathBar,"保存",1,5,67,false,async delegate{await Save();});
        var loadFile=Button(pathBar,"重载",1,5,62,false,async delegate{await RefreshFiles();});
        help.SetToolTip(loadFile,"重新载入工程");
        Action layoutBar=delegate{
            pathLabel.Width=Math.Max(1,pathBar.Width-168);
            saveFile.Left=pathBar.Width-147;
            loadFile.Left=pathBar.Width-72;
        };
        pathBar.Resize+=delegate{layoutBar();};
        layoutBar();
        editor=new RichTextBox{Font=new Font("Consolas",11),ForeColor=Gray(232),BackColor=Gray(24),BorderStyle=BorderStyle.None,AcceptsTab=true,WordWrap=false,DetectUrls=false,MaxLength=1048576};
        numberPane=PanelIn(page,DockStyle.Left,54,1,24);
        numberPane.Paint+=DrawNumbers;
        page.Controls.Add(editor);
        editor.SetBounds(58,13,Math.Max(1,page.Width-62),Math.Max(1,page.Height-15));
        editor.Anchor=AnchorStyles.Top|AnchorStyles.Bottom|AnchorStyles.Left|AnchorStyles.Right;
        editor.TextChanged+=delegate{
            if(!updating){dirty=editor.Text!=saved;ShowFile();}
        };
        editor.VScroll+=delegate{numberPane.Invalidate();};
        editor.Resize+=delegate{numberPane.Invalidate();};
        editor.SelectionChanged+=delegate{if(!updating)UpdateCursor();};
        outputTitle=Label(outputPane,"输出",18,10,260,10,true);
        var fold=Button(outputPane,"⌄",0,2,42,false,delegate{ShowConsole(false);});
        output=Field(outputPane,46,outputPane.Height-60,true);
        output.BackColor=Gray(17);
        output.BorderStyle=BorderStyle.None;
        outputPane.Resize+=delegate{fold.Left=outputPane.Width-52;output.Width=Math.Max(1,outputPane.Width-32);};
        fold.Left=outputPane.Width-52;
        output.Width=Math.Max(1,outputPane.Width-32);
        Button(foot,"输出",0,0,72,false,delegate{ShowConsole(!outputPane.Visible);});
        var upgrade=Button(foot,"SDK升级",80,0,108,false,async delegate{await UpgradeFixedSDK();});
        upgrade.AccessibleName="升级固定SDK文件";
        help.SetToolTip(upgrade,"升级固定 SDK 文件，审阅差异或撤销上次升级");
        indicator=Label(foot,"",198,8,162,9,false);
        indicator.ForeColor=Gray(205);
        details=Label(foot,"",0,8,145,9,false);
        details.TextAlign=ContentAlignment.TopRight;
        language=Label(foot,"",0,8,80,9,true);
        language.ForeColor=Blue;
        language.TextAlign=ContentAlignment.TopRight;
        checkProgress=new ProgressBar{Height=10,Width=100,Maximum=6,Top=13};
        foot.Controls.Add(checkProgress);
        cancelCheck=Button(foot,"取消",0,0,64,false,delegate{stopCheck=true;cancelCheck.Enabled=false;});
        foot.Resize+=delegate{ArrangeFooter();};
        ArrangeFooter();
        var side=assistantPane;
        Label(side,"AI 协作",18,14,180,12,true);
        Button(side,"×",236,7,37,false,delegate{ShowAI(false);});
        assistantFile=Label(side,"",18,60,248,9,false);
        assistantFile.ForeColor=Gray(176);
        intent=new ComboBox{Left=17,Top=93,Width=250,DropDownStyle=ComboBoxStyle.DropDownList,FlatStyle=FlatStyle.Flat,BackColor=Gray(42),ForeColor=Gray(235)};
        intent.Items.AddRange(new string[]{"实现需求","解决问题","补充测试"});
        intent.SelectedIndex=0;
        side.Controls.Add(intent);
        Label(side,"任务描述",18,141,226,10,false).ForeColor=Gray(180);
        goal=Field(side,166,167,false);
        goal.Width=251;
        Button(side,"复制 AI 任务",16,353,251,true,delegate{TaskPrompt();});
        Label(side,"粘贴到你自己的 AI 中即可开始协作",15,404,257,9,false).ForeColor=Gray(180);
        foreach(var item in new Control[]{goal,files,editor,output})MatchTheme(item);
    }
    void DrawNumbers(object sender,PaintEventArgs e)
    {
        if(editor==null||editor.IsDisposed)return;
        int current=editor.GetLineFromCharIndex(editor.SelectionStart);
        int first=editor.GetLineFromCharIndex(editor.GetCharIndexFromPosition(Point.Empty));
        using(var font=new Font("Consolas",9))
        for(int line=first;line<first+numberPane.Height/Math.Max(1,editor.Font.Height)+4;line++){
            int pos=editor.GetFirstCharIndexFromLine(line);
            if(pos<0)break;
            int y=editor.Top+editor.GetPositionFromCharIndex(pos).Y+1;
            TextRenderer.DrawText(e.Graphics,(line+1).ToString(),font,new Rectangle(0,y,45,editor.Font.Height),line==current?Blue:Gray(145),TextFormatFlags.Right|TextFormatFlags.NoPadding);
        }
    }
    void UpdateCursor()
    {
        if(editor==null||details==null||editor.IsDisposed)return;
        int at=editor.SelectionStart;
        int index=editor.GetLineFromCharIndex(at);
        details.Text="行 "+(index+1)+"    列 "+(at-editor.GetFirstCharIndexFromLine(index)+1);
        numberPane.Invalidate();
    }
    void DrawFile(object sender,DrawItemEventArgs e)
    {
        if(e.Index<0||e.Index>=files.Items.Count)return;
        var item=(Entry)files.Items[e.Index];
        bool selected=(e.State&DrawItemState.Selected)!=0;
        using(var color=new SolidBrush(selected?Gray(57):Gray(19)))e.Graphics.FillRectangle(color,e.Bounds);
        var format=TextFormatFlags.SingleLine|TextFormatFlags.VerticalCenter|TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix;
        int x=item.IsGroup?8:44;
        if(!item.IsGroup){
            string ext=Path.GetExtension(item.Name).ToLowerInvariant();
            string tag=ext==".go"?"Go":ext==".tsx"||ext==".ts"?"TS":ext==".css"?"#":ext==".json"?"{}":"·";
            TextRenderer.DrawText(e.Graphics,tag,e.Font,new Rectangle(14,e.Bounds.Y,30,e.Bounds.Height),ext==".go"?Blue:Gray(174),format|TextFormatFlags.HorizontalCenter);
            if(changed.Contains(item.Name))TextRenderer.DrawText(e.Graphics,"●",e.Font,new Rectangle(e.Bounds.Right-22,e.Bounds.Y,22,e.Bounds.Height),Blue,format);
        }
        TextRenderer.DrawText(e.Graphics,item.Label,e.Font,new Rectangle(x,e.Bounds.Y,e.Bounds.Width-x-20,e.Bounds.Height),item.IsGroup?Color.White:Gray(224),format);
    }
    void ArrangeFooter(){
        if(indicator==null||indicator.IsDisposed||indicator.Parent==null)return;
        int width=indicator.Parent.Width;
        indicator.Visible=width>=640;
        indicator.Width=Math.Max(0,width-(checkId==""?451:384));
        checkProgress.Left=width-181;
        cancelCheck.Left=width-68;
        language.Left=width-98;
        details.Left=width-250;
        cancelCheck.Visible=checkProgress.Visible=checkId!="";
        details.Visible=language.Visible=checkId=="";
    }
    void ShowAI(bool visible){
        assistantPane.Visible=visible;
        showAI.ForeColor=visible?Blue:Color.White;
    }
    void ShowConsole(bool visible){
        if(outputPane!=null&&!outputPane.IsDisposed)outputPane.Visible=visible;
    }
    void SetChanged(bool enabled){
        filterEdits=enabled;
        filterAll.BackColor=Gray(enabled?34:66);
        filterChanges.BackColor=Gray(enabled?66:34);
        Filter();
    }
    void Filter()
    {
        if(files==null||files.IsDisposed||groups==null)return;
        updating=true;
        files.BeginUpdate();
        files.Items.Clear();
        foreach(var section in groups){
            var key=(string)section["key"];
            var list=((System.Collections.IEnumerable)section["files"]).Cast<string>()
                .Where(n=>(!filterEdits||changed.Contains(n))&&n.IndexOf(search.Text,StringComparison.OrdinalIgnoreCase)>=0).ToArray();
            if(list.Length==0)continue;
            bool folded=collapsed.Contains(key)&&search.Text==""&&!filterEdits;
            files.Items.Add(new Entry{Name=key,IsGroup=true,Label=(folded?"›    ":"⌄    ")+section["title"]+"     "+list.Length});
            if(!folded)foreach(var name in list)
                files.Items.Add(new Entry{Name=name,Label=Regex.Replace(name,"^(games/[^/]+/)?(server/|web/|tests/|assets/)?","")});
        }
        files.EndUpdate();
        updating=false;
        SelectFile();
    }
    void ShowFile()
    {
        string name=Regex.Replace(file,"^games/[^/]+/","");
        pathLabel.Text=(dirty?"●  ":"")+name.Replace("/","   /   ");
        assistantFile.Text=name;
        help.SetToolTip(pathLabel,file);
        language.Text=Path.GetExtension(name).TrimStart('.').ToUpperInvariant();
        saveFile.Enabled=!editor.ReadOnly;
        if(checkId==""&&!sourceOnly)indicator.Text=dirty?"尚未保存":editor.ReadOnly?"只读":"已保存";
        UpdateCursor();
    }
    async Task<bool> Inspect()
    {
        if(checkId!=""||sourceOnly||!await Save())return false;
        string directory=dir;
        if(preview!=null)preview.Close();
        var start=await Run("startCheck",null);
        if(start==null)return false;
        checkId=(string)start["id"];
        checkDir=directory;
        checkName=ProjectTitle;
        stopCheck=false;
        cancelCheck.Enabled=true;
        checkFiles.Enabled=false;
        Log("准备检查 "+checkName);
        outputTitle.Text="本机检查";
        ArrangeFooter();
        try{
            for(;;){
                await Task.Delay(190);
                if(IsDisposed||Disposing)return false;
                var row=await engine.Send(new Data{{"op",stopCheck?"cancelCheck":"checkStatus"},{"id",checkId},{"dir",directory}});
                if(!(bool)row["ok"])throw new IOException((string)row["error"]);
                bool same=directory==dir;
                string message=(string)row["label"];
                bool done=(bool)row["done"];
                int completed=(int)row["completed"];
                if(!indicator.IsDisposed){
                    checkProgress.Value=completed;
                    indicator.Text=(same?"":checkName+" · ")+message+" · "+row["seconds"]+" 秒";
                    help.SetToolTip(indicator,indicator.Text);
                    if(same){
                        string[] phases={"核对工程与素材","编译界面","编译 Go 规则","加载运行环境","测试电脑对局","检查运行包"};
                        output.Text=String.Join("    ", phases.Take(completed).Select(v=>"✓ "+v))+"\r\n\r\n"+message;
                    }
#if STUDIO_TEST
                    if(same && !done && completed>=2 && Trial!=null)Shot("checking");
#endif
                }
                if(!done)continue;
                bool passed=(bool)row["passed"];
                if(same){
                    output.Text=passed?"检查通过    ·    电脑对局 "+row["moves"]+" 步    ·    "+row["seconds"]+" 秒\r\n\r\nSHA-256   "+row["digest"]:message;
                    if(!passed)ShowConsole(true);
                }
                return passed;
            }
        }catch(Exception ex){
            if(dir==directory)Log(ex.Message);
            if(Trial!=null)throw;
            return false;
        }finally{
            checkId=checkDir="";
            if(!checkFiles.IsDisposed){checkFiles.Enabled=!sourceOnly;ArrangeFooter();}
        }
    }
}
}
