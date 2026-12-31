using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Collections.Generic;
using Data = System.Collections.Generic.Dictionary<string,object>;

namespace Joyverse
{
sealed partial class Studio
{
    Panel center;
    bool centerDirty;
    Func<Task> saveSettings;
#if STUDIO_TEST
    TextBox centerTitle;
#endif
    string RecentTitle(string folder)
    {
        try{
            var file=new FileInfo(Path.Combine(folder,"studio.json"));
            if(file.Exists && file.Length<=32768 && (file.Attributes & FileAttributes.ReparsePoint)==0){
                var meta=Engine.Json.Deserialize<Data>(File.ReadAllText(file.FullName));
                return meta["title"]+" · "+meta["version"];
            }
        }catch(Exception){ }
        return Path.GetFileName(folder);
    }
    async void CreateStarter(string sourceId)
    {
        if(busy || center!=null) return;
        string path=Pick("选择工程位置");
        if(path!=null) await OpenProject("create",new Data{{"source",sourceId},{"dir",path}});
    }
    void CloseCenter()
    {
        if(center==null)return;
        centerDirty=false;
        saveSettings=null;
        center.Dispose();
        center=null;
        if (MainMenuStrip!=null) MainMenuStrip.Enabled=true;
    }
    TextBox Field(Panel parent,string caption,string value,int x,int y,int width,int height)
    {
        Label(parent,caption,x,y,width,9,false).ForeColor=Gray(180);
        var field=new TextBox{Left=x,Top=y+23,Width=width,Height=height,Text=value,BorderStyle=BorderStyle.FixedSingle,
            ForeColor=Color.White,BackColor=Gray(38),Multiline=height>30,ScrollBars=height>30?ScrollBars.Vertical:ScrollBars.None};
        parent.Controls.Add(field);
        return field;
    }
    ComboBox Selector(Control parent,int x,int y,int width,string[] items)
    {
        var box=new ComboBox{Left=x,Top=y,Width=width,DropDownStyle=ComboBoxStyle.DropDownList,FlatStyle=FlatStyle.Flat,
            BackColor=Gray(42),ForeColor=Color.White};
        box.Items.AddRange(items);
        if(items.Length>0)box.SelectedIndex=0;
        parent.Controls.Add(box);
        return box;
    }
    async Task ShowCenter()
    {
        if(!await Save())return;
        var result=await Run("overview",null);
        if(result!=null) RenderCenter(result);
    }
    void RenderCenter(Data info)
    {
        CloseCenter();
        if(MainMenuStrip!=null)MainMenuStrip.Enabled=false;
        center=PanelIn(root,DockStyle.Fill,1,1,18);
        center.BringToFront();
        var canvas=new Panel{Size=new Size(932,578),BackColor=Gray(18)};
        center.Controls.Add(canvas);
        Action layout=delegate { canvas.Location=new Point(Math.Max(0,(center.ClientSize.Width-932)/2),Math.Max(0,(center.ClientSize.Height-578)/2)); };
        layout();
        center.Resize+=delegate { if(center!=null)layout(); };
        var spec=(Data)info["spec"];
        Label(canvas,"项目中心",0,4,150,16,true);
        Label(canvas,ProjectTitle,150,12,560,10,false).ForeColor=Gray(180);
        Button(canvas,"返回开发",801,0,130,false,delegate {if(Discard())CloseCenter();});
        var left=new Panel{Left=0,Top=48,Width=550,Height=530,BackColor=Gray(26)};
        var right=new Panel{Left=566,Top=48,Width=366,Height=530,BackColor=Gray(26)};
        canvas.Controls.Add(left);
        canvas.Controls.Add(right);
        Label(left,"基本配置",18,12,250,12,true);
        var titleBox=Field(left,"作品名称",(string)spec["title"],18,48,248,28);
        var idBox=Field(left,"作品 ID",(string)spec["id"],282,48,250,28);
        var releaseBox=Field(left,"版本",(string)spec["version"],18,104,248,28);
        var playerBox=Field(left,"支持人数（用逗号分隔）",String.Join(", ",((System.Collections.IEnumerable)spec["players"]).Cast<object>().Select(n=>n.ToString())),282,104,250,28);
        Label(left,"游戏封面 · 已登记图片",18,161,500,9,false).ForeColor=Gray(180);
        var covers=new List<string>{""};
        if(spec.ContainsKey("artwork"))covers.AddRange(((Data)spec["artwork"]).Keys.Where(k=>new[]{".png",".jpg",".jpeg",".webp"}.Contains(Path.GetExtension(k).ToLowerInvariant())).OrderBy(k=>k));
        var choices=Selector(left,18,182,514,covers.Select(k=>k==""?((string)info["coverMode"]=="template"?"沿用模板封面":"默认封面"):Path.GetFileName(k)).ToArray());
        choices.SelectedIndex=spec.ContainsKey("cover")?Math.Max(0,covers.IndexOf((string)spec["cover"])):0;
        var description=Field(left,"作品介绍",(string)spec["description"],18,220,514,43);
        var guide=Field(left,"玩法速查",(string)spec["guide"],18,293,514,48);
        var brief=Field(left,"给 AI 的任务书 · 随工程保留",spec.ContainsKey("brief")?(string)spec["brief"]:"",18,372,514,60);
        foreach(var field in left.Controls.OfType<TextBox>())field.TextChanged+=delegate{centerDirty=true;};
        choices.SelectedIndexChanged+=delegate{centerDirty=true;};
#if STUDIO_TEST
        centerTitle=titleBox;
#endif
        saveSettings=async delegate {
            spec["title"]=titleBox.Text.Trim();
            spec["id"]=idBox.Text.Trim();
            spec["version"]=releaseBox.Text.Trim();
            spec["players"]=playerBox.Text.Split(new[]{',','，','、',' '},StringSplitOptions.RemoveEmptyEntries)
                .Select(n=>{int value;return Int32.TryParse(n,out value)?value:0;}).ToArray();
            spec["cover"]=covers[choices.SelectedIndex];
            spec["description"]=description.Text;
            spec["guide"]=guide.Text;
            spec["brief"]=brief.Text;
            var result=await Run("configure",new Data{{"base",info["key"]},{"body",Engine.Json.Serialize(spec)}});
            if(result==null)return;
            CloseCenter();
            await RefreshFiles();
            Log("已保存配置。请重新检查工程。");
        };
        Button(left,"保存配置",382,477,150,true,async delegate{await saveSettings();});
        Label(right,"测试与发布",18,12,230,12,true);
        bool ok=(bool)info["checked"];
        bool supported=!sourceOnly;
        string issue=(string)info["issue"];
        string[] labels={"工程与许可","编译与电脑对局","导出工程包"};
        string[] values={issue==""?(sourceOnly?"源码工程":"完整"):"需修正",supported?(ok?"本机通过":"待检查"):"仅供编辑",(ok||sourceOnly)?"可导出":"待检查"};
        for(int i=0;i<labels.Length;i++)
        {
            Label(right,labels[i],18,50+34*i,190,10,false);
            var status=Label(right,values[i],208,50+34*i,136,10,false);
            status.TextAlign=ContentAlignment.TopRight;
            status.ForeColor=Gray(180);
        }
        if(issue=="")issue=(string)info["diagnostic"];
        var message=Label(right,issue!=""?issue:(supported?"提交时自动检查。ZIP 可用于备份或迁移。":(string)info["limitation"]),18,152,326,9,false);
        message.ForeColor=Gray(180);
        Button(right,"试运行",18,182,96,false,delegate{if(Discard()){CloseCenter();Play();}}).Enabled=supported;
        Button(right,"检查",123,182,96,!ok,delegate{if(Discard()){CloseCenter();Verify();}}).Enabled=supported;
        Button(right,"导出 ZIP",228,182,119,ok,delegate{if(Discard()){CloseCenter();Export();}}).Enabled=ok||sourceOnly;
        Button(right,"提交审核与查看进度",18,230,329,true,async delegate{await OpenReview();}).Enabled=supported&&((string)info["issue"]=="");
        Label(right,"本机版本",18,300,245,12,true);
        var history=((System.Collections.IEnumerable)info["history"]).Cast<Data>().ToArray();
        var versions=Selector(right,18,342,329,history.Select(item=>item["version"]+"   ·   "+((string)item["digest"]).Substring(0,12)).ToArray());
        if(history.Length==0){versions.Items.Add("暂无快照");versions.SelectedIndex=0;versions.Enabled=false;}
        Label(right,"恢复为新工程，当前目录保留。",18,389,318,9,false).ForeColor=Gray(180);
        Button(right,"保存快照",18,425,156,ok,async delegate{
            if(centerDirty){MessageBox.Show(this,"请先保存配置并重新检查");return;}
            if(await Run("snapshot",null)==null)return;
            var result=await Run("overview",null);
            if(result!=null)RenderCenter(result);
        }).Enabled=ok;
        Button(right,"恢复为副本",188,425,159,false,async delegate{
            string dest=Pick("为副本选择位置");
            if(dest!=null)await OpenProject("restore",new Data{{"path",history[versions.SelectedIndex]["digest"]},{"archive",dest}});
        }).Enabled=history.Length>0;
        Label(right,"快照按作品 ID 和版本号保留，检查通过后可保存。",18,482,334,9,false).ForeColor=Gray(180);
    }
}
}
