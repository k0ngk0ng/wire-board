import hashlib
import json
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/night-stalker'
OUT.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def bits(value):
    return struct.unpack('>I', struct.pack('>f', value))[0]


class EvidenceArchive(Archive):
    def read_range(self, offset, length):
        shared = ROOT / '.local/dota/cache/mpq'
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        body = shared / (key + '.bin')
        metadata = shared / (key + '.json')
        if body.is_file() and metadata.is_file():
            data = body.read_bytes()
            record = json.loads(metadata.read_bytes())
            if len(data) == length and digest(data) == record['sha256']:
                self.evidence[key] = record['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(exist_ok=True, parents=True)
        return super().read_range(offset, length)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        archives = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        supplied = ROOT / '.local/dota/provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else ROOT / '.local/dota/research/DotA v6.83d.w3x'
        paths = [english, *(ROOT / '.local/dota/source' / name for name in archives)]
        self.archives = [EvidenceArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    combat = CombatData(SourceStore())
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert digest(script) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = str(combat.store.archives[0].path.relative_to(ROOT))
    report['scriptSha256'] = digest(script)
    localized = ROOT / '.local/dota/provided/DotA v6.83d CN.w3x'
    if localized.is_file():
        variant = EvidenceArchive(localized, ROOT)
        assert variant.read(r'scripts\war3map.j') == script
        report['localizedMapSha256'] = variant.sha256
        report['cases'].append('Provided English and Chinese maps share byte-identical war3map.j')
    directory = ROOT / '.local/dota/validation/riki/native'
    proof = json.loads((directory / 'blind-contract.json').read_bytes())
    for entry in proof['evidence']:
        body = (directory / entry['file']).read_bytes()
        assert digest(body) == entry['sha256'] and json.loads(body)['evidence_id'] == entry['evidenceId']
    assert proof['consumer']['epsilonFloat32Bits'] == '0x3a83126f' and proof['uniformProof']['drawScale'] == 8388608
    probability = float(combat.tables['AbilityData']['A08C']['DataB5'])
    assert bits(probability) == 0x3dcccccd
    decisions = []
    for draw in [830472, 830473, 830474]:
        difference = bits(abs(draw / 8388608 - probability))
        decisions.append({'draw': draw, 'absoluteDifferenceFloat32Bits': hex(difference), 'miss': difference >= 0x3a83126f and bits(draw / 8388608) < bits(probability)})
    assert [value['absoluteDifferenceFloat32Bits'] for value in decisions] == ['0x3a831340', '0x3a830f40', '0x3a830b40']
    assert [value['miss'] for value in decisions] == [True, False, False]
    write('day-blind.json', {'probabilityFloat32Bits': '0x3dcccccd', 'cutoff': 830473, 'decisions': decisions, 'consumerProofSha256': digest((directory / 'blind-contract.json').read_bytes()), 'source': combat.members['war3map.w3a'], 'nativeRuntimeObserved': False})
    report['cases'].append('A08C rank five original f32 and authenticated channel 2 cutoff equality and neighbors')
    engine = (ROOT / '.local/dota/source/Game.dll').read_bytes()
    assert digest(engine) == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert engine[0xdd950:0xdd956] == bytes.fromhex('b874634941c3')
    assert engine[0xdd9d0:0xdd9d6] == bytes.fromhex('b874634958c3')
    assert struct.unpack_from('<I', engine, 0x8c1ea4 + 0x3c0)[0] == 0x6f109eb0
    assert struct.unpack_from('<I', engine, 0x8b5d74 + 0x0c)[0] == 0x6f0f56d0
    hashes = [(0x109eb0, 0x109f67, 'ee49bc7a35bedd02af3a8430278959a6dbfdc3c03662e50d6b0bbab3dfca395d'), (0x104570, 0x10467b, 'f0b41be37feacfc6007571b1abc2a95ed48a2ce6df6003de4a6a7f419faf5002'), (0x0f5600, 0x0f5728, '71aef0e19389020008777efc7fdab7518ba2a18351b39d510b8b533c4a4ace54')]
    for begin, end, expected in hashes:
        assert digest(engine[begin:end]) == expected
    assert b'GAME_STATE_TIME_OF_DAY                  = ConvertFGameState(2)' in combat.read(r'Scripts\common.j')
    report['cases'].append('authenticated original AIct and XIct type getters, vtables, dispatch, shared timer and saved time release bodies')
    from night_stalker_data import build_night_stalker
    data = build_night_stalker(combat)
    spec = data['heroSpec']
    assert spec == {'key': 'nightStalker', 'id': 'Udre', 'tavern': 'n0GK', 'button': [2, 1], 'abilities': ['A02H', 'A08E', 'A086', 'A03K']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Balanar'] and hero['sight'] == {'day': 1200, 'night': 1800}
    assert hero['castPointMs'] == 300 and hero['range'] == 128
    void, fear, hunter, darkness = [data['abilities'][ident] for ident in spec['abilities']]
    assert [rank['damageHundredths'] for rank in void['levels']] == [9000, 16000, 25500, 33500]
    assert [void['slows'][phase]['durationMs'] for phase in ['day', 'night']] == [2000, 4000]
    assert all(entry['moveBasisPoints'] == 5000 and entry['attackBasisPoints'] == 3500 for entry in void['slows'].values())
    variant = fear['variants'][0]
    assert variant['id'] == 'A08C' and [level['missBasisPoints'] for level in variant['levels']] == [5000, 5000, 5000, 5000, 1000]
    assert [level['durationMs'] for level in variant['levels']] == [5000, 6000, 7000, 8000, 3000]
    assert [level['moveBasisPoints'] for level in hunter['levels']] == [2000, 2500, 3000, 3500]
    assert [level['attackBasisPoints'] for level in hunter['levels']] == [4500, 6000, 7500, 9000]
    assert hunter['sightProxy']['id'] == 'o01A' and hunter['sightProxy']['movementType'] == 'fly'
    assert hunter['sightProxy']['sight'] == {'day': 1200, 'night': 1800}
    assert hunter['sightProxy']['nativeAbilityIds'] == ['A04R', 'Aloc']
    assert hunter['periodMs'] == 2000 and hunter['sightPeriodMs'] == 500
    assert 'GetLearnedSkill()==1093679158 or GetLearnedSkill()==1093679173' in combat.function('UW4')
    assert 'IsUnitIllusion(GetTriggerUnit())==false' in combat.function('UW4')
    assert 'IsUnitType(u,UNIT_TYPE_DEAD)==true' in combat.function('IC1')
    assert 'GetTimeOfDay()>6.00 and GetTimeOfDay()<18.00' in combat.function('PLI')
    assert 'EE1==1432646245 then\nreturn K30' in combat.function('ED1')
    handler = combat.function('UX4')
    assert 'if UY4==null or IC1(UY4)or PLI()or ES1(UY4,FR0[K30])==null then\ncall ShowUnit(XO3,false)\nelse\ncall ShowUnit(XO3,true)' in handler
    assert all('call SetUnit' + axis + '(XO3,GetUnit' + axis + '(UY4))' in handler for axis in ['X', 'Y'])
    assert 'call SetUnitOwner(XO3,GetOwningPlayer(UY4),true)' in handler
    report['cases'].append('UY4 learning trigger, item alias, day predicate, o01A timed ownership, altitude and sight radius')
    assert darkness['cleanupTimerMs'] == [25000, 50000, 80000] and all(level['durationMs'] == 50000 for level in darkness['levels'])
    assert [level['cooldownMs'] for level in darkness['levels']] == [160000, 120000, 80000]
    assert darkness['clock']['periodMs'] == 480000 and darkness['scepter']['ability'] == 'A1B0'
    assert data['resourceModels'] and all(combat.store.contains(path) for path in data['resources'])
    for path in data['resources']:
        combat.read(path)
    assert any(path.endswith('_portrait.mdx') for path in data['resourceModels'])
    assert any(path.endswith('.blp') and 'tichondrius' in path for path in data['resources'])
    assert data['modelSoundEvents'] and len(data['voiceFiles']) == 15
    assert {key for key, value in data['modelSoundEvents'].items() if value['missingFiles']} == {'AUGA', 'AUGS'}
    assert hunter['hotkey'] == 'G' and hunter['scepterItem'] == 'I0IL'
    data['hero'] = hero
    write('data.json', data)
    write('source-members.json', combat.members)
    report.update({'passed': True, 'functions': combat.functions, 'resources': len(data['resources']), 'dataSha256': digest((OUT / 'data.json').read_bytes())})
    report['cases'].extend(['authenticated Udre and four spell plus helper objects', '2-second and 0.5-second timer and native Darkness versus cleanup', 'original model texture sound and portrait members'])
finally:
    write('source.json', report)
print(json.dumps(report))
