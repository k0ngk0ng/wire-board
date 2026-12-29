using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Data = System.Collections.Generic.Dictionary<string, object>;

namespace Joyverse
{
sealed class Engine : IDisposable
{
    public static readonly string Root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Resources");
    public static readonly JavaScriptSerializer Json =
        new JavaScriptSerializer { MaxJsonLength = 100663296, RecursionLimit = 100 };
    private readonly Process core;
    public Engine()
    {
        ProcessStartInfo config = new ProcessStartInfo(Path.Combine(Root, "studio-core.exe"));
        config.UseShellExecute = false;
        config.CreateNoWindow = true;
        config.RedirectStandardInput = true;
        config.RedirectStandardOutput = true;
        config.StandardOutputEncoding = new UTF8Encoding(false);
        config.WorkingDirectory = Root;
        core = Process.Start(config);
    }
    public Task<Data> Send(Data request,IProgress<Data> progress=null)
    {
        string text = Json.Serialize(request);
        return Task.Run(() =>
                        {
                            lock(core){
                            byte[] bytes = Encoding.UTF8.GetBytes(text + "\n");
                            core.StandardInput.BaseStream.Write(bytes, 0, bytes.Length);
                            core.StandardInput.BaseStream.Flush();
                            var decoder=new JavaScriptSerializer{MaxJsonLength=100663296,RecursionLimit=100};
                            while(true){
                            string result = core.StandardOutput.ReadLine();
                            if (result == null)
                                throw new IOException("请重新启动工作室");
                            var message=decoder.Deserialize<Data>(result);
                            if(!message.ContainsKey("progress"))return message;
                            if(progress!=null)progress.Report((Data)message["progress"]);
                            }
                            }
                        });
    }
    public void Dispose()
    {
        if (!core.HasExited)
        {
            core.StandardInput.Close();
            if (!core.WaitForExit(1000))
                core.Kill();
        }
        core.Dispose();
    }
}
}
