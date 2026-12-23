import hashlib
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'
OUT = BASE / 'validation/enhanced'
OUT.mkdir(parents=True, exist_ok=True)
SCRIPT = ROOT / 'games/starcraft/build/enhance_assets.py'
JOBS = json.loads((ROOT / 'games/starcraft/build/enhanced-inputs.json').read_text())
SOURCES = json.loads((BASE / 'assets/sprites.json').read_text())
CASES = []


def record(name):
    CASES.append({'name': name, 'passed': True})


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(*arguments):
    result = subprocess.run([sys.executable, '-B', str(SCRIPT), *arguments], cwd=ROOT, capture_output=True, text=True)
    return result


native_manifest = digest(BASE / 'assets/manifest.json')
result = run()
(OUT / 'build.log').write_text(result.stdout + result.stderr)
assert result.returncode == 0, result.stdout + result.stderr
manifest_path = BASE / 'enhanced/manifest.json'
manifest = json.loads(manifest_path.read_text())
assert manifest['model'] == 'gpt-image-2.5' and manifest['sourceZip'] == JOBS['sourceZip']
assert manifest['scale'] == 2 and set(manifest['sprites']) == {'scv', 'command-center', 'mineral'}
assert sum(entry['frames'] for entry in manifest['sprites'].values()) == 61
assert len(manifest['files']) == 6
record('requested-model-three-kinds-and-all-61-frames')

for job in JOBS['jobs']:
    assert digest(BASE / job['output']) == job['outputSha256']
    assert list(Image.open(BASE / job['output']).size) == job['returnedSize']
assert any(job['returnedSize'] != job['size'] for job in JOBS['jobs'])
record('measured-returned-sizes-and-original-model-output-identities')

prior_sources = {}
changed = 0
opaque = 0
for kind, entry in manifest['sprites'].items():
    source = SOURCES[kind]
    assert entry['width'] == source['width'] and entry['height'] == source['height']
    assert entry['frames'] == len(source['frames']) and entry['scale'] == 2
    for key, source_key in [('image', 'image'), ('teamImage', 'teamImage')]:
        old_path = BASE / 'assets' / source[source_key]
        old = Image.open(old_path).convert('RGBA')
        enhanced = Image.open(BASE / entry[key]).convert('RGBA')
        prior_sources[str(old_path)] = digest(old_path)
        assert enhanced.size == (old.width * 2, old.height * 2)
        assert enhanced.getchannel('A').tobytes() == old.getchannel('A').resize(enhanced.size, Image.Resampling.NEAREST).tobytes()
        for red, green, blue, alpha in enhanced.get_flattened_data():
            assert alpha or red == green == blue == 0
        if key == 'image':
            nearest = old.resize(enhanced.size, Image.Resampling.NEAREST)
            for current, previous in zip(enhanced.get_flattened_data(), nearest.get_flattened_data()):
                if current[3]:
                    opaque += 1
                    changed += current[:3] != previous[:3]
assert changed * 10 > opaque
record('native-world-size-and-exact-alpha-with-reconstructed-detail')

for kind, entry in manifest['sprites'].items():
    original = Image.open(BASE / 'assets' / SOURCES[kind]['image']).convert('RGBA')
    enhanced = Image.open(BASE / entry['image']).convert('RGBA')
    original = original.resize(enhanced.size, Image.Resampling.NEAREST)
    for native, current in zip(original.get_flattened_data(), enhanced.get_flattened_data()):
        native_red = native[0] > 0 and native[0] >= native[1] * 2 and native[0] >= native[2] * 2
        owner_red = current[3] > 0 and current[0] >= 60 and current[0] >= current[1] * 2 and current[0] >= current[2] * 2
        assert native_red or not owner_red, (kind, native, current)
record('team-paint-does-not-leak-into-original-neutral-body-colors')


for kind, entry in manifest['sprites'].items():
    source = SOURCES[kind]
    body = Image.open(BASE / 'assets' / source['image']).convert('RGBA')
    team = Image.open(BASE / 'assets' / source['teamImage']).convert('RGBA')
    enhanced = Image.open(BASE / entry['image']).convert('RGBA')
    enhanced_team = Image.open(BASE / entry['teamImage']).convert('RGBA')
    groups = {}
    for frame, (left, top) in enumerate(source['frames']):
        box = (left, top, left + source['width'], top + source['height'])
        identity = hashlib.sha256(body.crop(box).tobytes() + team.crop(box).tobytes()).hexdigest()
        target = tuple(value * 2 for value in box)
        result = enhanced.crop(target).tobytes() + enhanced_team.crop(target).tobytes()
        if identity in groups:
            assert groups[identity] == result, (kind, frame)
        else:
            groups[identity] = result
record('identical-native-frames-reuse-identical-enhanced-frames')

for kind, entry in manifest['sprites'].items():
    body = Image.open(BASE / entry['image']).convert('RGBA')
    team = Image.open(BASE / entry['teamImage']).convert('RGBA')
    for name, color in [('red', (233, 84, 79)), ('blue', (99, 140, 228))]:
        layer = Image.new('RGBA', team.size)
        layer.putdata([(red * color[0] // 255, green * color[1] // 255, blue * color[2] // 255, alpha) for red, green, blue, alpha in team.get_flattened_data()])
        composed = Image.alpha_composite(body, layer)
        composed.save(OUT / (kind + '-' + name + '.png'))
record('separate-red-and-blue-team-previews-without-background-matte')

for file in manifest['files']:
    target = BASE / file['path']
    assert target.stat().st_size == file['bytes'] and digest(target) == file['sha256']
    assert file['sha256'] in target.name and file['mime'] == 'image/png'
assert digest(BASE / 'assets/manifest.json') == native_manifest
for path, identity in prior_sources.items():
    assert digest(Path(path)) == identity
record('immutable-enhanced-addresses-and-untouched-native-assets')

first = manifest_path.read_bytes()
second = run()
assert second.returncode == 0, second.stdout + second.stderr
assert manifest_path.read_bytes() == first
record('offline-rebuild-is-byte-identical-without-another-image-request')

failures = []
for name in ['model', 'scale', 'hash', 'frame', 'coverage', 'path']:
    invalid = json.loads(json.dumps(JOBS))
    if name == 'model':
        invalid['model'] = 'gpt-image-2'
    elif name == 'scale':
        invalid['scale'] = 3
    elif name == 'hash':
        invalid['jobs'][0]['outputSha256'] = '0' * 64
    elif name == 'frame':
        invalid['jobs'][0]['sourceFrames'][0] = 9999
    elif name == 'coverage':
        invalid['jobs'].pop()
    else:
        invalid['jobs'][0]['output'] = '../outside.png'
    path = OUT / ('invalid-' + name + '.json')
    path.write_text(json.dumps(invalid))
    rejected = run('--jobs', str(path), '--out', str(OUT / ('rejected-' + name)))
    assert rejected.returncode != 0, name
    assert not (OUT / ('rejected-' + name) / 'manifest.json').exists()
    assert manifest_path.read_bytes() == first
    failures.append(name)
record('invalid-model-scale-hash-frame-coverage-and-path-inputs-rejected')
print(json.dumps({'passed': True, 'cases': CASES, 'kinds': 3, 'frames': 61, 'uniqueFrames': 36, 'changedPixels': changed, 'opaquePixels': opaque, 'rejected': failures, 'originalRuntimeVerified': False}))
