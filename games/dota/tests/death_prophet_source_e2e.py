import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/death-prophet'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated6.83d UC76 original hero, three native active families, full ANeg replacement matrices and locust ghost source; not native runtime acceptance', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}
try:
    from death_prophet_data import build_death_prophet
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from hero_data import build_hero

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cache = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cache.is_file() and record_path.is_file():
                data = cache.read_bytes()
                record = json.loads(record_path.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    data = build_death_prophet(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'deathProphet', 'id': 'UC76', 'abilities': ['A02M', 'A0P6', 'A02C', 'A073'], 'tavern': 'n01D', 'button': [2, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Krobelus'] and hero['primary'] == 'INT' and hero['range'] == 600
    assert hero['attributesLevel1'] == {'STR': 19, 'AGI': 14, 'INT': 20} and hero['attributeGainHundredths'] == {'STR': 190, 'AGI': 140, 'INT': 300}
    assert hero['moveSpeed'] == 280 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 560
    assert hero['model'] == r'units\undead\banshee\banshee.mdx' and hero['modelScale'] == '1.35'
    assert hero['projectile'] == r'abilities\weapons\dragonhawkmissile\dragonhawkmissile.mdx' and hero['attackProjectileSpeed'] == 1000
    abilities = data['abilities']
    assert [abilities[ident]['hotkey'] for ident in data['heroSpec']['abilities']] == ['R', 'E', 'C', 'X']
    assert [abilities[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit-or-point', 'point', 'passive', 'none']
    report['cases'].append('original-uc76-krobelus-identity-stats-model-portrait-weapon-and-native-four-command-order')
    wave = abilities['A02M']
    assert wave['nativeFields']['code'] == 'AUcs' and [rank['damageHundredths'] for rank in wave['levels']] == [10000, 17500, 25000, 30000]
    assert wave['startRadius'] == 110 and wave['endRadius'] == 300 and wave['distance'] == 700 and wave['maximumDamageHundredths'] == 9999900 and wave['projectile']['speed'] == 1100
    assert [rank['mana'] for rank in wave['levels']] == [105, 120, 140, 165] and all(rank['cooldownMs'] == 8000 and rank['castRange'] == 600 for rank in wave['levels'])
    assert wave['projectile']['model'] == r'abilities\spells\undead\carrionswarm\carrionswarmmissile.mdx'
    assert wave['nativeController']['periodUs'] == 100000 and wave['nativeController']['markerDurationUs'] == 120000
    assert wave['nativeController']['maximumTargetsPerQuery'] == 64 and wave['nativeController']['initialQuery'] is True
    assert wave['nativeController']['budgetSettlement'] == 'actual-life-delta' and wave['nativeController']['batchAllocation'] == 'minimum-data-a-or-current-budget-divided-by-query-count'
    assert wave['nativeDamageProfile'] == {'origin': 'script', 'attackType': 'spells', 'damageType': 'DAMAGE_TYPE_SONIC'}
    silence = abilities['A0P6']
    assert silence['nativeFields']['code'] == 'ANsi' and [rank['durationMs'] for rank in silence['levels']] == [3000, 4000, 5000, 6000]
    assert all(rank['aoe'] == 425 and rank['castRange'] == 900 and rank['mana'] == 80 and rank['cooldownMs'] == 15000 for rank in silence['levels'])
    assert silence['admission']['allowInvulnerable'] is False and silence['admission']['allowMagicImmune'] is False
    report['cases'].append('native-aucs-wave-fields-budget-art-and-ansi-silence-original-duration-radius-req1-admission')
    witch = abilities['A02C']
    assert witch['nativeFields']['code'] == 'ANeg' and [rank['moveBasisPoints'] for rank in witch['levels']] == [500, 1000, 1500, 2000]
    matrix = data['witchcraft']
    assert matrix['abilityIdsBySlot'] == {'0': ['A02M', 'A06N', 'A072', 'A074', 'A078'], '1': ['A0P6', 'A07H', 'A07I', 'A07J', 'A07M'], '3': ['A073', 'A03J', 'A04J', 'A04M', 'A04N']}
    assert [[rank['mana'] for rank in abilities[ident]['levels']] for ident in matrix['abilityIdsBySlot']['0']] == [[105, 120, 140, 165], [95, 110, 130, 155], [90, 105, 125, 150], [85, 100, 120, 145], [80, 95, 115, 140]]
    assert [[rank['mana'] for rank in abilities[ident]['levels']] for ident in matrix['abilityIdsBySlot']['1']] == [[80]*4, [70]*4, [65]*4, [60]*4, [55]*4]
    assert [[rank['spiritCount'] for rank in abilities[ident]['levels']] for ident in matrix['abilityIdsBySlot']['3']] == [[4, 12, 21], [7, 15, 24], [8, 16, 25], [9, 17, 26], [10, 18, 27]]
    report['cases'].append('all-native-aneg-replacement-chains-exact-mana-cooldown-ghost-count-and-speed-matrices')
    swarm = abilities['A073']
    assert swarm['nativeFields']['code'] == 'AUls' and swarm['periodUs'] == 100000 and swarm['maximumPerTarget'] == 32
    assert swarm['healingBasisPoints'] == 2500 and swarm['damageReturnThresholdHundredths'] == 9999900
    assert all(rank['durationMs'] == 30000 and rank['aoe'] == 700 and rank['cooldownMs'] == 135000 for rank in swarm['levels'])
    ghost = data['summonedUnits']['u00G']
    assert ghost['model'] == r'abilities\spells\undead\possession\possessionmissile.mdx' and ghost['moveSpeed'] == 500 and ghost['range'] == 10
    assert ghost['attackMin'] == 53 and ghost['attackMax'] == 58 and ghost['attackTimeMs'] == 1000 and ghost['attackType'] == 'hero'
    assert ghost['hp'] == 65 and ghost['defaultFlyHeightFixed'] == 38400 and ghost['collision'] == 8 and ghost['sight'] == {'day': 0, 'night': 0}
    assert ghost['nativeAbilityIds'] == ['A04R', 'Aloc'] and ghost['attackProjectileSpeed'] == 500 and ghost['weaponVisual']['arcBasisPoints'] == 1500
    assert data['sharedAnimationException']['caster'] == 'E02X' and data['sharedAnimationException']['appliesToHero'] is False
    assert data['scepter']['supported'] is False and data['nativeRuntimeObserved'] is False and data['releaseReady'] is False
    report['cases'].append('original-native-locust-release-target-cap-heal-threshold-template-and-rubick-only-animation-exception-no-fake-scepter')
    controller = swarm['nativeController']
    assert controller['maximumSpirits'] == 40 and controller['firstReleaseDelayUs'] == 0
    assert controller['maximumCasterDistanceMultiplier'] == 3 and controller['forcedReturnTimeoutUs'] == 7000000
    assert controller['targetWeightScale'] == 1024 and controller['targetSelection'] == 'highest-missing-life-fraction-then-nearest'
    assert controller['casterAnimationProperty'] == 'alternate' and controller['casterAnimationToken'] == 11
    assert controller['healingDelivery'] == 'per-spirit-return-notification-then-clear-reserve' and controller['nativeRuntimeObserved'] is False
    assert controller['damageAccounting'] == 'post-damage-event-minimum-current-life-or-defense-settled-damage'
    assert len(controller['evidenceIds']) >= 4
    report['cases'].append('native-auls-immediate-first-release-forty-cap-three-area-leash-seven-second-forced-return-ranked-injured-targets-and-return-notification-healing')
    assert all(combat.store.contains(resource) for resource in data['resources'])
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, hero=hero, sourceObjects=data['sourceObjects'], resources=len(data['resources']))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases'])}))
