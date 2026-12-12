import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/medusa'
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
    assert 'call TriggerAddAction(t,function QP1)' in combat.function('main')
    assert 'call WF1(PKI)' in combat.function('QP1')
    assert 'set DC0[61]=1211117654' in combat.function('ZE1')
    dispatch = combat.function('WF1').split('elseif(WG1==61)then\n')[1].split('elseif')[0]
    assert all('call ExecuteFunc("' + name + '")' in dispatch for name in ['L21', 'L31', 'L41'])
    report['cases'].append('H00V and three script groups on verified 6.83d')
    from medusa_data import build_medusa
    bundle = build_medusa(combat)
    spec = bundle['heroSpec']
    assert spec == {'key': 'medusa', 'id': 'H00V', 'button': [3, 0], 'tavern': 'n0LI', 'abilities': ['A1C0', 'A0G2', 'A0MP', 'A1AT']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Medusa']
    assert hero['model'].endswith(r'ladyvashj\ladyvashj.mdx') and hero['portrait'].endswith('ladyvashj_portrait.mdx')
    assert hero['projectile'].endswith('nagaarrowmissile.mdx')
    assert hero['attributeGainHundredths'] == {'STR': 165, 'AGI': 250, 'INT': 185}
    assert [hero[k] for k in ['range', 'moveSpeed', 'castPointMs', 'baseAttackPointMs', 'attackProjectileSpeed']] == [600, 290, 400, 500, 1200]
    slots = [bundle['abilities'][ident] for ident in spec['abilities']]
    split, snake, shield, gaze = slots
    assert [row['button'] for row in slots] == [[n, 2] for n in range(4)]
    assert [row['target'] for row in slots] == ['none', 'unit', 'none', 'none']
    assert [row['hotkey'] for row in slots] == list('TCEG')
    assert [[level['mana'] for level in row['levels']] for row in slots] == [[0] * 4, [140, 150, 160, 170], [0] * 4, [200] * 3]
    assert [[level['cooldownMs'] for level in row['levels']] for row in slots] == [[0] * 4, [11000] * 4, [0] * 4, [90000] * 3]
    report['cases'].append('original tavern, Lady Vashj model and projectile, hotkeys, rank slots and spell economy')
    assert [rank['form']['id'] for rank in split['levels']] == ['H08D', 'H08C', 'H084', 'H08B']
    assert [rank['damageAbility'] for rank in split['levels']] == ['A1ET', 'A1ES', 'A1EQ', 'A1ER']
    assert [rank['book'] for rank in split['levels']] == ['A2WL', 'A23F', 'A2WK', 'A2WJ']
    assert [rank['barrage']['id'] for rank in split['levels']] == ['A2WN', 'A09J', 'A2WM', 'A2WO']
    assert [rank['targetCount'] for rank in split['levels']] == [2, 3, 4, 5]
    assert [rank['barrage']['nativeFields']['DataC1'] for rank in split['levels']] == ['1', '1', '2', '3']
    assert all(rank['damageBasisPoints'] == 8000 and rank['durationMs'] == 100 for rank in split['levels'])
    assert all(rank['barrage']['radius'] == 700 and rank['barrage']['projectile']['speed'] == 1200 and rank['barrage']['projectile']['arcBasisPoints'] == 800 for rank in split['levels'])
    assert len(split['hiddenAbilities']) == 8 and split['off']['icon'].endswith('btncancel.blp')
    report['cases'].append('P14 hidden helper list, four Abrf unit forms, AIdd factors, Aroc targeting and deactivation art')
    assert [snake[k] for k in ['periodUs', 'step', 'impactDistance', 'searchRadius', 'growthBasisPoints', 'excludedMarker', 'stoneMarker']] == [30000, 24, 60, 500, 2500, 'A04R', 'A2TL']
    assert [rank['damageHundredths'] for rank in snake['levels']] == [8000, 12000, 16000, 20000]
    assert [rank['drainHundredths'] for rank in snake['levels']] == [2000, 3500, 5000, 6500]
    assert [rank['extraDrainHundredths'] for rank in snake['levels']] == [500, 750, 1000, 1250]
    assert [rank['maximumHits'] for rank in snake['levels']] == [3, 4, 5, 6]
    assert len(snake['invisibilityIds']) == 30 and {'A1HW', 'A1HX', 'B08K'} <= set(snake['invisibilityIds'])
    assert snake['proxy']['id'] == 'h090' and snake['proxy']['model'].endswith('mysticsnake_fx_v1.mdx')
    assert snake['proxy']['sight'] == {'day': 300, 'night': 300} and snake['proxy']['defaultFlyHeightFixed'] == 16640
    assert snake['ordinaryDamage']['damageType'] == 'DAMAGE_TYPE_FIRE' and snake['stoneDamage']['attackType'] == 'ATTACK_TYPE_HERO'
    report['cases'].append('RK4 and RV4 independent damage and drain counters, h090 model, flight clock, BU1 and nearest allied hops')
    assert shield['nativeFields']['code'] == 'ANms'
    assert all(rank['absorbBasisPoints'] == 6000 for rank in shield['levels'])
    assert [rank['damagePerManaHundredths'] for rank in shield['levels']] == [160, 190, 220, 250]
    assert shield['buff']['id'] == 'BNms' and shield['buff']['model'].endswith('manashieldcaster.mdx')
    assert list(shield['buff']['nativeSequences']) == ['nothing', 'stand first', 'stand second', 'stand third']
    assert shield['off']['icon'].endswith('btnneutralmanashieldoff.blp')
    assert [shield['orderOn'], shield['orderOff']] == ['manashieldon', 'manashieldoff']
    report['cases'].append('ANms toggle orders, 60 percent shield, ratio and original sequence bank')
    assert [gaze[k] for k in ['durationMs', 'periodUs', 'radius', 'angleDegrees', 'thresholdMs', 'stoneDurationMs', 'counterKey']] == [6000, 20000, 1025, 85, 2000, 3000, 799]
    assert gaze['immediate'] and gaze['moveBasisPoints'] == gaze['attackBasisPoints'] == gaze['turnBasisPoints'] == 5000
    assert [rank['bonusBasisPoints'] for rank in gaze['levels']] == [3000, 4000, 5000]
    assert gaze['slowAbility'] == 'A2S3' and gaze['slowBuff']['id'] == 'B0BQ'
    assert gaze['slowMarker']['id'] == 'A2TM' and gaze['slowMarker']['model'].endswith('stonegazeslow.mdx')
    assert gaze['stoneMarker']['id'] == snake['stoneMarker'] and gaze['stoneMarker']['model'].endswith('petrify.mdx')
    assert gaze['stoneMarker']['attachments'] == ['hand,right', 'hand,left', 'foot,right', 'foot,left', 'head', 'chest']
    assert gaze['stun']['id'] == 'A2S4' and gaze['stun']['buff']['id'] == 'BSTN' and gaze['stun']['durationMs'] == 3000 and gaze['stun']['proxy']['id'] == 'e00E'
    assert gaze['book'] == 'A2S1' and gaze['resistance']['id'] == 'A2S5' and 'DataE1' not in gaze['resistance']['nativeFields']
    assert gaze['resistance']['damageTakenBasisPoints'] == 0
    assert gaze['bonusDamage']['damageType'] == 'DAMAGE_TYPE_UNIVERSAL' and gaze['alternateDamage']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert gaze['alternateMarkers'] == ['Aetl', 'B01N']
    report['cases'].append('P04 immediate evaluation, RP4 open arc, cumulative RR4 counter, six petrify sockets, stun and RS4 profiles')
    assert len(bundle['voiceFiles']) == 15
    for name, label in [('medusaSnake', 'AncestralGuardianAttack1'), ('medusaDrain', 'Feedback'), ('medusaShield', 'ManaShieldCastSound')]:
        assert bundle['explicitSounds'][name]['source']['label'] == label
    for path in [hero['model'], hero['projectile'], hero['portrait'], hero['icon'], split['off']['icon'], snake['proxy']['model'], shield['buff']['model'], gaze['stoneMarker']['model'], gaze['slowMarker']['model'], *bundle['voiceFiles']]:
        assert path in bundle['resources'], path
    for path in bundle['resources']:
        assert store.contains(path)
        combat.read(path)
    report['cases'].append('Sea Witch voice variants, original cast and drain sounds, MDX and texture closure')
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), voices=len(bundle['voiceFiles']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
