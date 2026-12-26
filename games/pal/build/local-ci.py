import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/pal'


def stage(root, name, sha, length):
    source = ROOT / name
    if source.is_symlink() or not source.is_file() or not source.resolve().is_relative_to(ROOT) or source.stat().st_size != length:
        raise ValueError('Missing or unsafe local input: ' + str(name))
    if hashlib.sha256(source.read_bytes()).hexdigest() != sha:
        raise ValueError('Local input digest mismatch: ' + str(name))
    target = root / name
    if not target.resolve().is_relative_to(root) or target.is_symlink():
        raise ValueError('Invalid input target')
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        shutil.copyfile(source, target)
    if hashlib.sha256(target.read_bytes()).hexdigest() != sha:
        raise ValueError('Staging changed a source input')


def main():
    start = time.monotonic_ns()
    if os.environ.get('GITHUB_ACTIONS') == 'true':
        raise ValueError('Use the isolated local signing host')
    sha = subprocess.check_output(['git','rev-parse','HEAD'], cwd=ROOT, text=True).strip()
    subprocess.run(['git','diff','--quiet','HEAD','--','games/pal','scripts/ci','web/package-lock.json'], cwd=ROOT, check=True)
    parent = LOCAL / 'tmp'
    parent.mkdir(parents=True, exist_ok=True)
    evidence = LOCAL / 'verification/clean' / sha
    evidence.mkdir(parents=True, exist_ok=True)
    if (evidence / 'proof.json').exists():
        raise ValueError('Existing signed verification must not be replaced')
    with tempfile.TemporaryDirectory(prefix='clean-',dir=parent) as scratch:
        clean = Path(scratch)
        with subprocess.Popen(['git','archive','--format=tar',sha],cwd=ROOT,stdout=subprocess.PIPE) as archive:
            subprocess.run(['tar','-xf','-','-C',str(clean)],stdin=archive.stdout,check=True)
            if archive.wait():
                raise ValueError('Cannot extract the selected Git tree')
        sys.path.insert(0,str(clean / 'scripts/ci'))
        import resources
        plan = resources.resource_plan(clean,'game','pal')
        for name,row in plan['files'].items():
            stage(clean,name,row['sha256'],row['bytes'])
        originals = json.loads((clean / 'games/pal/assets/source-manifest.json').read_bytes())['files']
        for item in originals:
            name = Path('.local/pal/original-98') / item['path']
            if name.is_absolute() or '..' in name.parts:
                raise ValueError('Unsafe original file name')
            stage(clean,name,item['sha256'],item['size'])
        downloads = clean / '.local/pal/ci-toolchains/downloads'
        downloads.mkdir(parents=True)
        for file in (LOCAL / 'toolchains').glob('*.tar.gz'):
            if not file.is_symlink():
                shutil.copyfile(file,downloads/file.name)
        (clean / 'web/node_modules').symlink_to(ROOT / 'web/node_modules',target_is_directory=True)
        env = dict(os.environ)
        for key in ['HOME','CFFIXED_USER_HOME','TMPDIR','GOTMPDIR','TEST_TELEMETRY_DIR','CLANG_MODULE_CACHE_PATH','XDG_CACHE_HOME']:
            folder = clean / '.local/tmp' / key.lower()
            folder.mkdir(parents=True,exist_ok=True)
            env[key] = str(folder)
        env.update(PYTHONDONTWRITEBYTECODE='1',GOTELEMETRY='off',GOTOOLCHAIN='local',GOCACHE=str(ROOT/'.local/go-build'),GOMODCACHE=str(ROOT/'.local/go-mod'))
        for key in ['GOCACHE','GOMODCACHE']:
            Path(env[key]).mkdir(parents=True,exist_ok=True)
        limit = 1800 - (time.monotonic_ns()-start)//1000000000
        if limit <= 0:
            raise TimeoutError('Clean checkout exceeded time budget')
        with (evidence / 'run.log').open('wb') as log:
            subprocess.run([sys.executable,'-B','games/pal/build/check-ci.py'],cwd=clean,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=limit,check=True)
        elapsed = (time.monotonic_ns()-start+999999)//1000000
        shutil.copytree(clean/'.local/pal/ci',evidence/'ci',dirs_exist_ok=True)
        subprocess.run(['node','games/pal/build/clean-proof.mjs','attest',sha,str(clean),str(elapsed)],cwd=ROOT,check=True)
        print(json.dumps({'passed':True,'sha':sha,'originals':len(originals),'elapsedMS':elapsed,'path':str(evidence.relative_to(ROOT)/'proof.json')}))


if __name__ == '__main__':
    main()
