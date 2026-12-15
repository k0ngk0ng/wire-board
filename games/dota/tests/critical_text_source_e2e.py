import hashlib
import json
from pathlib import Path
import sys
import struct

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/critical-65'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from attack_data import build_attack_rules
from combat_data import CombatData
from extract import string_sections

combat = CombatData(AssetStore(root))
engine = (base / 'source/Game.dll').read_bytes()
digest = hashlib.sha256(engine).hexdigest()
assert digest == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
assert engine[0x8e3238:0x8e323c] == b'%d!\0'
assert engine[0x876848:0x876854] == b'TextTagFont\0'
skin = string_sections(combat.read(r'UI\War3skins.txt'))['Default']
skin.update(string_sections(combat.read('war3mapSkin.txt').removeprefix(b'\xef\xbb\xbf'))['CustomSkin'])
assert skin['TextTagFont'] == skin['MasterFont'] == r'Fonts\dfst-m3u.ttf'
shadow = [round(struct.unpack_from('<f', engine, offset)[0] * 1000000) for offset in [0x9550f0, 0x93f808]]
assert shadow == [1500, -1500]
assert engine[0x4e571f:0x4e5727].endswith(struct.pack('<I', 0xff000000))
assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
raw = {}
for name in ['MiscData', 'MiscUI']:
    groups = string_sections(combat.read('UI\\' + name + '.txt').removeprefix(b'\xef\xbb\xbf'))
    raw.update({k: v for row in groups.values() for k, v in row.items() if k.startswith('CriticalStrikeText')})
assert not raw.keys() & combat.misc.keys()
assert raw['CriticalStrikeTextColor'] == '255,255,0,0'
assert raw['CriticalStrikeTextVelocity'] == '0,0.04,100'
assert raw['CriticalStrikeTextHeight'] == '0.024'
assert raw['CriticalStrikeTextLifetime'] == '5' and raw['CriticalStrikeTextFadeStart'] == '2'
rules = build_attack_rules(combat)
assert rules['text']['lifetimeMs'] == 3000 and rules['text']['fadeStartMs'] == 1000
critical = rules.get('criticalText')
expected = {'textFormat': '%d!', 'colorRgba': [255, 0, 0, 255], 'height': 100,
            'velocityMillionths': [0, 40000], 'fontSizeMillionths': 24000, 'lifetimeMs': 5000,
            'fadeMs': 2000, 'visibility': 'source-visible-to-local-or-observer'}
report = {'passed': False, 'engine': digest, 'map': combat.store.archives[0].sha256,
          'nativeRuntimeObserved': False, 'fields': raw, 'criticalText': critical, 'registered': '--registered' in sys.argv}
try:
    assert critical == expected, critical
    if report['registered']:
        body = (base / 'assets/combat.json').read_bytes()
        assert json.loads(body)['attackRules'] == rules
        font = json.loads(body)['topPanel']['font']
        assert font['source'] == skin['TextTagFont']
        assert hashlib.sha256(combat.read(font['source'])).hexdigest() == font['sha256']
        files = json.loads((base / 'assets/manifest.json').read_bytes())['assets']
        assert files[font['file']]['sha256'] == font['subsetSha256']
        report.update(font=font, shadowMillionths=shadow, combat=hashlib.sha256(body).hexdigest())
    report['passed'] = True
finally:
    (out / ('source-red.json' if '--before' in sys.argv else 'source.json')).write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
