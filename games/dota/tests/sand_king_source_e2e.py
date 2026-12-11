import sys
sys.dont_write_bytecode = True
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/sand-king'
cache = out / 'cache/mpq'
cache.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


class SourceArchive(Archive):
    def read_range(self, offset, length):
        self.cache = cache
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('MPQ read exceeds file boundaries')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        original = root / '.local/dota/cache/mpq'
        body_path = original / (prefix + '.bin')
        record_path = original / (prefix + '.json')
        if body_path.is_file() and record_path.is_file():
            body = body_path.read_bytes()
            record = json.loads(record_path.read_text())
            if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = root
        source = root / '.local/dota/source'
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SourceArchive(path, root) for path in paths if path.is_file()]
        self.sources = {}


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from sand_king_data import build_sand_king
    combat = CombatData(SourceStore())
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    data = build_sand_king(combat)
    hero = build_hero(combat, data['heroSpec'])
    (out / 'data.json').write_text(json.dumps(data, indent=2, sort_keys=True) + '\n')
    assert data['heroSpec']['key'] == 'sandKing' and hero['id'] == 'U00K' and hero['properName'] == 'Crixalis'
    assert hero['abilities'] == ['A06O', 'A0H0', 'A0FA', 'A06R'] and hero['tavern'] == 'n0LJ' and hero['button'] == [3, 0]
    assert hero['model'] == r'units\creeps\archnathidgreen\archnathidgreen.mdx' and hero['portrait'] == r'units\creeps\archnathidgreen\archnathidgreen_portrait.mdx'
    assert hero['primary'] == 'STR' and hero['attributesLevel1'] == {'STR': 18, 'AGI': 19, 'INT': 16} and hero['attributeGainHundredths'] == {'STR': 260, 'AGI': 210, 'INT': 180}
    assert [hero[key] for key in ['hpLevel1Derived', 'manaLevel1Derived', 'attackMin', 'attackMax', 'armorHundredths', 'moveSpeed', 'range', 'baseAttackTimeMs', 'baseAttackPointMs', 'castPointMs', 'castBackswingMs']] == [492, 208, 43, 59, 266, 300, 128, 1700, 530, 0, 510]
    assert hero['selectionScale'] == '1.85' and hero['modelScale'] == '1'
    assert set(data['abilities']) == {'A06O', 'A0H0', 'A0FA', 'A06R', 'A1B4'}
    report['cases'].append('original-u00k-crixalis-tavern-native-arachnathid-body-portrait-four-button-order-and-derived-attributes')
    burrow = data['abilities']['A06O']
    assert burrow['nativeFields']['code'] == 'ANcl' and burrow['target'] == 'unit-or-point'
    assert [rank['castRange'] for rank in burrow['levels']] == [350, 450, 550, 650]
    assert [rank['mana'] for rank in burrow['levels']] == [110, 120, 130, 140] and all(rank['cooldownMs'] == 11000 for rank in burrow['levels'])
    assert [rank['damageHundredths'] for rank in burrow['levels']] == [10000, 16000, 22000, 28000]
    assert burrow['minimumDistance'] == 150 and burrow['teleportSpeed'] == 2000 and burrow['radius'] == 175 and burrow['speed'] == 1600 and burrow['periodUs'] == 62500 and burrow['visualRoundUnit'] == 150
    assert burrow['lift']['periodUs'] == 20000 and burrow['lift']['landingEvaluation'] == 26 and burrow['lift']['apexEvaluation'] == 13 and burrow['lift']['heightBase'] == 375
    assert burrow['stun']['ability'] == 'A0X6' and burrow['stun']['nativeRank'] == 9 and burrow['stun']['durationMs'] == 1650 and burrow['stun']['proxyOwnedByVictim']
    assert burrow['stun']['buff']['id'] == 'BPSE' and burrow['preExcludeOnlyRealPrimary'] and burrow['returnAnimation'] == 'morph ALTERNATE'
    assert burrow['trailEffect']['nativeSequences']['birth']['durationMs'] == 1400 and burrow['hitEffect']['nativeSequences']['birth']['durationMs'] == 1367
    report['cases'].append('original-burrow-independent-point-teleport-and-62500us-sampled-wave175radius-520ms-lift-and-native1650ms-stun')
    storm = data['abilities']['A0H0']
    assert [rank['durationMs'] for rank in storm['levels']] == [20000, 40000, 60000, 80000]
    assert [rank['mana'] for rank in storm['levels']] == [60, 50, 40, 30] and [rank['cooldownMs'] for rank in storm['levels']] == [40000, 30000, 20000, 10000]
    assert [rank['damagePerTickHundredths'] for rank in storm['levels']] == [1250, 2500, 3750, 5000]
    assert storm['periodUs'] == 500000 and storm['radius'] == 550 and storm['cleanupDelayUs'] == 1500000 and storm['nativeIntegerKey'] == 4299
    assert storm['cloud']['id'] == 'e00Q' and storm['cloud']['modelScale'] == '3' and storm['cloud']['timeScaleMilli'] == 0 and storm['cloud']['sight'] == {'day': 1000, 'night': 750}
    assert storm['cloudOffsets'] == [[150, 150], [150, -150], [-150, 150], [-150, -150]] and storm['cloud']['nativeAbilityIds'] == ['Aloc', 'A04R']
    assert storm['invisibility']['ability'] == 'A0HO' and storm['invisibility']['nativeFields']['code'] == 'Aivs' and storm['invisibility']['buff']['id'] == 'B04R'
    assert storm['invisibility']['heroDurationMs'] == [20000, 40000, 60000, 80000]
    report['cases'].append('original-channelled-storm550radius-current-level-half-second-damage-four-frozen-real-clouds-b04r-and-independent1500ms-removal')
    caustic = data['abilities']['A0FA']
    assert caustic['nativeFields']['code'] == 'ANic' and caustic['target'] == 'passive' and caustic['buff']['id'] == 'B03F'
    assert [rank['explosionDamageHundredths'] for rank in caustic['levels']] == [9000, 13000, 17000, 22000]
    assert all(rank['durationMs'] == 8000 for rank in caustic['levels']) and caustic['radius'] == 400 and caustic['explosionDelayUs'] == 200000
    assert all('Data' + channel + str(rank) not in caustic['nativeFields'] for channel in ['A', 'D', 'E'] for rank in range(1, 5))
    assert caustic['nativeDefaultsObserved'] is False and caustic['buff']['models'][0]['model'] == r'abilities\spells\other\acidbomb\bottleimpact.mdx'
    assert caustic['deathEffect']['model'] == r'abilities\spells\undead\plaguecloud\plaguecloudcaster.mdx'
    report['cases'].append('original-native-anic-eight-second-caustic-mark400radius-death90through220-200ms-delay-and-uninvented-missing-data-fields')
    epic = data['abilities']['A06R']
    upgraded = data['abilities']['A1B4']
    assert epic['startsAt'] == 'SPELL_FINISH' and epic['periodUs'] == 350000 and all(rank['durationMs'] == 2000 for rank in epic['levels'])
    assert [rank['mana'] for rank in epic['levels']] == [175, 250, 325] and [rank['cooldownMs'] for rank in epic['levels']] == [140000, 120000, 100000]
    assert [rank['pulseCount'] for rank in epic['levels']] == [6, 8, 10] and [rank['pulseCount'] for rank in upgraded['levels']] == [8, 10, 12]
    assert [rank['cooldownMs'] for rank in upgraded['levels']] == [120000, 100000, 80000]
    assert epic['radii'] == [300, 350, 400, 450, 500, 550, 600, 675, 700, 725, 800, 850]
    assert epic['scepter']['ability'] == 'A1B4' and epic['scepter']['upgradeAbility'] == 'A1BC' and epic['scepter']['bookChildAbility'] == 'A1BM' and epic['scepter']['heroItemAlias'] == 'K50' and epic['scepter']['itemIds']
    assert epic['slow']['ability'] == 'A17B' and epic['slow']['buff']['id'] == 'B02V' and epic['slow']['heroDurationMs'] == 3000 and epic['slow']['unitDurationMs'] == 5000
    assert epic['slow']['moveSlowBasisPoints'] == 3000 and epic['slow']['attackSlowBasisPoints'] == 3000
    assert [art['nativeSequences']['death']['durationMs'] for art in epic['pulseEffects']] == [650, 650, 650]
    assert epic['proxyOwnership'] == 'faction-computer' and epic['latestProxyPerCaster'] and epic['terrainRipple']['durationMs'] == 30
    report['cases'].append('original-finish-only-epicenter-captured-six-through-twelve-350ms-pulses-irregular-radii-three-original-models-scepter-and-three-five-second-slow')
    assert data['summonedUnits']['e00E']['globalEntryProfile']['actions'][-1] == {'kind': 'timedLife', 'durationMs': 20000, 'buff': 'BTLF'}
    assert data['appearance']['sequences']['morph']['durationMs'] == 1000 and data['appearance']['sequences']['morph alternate']['durationMs'] == 1000
    assert all(data['modelSoundEvents'][art['model']] == ['MFRB'] for art in epic['pulseEffects'])
    assert 'AUIT' in data['modelSoundEvents'][burrow['hitEffect']['model']]
    assert data['sourceObjects']['unitOverrides']['present'] is False and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    assert data['nativeRuntimeObserved'] is False and data['pendingNativeChecks']
    report['cases'].append('authenticated-global-dummy-lifetime-original-morph-impale-and-mfrb-model-sound-events-with-explicit-native-unknowns')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
