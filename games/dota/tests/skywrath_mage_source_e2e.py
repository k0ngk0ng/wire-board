from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/skywrath-mage'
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


class SkyArchive(Archive):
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


class SkyStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SkyArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = SkyStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for body, expression in [('IQ6', 'NNI(GetSpellTargetUnit())==false'), ('IP6', '1747993681,"IR6",500,false'), ('IR6', '40+20*SUI+1.6*GetHeroInt(P7I,true)'), ('O36', '1600+25,Condition(function D11)'), ('O16', 'IssueImmediateOrder(I01,"thunderclap")'), ('OI6', 'UNIT_TYPE_HERO'), ('O06', 'local real M5I=2+SUI'), ('IW6', 'GetTriggerEvalCount(t)>22'), ('IX6', 'TriggerRegisterTimerEvent(t,0.1,true)'), ('IV6', '((200+400*JXI)/JWI)/22')]:
        assert expression in combat.function(body)
    report['checks'].append('verified supplied script callbacks')
    from skywrath_mage_data import build_skywrath_mage
    kit = build_skywrath_mage(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'skywrathMage' and hero['id'] == 'H0DO'
    assert hero['tavern'] == 'n0GJ' and hero['button'] == [2, 1] and hero['castPointMs'] == 100
    assert hero['abilities'] == ['A2BE', 'A2IT', 'A2HN', 'A2BG']
    bolt, shot, seal, flare = [kit['abilities'][name] for name in hero['abilities']]
    assert [value['hotkey'] for value in [bolt, shot, seal, flare]] == list('CTRE')
    report['checks'].append('original tavern, slots and commands')
    for skill, proxy, speed, radius in [(bolt, 'h0DQ', 500, 325), (shot, 'h0E6', 800, 400)]:
        assert skill['projectile']['id'] == proxy and skill['speed'] == speed and skill['periodUs'] == 30000
        assert skill['projectile']['sight'] == {'day': radius, 'night': radius}
        assert skill['projectile']['defaultFlyHeightFixed'] == 65 * 256
        assert skill['stepFixed'] == speed * 30 * 256 // 1000 and not skill['disjointable']
    assert [level['baseDamageHundredths'] for level in bolt['levels']] == [6000, 8000, 10000, 12000]
    assert bolt['intelligenceHundredths'] == 160
    assert shot['searchRadius'] == 1625 and shot['clap']['id'] == 'A2IU' and shot['proxyId'] == 'e00E'
    assert [level['moveSlowBasisPoints'] for level in shot['levels']] == [3000, 3500, 4000, 4500]
    assert [level['damageHundredths'] for level in shot['levels']] == [6000, 12000, 18000, 24000]
    assert all(level['impactRadius'] == 200 and level['slowMs'] == 4000 for level in shot['levels'])
    report['checks'].append('IJ1/ID1 projectiles and original clap proxy')
    assert [level['book'] for level in seal['levels']] == ['A2HX', 'A2I0', 'A2HY', 'A2HZ']
    assert [level['passive'] for level in seal['levels']] == ['A2HV', 'A2HW', 'A2HU', 'A2HT']
    assert [level['damageTakenBasisPoints'] for level in seal['levels']] == [13000, 13500, 14000, 14500]
    assert seal['buff']['id'] == 'B0FT' and seal['buff']['attachment'] == 'overhead'
    report['checks'].append('ANso and hidden Aspb to AIdd chain')
    assert [level['damage'] for level in flare['levels']] == [600, 1000, 1400]
    assert flare['searchRadius'] == 195 and flare['periodUs'] == 100000 and flare['pulses'] == 22
    assert flare['scepter']['ability'] == 'A2TU' and 'I0PT' in flare['scepter']['itemIds']
    assert [level['cooldownMs'] for level in kit['abilities']['A2TU']['levels']] == [20000, 10000, 0]
    assert flare['effect']['model'] == r'war3mapimported\divinewrathtarget.mdx'
    assert kit['explicitSounds'][flare['soundKey']]['paths'] == [r'abilities\spells\demon\rainoffire\rainoffiretarget2.wav']
    report['checks'].append('22 integer split pulses, Scepter and JYI sound')
    resources = set(kit['resources'])
    assert all(value in resources for value in [hero['icon'], hero['model'], hero['projectile'], bolt['projectile']['model'], shot['projectile']['model'], shot['buff']['model'], seal['buff']['model'], flare['effect']['model']])
    for resource in resources:
        raw = combat.read(resource)
        if resource.endswith('.mdx'):
            assert {combat.resource(path) for path in model_dependencies(raw)} - {None} <= resources
    report.update(resources=len(resources), models=len(kit['resourceModels']), sources=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['checks'].append('original model texture dependencies')
    write('data.json', {'hero': hero, **kit})
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in store.archives}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'resources': report['resources']}))
