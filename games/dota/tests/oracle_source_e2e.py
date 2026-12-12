from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/oracle'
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


class OracleArchive(Archive):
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


class OracleStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [OracleArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = OracleStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for name, expression in [('C16', 'GetUnitX(GetSpellTargetUnit())'), ('CO6', 'EVENT_PLAYER_UNIT_SPELL_EFFECT'), ('BQ6', '215+25,Condition(function CA1)'), ('BP6', 'IssueTargetOrder(KXI,"purge"'), ('C26', '0.5*GetEventDamage()'), ('C36', '2+SUI,false'), ('C56', 'NPI>9'), ('C66', 'UNIT_STATE_LIFE)/0.75-10'), ('CE6', '0.02,true'), ('C86', 'KO2>(SUI+6)*50'), ('RSI', '2<d and d<3000'), ('P6I', 'elseif P9I==6 then')]:
        assert expression in combat.function(name)
    report['checks'].append('verified original English map, Oracle dispatch and JASS damage branches')
    from oracle_data import build_oracle
    kit = build_oracle(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'oracle' and hero['id'] == 'N0MD'
    assert hero['button'] == [3, 1] and hero['tavern'] == 'n0GJ' and hero['castPointMs'] == 300
    assert hero['abilities'] == ['A2QT', 'A2T5', 'A2SG', 'A2TF']
    assert hero['model'] == r'units\human\priest\priest_v1.mdx' and hero['range'] == 620
    defs = kit['abilities']
    fortune, edict, flames, promise = [defs[key] for key in hero['abilities']]
    assert [defs[key]['hotkey'] for key in hero['abilities']] == list('TFER')
    assert all(defs[key]['target'] == 'unit' for key in hero['abilities'])
    report['checks'].append('original hero, command slots, hotkeys, attack and spell cast points')
    assert fortune['radius'] == 240 and fortune['proxy'] == 'e00E' and fortune['sightProxy'] == 'o00Z'
    assert fortune['sightDurationMs'] == 500 and kit['summonedUnits']['o00Z']['sight']['day'] == 600
    assert fortune['maxMs'] == 3000 and fortune['ranksPerSecond'] == 2
    assert fortune['purge'] == 'A2T2' and fortune['buff']['id'] == 'B0GT'
    assert fortune['purgeDurationsMs'] == [500, 1000, 1500, 2000, 2500, 3000]
    assert fortune['effectDurationMs'] == 3000 and fortune['excludedMarker'] == 'A04R'
    assert [rank['channelMs'] for rank in fortune['levels']] == [2600] * 4
    assert [rank['damageHundredths'] for rank in fortune['levels']] == [7500, 15000, 22500, 30000]
    report['checks'].append('Fortune cast-start clock, visibility, half-second purge and end-cast splash')
    assert edict['resistance'] == 'A2T4' and edict['resistanceClass'] == 'AIdd'
    assert edict['damageTakenBasisPoints'] == 0 and edict['nativeDataEMissing']
    assert edict['disarm'] == 'Abun' and edict['counterKey'] == 790
    assert edict['extraDamageBasisPoints'] == 5000 and edict['damageProfile']['attackType'] == 'ATTACK_TYPE_HERO'
    assert [rank['durationMs'] for rank in edict['levels']] == [3000, 4000, 5000, 6000]
    assert [edict[name]['attachment'] for name in ['effect', 'overhead']] == ['origin', 'overhead']
    report['checks'].append('Fate disarm counter, AIdd field absence plus original tooltip and separately sourced P6I mode 3')
    assert flames['periodMs'] == 1000 and flames['pulses'] == 10 and flames['purge'] == 'A2T2'
    assert flames['heroFactorBasisPoints'] == 7500 and flames['allyMarginHundredths'] == 1000
    assert [rank['damageHundredths'] for rank in flames['levels']] == [9000, 18000, 27000, 36000]
    assert [rank['healHundredths'] for rank in flames['levels']] == [1100, 2200, 3300, 4400]
    report['checks'].append('Purifying Flames ally life guard, ten actual ticks and explicit purge')
    assert promise['periodUs'] == 20000 and promise['healingFactor'] == 2
    assert promise['invisibility'] == ['A2T0', 'A2SZ'] and promise['fadeMs'] == 10
    assert promise['minimumDamageHundredths'] == 200 and promise['maximumDamageHundredths'] == 300000
    assert promise['minimumLifeHundredths'] == 100 and promise['survivalHundredths'] == 200
    assert promise['executeProxy'] == 'e00E' and promise['executeProfile']['damage'] == 100000000
    assert promise['noHealKey'] == 4298 and promise['graveKey'] == 2485
    assert len(promise['purgeIds']) == 139 and len(promise['dynamicIds']) == 40
    assert 'BPSE' in promise['purgeIds'] and promise['removedBuff'] == 'B09Y'
    assert [rank['evaluations'] for rank in promise['levels']] == [350, 400, 450]
    assert [rank['settlementUs'] for rank in promise['levels']] == [7040000, 8040000, 9040000]
    report['checks'].append('False Promise cleanse sets, Apiv, damage gates, native life guard, repayment and kill proxy')
    resources = set(kit['resources'])
    assert all(path in resources for path in [hero['icon'], hero['model'], hero['portrait'], hero['projectile'], fortune['areaEffect']['model'], fortune['effect']['model'], edict['effect']['model'], edict['overhead']['model'], flames['effect']['model'], promise['effect']['model']])
    for resource in resources:
        content = combat.read(resource)
        if resource.endswith('.mdx'):
            assert {combat.resource(dep) for dep in model_dependencies(content)} - {None} <= resources
    report.update(resources=len(resources), models=len(kit['resourceModels']), sources=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['checks'].append('model, effect, texture and sound dependency closure')
    write('data.json', {'hero': hero, **kit})
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in store.archives}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'resources': report['resources']}))
