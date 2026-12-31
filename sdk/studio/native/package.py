from pathlib import Path
import hashlib
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from toolchain import ENV, ROOT, LAB, SHARED, digest, prepare

SRC=ROOT/'sdk/studio/native'
VERSION=os.environ.get("STUDIO_TRIAL_VERSION","0.10.0") if "--test" in sys.argv else "0.10.0"
if not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+",VERSION):raise ValueError("版本号错误")
TEMP=LAB/'tmp'
OUT=LAB/'output'
NUGET="https://api.nuget.org/v3-flatcontainer/"
PACKAGES=[
    ('runtime.tar.gz','https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.22/dotnet-runtime-8.0.22-osx-arm64.tar.gz','1cb1221a554e404646fc20943c60511f46be35161395ef8fb4dc21a294d73d36'),
    ('framework.zip',NUGET+'microsoft.netframework.referenceassemblies.net48/1.0.3/microsoft.netframework.referenceassemblies.net48.1.0.3.nupkg','8a7e348538e7eb91351696911689f49e3d4f63f8bab517432bbe159b8b1104a2'),
    ('roslyn.zip',NUGET+'microsoft.net.compilers.toolset/4.12.0/microsoft.net.compilers.toolset.4.12.0.nupkg','fe24ef31a6ffcb7c49383d2fd362763dee291ad9b9d98cc0c19ef80203b99ebc'),
    ('webview.zip',NUGET+'microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg','5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa')
]
ENV.update(DOTNET_ROOT=str(TEMP/'dotnet'),DOTNET_CLI_HOME=str(TEMP/'dotnet'),DOTNET_EnableDiagnostics='0',DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_SKIP_FIRST_TIME_EXPERIENCE='1',DOTNET_NOLOGO='1',DOTNET_MULTILEVEL_LOOKUP='0',NUGET_PACKAGES=str(TEMP/'packages'))

def run(*args,cwd=SRC,**env):
    subprocess.run(args,cwd=cwd,env=dict(ENV,**env),check=True)

def dependencies():
    for folder in ['dotnet','roslyn','framework','packages']:
        (TEMP/folder).mkdir(exist_ok=True,parents=True)
    for name,url,sha in PACKAGES:
        file=TEMP/name
        if not file.exists():
            run('curl','-fsSL','--proto','=https','--retry','2','--max-time','180',url,'-o',file)
        if digest(file.read_bytes())!=sha:
            raise ValueError('构建工具摘要不一致 '+name)
    if not (TEMP/'dotnet/dotnet').is_file():
        run('tar','-xzf',TEMP/'runtime.tar.gz','-C',TEMP/'dotnet')
    run('unzip','-oq',TEMP/'roslyn.zip','tasks/netcore/bincore/*','-d',TEMP/'roslyn')
    run('unzip','-oq',TEMP/'framework.zip','build/.NETFramework/v4.8/*.dll','-d',TEMP/'framework')

def platform_origin(testing):
    if testing:
        origin=os.environ.get('STUDIO_TEST_ORIGIN','')
        if origin and not re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{0,4}',origin):
            raise ValueError('测试平台仅允许本机回环地址')
        return origin
    origin=os.environ.get('PUBLIC_ORIGIN','').removesuffix('/')
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?',origin):
        raise ValueError('正式包需要配置 HTTPS PUBLIC_ORIGIN')
    return origin

def core(resources,mac,testing):
    system,arch,area,suffix=('darwin','arm64','mac','') if mac else ('windows','amd64','windows','.exe')
    shutil.copytree(SHARED,resources)
    for name in ['compile','link']:
        shutil.copy2(LAB/'tools'/area/(name+suffix),resources/(name+suffix))
    shutil.copyfile(SRC/'stage.js',resources/'stage.js')
    trust=digest((resources/'templates.json').read_bytes())
    origin=platform_origin(testing)
    cdn=origin if testing else os.environ.get("CDN_ORIGIN","").removesuffix("/")
    if not testing and not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?',cdn):raise ValueError('缺少资源服务配置')
    keys=json.loads((ROOT/'web/src/releases/desktop.json').read_bytes())
    if testing:
        keys=json.loads((TEMP/'trial-public.json').read_bytes()) if (TEMP/'trial-public.json').is_file() else keys
    if keys['packageKey']==keys['updateKey'] or not all(re.fullmatch(r'[a-zA-Z0-9+/]{59}=',keys[name]) for name in ['packageKey','updateKey']):raise ValueError('更新公钥配置错误')
    values=dict(trust=trust,studioVersion=VERSION,platformOrigin=origin,assetOrigin=cdn,updatePublic=keys['updateKey'],packagePublic=keys['packageKey'],updateTrial='yes' if testing else 'no')
    flags='-s -w '+ ' '.join('-X main.'+key+'='+value for key,value in values.items())
    run('go','build','-buildvcs=false','-trimpath','-mod=readonly','-ldflags',flags,'-o',resources/('studio-core'+suffix),'.',GOOS=system,GOARCH=arch)
    for file in resources.iterdir():
        if file.is_file():file.chmod(0o755 if file.name in ['link'+suffix,'compile'+suffix,'studio-core'+suffix] else 0o644)

def macos(dest,testing):
    contents=dest/'Contents'
    resources=contents/'Resources'
    core(resources,True,testing)
    binary=contents/'MacOS/Studio'
    binary.parent.mkdir(parents=True,exist_ok=True)
    flags=['-D','STUDIO_TEST'] if testing else []
    run('swiftc','-swift-version','5','-module-cache-path',ENV['SWIFT_MODULECACHE_PATH'],'-target','arm64-apple-macosx13.0','-parse-as-library','-module-name','JoyverseStudio','-O',*flags,*sorted(SRC.glob('*.swift')),'-o',binary)
    shutil.copyfile(TEMP/'icon/macos/Joyverse.icns',resources/'Joyverse.icns')
    identifier='app.joyverse.studio'+('.test' if testing else '')
    info=dict(CFBundleExecutable='Studio',CFBundleIdentifier=identifier,CFBundleName='Joyverse Studio',CFBundleDisplayName='乐境工作室',CFBundleVersion=VERSION,CFBundleShortVersionString=VERSION,CFBundlePackageType='APPL',CFBundleIconFile='Joyverse.icns',NSHighResolutionCapable=True,LSMinimumSystemVersion='13.0',NSPrincipalClass='NSApplication')
    (contents/'Info.plist').write_bytes(plistlib.dumps(info))
    for file in [resources/x for x in ['compile','link','studio-core']]+[dest]:
        run('codesign','--force','--sign','-','--timestamp=none',file)
    run('codesign','--verify','--strict','--deep',dest)

def windows(dest,testing):
    dependencies()
    core(dest/'Resources',False,testing)
    with zipfile.ZipFile(TEMP/'webview.zip') as z:
        for item in ['lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','NOTICE.txt','LICENSE.txt']:
            name=Path(item).name if '/' in item else 'WEBVIEW2-'+item
            (dest/name).write_bytes(z.read(item))
    folder=TEMP/'framework/build/.NETFramework/v4.8'
    refs=[folder/(key+'.dll') for key in ['mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','System.Web.Extensions','UIAutomationClient','UIAutomationTypes','WindowsBase']]
    refs.extend(sorted(dest.glob('Microsoft.Web.WebView2.*.dll')))
    args=['-reference:'+str(f) for f in refs]
    if testing:args.append('-define:STUDIO_TEST')
    version=dest.parent/'Version.cs'
    version.write_text('using System.Reflection;\n[assembly: AssemblyTitle("Joyverse Studio")]\n[assembly: AssemblyProduct("Joyverse Studio")]\n[assembly: AssemblyVersion("'+VERSION+'.0")]\n')
    run(TEMP/'dotnet/dotnet',TEMP/'roslyn/tasks/netcore/bincore/csc.dll','-noconfig','-nostdlib+','-nologo','-langversion:5','-target:winexe','-platform:x64','-optimize+','-deterministic+','-codepage:65001','-win32icon:'+str(TEMP/'icon/windows/Joyverse.ico'),'-out:'+str(dest/'Studio.exe'),*args,version,*sorted(SRC.glob('*.cs')))

def archive(area,mac,testing):
    platform='macos-aarch64' if mac else 'windows-x86_64'
    dest=area/('Joyverse Studio.app' if mac else 'Joyverse Studio')
    if mac:macos(dest,testing)
    else:windows(dest,testing)
    target=OUT/('test' if testing else 'stable')/platform
    target.mkdir(exist_ok=True,parents=True)
    name='Joyverse-Studio-'+VERSION+'-'+platform+'.zip'
    with zipfile.ZipFile(target/name,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for file in sorted(dest.rglob('*')):
            if file.is_symlink() or file.suffix in {'.html','.pem','.key','.pdb'}:
                raise ValueError('不允许的发行文件 '+file.name)
            if not file.is_file():continue
            item=zipfile.ZipInfo(file.relative_to(area).as_posix(),(2026,1,1,0,0,0))
            item.create_system=3
            item.external_attr=(0o100755 if file.stat().st_mode&0o111 else 0o100644)<<16
            z.writestr(item,file.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
    if testing:
        location=target/dest.name
        if location.exists():
            if location.is_symlink() or location.resolve()!=location:raise ValueError('测试目录异常')
            shutil.rmtree(location)
        shutil.copytree(dest,location)
    result=dict(platform=platform,version=VERSION,sha256=digest((target/name).read_bytes()),bytes=(target/name).stat().st_size,file=name)
    (target/'package.json').write_text(json.dumps(result,indent=2)+'\n')
    print(result,flush=True)

if __name__=='__main__':
    if '--prepared' not in sys.argv:prepare()
    for mac in [True,False]:
        with tempfile.TemporaryDirectory(dir=TEMP) as folder:
            archive(Path(folder),mac,'--test' in sys.argv)
