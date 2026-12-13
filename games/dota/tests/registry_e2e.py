from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'scripts'))
from ci.resources import resource_plan, restore
from resource_store import object_key, publish_manifest, validate_record

local = root / '.local/dota'
output = local / 'validation/registry'
output.mkdir(parents=True, exist_ok=True)
temporary = local / 'tmp'
temporary.mkdir(parents=True, exist_ok=True)
prefix = 'games/dota/assets/runtime/'
origin = 'https://cdn.example.test'
tool = ['python3', '-B', 'games/dota/build/runtime_inputs.py']
env = {**os.environ, 'GITHUB_ACTIONS': 'true', 'CDN_ORIGIN': origin, 'TMPDIR': str(temporary)}
env.pop('DOTA_CDN_BASE_URL', None)
env.pop('DOTA_LOCAL_CDN_DIRECTORY', None)
failures = []


def refused(name, action):
    try:
        action()
    except (ValueError, subprocess.CalledProcessError):
        failures.append(name)
        return
    raise AssertionError(name)


def run(*args):
    result = subprocess.run(args, cwd=project, env=env, text=True, capture_output=True, timeout=120)
    if result.returncode:
        raise subprocess.CalledProcessError(result.returncode, args, result.stdout, result.stderr)
    return result.stdout


def verify():
    game = Path('games/dota')
    for directory in ['build', 'shared', 'web']:
        shutil.copytree(root / game / directory, project / game / directory)
    for file in ['games/dota/server/rules_data.go', 'games/dota/controls.json', 'web/src/controllers/input.ts', 'web/src/controllers/gamepad.ts', 'scripts/resource_store.py', 'web/package.json']:
        (project / file).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / file, project / file)
    (project / 'web/node_modules').symlink_to(root / 'web/node_modules', target_is_directory=True)
    registry = project / 'assets/resources.json'
    registry.parent.mkdir(parents=True, exist_ok=True)
    registry.write_text('{"version":1,"files":{}}')
    work = project / '.local/dota'
    packed = local / 'platform/packages'
    control = json.loads((packed / 'manifest.json').read_text())
    packs = control['delivery']['packs']
    for file in ['manifest.json', *['objects/' + p['file'] for p in packs.values()]]:
        target = work / 'platform/packages' / file
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(packed / file, target)
    (work / 'assets').mkdir(parents=True, exist_ok=True)
    shutil.copyfile(local / 'assets/loading-screen.jpg', work / 'assets/loading-screen.jpg')
    old = work / 'platform/packages/objects/obsolete.pack.gz'
    old.write_bytes(b'obsolete')
    run(*tool, 'stage')
    previous = registry.read_bytes()
    run(*tool, 'stage')
    assert registry.read_bytes() == previous
    files = json.loads(previous)['files']
    assert len(files) == len(packs) + 2 and all(name.startswith(prefix) for name in files)
    assert {item['key'] for item in files.values() if item['key'].endswith('.pack.gz')} == {'bga/dota/' + p['file'] for p in packs.values()}
    receipt = publish_manifest(None, json.loads((work / 'platform/upload.json').read_text()), project, 'dota', origin)
    assert {r['key'] for r in receipt['files'].values()} == {r['key'] for r in files.values()}
    for scope, owner in [('frontend', None), ('game', 'dota'), ('server', None), ('shared', None)]:
        plan = resource_plan(project, scope, owner)
        assert plan['files'] == (files if scope in ['frontend', 'game'] else {})
    plan = resource_plan(project, 'frontend', None)
    cache = project / 'cache'
    for name, entry in files.items():
        dest = cache / 'objects' / entry['key']
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(project / name, dest)
    shutil.rmtree(work)
    shutil.rmtree(project / prefix)
    sample = next(name for name in files if name.endswith('.pack.gz'))
    record = files[sample]
    refused('foreign namespace', lambda: object_key('_common', b'body', '.pack.gz'))
    refused('wrong content type', lambda: validate_record({**record, 'mime': 'application/gzip'}))
    refused('double encoding', lambda: object_key('dota', b'body', '.pack.gz', 'gzip'))
    path = cache / 'objects' / record['key']
    data = path.read_bytes()
    path.unlink()
    refused('cache miss', lambda: restore(plan, project, cache, 'restore', 0, {}))
    path.write_bytes(data)
    report = {}
    restore(plan, project, cache, 'restore', 0, report)
    assert report['passed'] and report['plannedDownloadBytes'] == 0
    target = project / sample
    target.write_bytes(bytes([data[0] ^ 1]) + data[1:])
    refused('corruption', lambda: run(*tool, 'restore'))
    target.unlink()
    target.symlink_to(path)
    refused('symlink', lambda: run(*tool, 'restore'))
    target.unlink()
    target.write_bytes(data)
    source = project / game / 'server/rules_data.go'
    content = source.read_text()
    source.write_text(content.replace(control['assets']['dota-combat.json']['sha256'], '0' * 64, 1))
    refused('rule identity', lambda: run(*tool, 'restore'))
    source.write_text(content)
    attack = work / 'assets/combat.json'
    attack.parent.mkdir(parents=True, exist_ok=True)
    attack.write_bytes(b'keep')
    refused('developer assets', lambda: run(*tool, 'restore'))
    assert attack.read_bytes() == b'keep'
    shutil.rmtree(work)
    run(*tool, 'restore')
    for key in ['dota-combat.json', 'dota-pathing.bin']:
        item = control['assets'][key]
        source = work / 'assets' / ('combat.json' if key == 'dota-combat.json' else item['file'])
        assert sha256(source.read_bytes()).hexdigest() == item['sha256']
    shutil.rmtree(work)
    build = 'import {prepareDotaDelivery} from "./games/dota/build/platform-delivery.mjs";prepareDotaDelivery(process.cwd())'
    run('node', '--input-type=module', '-e', build)
    public = work / 'platform/public'
    manifest = json.loads((public / 'dota-delivery.json').read_text())
    assert set(manifest) == {'version', 'delivery', 'assets', 'runtime'}
    assert manifest['version'] == control['version']
    assert manifest['delivery']['packs'] == packs and manifest['delivery']['members'] == control['delivery']['members']
    assert manifest['assets'].keys() == control['assets'].keys()
    for name, entry in control['assets'].items():
        assert manifest['assets'][name] == {k: v for k, v in entry.items() if k != 'source'}
    assert json.loads((work / 'platform/registered/manifest.json').read_bytes()) == control
    for entry in [*packs.values(), *manifest['runtime'].values()]:
        body = (public / 'dota' / entry['file']).read_bytes()
        assert len(body) == entry['bytes'] and sha256(body).hexdigest() == entry['sha256']
    target.unlink()
    refused('stale checkout', lambda: run('node', '--input-type=module', '-e', build))
    workflow = (root / '.github/workflows/build.yml').read_text()
    assert "matrix.game == 'dota'" in workflow.split('Install dependencies for game rendering checks')[1].split('run:')[0]
    assert 'games/dota/build/runtime_inputs.py restore' in workflow
    return {'passed': True, 'assets': len(control['assets']), 'packs': len(packs), 'packBytes': sum(p['bytes'] for p in packs.values()), 'runtime': len(manifest['runtime']), 'cache': report, 'rejected': failures}


with tempfile.TemporaryDirectory(dir=temporary) as folder:
    project = Path(folder)
    try:
        result = verify()
    except subprocess.CalledProcessError as failure:
        print(failure.stderr[:1600], file=sys.stderr)
        raise
(output / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
