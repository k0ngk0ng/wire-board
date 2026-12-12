from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/puck'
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


class PuckArchive(Archive):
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


class PuckStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [PuckArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = PuckStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for name, expression in [('HI3', '0.025,true'), ('GU3', 'GetTriggerEvalCount(t)>120'), ('H13', 'KillUnit(CII[i])'), ('GQ3', 'GroupAddUnit(XK,GetEnumUnit())'), ('GV3', '425,Condition(function C61)'), ('GP3', 'String2OrderIdBJ("phaseshift")'), ('GN3', 'QX2>MKO'), ('GT3', 'IssueImmediateOrder(SFI,"phaseshiftoff")'), ('GK3', 'AddLightning("HWPB"'), ('GJ3', '>600 then'), ('GX3', 'SUI*50+50+100')]:
        assert expression in combat.function(name)
    report['checks'].append('verified user map and JASS dispatch')
    from puck_data import build_puck
    kit = build_puck(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'puck' and hero['id'] == 'N00B'
    assert hero['tavern'] == 'n008' and hero['button'] == [2, 0] and hero['castPointMs'] == 100
    assert hero['abilities'] == ['A0S9', 'A0SC', 'A0SB', 'A0S8']
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A0SA', 'rankSlot': 0, 'fixedRank': 1, 'cooldownSlot': 5}]
    definitions = kit['abilities']
    orb, rift, shift, coil = [definitions[key] for key in hero['abilities']]
    jaunt = definitions['A0SA']
    assert [value['hotkey'] for value in [orb, rift, shift, coil, jaunt]] == list('RWFCE')
    report['checks'].append('original Faerie Dragon and Jaunt command slot')
    assert orb['periodUs'] == 25000 and orb['steps'] == 120 and orb['stepFixed'] == 15 * 256
    assert orb['proxy']['id'] == 'h06O' and orb['proxy']['sight']['day'] == 800 and orb['radius'] == 250
    assert [rank['damageHundredths'] for rank in orb['levels']] == [7000, 14000, 21000, 28000]
    assert jaunt['levels'][0]['cooldownMs'] == 5000 and jaunt['button'] == [2, 1]
    assert rift['radius'] == 425 and rift['buff']['id'] == 'B08O'
    assert [rank['silenceMs'] for rank in rift['levels']] == [750, 1500, 2250, 3000]
    assert all(rank['silenceRadius'] == 400 for rank in rift['levels'])
    report['checks'].append('HI3, GU3, H13 and original A0SD silence')
    assert shift['marker'] == 'A04R' and shift['periodMs'] == 250 and shift['maxDisplacement'] == 125
    assert [rank['durationMs'] for rank in shift['levels']] == [750, 1500, 2250, 3250]
    assert [rank['invulnerableMs'] for rank in shift['levels']] == [1000, 1750, 2500, 3500]
    assert shift['cooldownKey'] == 4266 and shift['lockMs'] == 5900
    report['checks'].append('GP3 order, GN3 strict expiry and auto disable')
    assert coil['proxy']['id'] == 'e00U' and coil['radius'] == 400 and coil['breakDistance'] == 600
    assert coil['periodUs'] == 30000 and coil['lightning']['type'] == 'HWPB'
    assert coil['scepter']['ability'] == 'A1QP' and 'I0LV' in coil['scepter']['itemIds']
    for ident, duration, damage, stun in [('A0S8', 6000, [10000, 15000, 20000], [1500, 2250, 3000]), ('A1QP', 8000, [20000, 25000, 30000], [1500, 3000, 4500])]:
        ranks = definitions[ident]['levels']
        assert [rank['initialHundredths'] for rank in ranks] == [10000, 15000, 20000]
        assert [rank['breakHundredths'] for rank in ranks] == damage
        assert [rank['breakStunMs'] for rank in ranks] == stun
        assert all(rank['durationMs'] == duration and rank['initialStunMs'] == 500 for rank in ranks)
    report['checks'].append('Dream Coil native lightning, dummy levels and Scepter')
    resources = set(kit['resources'])
    assert all(value in resources for value in [hero['icon'], hero['model'], hero['portrait'], hero['projectile'], orb['proxy']['model'], coil['lightning']['texture'], shift['effect']['model'], rift['buff']['model']])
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
