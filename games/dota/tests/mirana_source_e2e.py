import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/mirana'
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
    assert all('call ExecuteFunc("' + name + '")' in combat.function('WF1') for name in ['NH1', 'NZ1', 'NV1', 'NG1'])
    report['cases'].append('supplied 6.83d JASS registration from QP1 through WF1')
    from mirana_data import build_mirana
    bundle = build_mirana(combat)
    spec = bundle['heroSpec']
    assert spec == {'key': 'mirana', 'id': 'N01V', 'button': [0, 2], 'tavern': 'n01N', 'abilities': ['A0KV', 'A0L8', 'A0LN', 'A0KU']}
    hero = build_hero(combat, spec)
    assert hero['properNames'] == ['Mirana Nightshade'] * 11 + ['Jumong']
    assert hero['attributeGainHundredths'] == {'STR': 185, 'AGI': 275, 'INT': 165}
    assert [hero[name] for name in ['range', 'moveSpeed', 'castPointMs', 'baseAttackPointMs', 'attackProjectileSpeed']] == [600, 300, 500, 300, 900]
    assert hero['model'].endswith(r'heromoonpriestess\heromoonpriestess.mdx')
    assert hero['projectile'].endswith(r'arrow\arrowmissile.mdx')
    abilities = bundle['abilities']
    slots = [abilities[ident] for ident in spec['abilities']]
    star, arrow, leap, shadow = slots
    assert [entry['target'] for entry in slots] == ['none', 'point', 'none', 'none']
    assert [entry['hotkey'] for entry in slots] == list('TREW')
    assert [entry['button'] for entry in slots] == [[slot, 2] for slot in range(4)]
    assert [[rank['mana'] for rank in entry['levels']] for entry in slots] == [[100, 120, 140, 160], [100] * 4, [40, 35, 30, 20], [75] * 3]
    assert [[rank['cooldownMs'] for rank in entry['levels']] for entry in slots] == [[12000] * 4, [17000] * 4, [30000, 26000, 22000, 18000], [140000, 120000, 100000]]
    report['cases'].append('original model, arrow weapon, weighted names, tavern and four skill positions')
    assert [star[k] for k in ['scanRadius', 'radius', 'secondRadius', 'firstMs', 'retargetMs', 'secondDelayMs', 'excludedMarker']] == [900, 650, 200, 500, 1000, 500, 'A04R']
    assert [rank['damageHundredths'] for rank in star['levels']] == [7500, 15000, 22500, 30000]
    assert [rank['secondDamageHundredths'] for rank in star['levels']] == [5625, 11250, 16875, 22500]
    assert star['damageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE' and star['damageProfile']['ranged']
    assert star['caster']['model'].endswith('starfallcaster.mdx') and star['targetArt']['model'].endswith('starfalltarget.mdx')
    report['cases'].append('Starfall XT3/XS3/XL3/XK3 actual radii and separate current-rank callbacks')
    assert [arrow[k] for k in ['periodUs', 'step', 'radius', 'distance', 'endSquared', 'distancePerLevel', 'maxLevel', 'bonusHundredths', 'minLifeHundredths']] == [35000, 30, 140, 3000, 1600, 150, 11, 1400, 100]
    assert arrow['excludedMarkers'] == ['A1RB', 'A04R']
    assert arrow['bounds'] == [-7502, -7886, 7502, 7374] == leap['bounds']
    assert [rank['damageHundredths'] for rank in arrow['levels']] == [5000, 14000, 23000, 32000]
    assert arrow['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC' and not arrow['damageProfile']['ranged']
    assert arrow['proxy']['id'] == 'h005' and arrow['proxy']['movementType'] == 'fly' and arrow['proxy']['defaultFlyHeightFixed'] == 16640
    assert arrow['proxy']['sight'] == {'day': 650, 'night': 650}
    assert arrow['proxy']['model'].endswith('ballistamissile.mdx')
    assert arrow['stun']['id'] == 'A0L7' and arrow['stun']['proxy']['id'] == 'e00E'
    assert arrow['stun']['heroMs'] == [10 + 500 * index for index in range(10)] + [5000]
    assert arrow['stun']['unitMs'][-1] == 5000 and 'Dur11' not in arrow['stun']['nativeFields']
    assert arrow['stun']['buff']['id'] == 'BPSE' and arrow['stun']['buff']['attachment'] == 'overhead'
    report['cases'].append('h005 sight, 35 ms flight, pre-step distance damage, target-owned A0L7 and missing Dur11 provenance')
    assert [leap[k] for k in ['periodUs', 'step', 'height', 'minimumDistance', 'radius', 'durationMs', 'sequenceIndex', 'sequence', 'orderPeriodMs', 'resumeDistance', 'completeDistance']] == [25000, 40, 200, 100, 800, 10000, 6, 'walk', 300, 800, 100]
    assert leap['bonus']['id'] == 'A0LO' and leap['bonus']['proxy']['id'] == 'e01R' and leap['bonus']['buff']['id'] == 'B077'
    assert leap['timedLifeBuff'] == 'BTLF'
    assert [rank['distance'] for rank in leap['levels']] == [600, 700, 800, 900]
    assert [rank['moveBasisPoints'] for rank in leap['levels']] == [400, 800, 1200, 1600]
    assert [rank['attackBasisPoints'] for rank in leap['levels']] == [800, 1600, 2400, 3200]
    assert leap['bonus']['nativeFields']['targs1'] == 'hero,player' and leap['bonus']['nativeFields']['Area1'] == '99999'
    assert bundle['explicitSounds']['miranaLeap']['source']['label'] == 'ShadowMeld'
    report['cases'].append('pre-leap Y43 owner aura, YA3 height and timer, walk animation and Y53 order state')
    assert shadow['radius'] == 9999 and shadow['durationMs'] == 15000
    assert shadow['invisibility']['id'] == 'A0KT' and shadow['invisibility']['nativeFields']['code'] == 'Apiv'
    assert [rank['fadeMs'] for rank in shadow['levels']] == [2500, 2000, 1500]
    assert shadow['effect']['model'].endswith('invisibilitytarget.mdx') and shadow['effect']['attachment'] == 'chest'
    report['cases'].append('15 second Y13 allied hero cohort with rank-dependent permanent invisibility fade')
    assert len(bundle['voiceFiles']) >= 10
    assert all(store.contains(path) for path in bundle['resources'])
    for entry in [hero, star['caster'], star['targetArt'], arrow['proxy'], arrow['stun']['buff'], leap['bonus']['buff'], shadow['effect']]:
        assert entry['model'] in bundle['resources']
    for path in [hero['icon'], hero['portrait'], hero['projectile'], *bundle['voiceFiles']]:
        assert path in bundle['resources']
    for path in bundle['resources']:
        combat.read(path)
    report['cases'].append('model texture closure, original voice bank, sound triggers and visual attachments')
    bundle['hero'] = hero
    save('data.json', bundle)
    save('source-members.json', combat.members)
    save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
    report.update(passed=True, functions=combat.functions, resources=len(bundle['resources']), voices=len(bundle['voiceFiles']), dataSha256=sha((OUT / 'data.json').read_bytes()))
finally:
    save('source.json', report)
print(json.dumps(report))
