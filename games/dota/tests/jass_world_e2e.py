from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/jass-world'
temporary = output / 'tmp'
temporary.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(temporary))
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import apply_abilities
from extract import slk

store = AssetStore(root)
source = store.read(r'scripts\war3map.j')
text = re.sub(r'\r\n?', '\n', source.decode('latin1'))
functions = {}
for name in ['T03', 'SU3', 'SQ3', 'SP3', 'DD1', 'DB1', 'UEI', 'UTI', 'NNI', 'NKI', 'NYI', 'NXI', 'NTI', 'NSI', 'CA1', 'IC1', 'CI1', 'P6I', 'S0I']:
    match = re.search(r'(?m)^function ' + name + r' [\s\S]*?^endfunction$', text)
    assert match, name
    functions[name] = {'sha256': hashlib.sha256(match[0].encode('latin1')).hexdigest(), 'line': text.count('\n', 0, match.start()) + 1, 'source': 'map'}
tables = {name: slk(store.read('Units\\' + name + '.slk')) for name in ['UnitBalance', 'UnitAbilities', 'AbilityData', 'AbilityMetaData']}
apply_abilities(store.read('war3map.w3a'), tables['AbilityData'], tables['AbilityMetaData'])
ability = tables['AbilityData']['A0X6']


def word(value):
    return struct.unpack('<I', struct.pack('<f', float(value)))[0]


profile = {'schema': 1, 'scope': 'isolated-original-sven-spell-effect', 'mapScriptSHA256': hashlib.sha256(source).hexdigest(), 'coordinateScale': 256, 'lifeScale': 100, 'groupOrder': 'handle-id-ascending', 'nativeAbility': {'id': int.from_bytes(b'A0X6', 'big'), 'code': ability['code'], 'order': 'thunderbolt', 'buff': ability['BuffID1'], 'targets': ability['targs1'].split(','), 'levels': [{'damageWord': word(ability['DataA' + str(rank)]) if 'DataA' + str(rank) in ability else None, 'durationWord': word(ability.get('Dur' + str(rank), ability['Dur1'])), 'heroDurationWord': word(ability.get('HeroDur' + str(rank), ability['HeroDur1'])), 'rangeWord': word(ability.get('Rng' + str(rank), ability['Rng1']))} for rank in range(1, int(ability['levels']) + 1)]}, 'prototypes': {}}
for name in ['h07Q', 'e00E']:
    row = tables['UnitBalance'][name]
    profile['prototypes'][str(int.from_bytes(name.encode(), 'big'))] = {'name': name, 'lifeHundredths': int(Decimal(row['HP']) * 100), 'abilities': {str(int.from_bytes(ident.encode(), 'big')): 1 for ident in tables['UnitAbilities'][name]['abilList'].split(',')}}
(output / 'profile.json').write_text(json.dumps(profile, sort_keys=True, indent=2) + '\n')
evidence = {'mapScriptSHA256': hashlib.sha256(source).hexdigest(), 'functions': functions, 'nativeAbilityRawFields': ability, 'reaRanges': {archive.path.name: archive.evidence for archive in store.archives}, 'limits': ['Static original source and object evidence; native Warcraft execution is not established by this proof.']}
(output / 'source.json').write_text(json.dumps(evidence, sort_keys=True, indent=2) + '\n')
subprocess.run([sys.executable, '-B', 'games/dota/build/jass_compile.py', '--full-map', '--output-dir', str(output / 'program')], cwd=root, env=env, check=True)
subprocess.run(['node', 'games/dota/tests/jass_world_execution.mjs', str(output)], cwd=root, env=env, check=True)
