import os
import json
import hashlib
import shutil
import subprocess
import tempfile
from urllib.request import urlopen
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
def fluency_artifacts(context):
    artifacts = context / 'artifacts'
    artifacts.mkdir(parents=True, exist_ok=True)
    work = ROOT / '.local/_common/studio/tmp'
    cache = work / 'trusted-helper-cache'
    for folder in [work, cache, cache / 'go', cache / 'gopath', cache / 'tmp']:
        folder.mkdir(parents=True, exist_ok=True)
    modules = Path(os.environ.get('GOMODCACHE', str(ROOT / '.local/_common/studio/go-mod')))
    modules.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ, GOPATH=str(cache / 'gopath'), GOMODCACHE=str(modules), GOOS='linux', GOARCH='amd64', CGO_ENABLED='0', GOENV='off', GOTOOLCHAIN='local', GOTELEMETRY='off', TMPDIR=str(cache / 'tmp'), GOTMPDIR=str(cache / 'tmp'), GOCACHE=str(cache / 'go'))
    binary = artifacts / 'studio-fluency-host'
    subprocess.run(['go', 'build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', str(binary), './cmd/studio-builder'], cwd=ROOT, env=environment, check=True)
    if binary.read_bytes()[:4] != b'\x7fELF':
        raise RuntimeError('trusted fluency helper is not a Linux executable')
    subprocess.run(['node', str(ROOT / 'sdk/studio/materialize-fluency.mjs'), str(artifacts / 'studio-fluency-web')], cwd=ROOT, env=environment, check=True)


def stage(context):
    resources = json.loads((ROOT / 'assets/resources.json').read_text())['files']
    for controller in ['web/src/controllers/assets/fc-controller.svg', 'web/src/controllers/assets/md-controller.svg']:
        record = resources[controller]
        raw = (ROOT / controller).read_bytes()
        if len(raw) != record['bytes'] or hashlib.sha256(raw).hexdigest() != record['sha256']:
            raise RuntimeError('trusted controller resource is missing or mismatched')
    for item in ['go.mod','go.sum','LICENSE','web/package.json','web/package-lock.json','web/tsconfig.json','sdk/game-version.ts','sdk/studio/Dockerfile','internal/gameapi','web/src','sdk/studio/build']:
        source = ROOT / item
        target = context / item
        target.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, target, ignore=shutil.ignore_patterns('*.png','*.webp','*.woff*','*.gz'))
        else:
            shutil.copyfile(source,target)
    fluency_artifacts(context)
    with urlopen('https://registry.npmjs.org/@types/node/-/node-24.10.1.tgz',timeout=45) as response:
        (context/'sdk/studio/build/node-types.tgz').write_bytes(response.read(1<<20))
    paths = [context, *context.rglob('*')]
    if any(path.is_symlink() for path in paths):
        raise RuntimeError('trusted build context contains a symbolic link')
    for path in paths:
        executable = path.is_dir() or path == context / 'artifacts/studio-fluency-host'
        path.chmod(0o755 if executable else 0o644)


if __name__ == "__main__":
    work = ROOT / ".local/_common/studio/tmp"
    work.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as folder:
        context = Path(folder)
        stage(context)
        subprocess.run(['docker','build','--platform','linux/amd64','--progress=plain','-t','joyverse-studio-compiler:1','-f','sdk/studio/Dockerfile','.'],cwd=context,check=True)
