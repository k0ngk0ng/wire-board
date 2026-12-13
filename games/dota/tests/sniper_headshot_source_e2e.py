import hashlib
import json
from pathlib import Path
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sniper-63/headshot/source'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData


store = AssetStore(root)
assert store.archives[0].path == base / 'provided/DotA v6.83d.w3x'
combat = CombatData(store)
assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
from sniper_headshot import attach_headshot


def read():
    ability = combat.ability('A03S')
    attach_headshot(combat, ability)
    return ability


row = read()
profile = row['headshot']
assert [profile[k] for k in ['gateKey', 'gateActive', 'gateExpired', 'gateMs', 'watchMs', 'timeKey', 'removeMs']] == [4347, 1, 2, 100, 1500, 827, 510]
assert [profile[k] for k in ['excludedMarker', 'book', 'aura', 'marker', 'buff']] == ['A04R', 'A2YK', 'A2YL', 'A2YM', 'B0HD']
assert profile['excludedSlows'] == 'n027 u014 u015 u016 u01D u01E u01F u017 u019 u018 u01A u01B u01C'.split()
assert profile['damageProfile'] == {'attack': True, 'ranged': True, 'origin': 'script', 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL'}
assert set(row['scriptFunctions']) == set('YP1 S63 S53 SCI SBI S43 S33 P6I BJ1 S23'.split())
assert len(row['levels']) == 4
for i, rank in enumerate(row['levels'], 1):
    assert (rank['rank'], rank['damage'], rank['damageType']) == (i, 25 * i - 10, 'physical')
    assert (rank['chanceBasisPoints'], rank['moveSlowBasisPoints'], rank['attackSlowBasisPoints'], rank['durationMs']) == (4000, 10000, 10000, 500)

rejected = []


def reject(label, replacement):
    with replacement:
        try:
            read()
        except ValueError:
            rejected.append(label)
            return
    raise AssertionError(label)


scripts = {name: combat.function(name) for name in row['scriptFunctions']}
parse = scripts.__getitem__
for name, old, new in [
    ('YP1', 'EVENT_PLAYER_HERO_SKILL', 'EVENT_PLAYER_UNIT_ATTACKED'),
    ('S63', '==1 and IsUnitIllusion', '==2 and IsUnitIllusion'),
    ('S63', 'GetTriggerUnit())==false', 'GetTriggerUnit())==true'),
    ('S63', 'EVENT_PLAYER_UNIT_ATTACKED', 'EVENT_UNIT_DAMAGED'),
    ('S63', '(2),(GetTriggerUnit())', '(2),(GetAttacker())'),
    ('S53', 'GetAttacker()==P7I', 'GetAttacker()!=P7I'),
    ('S53', 'GetAttacker()==P7I', 'IsUnitEnemy(P8I,GetOwningPlayer(P7I)) and GetAttacker()==P7I'),
    ('S53', 'local unit P8I=GetTriggerUnit()', 'local unit P8I=GetAttacker()'),
    ('S53', '((4347))', '((4346))'),
    ('S53', 'UNIT_TYPE_STRUCTURE)==false', 'UNIT_TYPE_STRUCTURE)==true'),
    ('S53', '1093678162', '1093678161'),
    ('S53', 'GetRandomReal(0,100)<40', 'GetRandomReal(0,100)<=40'),
    ('S53', 'GetRandomReal(0,100)<40', 'GetRandomInt(0,100)<40'),
    ('S53', '4347,0.1', '4347,0.2'),
    ('S53', 'P8I,EVENT_UNIT_DAMAGED', 'P7I,EVENT_UNIT_DAMAGED'),
    ('S53', '1.5,false', '1.5,true'),
    ('S53', '1.5,false', '1.6,false'),
    ('S53', 'function S43', 'function S23'),
    ('S53', '(17),(P8I)', '(17),(P7I)'),
    ('SCI', '((S7I)),(1)', '((S7I)),(2)'),
    ('SCI', 't,M5I,false', 't,M5I,true'),
    ('SCI', '(14),(SDI)', '(13),(SDI)'),
    ('SBI', '(S5I),(33)', '(S5I),(34)'),
    ('SBI', '),(2))', '),(1))'),
    ('S43', '!=EVENT_UNIT_DAMAGED', '==EVENT_UNIT_DAMAGED'),
    ('S43', 'GetEventDamageSource()==P7I', 'GetEventDamageSource()==P8I'),
    ('S43', 'GetEventDamage()>0', 'GetEventDamage()>=0'),
    ('S43', 'call S33(P7I,P8I)', 'call S33(P8I,P7I)'),
    ('S33', 'GetUnitAbilityLevel(P7I,', 'GetUnitAbilityLevel(P8I,'),
    ('S33', 'SaveReal(LY,(GetHandleId(P7I)', 'SaveReal(LY,(GetHandleId(P8I)'),
    ('S33', '2,25*SUI-10', '1,25*SUI-10'),
    ('S33', '25*SUI-10', '25*SUI-11'),
    ('S33', 'BJ1(P8I)==false', 'BJ1(P8I)==true'),
    ('S33', '0.5+0.01', '0.5+0.02'),
    ('S33', 'TimerGetElapsed(M))+0.5', 'TimerGetElapsed(M))+0.6'),
    ('S33', 'IA1(P8I,1093818701)', 'IA1(P7I,1093818701)'),
    ('S33', '1093818699,false', '1093818699,true'),
    ('S23', '(827)', '(826)'),
    ('S33', 'TriggerRegisterDeathEvent(t,P8I)', 'TriggerRegisterDeathEvent(t,P7I)'),
    ('S33', '(2),(P8I)', '(2),(P7I)'),
    ('S23', 'EVENT_WIDGET_DEATH or', 'EVENT_WIDGET_DEATH and'),
    ('S23', 'Z7O<(', 'Z7O<=('),
    ('S23', '1110460484', '1110460483'),
    ('BJ1', '1848652343', '1848652342'),
    ('P6I', 'true,true,ATTACK_TYPE_HERO,DAMAGE_TYPE_NORMAL', 'true,false,ATTACK_TYPE_HERO,DAMAGE_TYPE_NORMAL'),
    ('P6I', 'ATTACK_TYPE_HERO,DAMAGE_TYPE_NORMAL', 'ATTACK_TYPE_HERO,DAMAGE_TYPE_MAGIC'),
]:
    original = parse(name)
    assert old in original, (name, old)
    modified = original.replace(old, new, 1)
    reject(name + '/' + old, patch.object(combat, 'function', lambda key: modified if key == name else parse(key)))
for ident, key, value in [
    ('A03S', 'code', 'Aasl'), ('A03S', 'DataA3', '35'), ('A03S', 'levels', '3'), ('A2YK', 'code', 'Aasl'), ('A2YK', 'DataA1', 'A2YM'),
    ('A2YL', 'code', 'Aslo'), ('A2YL', 'DataA1', '0'), ('A2YL', 'DataB1', '0'),
    ('A2YL', 'targs1', 'ground'), ('A2YL', 'BuffID1', 'BPSE'), ('A2YM', 'code', 'Aasl'),
]:
    reject(ident + '/' + key, patch.dict(combat.tables['AbilityData'][ident], {key: value}))
candidate = '--candidate' in sys.argv
raw = (base / ('tmp/sniper-63/headshot/probe/.local/dota/assets/combat.json' if candidate else 'assets/combat.json')).read_bytes()
current = json.loads(raw)
assert row == current['abilities']['A03S']
for name in row['scriptFunctions']:
    assert combat.functions[name] == current['source']['functions'][name]
assert not combat.resources.difference(current['resources'])
result = {'passed': True, 'candidate': candidate, 'map': store.archives[0].sha256, 'combat': hashlib.sha256(raw).hexdigest(),
          'evidence': {a.path.name: a.evidence for a in store.archives}, 'ability': row,
          'rejected': rejected, 'nativeRuntimeObserved': False, 'addedResources': 0}
(out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps({'passed': True, 'rejected': len(rejected)}))
