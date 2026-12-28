import shutil
import subprocess
import tempfile
from urllib.request import urlopen
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
def stage(context):
    for item in ['go.mod','go.sum','LICENSE','web/package.json','web/package-lock.json','web/tsconfig.json','sdk/game-version.ts','sdk/studio/Dockerfile','internal/gameapi','web/src','sdk/studio/build']:
        source = ROOT / item
        target = context / item
        target.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, target, ignore=shutil.ignore_patterns('*.png','*.webp','*.woff*','*.gz'))
        else:
            shutil.copyfile(source,target)
    with urlopen('https://registry.npmjs.org/@types/node/-/node-24.10.1.tgz',timeout=45) as response:
        (context/'sdk/studio/build/node-types.tgz').write_bytes(response.read(1<<20))


if __name__ == "__main__":
    work = ROOT / ".local/_common/studio/tmp"
    work.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as folder:
        context = Path(folder)
        stage(context)
        subprocess.run(['docker','build','--progress=plain','-t','joyverse-studio-compiler:1','-f','sdk/studio/Dockerfile','.'],cwd=context,check=True)
