from pathlib import Path
import hashlib
import json
import sys
import struct

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/keeper-of-the-light'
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


class KeeperArchive(Archive):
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


class KeeperStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [KeeperArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = KeeperStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    proof_path = ROOT / '.local/dota/validation/riki/native/blind-contract.json'
    proof = json.loads(proof_path.read_bytes())
    assert proof['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    for entry in proof['evidence']:
        original = (proof_path.parent / entry['file']).read_bytes()
        assert digest(original) == entry['sha256']
        assert json.loads(original)['evidence_id'] == entry['evidenceId']
    assert proof['consumer']['epsilonFloat32Bits'] == '0x3a83126f' and proof['uniformProof']['drawScale'] == 8388608
    assert proof['consumer']['drawsPerInvocation'] == 1

    def f32(value):
        return struct.unpack('<f', struct.pack('<f', value))[0]

    def bits(value):
        return struct.unpack('<I', struct.pack('<f', value))[0]

    probabilities = [f32(float(combat.tables['AbilityData']['A10W']['DataB' + str(rank)])) for rank in [1, 2, 3]]
    assert [bits(value) for value in probabilities] == [0x3f4ccccd] * 3
    decisions = []
    for draw in [6702497, 6702498, 6702499]:
        sample = f32(draw / proof['uniformProof']['drawScale'])
        difference = bits(abs(sample - probabilities[0]))
        decisions.append({'draw': draw, 'difference': hex(difference), 'miss': sample < probabilities[0] and difference >= 0x3a83126f})
    assert [item['miss'] for item in decisions] == [True, False, False]
    write('blind.json', {'probabilityFloat32Bits': hex(bits(probabilities[0])), 'cutoff': 6702498, 'decisions': decisions, 'consumerProofSha256': digest(proof_path.read_bytes()), 'source': combat.members['war3map.w3a'], 'nativeRuntimeObserved': False})
    report['checks'].append('A10W all three levels at the authenticated native blind threshold and its neighbors')
    for name, expression in [('WJ3', '0.5,true'), ('WV3', 'local integer WW3=2+SUI*2'), ('WE3', '1093679159,T82'), ('WC3', 'set AK=(50*SUI)*0.75'), ('W73', '(0.00050)*d'), ('W93', '0.1,true'), ('WS3', '75*GetUnitAbilityLevel'), ('X23', '0.2,true'), ('X43', '1093818450'), ('X03', '700,Condition(function CE1)'), ('WU3', '0.025,true'), ('WR3', 'UPI(x,y,150)'), ('WQ3', 'if NPI==16'), ('W13', 'GetEventDamage()>2'), ('W23', '9999,Condition(function CU1)'), ('W43', '(139)')]:
        assert expression in combat.function(name)
    report['checks'].append('verified supplied map and source dispatch')
    from keeper_of_the_light_data import build_keeper_of_the_light
    kit = build_keeper_of_the_light(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'keeperOfTheLight' and hero['id'] == 'Hblm'
    assert hero['button'] == [0, 1] and hero['tavern'] == 'n008' and hero['castPointMs'] == 300
    assert hero['attributeAbility']['id'] == 'A0NR'
    assert hero['abilities'] == ['A085', 'A10X', 'A112', 'A2XQ']
    defs = kit['abilities']
    light, leak, chakra, spirit = [defs[key] for key in hero['abilities']]
    assert [defs[key]['hotkey'] for key in hero['abilities']] == list('TECF')
    assert [value['command'] for value in hero['auxiliaryAbilities']] == [5, 6, 7, 8]
    assert [value['abilityId'] for value in hero['auxiliaryAbilities']] == ['A121', 'A10U', 'A11X', 'A2KM']
    assert hero['auxiliaryAbilities'][0]['immediateOrder']
    assert defs['A121']['button'] == [0, 2] and defs['A10U']['button'] == [0, 1] and defs['A11X']['button'] == [1, 1]
    report['checks'].append('original hero, alternate attribute ability and auxiliary command mapping')
    assert light['chargePeriodMs'] == 500 and light['chargeProxy'] == 'u00J' and light['spiritProxy'] == 'h06Z'
    assert light['visionProxy'] == 'h06M' and light['visionDurationMs'] == 7000 and light['spiritOpacityByte'] == 75
    assert [level['chargeSteps'] for level in light['levels']] == [4, 6, 8, 10]
    assert [level['channelMs'] for level in light['levels']] == [2000, 3000, 4000, 5000]
    wave = light['wave']
    assert wave['id'] == 'A087' and wave['speed'] == 1050 and wave['proxy'] == 'e00E' and wave['distance'] == 1200
    assert wave['initialRadius'] == wave['finalRadius'] == 350
    assert wave['damageHundredths'] == [rank * 5000 for rank in range(1, 11)]
    assert wave['projectile']['model'] == r'war3mapimported\illuminate.mdx'
    assert wave['healRadius'] == 375 and wave['healSteps'] == 19 and wave['healStepFixed'] == 105 * 256
    assert wave['healPeriodMs'] == 100 and wave['healPerChargeHundredths'] == 3750
    report['checks'].append('timed Illuminate, projectile levels and separate healing wave')
    assert leak['periodMs'] == 100 and leak['maxDisplacement'] == 300 and leak['drainBasisPointsPerUnit'] == 5
    assert [rank['ticks'] for rank in leak['levels']] == [50, 60, 70, 80]
    assert [rank['stunMs'] for rank in leak['levels']] == [1500, 2000, 2500, 3000]
    assert [rank['buff'] for rank in leak['levels']] == ['B09M', 'B09N', 'B09O', 'B09L']
    assert [rank['drainAbility'] for rank in leak['levels']] == ['A10Z', 'A111', 'A10Y', 'A110']
    assert [rank['restoreHundredths'] for rank in chakra['levels']] == [7500, 15000, 22500, 30000]
    report['checks'].append('Mana Leak native markers, exact stun levels and Chakra Magic restore')
    assert spirit['active'] == 'A11T' and spirit['buff']['id'] == 'B0AA'
    assert [rank['mana'] for rank in defs['A11T']['levels']] == [100, 100, 100]
    assert [rank['cooldownMs'] for rank in defs['A11T']['levels']] == [80000, 70000, 60000]
    assert [rank['durationMs'] for rank in defs['A11T']['levels']] == [40000] * 3
    assert [form['id'] for form in spirit['forms']] == ['H06X', 'H06Y', 'H06W']
    assert spirit['scepter']['holderItem'] == 'I00D' and 'I0LV' in spirit['scepter']['itemIds']
    assert spirit['scepter']['upgrade'] == 'A0TL' and spirit['scepter']['ability'] == 'A2XR'
    assert spirit['scepter']['passive'] == 'A2KM' and defs['A2KM']['kind'] == 'passive'
    assert spirit['scepter']['visionProxy'] == 'o01A' and spirit['scepter']['periodMs'] == 200
    assert kit['summonedUnits']['o01A']['model'] is None and kit['summonedUnits']['o01A']['sight']['day'] == 1200
    assert spirit['dayStart'] == 2400 and spirit['dayEnd'] == 7200
    report['checks'].append('real Spirit Form command replaces the research-only shell and permanent Scepter uses the flying sight proxy')
    assert spirit['recalls'] == ['A10U', 'A11Y', 'A11Z'] and spirit['blinds'] == ['A11X', 'A11V', 'A11W']
    assert [defs[key]['levels'][0]['delayMs'] for key in spirit['recalls']] == [5000, 4000, 3000]
    assert [defs[key]['levels'][0]['cooldownMs'] for key in spirit['blinds']] == [20000, 16000, 12000]
    recall, blind = defs['A10U'], defs['A11X']
    assert recall['damageThresholdHundredths'] == 200 and recall['lockKey'] == 4410 and recall['lockMs'] == 1000
    assert recall['disableHelpKey'] == 139 and recall['searchRadius'] == 9999
    assert blind['proxy'] == 'h06P' and blind['radius'] == 700 and blind['delayMs'] == 400
    assert blind['pushPeriodUs'] == 25000 and blind['pushSteps'] == 16 and blind['pushStepFixed'] == 25 * 256
    assert blind['treeRadius'] == 150 and blind['buff']['id'] == 'B09K' and blind['blindAbility'] == 'A10W'
    assert [defs[key]['levels'][0]['durationMs'] for key in spirit['blinds']] == [4000, 5000, 6000]
    assert all(defs[key]['levels'][0]['missBasisPoints'] == 8000 for key in spirit['blinds'])
    report['checks'].append('three physical Recall and Blinding Light command variants and native blind profile')
    resources = set(kit['resources'])
    assert all(path in resources for path in [hero['icon'], hero['model'], hero['portrait'], hero['projectile'], wave['projectile']['model'], spirit['forms'][0]['model'], blind['buff']['model'], recall['targetEffect']['model'], leak['drainEffect']['model']])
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
