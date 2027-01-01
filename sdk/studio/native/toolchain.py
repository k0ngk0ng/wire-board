from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[3]
LAB = ROOT / '.local/_common/studio/native'
SHARED = LAB / 'shared'
ENV = dict(os.environ, NSLAB=str(LAB), GOMODCACHE=str(ROOT / '.local/go-mod'), GOCACHE=str(ROOT / '.local/go-build'), CGO_ENABLED='0', GOTELEMETRY='off', GOTOOLCHAIN='local')
for name in ['TMPDIR','GOTMPDIR','TEST_TELEMETRY_DIR','CLANG_MODULE_CACHE_PATH','XDG_CACHE_HOME','SWIFT_MODULECACHE_PATH']:
    folder = LAB / 'tmp' / name.lower()
    folder.mkdir(parents=True,exist_ok=True)
    ENV[name]=str(folder)
for name in ['GOCACHE','GOMODCACHE']:
    Path(ENV[name]).mkdir(parents=True,exist_ok=True)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def run(command,*args,**changes):
    return subprocess.check_output([command,*args],cwd=ROOT,env=dict(ENV,**changes),text=True)

def prepare():
    packages = 'fmt io os encoding/json encoding/binary encoding/base64 encoding/hex crypto/rand crypto/sha256 sort slices math math/big math/rand math/rand/v2 strings sync bytes context time errors strconv hash/fnv regexp container/heap container/list cmp maps unicode unicode/utf8 reflect github.com/corentings/chess/v2 ./internal/gameapi'.split()
    counts={}
    for target,library in [('wasip1','lib'),('js','lib-browser')]:
        (SHARED/library).mkdir(parents=True,exist_ok=True)
        selected=packages+(['syscall/js'] if target=='js' else [])
        exports=run('go','list','-mod=readonly','-trimpath','-export','-deps','-f','{{if .Export}}{{.ImportPath}} {{.Export}}{{end}}',*selected,GOOS=target,GOARCH='wasm')
        listing={}
        for index,line in enumerate(exports.splitlines()):
            if not line.strip():continue
            package,source=line.split(' ',1)
            file=library+'/p'+str(index)+'.a'
            shutil.copyfile(source,SHARED/file)
            listing[package]=file
        (SHARED/(library+'.json')).write_text(json.dumps(listing,sort_keys=True))
        counts[target]=len(listing)
    license_dir=SHARED/'notices'
    license_dir.mkdir(exist_ok=True)
    goroot=Path(run('go','env','GOROOT').strip())
    shutil.copyfile(goroot/'lib/wasm/wasm_exec.js',SHARED/'wasm_exec.js')
    shutil.copyfile(next(p/'LICENSE' for p in [goroot,goroot.parent] if (p/'LICENSE').is_file()),license_dir/'go.txt')
    for dep in ['github.com/corentings/chess/v2','github.com/tetratelabs/wazero','golang.org/x/sys','golang.org/x/text']:
        folder=Path(run('go','list','-m','-mod=readonly','-f','{{.Dir}}',dep).strip())
        for file in folder.glob('LICENSE*'):
            if file.is_file():shutil.copyfile(file,license_dir/(dep.replace('/','-')+'-'+file.name+'.txt'))
    for f in ['LICENSE','docs/THIRD_PARTY.md','sdk/studio/build/bridge.go.in','sdk/studio/build/browser-bridge.go.in','sdk/studio/build/frame.tsx']:
        shutil.copyfile(ROOT/f,SHARED/Path(f).name)
    release=json.loads((ROOT/'web/src/releases/studio.json').read_bytes())
    unsigned=[]
    templates=SHARED/'templates'
    templates.mkdir(exist_ok=True)
    for row in release['templates']:
        source=row['source']
        raw=(ROOT/'.local/_common/studio/catalog'/(source+'.zip')).read_bytes()
        if digest(raw)!=row['digest']:raise ValueError(source)
        (templates/(source+'.zip')).write_bytes(raw)
        if source not in ('blank','turnbased','realtime'):
            with zipfile.ZipFile(templates/(source+'.zip')) as archive:
                cover='games/'+source+'/assets/public/game-covers/'+source+'.png'
                if cover in archive.namelist():(templates/(source+'.png')).write_bytes(archive.read(cover))
                elif not row.get('sourceOnly'):raise ValueError('缺少登记封面 '+source)
        unsigned.append(dict(source=source,title=row['title'],digest=row['digest'],files=row['files'],limited=bool(row.get('limitation')),limitation=row.get('limitation',''),sourceOnly=bool(row.get('sourceOnly'))))
    (SHARED/'templates.json').write_text(json.dumps(unsigned,ensure_ascii=False))
    for system,arch,area in [('darwin','arm64','mac'),('windows','amd64','windows')]:
        dest=LAB/'tools'/area
        dest.mkdir(parents=True,exist_ok=True)
        run('go','build','-mod=readonly','-trimpath','-ldflags=-s -w','-o',str(dest)+'/', 'cmd/compile','cmd/link',GOOS=system,GOARCH=arch)
    run('node','sdk/studio/native/runtime.mjs',str(SHARED))
    print('rule libraries',json.dumps(counts,sort_keys=True),'templates',len(unsigned),flush=True)

if __name__=='__main__':prepare()
