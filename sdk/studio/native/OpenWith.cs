using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;

namespace Joyverse
{
sealed partial class Studio
{
    sealed class Destination
    {
        public string Name;
        public string Program;
        public string Format;
        public Destination(string name,string program,string format)
        {
            Name=name;
            Program=program;
            Format=format;
        }
        public ProcessStartInfo StartInfo(string folder)
        {
            var target=folder.TrimEnd('\\');
            if(target.EndsWith(":"))target+="\\.";
            return new ProcessStartInfo(Program,Format.Replace("{folder}","\""+target+"\"")){
                UseShellExecute=false,WorkingDirectory=folder };
        }
    }
    bool Installed(string file)
    {
        if(!Path.IsPathRooted(file)||!File.Exists(file))return false;
        var path=Path.GetFullPath(file);
        if(!String.IsNullOrEmpty(dir)&&path.StartsWith(Path.GetFullPath(dir).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))return false;
        var parent=Directory.GetParent(path);
        while(parent!=null)
        {
            if((parent.Attributes & FileAttributes.ReparsePoint)!=0)return false;
            parent=parent.Parent;
        }
        return true;
    }
    List<Destination> Destinations()
    {
        var paths=new List<Destination>();
        string user=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string programs=Path.Combine(local,"Programs");
        string windows=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var bins=new List<string>{Path.Combine(user,".local","bin"),Path.Combine(local,"Microsoft","WindowsApps")};
        bins.AddRange((Environment.GetEnvironmentVariable("PATH")??"").Split(';').Where(s=>s.Length>2 && s[1]==':' && s[2]=='\\'));
        Action<string,string,string> add=delegate(string name,string file,string format){
            try
            {
                if(Installed(file)&&!paths.Any(row=>row.Name==name))
                    paths.Add(new Destination(name,file,format));
            }
            catch(IOException){}
            catch(UnauthorizedAccessException){}
            catch(ArgumentException){}
        };
        add("文件资源管理器",Path.Combine(windows,"explorer.exe"),"{folder}");
        foreach(string preset in new[]{programs,Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)})
        {
            add("Visual Studio Code",Path.Combine(preset,"Microsoft VS Code","Code.exe"),"{folder}");
            foreach(string title in new[]{"Windsurf","Trae","Qoder","Kiro"})add(title,Path.Combine(preset,title,title+".exe"),"\"{folder}\"");
            add("Cursor",Path.Combine(preset,"cursor","Cursor.exe"),"{folder}");
            add("Zed",Path.Combine(preset,"Zed","Zed.exe"),"{folder}");
            add("Codex",Path.Combine(preset,"Codex","Codex.exe"),"{folder}");
            add("DeepSeek Harness",Path.Combine(preset,"DeepSeek Harness","DeepSeek Harness.exe"),"{folder}");
        }
        foreach(var bin in bins)
        {
            add("Windows Terminal",Path.Combine(bin,"wt.exe"),"-d {folder}");
            add("PowerShell 7",Path.Combine(bin,"pwsh.exe"),"-NoLogo -NoProfile");
            add("Codex CLI",Path.Combine(bin,"codex.exe"),"");
            add("Claude Code",Path.Combine(bin,"claude.exe"),"");
            foreach(string name in new[]{"deepseek-harness","deepseek","deepseek-cli","deepseek-code","deepseek-tui"})
                add("DeepSeek Harness",Path.Combine(bin,name+".exe"),"");
            add("Gemini CLI",Path.Combine(bin,"gemini.exe"),"");
            add("OpenCode",Path.Combine(bin,"opencode.exe"),"");
            add("WezTerm",Path.Combine(bin,"wezterm-gui.exe"),"start --cwd {folder}");
        }
        string node=bins.Select(bin=>Path.Combine(bin,"node.exe")).FirstOrDefault(Installed);
        if(node!=null)
        {
            string npm=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"npm","node_modules");
            foreach(var pair in new[]{new[]{"Codex CLI","@openai/codex/bin/codex.js"},new[]{"Claude Code","@anthropic-ai/claude-code/cli.js"}})
            {
                string script=Path.Combine(npm,pair[1].Replace('/','\\'));
                if(Installed(script))add(pair[0],node,"\""+script+"\"");
            }
        }
        return paths;
    }
    void LaunchDestination(Destination choice)
    {
#if STUDIO_TEST
        if(Trial!=null){testExternalLaunch=true;return;}
#endif
        try
        {
            if(!Installed(choice.Program))throw new IOException("应用已移动，请重新选择。");
            Process.Start(choice.StartInfo(dir));
        }catch(Exception ex){Log(ex.Message);}
    }
    async Task OpenWith()
    {
        if(!await Save())return;
        var menu=new ContextMenuStrip{Font=FontOf(10,false)};
        foreach(var item in Destinations())
        {
            var choice=item;
            menu.Items.Add(choice.Name,null,delegate{LaunchDestination(choice);});
        }
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("其他应用…",null,delegate{External();});
        menu.Closed+=delegate {BeginInvoke((Action)menu.Dispose);};
        menu.Show(desk,new Point(314,50));
    }
#if STUDIO_TEST
    bool TestDestinations()
    {
        string sample=Path.Combine(Trial,"中文 & 测试 ' 1");
        Directory.CreateDirectory(sample);
        var explorer=Destinations().First(x=>x.Name=="文件资源管理器").StartInfo(sample);
        var probe=Path.Combine(dir,"codex.exe");
        File.WriteAllText(probe,"");
        try{
            return explorer.WorkingDirectory==sample && !explorer.UseShellExecute && explorer.Arguments=="\""+sample+"\"" && !Installed(probe)
                && Destinations().All(tool=>tool.StartInfo(sample).WorkingDirectory==sample);
        }finally{File.Delete(probe);}
    }
#endif
}
}
