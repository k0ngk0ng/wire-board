from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/storm-spirit'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero
from extract import model_dependencies


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class StormSpiritArchive(Archive):
    def read_range(self, offset, length):
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = ROOT / '.local/dota/cache/mpq'
        body = cache / (key + '.bin')
        record = cache / (key + '.json')
        if body.is_file() and record.is_file():
            data = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(data) == length and digest(data) == metadata['sha256']:
                self.evidence[key] = metadata['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class StormSpiritStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [StormSpiritArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = StormSpiritStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for name, expression in [('DJ3', '0.5,true'), ('DY3', '235,Condition(function ULI)'), ('DV3', '285,Condition(function CA1)'), ('E13', '0.05,true'), ('EI3', '10+10*SUI'), ('E03', 'IsUnitIllusion(GetTriggerUnit())==false'), ('DT3', '2.5,false'), ('DN3', 'GetEventDamageSource()==P7I'), ('E93', '15+0.07*'), ('E73', '0.04,true'), ('E33', '12+0.007*'), ('E23', 'BYI*(BWI*4+4)/100')]:
        assert expression in combat.function(name)
    report['checks'].append('verified user map and JASS dispatch')
    from storm_spirit_data import build_storm_spirit
    kit = build_storm_spirit(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'stormSpirit' and hero['id'] == 'H00S'
    assert hero['tavern'] == 'n008' and hero['button'] == [1, 2] and hero['castPointMs'] == 300
    assert hero['abilities'] == ['A14P', 'A14R', 'A0QW', 'A14O']
    assert hero['projectile'] == r'war3mapimported\bluemissile.mdx'
    definitions = kit['abilities']
    remnant, vortex, overload, ball = [definitions[key] for key in hero['abilities']]
    assert [value['hotkey'] for value in definitions.values()] == list('REVG')
    assert [value['target'] for value in definitions.values()] == ['none', 'unit', 'passive', 'unit-or-point']
    assert overload['kind'] == 'passive'
    report['checks'].append('hero, tavern, hotkeys, target modes and missile')
    assert remnant['periodMs'] == 500 and remnant['armTicks'] == 2
    assert remnant['durationMs'] == 12000 and remnant['opacityByte'] == 100 and remnant['proxy'] == 'h07F'
    assert remnant['triggerRadius'] == 235 and remnant['radius'] == 285
    assert [rank['damageHundredths'] for rank in remnant['levels']] == [14000, 18000, 22000, 26000]
    assert len(remnant['allowedAncientTypes']) == 8 and remnant['excludedMarker'] == 'A04R'
    report['checks'].append('static remnant arming, trigger, blast and lifetime')
    assert vortex['proxy'] == 'u00X' and vortex['leash'] == 'A14Q' and vortex['lightning']['type'] == 'CLPB'
    assert vortex['targetBuff']['id'] == 'B0AD' and vortex['soundBuff']['id'] == 'B0AE'
    assert vortex['slow']['id'] == 'A14S' and vortex['slow']['buff']['id'] == 'B0AF'
    assert vortex['slow']['moveBasisPoints'] == 5000 and vortex['slow']['durationMs'] == 3000
    assert vortex['periodMs'] == 50 and vortex['stepFixed'] == 1280 and vortex['snapDistanceSquared'] == 100
    assert [rank['steps'] for rank in vortex['levels']] == [20, 30, 40, 50]
    assert [rank['durationMs'] for rank in vortex['levels']] == [1000, 1500, 2000, 2500]
    assert vortex['excludedType'] == 'n00L' and vortex['slow']['proxy'] == 'e00E'
    report['checks'].append('vortex drag, native leash, lightning and self-slow')
    assert overload['radius'] == 300 and overload['windowMs'] == 2500 and overload['chargeKey'] == 4264
    assert sorted(overload['triggers']) == ['A14O', 'A14P', 'A14R']
    assert [rank['damageHundredths'] for rank in overload['levels']] == [3000, 5000, 7000, 9000]
    assert overload['slow']['id'] == 'A0S5' and overload['slow']['buff']['id'] == 'B08B'
    assert overload['slow']['moveBasisPoints'] == 8000 and overload['slow']['attackBasisPoints'] == 5000
    assert overload['slow']['durationMs'] == 600 and overload['slow']['unitDurationMs'] == 600
    assert [entry['attachment'] for entry in overload['hands']] == ['right hand', 'left hand']
    report['checks'].append('overload charge, attack window, native debuffs and audience effects')
    assert ball['periodUs'] == 40000 and ball['tailAfter'] == 25 and ball['treeRadius'] == 75
    assert ball['proxy'] == 'o010' and ball['tailProxy'] == 'H07G' and ball['lightning']['type'] == 'FORK'
    assert ball['initialHundredths'] == 1500 and ball['initialBasisPoints'] == 700
    assert ball['travelHundredths'] == 1200 and ball['travelBasisPoints'] == 70 and ball['travelDistance'] == 100
    assert ball['minRemainingHundredths'] == 1000 and ball['endBelowHundredths'] == 100
    assert [rank['step'] for rank in ball['levels']] == [50, 75, 100]
    assert [rank['radius'] for rank in ball['levels']] == [150, 225, 300]
    assert [rank['damagePer100Hundredths'] for rank in ball['levels']] == [800, 1200, 1600]
    assert ball['errorText'] == 'Not enough mana'
    report['checks'].append('ball lightning substeps, fractional mana, profiles and distance damage')
    resources = set(kit['resources'])
    assert all(value in resources for value in [hero['icon'], hero['model'], hero['portrait'], hero['projectile'], vortex['lightning']['texture'], ball['lightning']['texture'], ball['tailEffect']['model'], remnant['pulseEffect']['model'], vortex['targetBuff']['model']])
    assert all(value['model'] in resources for value in kit['summonedUnits'].values())
    assert kit['explicitSounds']['stormSpiritVortex']['source']['label'] == 'AerialShacklesLoop'
    for resource in resources:
        body = combat.read(resource)
        if resource.endswith('.mdx'):
            assert {combat.resource(path) for path in model_dependencies(body)} - {None} <= resources
    report.update(resources=len(resources), models=len(kit['resourceModels']), sources=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['checks'].append('verified model, texture and sound dependencies')
    write('data.json', {'hero': hero, **kit})
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in store.archives}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'resources': report['resources']}))
