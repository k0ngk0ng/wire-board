import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sniper-63/take-aim'
temp = base / 'tmp/sniper-63/take-aim'
for folder in (out, temp):
    folder.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData, write_combat
from extract import slk

parser = argparse.ArgumentParser()
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--candidate', action='store_true')
mode.add_argument('--registered', action='store_true')
args = parser.parse_args()


def sha(data):
    return hashlib.sha256(data).hexdigest()


class SourceArchive(Archive):
    def read_range(self, offset, length):
        stem = f'{self.sha256}-{offset}-{length}'
        for shared in [base / 'cache/mpq', base / 'validation/sniper-62/take-aim/work/.local/dota/cache/mpq']:
            body, record = shared / (stem + '.bin'), shared / (stem + '.json')
            if not body.is_file() or not record.is_file():
                continue
            payload = body.read_bytes()
            meta = json.loads(record.read_bytes())
            if len(payload) == length and sha(payload) == meta['sha256'] and meta.get('evidence_id'):
                self.evidence[stem] = meta['evidence_id']
                return payload
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = root
store.sources = {}
store.archives = [SourceArchive(path, temp / 'reader') for path in [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / name for name in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]]
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
combat = CombatData(store)
assert sha(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
assert not store.contains('war3map.w3q') and not store.contains('war3map.w3u')
metadata = slk(combat.read(r'Units\UpgradeEffectMetaData.slk'))
assert [(metadata[k]['effectID'], metadata[k]['dataType'], metadata[k]['comment'], metadata[k]['type']) for k in ('atrb', 'atrm')] == [('ratr', 'Base', 'Attack Range', 'int'), ('ratr', 'Mod', 'Attack Range', 'int')]
upgrade = slk(combat.read(r'Units\UpgradeMetaData.slk'))
assert [upgrade[k]['field'] for k in ('gef1', 'gba1', 'gmo1', 'glvl')] == ['effect1', 'base1', 'mod1', 'maxlevel']
unit = slk(combat.read(r'Units\UnitMetaData.slk'))
assert [unit[k]['field'] for k in ('uaen', 'ua1r', 'urb1', 'uacq', 'upgr', 'upoi')] == ['weapsOn', 'rangeN1', 'RngBuff1', 'acquire', 'upgrades', 'points']
assert [key for key, value in combat.tables['UnitBalance'].items() if 'R005' in value.get('upgrades', '').split(',')] == ['Usyl']
assert [key for key, value in combat.tables['UnitAbilities'].items() if 'A03U' in value.get('heroAbilList', '').split(',')] == ['Usyl']
assert re.findall(r'Adds (\d+) range', combat.ability_strings['A03U']['Researchubertip']) == ['100', '200', '300', '400']
assert re.findall(r'rifle by (\d+)', combat.ability_strings['A03U']['Ubertip']) == ['100', '200', '300', '400']
native = combat.read(r'scripts\Blizzard.j').decode('latin1')
assert 'return GetUnitAbilityLevel(whichUnit, abilcode)' in native
assert 'call SetPlayerTechResearched(whichPlayer, techid, levels)' in native
from sniper_take_aim import attach_take_aim


def build():
    row = combat.ability('A03U')
    assets = set(combat.resources)
    attach_take_aim(combat, row)
    assert assets == combat.resources
    return row


ability = build()
profile = ability['takeAim']
assert profile == {'unit': 'Usyl', 'upgrade': 'R005', 'effect': 'ratr', 'baseRange': 550, 'acquireRange': 950, 'rangeBuffer': 250, 'baseBonus': 100, 'stepBonus': 100}
assert set(ability['scriptFunctions']) == set('QX1 QW1 QP1 WF1 YQ1 UMI ULI NK3 NL3'.split())
assert [row['rangeBonus'] for row in ability['levels']] == [100, 200, 300, 400]
assert [profile['baseRange'] + row['rangeBonus'] for row in ability['levels']] == [650, 750, 850, 950]
assert ability['kind'] == 'passive' and ability['hotkey'] == 'E'
assert all(not row['mana'] and not row['castRange'] and not row['cooldownMs'] for row in ability['levels'])
rejected = []


def reject(label, change):
    with change:
        try:
            build()
        except ValueError:
            rejected.append(label)
            return
    raise AssertionError(label)


scripts = {name: combat.function(name) for name in [*ability['scriptFunctions'], 'main']}
for name, old, new in [
    ('main', 'TriggerAddAction(t,function QP1)', 'TriggerAddAction(t,function WF1)'),
    ('QX1', 'IsUnitIllusion(GetTriggerUnit())==false', 'IsUnitIllusion(GetTriggerUnit())==true'),
    ('QW1', '1211117645', '1433631084'),
    ('QP1', 'HaveSavedBoolean(LY,600+GetUnitPointValue(PKI),87)==false', 'true'),
    ('QP1', 'call WF1(PKI)', 'call WF1(SFI)'),
    ('WF1', 'GetUnitPointValue(SFI)', 'GetUnitTypeId(SFI)'),
    ('WF1', '(WG1==26)', '(WG1==27)'),
    ('WF1', 'ExecuteFunc("YQ1")', 'ExecuteFunc("YP1")'),
    ('YQ1', 'EVENT_PLAYER_HERO_SKILL', 'EVENT_PLAYER_UNIT_ATTACKED'),
    ('YQ1', 'function NK3', 'function NL3'),
    ('YQ1', 'function NL3', 'function NK3'),
    ('UMI', 'MLI==16', 'MLI==15'),
    ('ULI', 'return true', 'return false'),
    ('NK3', '==1093677909', '!=1093677909'),
    ('NL3', '1378889781', '1378889782'),
    ('NL3', '1093677909', '1093677907'),
    ('NL3', 'GetTriggerUnit()', 'GetLearningUnit()'),
    ('NL3', 'GetOwningPlayer(GetLearningUnit())', 'GetLocalPlayer()'),
    ('NL3', 'SetPlayerTechResearchedSwap', 'AddPlayerTechResearched'),
]:
    assert old in scripts[name], (name, old)
    changed = scripts[name].replace(old, new, 1)
    reject(name + '/' + old, patch.object(combat, 'function', lambda k: changed if k == name else scripts[k]))
for table, ident, field, replacement in [
    ('UnitData', 'Usyl', 'points', '27'), ('UnitBalance', 'Usyl', 'upgrades', 'R006'),
    ('UnitAbilities', 'Usyl', 'heroAbilList', 'A04P,Aamk,A03S,A2ZO'),
    ('UnitWeapons', 'Usyl', 'weapsOn', '2'), ('UnitWeapons', 'Usyl', 'rangeN1', '551'),
    ('UnitWeapons', 'Usyl', 'acquire', '950.1'), ('UnitWeapons', 'Usyl', 'RngBuff1', '80'),
    ('AbilityData', 'A03U', 'code', 'AHbh'), ('AbilityData', 'A03U', 'levels', '3'),
    ('UpgradeData', 'R005', 'maxlevel', '5'), ('UpgradeData', 'R005', 'effect1', 'ratx'),
    ('UpgradeData', 'R005', 'effect2', 'ratr'), ('UpgradeData', 'R005', 'base1', '99'),
    ('UpgradeData', 'R005', 'mod1', '101'), ('UpgradeData', 'R005', 'inherit', '0'),
]:
    reject(table + '/' + field, patch.dict(combat.tables[table][ident], {field: replacement}))

raw = (base / 'assets/combat.json').read_bytes()
current = json.loads(raw)
assert current['heroes']['sniper']['range'] == 550
assert current['heroes']['sniper']['abilities'][2] == ability['id']
assert not combat.resources.difference(current['resources'])
if args.registered:
    assert current['abilities']['A03U'] == ability
    for key in ability['scriptFunctions']:
        assert combat.functions[key] == current['source']['functions'][key]
if args.candidate:
    current['abilities']['A03U'] = ability
    current['source']['functions'].update(combat.functions)
    write_combat(temp / 'combat.json', current)
    raw = (temp / 'combat.json').read_bytes()
members = [r'scripts\war3map.j', r'scripts\Blizzard.j', r'Units\UnitData.slk', r'Units\UnitWeapons.slk', r'Units\UnitAbilities.slk', r'Units\UnitBalance.slk', r'Units\UpgradeData.slk', r'Units\UpgradeEffectMetaData.slk', r'Units\UpgradeMetaData.slk', r'Units\UnitMetaData.slk']
report = {'passed': True, 'registered': args.registered, 'candidate': args.candidate, 'addedAssets': 0,
          'combat': sha(raw), 'map': store.archives[0].sha256, 'nativeRuntimeObserved': False,
          'ability': ability, 'rejected': rejected, 'members': {k: combat.members[k] for k in members},
          'functions': {k: combat.functions[k] for k in ability['scriptFunctions']}, 'evidence': {a.path.name: a.evidence for a in store.archives}}
(out / ('source-candidate.json' if args.candidate else 'source.json')).write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'registered': args.registered, 'rejected': len(rejected), 'profile': profile}))
