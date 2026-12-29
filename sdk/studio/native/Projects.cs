using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;

namespace Joyverse
{
sealed partial class Studio
{
    [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface FileOperation
    {
        void Advise();
        void Unadvise();
        void SetOperationFlags(uint flags);
        void SetProgressMessage();
        void SetProgressDialog();
        void SetProperties();
        void SetOwnerWindow(IntPtr owner);
        void ApplyPropertiesToItem();
        void ApplyPropertiesToItems();
        void RenameItem();
        void RenameItems();
        void MoveItem();
        void MoveItems();
        void CopyItem();
        void CopyItems();
        void DeleteItem(IntPtr item,IntPtr sink);
        void DeleteItems();
        void NewItem();
        void PerformOperations();
        void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
    }

    [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
    static extern void SHCreateItemFromParsingName(string path,IntPtr bind,ref Guid id,out IntPtr item);

    void ProjectActions(Panel side,string folder,int top)
    {
        var actions=new ContextMenuStrip();
        actions.Items.Add("从列表移除",null,delegate{Forget(folder);});
        actions.Items.Add("移到回收站…",null,delegate{
            if(!CanRecycle(folder)){
                MessageBox.Show(this,"工程不存在、路径不安全或正在检查、提交。可以仅从列表移除。");
                return;
            }
            if(MessageBox.Show(this,folder+"\n\n整个本地文件夹及其快照将被移到回收站，线上作品不受影响。",
                "移到回收站？",MessageBoxButtons.OKCancel,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
            try{Recycle(folder);}catch(Exception error){MessageBox.Show(this,"无法移到回收站。"+error.Message);}
        });
        var button=Button(side,"…",169,top,34,false,delegate(object sender,EventArgs args){
            var control=(Control)sender;
            actions.Show(control,new Point(0,control.Height));
        });
        button.AccessibleName="管理 "+RecentTitle(folder);
        button.Disposed+=delegate{actions.Dispose();};
    }

    void Forget(string folder)
    {
        if(Trial==null){
            try{
                Directory.CreateDirectory(Path.GetDirectoryName(settings));
                File.WriteAllLines(settings,recent.Where(p=>!String.Equals(p,folder,StringComparison.OrdinalIgnoreCase)).Take(7));
            }catch(Exception error){MessageBox.Show(this,"移除记录失败。"+error.Message);return;}
        }
        recent.RemoveAll(p=>String.Equals(p,folder,StringComparison.OrdinalIgnoreCase));
        Home();
    }

    bool CanRecycle(string folder)
    {
        try{
            var project=new DirectoryInfo(folder);
            if(!project.Exists||project.Parent==null||project.Parent.Parent==null||!String.Equals(project.FullName,folder,StringComparison.OrdinalIgnoreCase))return false;
            if(new DriveInfo(project.Root.FullName).DriveType!=DriveType.Fixed)return false;
            var home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if((home+"\\").StartsWith(folder+"\\",StringComparison.OrdinalIgnoreCase))return false;
            for(var parent=project;parent!=null;parent=parent.Parent){
                if((parent.Attributes&FileAttributes.ReparsePoint)!=0)return false;
            }
            var spec=new FileInfo(Path.Combine(folder,"studio.json"));
            if(!spec.Exists||(spec.Attributes&FileAttributes.ReparsePoint)!=0)return false;
            if(checkDir!=""&&((checkDir+"\\").StartsWith(folder+"\\",StringComparison.OrdinalIgnoreCase)||(folder+"\\").StartsWith(checkDir+"\\",StringComparison.OrdinalIgnoreCase)))return false;
            if(submission!=null&&submission.Working){
                var from=submission.Folder+"\\";
                var to=folder+"\\";
                if(from.StartsWith(to,StringComparison.OrdinalIgnoreCase)||to.StartsWith(from,StringComparison.OrdinalIgnoreCase))return false;
            }
            return true;
        }catch(Exception){return false;}
    }

    void Recycle(string folder)
    {
        if(!recent.Contains(folder)||!CanRecycle(folder))throw new IOException("工程位置已变化或正在提交");
        var operation=(FileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
        IntPtr item=IntPtr.Zero;
        try{
            var shellItem=new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
            SHCreateItemFromParsingName(folder,IntPtr.Zero,ref shellItem,out item);
            const uint recycleOnDelete=0x80000,allowUndo=0x40,confirmPermanent=0x4000,noPrompt=0x10,silent=4;
            operation.SetOwnerWindow(Handle);
            operation.SetOperationFlags(recycleOnDelete|allowUndo|confirmPermanent|noPrompt|silent);
            operation.DeleteItem(item,IntPtr.Zero);
            operation.PerformOperations();
            bool aborted;
            operation.GetAnyOperationsAborted(out aborted);
            if(aborted||Directory.Exists(folder))throw new IOException("操作已取消");
        }finally{
            if(item!=IntPtr.Zero)Marshal.Release(item);
            Marshal.FinalReleaseComObject(operation);
        }
        if(submission!=null&&String.Equals(submission.Folder,folder,StringComparison.OrdinalIgnoreCase))submission.Close();
        Forget(folder);
    }
}
}
