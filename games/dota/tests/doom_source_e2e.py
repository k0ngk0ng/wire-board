import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/doom'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class InputArchive(Archive):
    def read_range(self, offset, length):
        shared = ROOT / '.local/dota/cache/mpq'
        stem = f'{self.sha256}-{offset}-{length}'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            value = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(value) == length and sha(value) == metadata['sha256']:
                self.evidence[stem] = metadata['evidence_id']
                return value
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class Inputs(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        provided = ROOT / '.local/dota/provided/DotA v6.83d.w3x'
        paths = [provided if provided.is_file() else ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in names)]
        self.archives = [InputArchive(path, OUT) for path in paths]
        self.sources = {}


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    store = Inputs()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['mapSha256'] = store.archives[0].sha256
    report['scriptSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert 'call TriggerAddAction(t,function QP1)' in combat.function('main') and 'call WF1(PKI)' in combat.function('QP1')
    assert 'set DC0[64]=1430467634' in combat.function('ZE1')
    dispatch = combat.function('WF1').split('elseif(WG1==64)then\n')[1].split('elseif')[0]
    assert all('call ExecuteFunc("' + name + '")' in dispatch for name in ['KP1', 'KQ1', 'KU1', 'L01'])
    report['cases'].append('verified UC42 and four 6.83d trigger groups')
    from doom_data import build_doom
    bundle = build_doom(combat)
    spec = bundle['heroSpec']
    assert spec['key'] == 'doom' and spec['id'] == 'UC42' and spec['button'] == [2, 0] and spec['tavern'] == 'n0GK'
    assert spec['abilities'] == ['A10R', 'A1OP', 'A094', 'A0MU']
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Lucifer'] and hero['model'].endswith(r'doomguard\doomguard.mdx') and hero['portrait'] == hero['model']
    assert hero['attributeGainHundredths'] == {'STR': 320, 'AGI': 90, 'INT': 210}
    assert hero['attributeAbility']['id'] == 'A0NR' and all(hero['attributeAbility']['hiddenByRank'])
    assert [hero[k] for k in ['range', 'moveSpeed', 'baseAttackPointMs', 'castPointMs', 'projectile']] == [150, 290, 500, 300, None]
    abilities = bundle['abilities']
    slots = [abilities[ident] for ident in spec['abilities']]
    eat, earth, death, curse = slots
    assert [row['target'] for row in slots] == ['unit', 'none', 'unit', 'unit']
    assert [row['hotkey'] for row in slots] == list('ETVD')
    assert [row['button'] for row in slots] == [[n, 2] for n in range(4)]
    assert [[rank['mana'] for rank in row['levels']] for row in slots] == [[60] * 4, [60, 65, 70, 75], [110] * 4, [150, 200, 250]]
    assert [[rank['cooldownMs'] for rank in row['levels']] for row in slots] == [[70000, 60000, 50000, 40000], [60000, 55000, 50000, 45000], [8000] * 4, [100000] * 3]
    report['cases'].append('Lucifer, A0NR, skill slots and cooldown tables')
    expected = {
        'n0HX': ['A1OQ'], 'nomg': ['A1OR'], 'nfpu': ['A1OS', 'S00N'], 'nstl': ['A1OT'], 'nsat': ['A1OU'],
        'nsth': ['A1OV', 'A1OW'], 'n00S': ['A1OX', 'A1OY'], 'nkol': ['S00M'], 'nfsh': ['A1OZ', 'A2AG'],
        'ncnk': ['A1P0'], 'ngns': ['A1P1'], 'ngh1': ['A1P7', 'A1PA'], 'nowe': ['A1P3', 'A1P4'],
        'ndtw': ['A1P5', 'A1P6'], 'nwlg': ['A1OY'],
    }
    assert eat['grants'] == expected
    assert len(eat['removeIds']) == 21 and set(eat['removeIds']) == {i for ids in expected.values() for i in ids}
    assert all(ident in combat.tables['UnitBalance'] for ident in expected)
    assert eat['progressAbility'] == 'A10S' and eat['proxy']['id'] == 'e00E'
    assert eat['periodMs'] == 50 and eat['progressThresholds'] == [85, 70, 55, 40, 25, 10, 0]
    assert [rank['gold'] for rank in eat['levels']] == [25, 50, 75, 100]
    assert eat['effect']['model'].endswith('devoureffectart.mdx')
    assert eat['lightning']['type'] == 'SPLK' and eat['lightning']['durationMs'] == 500
    assert eat['removeAbility'] == 'Aetl' and eat['execution']['damage'] == 100000000
    assert eat['goldText']['colorRgba'] == [255, 220, 0, 255]
    report['cases'].append('TC4 exact 15-target 21-skill table, empty TJ4 branch, timed bonus, hidden execution and progress bars')
    controls = spec['auxiliaryAbilities']
    assert len(controls) == 22 and [row['command'] for row in controls] == list(range(5, 27))
    assert len({row['cooldownSlot'] for row in controls}) == 22 and all(row['rankSlot'] == 0 and row['fixedRank'] == 1 for row in controls)
    assert {row['abilityId'] for row in controls} == {'A10S', *eat['removeIds']}
    assert [abilities[ident]['target'] for ident in ['A1OQ', 'A1OR', 'A1OS', 'A1OT', 'A1OU', 'A1OV', 'A1OZ', 'A1P0', 'A1P4', 'A1P5', 'A1P6']] == ['unit', 'unit', 'none', 'unit', 'unit', 'point', 'unit', 'none', 'point', 'none', 'unit']
    assert all(abilities[i]['hotkey'] == 'F' for i in ['A1OQ', 'A1OR', 'A1OS', 'A1OT', 'A1OU', 'A1OV', 'A1OZ', 'A1P0', 'A1P4', 'A1P6'])
    assert abilities['A1P5']['hotkey'] == 'G' and abilities['A1P5']['button'] == [2, 1]
    assert abilities['A1OT']['lightning'][0]['type'] == 'MBUR' and abilities['A1OT']['nativeFields']['Area1'] == 'MBUR'
    assert [light['type'] for light in abilities['A1OQ']['lightning']] == ['CLPB', 'CLSB']
    assert abilities['A1OR']['frostMs'] == 4000 and abilities['A1OR']['armorHundredths'] == 800
    assert abilities['A1P6']['projectile']['speed'] == 1500 and abilities['A1P6']['levels'][0]['durationMs'] == 1750
    assert abilities['A1P4']['levels'][0]['durationMs'] == 40000
    assert abilities['A1P5']['levels'][0]['durationMs'] == 40000
    assert abilities['A1P1']['poisonMs'] == 20000 and abilities['A1P1']['levels'][0]['durationMs'] == 10000
    assert abilities['A1OY']['chanceBasisPoints'] == 2000 and abilities['A1OY']['multiplierBasisPoints'] == 20000
    assert eat['frostMoveBasisPoints'] == 3000 and eat['frostAttackBasisPoints'] == 2000
    assert set(bundle['summonedUnits']) == {'ntor', 'uske'}
    assert bundle['summonedUnits']['ntor']['moveSpeed'] == 125 and bundle['summonedUnits']['uske']['hp'] == 250
    report['cases'].append('original active and passive command cards, frost rules, summon data and four original lightning sheets')
    assert all(rank['damageHundredths'] == rank['regenHundredths'] for rank in earth['levels'])
    assert [rank['damageHundredths'] for rank in earth['levels']] == [1200, 1800, 2400, 3000]
    assert [rank['durationMs'] for rank in earth['levels']] == [10000, 12000, 14000, 16000]
    assert all(rank['moveBasisPoints'] == 1600 and rank['radius'] == 600 and rank['ownerRadius'] == 900 for rank in earth['levels'])
    assert earth['aura']['model'].endswith('aura_luci.mdx') and earth['damageArt']['model'].endswith('immolationreddamage.mdx')
    assert [rank['divisor'] for rank in death['levels']] == [6, 5, 4, 3]
    assert [rank['damageHundredths'] for rank in death['levels']] == [12500, 17500, 22500, 27500]
    assert death['exceptionLevel'] == 25 and death['bonusBasisPoints'] == 2000
    assert death['projectile']['model'] is None and death['projectile']['speed'] == 1500
    report['cases'].append('Scorched Earth four hidden books, native radius, LVL Death divisibility, explicit impact and missile speed')
    assert [rank['damageHundredths'] for rank in curse['levels']] == [2000, 3500, 5000]
    assert [rank['damageHundredths'] for rank in abilities['A0A2']['levels']] == [4000, 6000, 8000]
    assert all(rank['durationMs'] == 15000 and rank['castTimeMs'] == 200 for rank in curse['levels'])
    assert curse['buff']['id'] == 'B0HM' and abilities['A0A2']['buff']['id'] == 'BNdo'
    assert curse['scepter']['holderItem'] == 'I003' and curse['scepter']['ability'] == 'A0A2'
    assert [curse[k] for k in ['periodMs', 'checkPeriodMs', 'rangeLimit', 'outsideLimit']] == [1000, 100, 900, 160]
    assert curse['damageProfile']['damageType'] == 'DAMAGE_TYPE_UNIVERSAL' and curse['alternateMarkers'] == ['Aetl', 'B01N']
    report['cases'].append('normal Doom, Scepter upgrade and TR4 161st out-of-range poll across the 900 boundary')
    assert len(bundle['voiceFiles']) == 9 and bundle['explicitSounds']['doomTornado']['source']['label'] == 'TornadoLoop'
    for path in [hero['model'], hero['icon'], earth['aura']['model'], eat['effect']['model'], curse['buff']['model'], *bundle['voiceFiles']]:
        assert path in bundle['resources']
    for path in bundle['resources']:
        assert store.contains(path)
        combat.read(path)
    report['cases'].append('Pit Lord responses, Tornado loop, MPQ model references and texture closure')
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), voices=len(bundle['voiceFiles']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
