import os
import plistlib
import shutil
import subprocess
import sys
from pathlib import Path
from image import ROOT, stage

def bundle(target):
    folder = ROOT / ".local/_common/studio"
    windows = target == "windows"
    host = folder / "host" / ("Studio-Lab-Windows" if windows else "Joyverse Studio Lab.app")
    base = host if windows else host / "Contents"
    executable = host / "Studio-Lab.exe" if windows else base / "MacOS/StudioLab"
    resources = base / "Resources"
    if not (folder / "tmp/site/index.html").is_file() or not (folder / "catalog/kit/kit.zip").is_file():
        raise ValueError("需要先准备本机网页和工程目录")
    if host.is_symlink() or not host.resolve().is_relative_to(folder.resolve()):
        raise ValueError("本机验收目录无效")
    executable.parent.mkdir(parents=True, exist_ok=True)
    resources.mkdir(parents=True, exist_ok=True)
    for child in ("site", "catalog", "compiler"):
        dest = resources / child
        if dest.is_dir():
            shutil.rmtree(dest)
    stage(resources / "compiler")
    shutil.copytree(folder / "tmp/site", resources / "site")
    shutil.copytree(folder / "catalog", resources / "catalog")
    for name in ["LICENSE", "docs/THIRD_PARTY.md", "sdk/studio/demo/portal.html"]:
        shutil.copyfile(ROOT / name, resources / Path(name).name)
    env = {**os.environ, "GOOS": target, "GOARCH": "amd64" if windows else "arm64", "CGO_ENABLED": "0"}
    args = ["go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w -H=windowsgui" if windows else "-s -w", "-o", str(executable), "./sdk/studio/demo"]
    subprocess.run(args, cwd=ROOT, env=env, check=True)
    if not windows:
        config = {
            "CFBundleIdentifier": "org.joyverse.studio.local",
            "CFBundleExecutable": "StudioLab",
            "CFBundleName": "Joyverse Studio Lab",
            "CFBundleDisplayName": "乐境本机验收",
            "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": "0.2.0",
            "LSUIElement": True,
        }
        (base / "Info.plist").write_bytes(plistlib.dumps(config))
        subprocess.run(["codesign", "--force", "--sign", "-", "--timestamp=none", str(host)], check=True)
    print(host.relative_to(ROOT))

if __name__ == "__main__":
    for system in sys.argv[1:] or ["darwin"]:
        if system not in ("darwin", "windows"):
            raise ValueError("仅支持 Windows 和 macOS")
        bundle(system)
