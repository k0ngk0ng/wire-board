from pathlib import Path
from unittest.mock import patch
import hashlib
import json
import re
import sys

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sniper-63/assassinate'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData


def digest(body):
    return hashlib.sha256(body).hexdigest()


combat = CombatData(AssetStore(root))
identity = combat.store.archives[0].sha256
assert identity == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert digest(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
trace = base / 'validation/native/run1/DotALaneTrace.pld'
observed = {}
if trace.exists():
    raw = trace.read_bytes()
    reference = json.loads((root / 'games/dota/research/validation.json').read_bytes())
    assert reference['baseline_sha256'] == identity
    assert digest(raw) == reference['native_fixture']['original_engine_trace']['trace_sha256']
    events = [entry.split('|') for entry in re.findall(r'WBTRACE\|[^"\r\n]*', raw.replace(b'\0', b'').decode('latin1'))]
    spell = [[int(e[1]), e[2]] for e in events if e[2].startswith('spell_') and e[3:5] == ['2', '1093678160']]
    assert spell == [[70, 'spell_channel'], [73, 'spell_endcast'], [105, 'spell_channel'], [125, 'spell_effect'], [130, 'spell_endcast']]
    assert any(e[1:6] == ['125', 'damage', '2', '1', '26625'] for e in events)
    observed = {'hash': digest(raw), 'sampleMs': 100, 'spell': spell, 'damageHundredths': 26625}

from sniper_assassinate import attach_assassinate


def build():
    spell = combat.ability('A04P')
    attach_assassinate(combat, spell)
    return spell


spell = build()
profile = spell['assassinate']
assert spell['projectileSpeed'] == 2500 and spell['stunBuff'] == 'BPSE'
assert profile['timeoutMs'] == 4000 and profile['attachment'] == 'overhead'
assert [profile[key] for key in ('dummy', 'aura', 'targetBuff')] == ['e01R', 'A0NI', 'B06H']
assert spell['aimEffect'] == r'effects\snipe target.mdx'
assert digest(combat.read(spell['aimEffect'])) == '8d60b947071946c5c17fa679ca68633d129f8f002a0059bc2803cd1d5acc3647'
assert digest(combat.read(spell['projectile'])) == '5fab3054c4c6fddeab1322b12f28c491c433b625c080d0bd96956617fb5e5e29'
variant, = spell['variants']
assert variant['id'] == 'A1AU' and variant['projectile'] == spell['projectile']
for entry in [spell, variant]:
    assert entry['projectileSpeed'] == 2500 and entry['homing']
    assert len(entry['levels']) == 3
    for i, row in enumerate(entry['levels']):
        assert [row[k] for k in ('rank', 'mana', 'cooldownMs', 'damage', 'stunMs', 'durationMs', 'targetVisionMs')] == [i + 1, 175 + 100*i, 20000 - 5000*i, 355 + 150*i, 10, 10, 4000]
        assert row['castTimeMs'] == ([1700, 1650, 1500][i] if entry is spell else 10)
        assert row['castRange'] == 2000 + 500*i + (0 if entry is spell else 500)
if '--registered' in sys.argv:
    data = json.loads((base / 'assets/combat.json').read_bytes())
    current = data['abilities']['A04P']
    assert all(current[k] == spell[k] for k in ['assassinate', 'scriptFunctions', 'variants', 'aimEffect', 'stunBuff', 'levels', 'projectileSpeed'])
    assert data['unitBuffs']['rows']['B06H'] == [spell['icon'], 'Assassinate', 'This unit is about to be assassinated.']
    assert 'A1AU' not in data['heroes']['sniper']['abilities']
    assert ['A04P', 'A1AU'] in data['abilities'][data['heroes']['rubick']['abilities'][3]]['pairs']
rejected = []


def reject(label):
    try:
        build()
    except ValueError:
        rejected.append(label)
        return
    raise AssertionError(label)


for key, first, second in [
    ('YR1', 'SPELL_CHANNEL', 'SPELL_EFFECT'), ('SO3', '1093747029', '1093747030'),
    ('S13', 'UnitShareVision(P8I,p,true)', 'UnitShareVision(P8I,p,false)'),
    ('S13', 'GetOwningPlayer(P8I)', 'GetOwningPlayer(SFI)'), ('S13', '1697657170', '1697657171'),
    ('S13', '1093684809', '1093684808'), ('S13', 'P0I(GetLocalPlayer())==false', 'false'),
    ('S13', 'P8I,"overhead"', 'P8I,"origin"'), ('S13', 't,4,false', 't,5,false'), ('S13', 'SPELL_ENDCAST', 'SPELL_EFFECT'),
    ('SI3', 'UnitShareVision(P8I,p,false)', 'UnitShareVision(P8I,p,true)'),
    ('SI3', 'RemoveUnit(I01)', 'KillUnit(I01)'), ('SI3', 'DestroyEffect(FX)', 'DoNothing()'),
    ('SI3', '1110455880', '1110455881'), ('P25', '1093678160,1093747029', '1093678160,1093678160')
]:
    body = combat.function(key)
    assert first in body
    with patch.object(combat, 'jass', combat.jass.replace(body, body.replace(first, second))):
        reject(key + ' ' + first)
for obj, name, field, change in [
    (combat.ability_func, 'A04P', 'Missilespeed', '2400'), (combat.ability_func, 'A1AU', 'MissileHoming', '0'),
    (combat.tables['AbilityData'], 'A04P', 'DataA2', '507'), (combat.tables['AbilityData'], 'A04P', 'Dur3', '1'),
    (combat.tables['AbilityData'], 'A04P', 'BuffID1', 'B000'), (combat.tables['AbilityData'], 'A1AU', 'Rng1', '2200'),
    (combat.tables['AbilityData'], 'A0NI', 'targs1', 'hero,allies'), (combat.tables['AbilityData'], 'A0NI', 'BuffID1', 'B000')
]:
    with patch.dict(obj[name], {field: change}):
        reject(name + '.' + field)
report = {'passed': True, 'registered': '--registered' in sys.argv, 'map': identity, 'profile': profile, 'native': observed,
          'rejected': rejected, 'evidence': combat.store.archives[0].evidence, 'functions': combat.functions}
(out / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'registered': report['registered'], 'rejected': len(rejected), 'native': observed}))
