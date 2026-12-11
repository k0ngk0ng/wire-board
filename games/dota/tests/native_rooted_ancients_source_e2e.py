import hashlib
import json
from pathlib import Path
import re
import struct
import sys

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/native-rooted-ancients'
CACHE = ROOT / '.local/dota/cache/mpq'
OUT.mkdir(parents=True, exist_ok=True)
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'games/dota/build'))

from archive import Archive, AssetStore, normalize
from extract import scene_units, slk, string_sections


class CachedArchive(Archive):
    def read_range(self, offset, length):
        cached = CACHE / (self.sha256 + '-' + str(offset) + '-' + str(length) + '.bin')
        record_path = cached.with_suffix('.json')
        if cached.is_file() and record_path.is_file():
            data = cached.read_bytes()
            record = json.loads(record_path.read_bytes())
            if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                self.evidence[cached.stem] = record['evidence_id']
                return data
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = ROOT
store.sources = {}
paths = [ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
store.archives = [CachedArchive(path, OUT) for path in paths]
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert {archive.path.name: archive.sha256 for archive in store.archives} == {'DotA v6.83d.w3x': '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495', 'War3Patch.mpq': 'e57bc7ae2c39458bbdbb404b36f02c365151597bfb2de4a935d292767a8b7526', 'War3xLocal.mpq': '973f32a69d4f4587eb386b85cf4a672be2e86e78e06307a4023b9d695094f86e', 'War3x.mpq': '511889af46359e9c01dd421c1d61818f0d5ea320f016cd281ef22e68d8bbd5da', 'war3.mpq': '87b6265b4ca1ea85786a8786902d4f55bddda3258f34de73419892862356a76c'}
members = {}


def read(name):
    data = store.read(name)
    members[name] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data), 'archive': store.sources[normalize(name)]}
    return data


tables = {name: slk(read('Units\\' + name + '.slk')) for name in ['UnitUI', 'UnitData', 'UnitAbilities', 'AbilityData', 'AbilityMetaData']}
jass_bytes = read('scripts\\war3map.j')
assert hashlib.sha256(jass_bytes).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
jass = jass_bytes.replace(b'\r\n', b'\n').replace(b'\r', b'\n').decode('utf-8')
units = scene_units(jass, tables['UnitUI'])
root_abilities = {name: row for name, row in tables['AbilityData'].items() if row.get('code') == 'Aroo'}
root_units = []
for unit in units:
    abilities = tables['UnitAbilities'].get(unit['type'], {}).get('abilList', '').split(',')
    selected = [name for name in abilities if name in root_abilities]
    if selected:
        root_units.append({key: unit[key] for key in ['id', 'type', 'x', 'y', 'team', 'model', 'scale']} | {'rootAbilities': selected, 'unitAbilities': tables['UnitAbilities'][unit['type']], 'unitData': tables['UnitData'][unit['type']], 'unitUI': tables['UnitUI'][unit['type']]})
assert root_units and any(unit['type'] == 'eaom' for unit in root_units)
models = {}
(OUT / 'models').mkdir(parents=True, exist_ok=True)
for name in sorted({unit['model'] for unit in root_units}):
    data = read(name)
    assert data[:4] == b'MDLX'
    digest = hashlib.sha256(data).hexdigest()
    target = OUT / 'models' / (digest + '.mdx')
    target.write_bytes(data)
    cursor = 4
    sequences = []
    while cursor < len(data):
        kind, size = struct.unpack_from('<4sI', data, cursor)
        if kind == b'SEQS':
            assert size % 132 == 0
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                label = data[offset:offset + 80].split(b'\0', 1)[0].decode('ascii')
                begin, end, speed, flags = struct.unpack_from('<IIfI', data, offset + 80)
                sequences.append({'name': label, 'intervalMs': [begin, end], 'moveSpeed': speed, 'flags': flags})
        cursor += size + 8
    assert cursor == len(data)
    assert any('alternate' in row['name'].lower() for row in sequences)
    models[name] = {'path': str(target.relative_to(ROOT)), 'sha256': digest, 'bytes': len(data), 'archive': members[name]['archive'], 'sequences': sequences}
lines = jass.split('\n')
variables = {unit['id'] for unit in root_units}
direct_lines = []
animation_lines = []
for index, line in enumerate(lines):
    relevant = any(re.search(r'\b' + re.escape(variable) + r'\b', line) for variable in variables)
    animation = bool(re.search(r'(?:SetUnitAnimation|AddUnitAnimationProperties|SetUnitTimeScale|Issue\w*Order)', line))
    if relevant and (line.startswith('set ') or line.startswith('call ')):
        direct_lines.append({'line': index + 1, 'source': line})
    if animation and (relevant or re.search(r'"(?:root|unroot|morph|stand alternate)"', line, re.I)):
        animation_lines.append({'line': index + 1, 'source': line})
ability_functions = {}
for name in ['Units\\NightElfAbilityFunc.txt', 'Units\\CampaignAbilityFunc.txt']:
    if store.contains(name):
        sections = string_sections(read(name))
        ability_functions[name] = {ident: row for ident, row in sections.items() if ident in root_abilities or ident == 'Aroo'}
sound_lookups = slk(read('UI\\SoundInfo\\AnimLookups.slk'))
sound_definitions = slk(read('UI\\SoundInfo\\AnimSounds.slk'))
root_sounds = {name: {'lookup': sound_lookups[name], 'definition': sound_definitions[sound_lookups[name]['SoundLabel']]} for name in ['AROO', 'AUPR']}
root_angles = {}
for name in ['Units\\MiscGame.txt', 'Units\\MiscData.txt', 'war3mapMisc.txt']:
    if store.contains(name):
        sections = string_sections(read(name))
        root_angles[name] = {section: fields['RootAngle'] for section, fields in sections.items() if 'RootAngle' in fields}
result = {'status': 'original-object-model-and-map-source-verified', 'nativeRuntimeObserved': False, 'sourceMembers': members, 'archiveRanges': {archive.path.name: archive.evidence for archive in store.archives}, 'rootAbilities': root_abilities, 'rootMetadata': {name: row for name, row in tables['AbilityMetaData'].items() if 'Aroo' in row.get('useSpecific', '')}, 'abilityFunctions': ability_functions, 'rootSoundEvents': root_sounds, 'rootAngleCandidates': root_angles, 'units': root_units, 'models': models, 'jassDirectReferences': direct_lines, 'jassAnimationAndOrderReferences': animation_lines, 'searchBoundary': 'Full original JASS, direct references to enumerated initialized Root-bearing variables and literal root/unroot/morph/stand alternate order/animation calls; aliases and native side effects remain separate'}
(OUT / 'source.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
(OUT / 'jass-root-references.j').write_text('\n'.join(entry['source'] for entry in direct_lines) + '\n')
print(json.dumps({'status': result['status'], 'rootAbilities': list(root_abilities), 'units': len(root_units), 'types': sorted({unit['type'] for unit in root_units}), 'models': {name: value['sha256'] for name, value in models.items()}, 'animationAndOrderReferences': animation_lines, 'runtimeObserved': False}, ensure_ascii=False, indent=2))
