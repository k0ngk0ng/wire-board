from pathlib import Path
import hashlib
import json
import re
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
output = base / 'validation/neutrals-62/guard'
output.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from economy_data import EconomyData
from extract import string_sections


def sha(content):
    return hashlib.sha256(content).hexdigest()


class SourceArchive(Archive):
    def read_range(self, offset, length):
        stem = f'{self.sha256}-{offset}-{length}'
        shared = base / 'cache/mpq'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            raw = body.read_bytes()
            meta = json.loads(record.read_bytes())
            if len(raw) == length and sha(raw) == meta['sha256'] and meta.get('evidence_id'):
                self.evidence[stem] = meta['evidence_id']
                return raw
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = root
store.sources = {}
store.archives = [SourceArchive(file, output / 'reader') for file in [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / n for n in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]]
combat = CombatData(store)
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert sha(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
rules = string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
names = ['GuardDistance', 'MaxGuardDistance', 'GuardReturnTime']
assert [rules[k] for k in names] == ['600', '1000', '5.0']
assert [combat.misc[k] for k in names] == ['600.0', '600.0', '3.0']
assert rules['CreepCallForHelp'] == '600' and 'CreepCallForHelp' not in combat.misc
native = combat.read(r'Units\MiscGame.txt').decode('latin1')
assert "If a creep goes beyond 'MaxGuardDistance' then it always returns home" in native
assert "spends 'GuardReturnTime' seconds chasing a target without getting" in native
assert 'SetUnitCreepGuard(' not in combat.jass and 'RemoveGuardPosition(' not in combat.jass
assert re.findall(r'call SetUnitAcquireRange\(([^)]+)\)', combat.jass) == ['N0,150'] * 3
assert 'set DO=Player(12)' in combat.function('main')
raw = (base / 'assets/combat.json').read_bytes()
packed = json.loads(raw)
e = EconomyData(combat)
camps = e.neutral_camps()
assert len(camps['camps']) == 12 and len(camps['units']) == 36
for name, ids in camps['groups'].items():
    body = combat.function(name)
    body = re.sub(r'set u=(CreateUnit\(DO,\d+,x,y,0\))\ncall SetUnitPosition\(u,x,y\)', r'call SetUnitPosition(\1,x,y)', body)
    assert len(re.findall(r'call SetUnitPosition\(CreateUnit\(DO,\d+,x,y,0\),x,y\)', body)) == len(ids)
for ident in camps['units']:
    assert combat.tables['UnitWeapons'][ident]['acquire'] == '300'
assert combat.tables['UnitWeapons']['n00L']['acquire'] == '700'
boss = packed['roshan']
assert boss['acquireRange'] == 150 and boss['leashCheckMs'] == 10000
assert len(boss['attackRegions']) == 9 and len(boss['leashRegions']) == 3
from neutral_guard import attach_neutral_guard
data = {'neutralCamps': camps, 'roshan': boss}
attach_neutral_guard(combat, data)
profile = camps['guard']
assert [profile[k] for k in ['guardDistance', 'maxGuardDistance', 'guardReturnMs', 'helpRadius']] == [600, 600, 3000, 600]
assert all(v['acquireRange'] == 300 for v in camps['units'].values())
rejected = []
for name, fields, key, value in [
    ('fractional', combat.misc, 'GuardDistance', '600.1'), ('guard', combat.misc, 'GuardDistance', '500.0'), ('maximum', combat.misc, 'MaxGuardDistance', '1000.0'),
    ('duration', combat.misc, 'GuardReturnTime', '5.0'), ('allies', combat.misc, 'CreepCallForHelp', '0'),
    ('melee', combat.tables['UnitWeapons']['ncen'], 'acquire', '650'),
    ('ranged', combat.tables['UnitWeapons']['ndtr'], 'acquire', '500'),
    ('roshan', boss, 'acquireRange', 700),
]:
    with patch.dict(fields, {key: value}):
        try:
            attach_neutral_guard(combat, data)
        except ValueError:
            rejected.append(name)
            continue
    raise AssertionError(name)
if '--registered' in sys.argv:
    assert packed['neutralCamps']['guard'] == profile
    assert all(v['acquireRange'] == 300 for v in packed['neutralCamps']['units'].values())
report = {'passed': True, 'registered': '--registered' in sys.argv, 'nativeRuntimeObserved': False, 'map': store.archives[0].sha256,
          'combat': sha(raw), 'members': {k: combat.members[k] for k in [r'scripts\war3map.j', r'Units\UnitWeapons.slk', 'war3mapMisc.txt', r'Units\MiscGame.txt']},
          'profile': profile, 'rejected': rejected, 'camps': len(camps['camps']), 'types': len(camps['units']), 'groups': list(camps['groups'])}
(output / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k: report[k] for k in ('passed', 'registered', 'rejected', 'camps', 'types')}))
