import hashlib
import json
from pathlib import Path
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sniper-60/source'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData


def digest(data):
    return hashlib.sha256(data).hexdigest()


store = AssetStore(root)
assert store.archives[0].path == base / 'provided/DotA v6.83d.w3x'
combat = CombatData(store)
assert digest(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
from sniper_shrapnel import attach_shrapnel


def read():
    row = combat.ability('A2ZO')
    attach_shrapnel(combat, row)
    return row


row = read()
assert row['runtimeAbilities'] == ['A2ZR', 'A2ZQ', 'A064', 'A2ZP']
assert (row['maxCharges'], row['chargeRestoreMs'], row['order']) == (3, 40000, 'blizzard')
profile = row['shrapnel']
assert [profile[k] for k in ['chargePeriodMs', 'visionMs', 'visionRadius', 'overlapMs', 'slowId', 'slowBuff', 'excludedMarker']] == [1000, 9400, 360, 1100, 'A19F', 'B0BB', 'A04R']
assert profile['allowedAncientTypes'] == 'n004 n01G n01C n018 e00K e00I e00L e01J'.split()
assert profile['damageProfile'] == {'attack': True, 'ranged': True, 'origin': 'script', 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
assert len(row['levels']) == 4
for i, rank in enumerate(row['levels'], 1):
    assert rank['rank'] == i and rank['mana'] == 50 and rank['cooldownMs'] == 0
    assert (rank['castRange'], rank['targetRadius'], rank['aoe']) == (1800, 450, 475)
    assert (rank['initialDelayMs'], rank['tickPeriodMs'], rank['ticks'], rank['damagePerSecond']) == (800, 1000, 10, i * 12)
    assert (rank['moveSlowBasisPoints'], rank['slowDurationMs']) == (1000 + i * 500, 2000)
assert len(row['artillery']['impacts']) == 9 and row['artillery']['count'] == 10 and row['artillery']['delayMs'] == 500
assert row['artillery']['model'] == r'abilities\weapons\boatmissile\boatmissile.mdx'
raw = (base / 'assets/combat.json').read_bytes()
current = json.loads(raw)
original = current['abilities']['A2ZO']
assert row['artillery'] == original['artillery'] and row['effects'] == original['effects']
assert not combat.resources.difference(current['resources'])
if 'shrapnel' in original:
    assert original == row
    for key in row['scriptFunctions']:
        assert combat.functions[key] == current['source']['functions'][key]

rejected = []


def reject(label, replacement):
    with replacement:
        try:
            read()
        except ValueError:
            rejected.append(label)
            return
    raise AssertionError(label)


parse = combat.function
for name, old, new in [
    ('YT1', 'EVENT_PLAYER_UNIT_SPELL_EFFECT', 'EVENT_PLAYER_UNIT_SPELL_CAST'),
    ('YT1', 'DSI[3]', 'DSI[1]'),
    ('S03', 'IsUnitIllusion(GetTriggerUnit())==false', 'true'),
    ('NU3', 'TimerEvent(t,1,true)', 'TimerEvent(t,1,false)'),
    ('NP3', 'JGO<NQ3', 'JGO<=NQ3'),
    ('NP3', 'set NPI=40', 'set NPI=41'),
    ('NR3', '1093818962', '1093818961'),
    ('NT3', '9.4,x,y,360', '9.3,x,y,360'),
    ('NT3', '9.4,x,y,360', '9.4,x,y,475'),
    ('NT3', '0.4,true', '0.45,true'),
    ('I41', 'FOG_OF_WAR_VISIBLE', 'FOG_OF_WAR_FOGGED'),
    ('I21', 'FogModifierStop', 'Unused'),
    ('NS3', 'TriggerEvaluate(t)', 'TriggerExecute(t)'),
    ('NS3', 'GetTriggerEvalCount(t)==1', 'GetTriggerEvalCount(t)==2'),
    ('NN3', '450+25', '450+0'),
    ('NN3', 'SUI*12', 'SUI*13'),
    ('NN3', 'GetTriggerEvalCount(t)==10', 'GetTriggerEvalCount(t)==11'),
    ('NM3', '==DQI or', '==DQI and'),
    ('NM3', '>(1.1+', '>=(1.1+'),
    ('NM3', 'GetEnumUnit(),1,DPI', 'GetEnumUnit(),2,DPI'),
    ('NM3', '"slow"', '"stop"'),
    ('CZ1', '1093678162', '1093678161'),
    ('CI1', '1848651828', '1848651827'),
    ('P6I', 'DAMAGE_TYPE_FIRE', 'DAMAGE_TYPE_MAGIC'),
]:
    script = parse(name)
    assert old in script, (name, old)
    modified = script.replace(old, new, 1)
    reject(name + '/' + old, patch.object(combat, 'function', lambda key: modified if key == name else parse(key)))
for ident, key, value in [
    ('A19F', 'Dur1', '1'), ('A19F', 'HeroDur2', '1'), ('A19F', 'DataA3', '0.3'), ('A19F', 'BuffID4', 'B000'),
    ('A19F', 'targs1', 'air'), ('A2ZP', 'Area1', '475'), ('A064', 'Rng1', '900'), ('A2ZQ', 'Cost1', '15'),
]:
    reject(ident + '/' + key, patch.dict(combat.tables['AbilityData'][ident], {key: value}))
result = {'passed': True, 'registered': 'shrapnel' in original, 'map': store.archives[0].sha256, 'combat': digest(raw),
          'evidence': {a.path.name: a.evidence for a in store.archives}, 'profile': profile, 'levels': row['levels'],
          'rejected': rejected, 'nativeRuntimeObserved': False, 'addedResources': 0}
for key, value in [('data', row), ('result', result)]:
    (out / (key + '.json')).write_text(json.dumps(value, indent=2) + '\n')
print(json.dumps({'passed': True, 'registered': result['registered'], 'rejected': len(rejected)}))
