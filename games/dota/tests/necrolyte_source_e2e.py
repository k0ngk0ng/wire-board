import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/necrolyte'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original U00E four abilities, Q34/ID1/PL4/PQ4/Q54/OPO script contracts and original model/SND closure', 'nativeRuntimeObserved': False, 'releaseReady': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from necrolyte_data import build_necrolyte
    combat = CombatData(AssetStore(ROOT))
    data = build_necrolyte(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'necrolyte', 'id': 'U00E', 'abilities': ['A05V', 'A01N', 'A060', 'A067'], 'tavern': 'n01D', 'button': [2, 1]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\undead\kelthuzadghost\kelthuzadghost.mdx'
    assert hero['properNames'] == ["Rotund'jere"] * 9 + ['A Phoe Gyi']
    assert hero['primary'] == 'INT' and hero['attributesLevel1'] == {'STR': 16, 'AGI': 15, 'INT': 22}
    assert hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 170, 'INT': 250}
    assert hero['moveSpeed'] == 290 and hero['range'] == 550 and hero['attackProjectileSpeed'] == 900
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 530 and hero['castPointMs'] == 500
    assert data['appearance']['nativeGraphics']['unitSound'] == 'Acolyte'
    report['cases'].append('original112-U00E-Rotund-name-pool-n01D-slots-KelThuzad-model-and-source-combat-profile')
    pulse, aura, sadist, scythe = [data['abilities'][ident] for ident in data['heroSpec']['abilities']]
    assert pulse['nativeFields']['code'] == 'AEfk' and pulse['scriptRadius'] == 500
    assert [rank['damageHundredths'] for rank in pulse['levels']] == [7500, 12500, 20000, 27500]
    assert [rank['healHundredths'] for rank in pulse['levels']] == [7000, 9000, 11000, 13000]
    assert [rank['aoe'] for rank in pulse['levels']] == [400, 450, 475, 500]
    assert [rank['mana'] for rank in pulse['levels']] == [125, 145, 165, 185]
    assert [rank['cooldownMs'] for rank in pulse['levels']] == [8000, 7000, 6000, 5000]
    assert pulse['projectile']['unitId'] == 'h00W' and pulse['projectile']['periodUs'] == 30000
    assert pulse['projectile']['speed'] == 400 and pulse['projectile']['stepFixed'] == 3072
    assert pulse['projectile']['moveBeforeArrivalCheck'] is True and pulse['projectile']['disjointBoolean'] is False
    assert data['summonedUnits']['h00W']['model'] == r'war3mapimported\bonespirit.mdx'
    assert pulse['nativeDamageProfile']['p6iMode'] == 1 and pulse['nativeDefaults']['extraDamageResolved'] is False
    assert 'integer ZXI=1093678422' in combat.jass and 'GetSpellAbilityId()==ZXI' in combat.function('Q44')
    report['cases'].append('Q34-fixed500-captured-four-rank-P64-values-immediate-self-heal-and-IJ1-ID1-original-h00W-movement')
    assert aura['nativeFields']['code'] == 'AUau' and aura['buff']['id'] == 'B084'
    assert aura['targetTypes'] == ['air', 'enemies', 'ground', 'nonancient']
    assert all(rank['aoe'] == 1200 for rank in aura['levels'])
    assert aura['periodUs'] == 500000 and aura['scanRadius'] == 1225 and aura['nativeAuraRadius'] == 1200
    assert aura['drainBaseBasisPoints'] == aura['drainPerRankBasisPoints'] == 30 and aura['drainPeriodDivisor'] == 2
    assert aura['minimumLifeHundredths'] == 100 and aura['executeDamageHundredths'] == 10000
    assert [entry['p6iMode'] for entry in aura['executeProfiles']] == [3, 1, 2]
    assert 'if KMO<PN4 then' in combat.function('PL4') and 'GetUnitAbilityLevel(GetFilterUnit(),1110456372)>0' in combat.function('PS4')
    assert data['nativeContracts']['auraBuffs']['runtimeIntegrated'] is True
    report['cases'].append('PP4-first-real-learn-half-second-PT4-marker-gate-PL4-strict-rational-drain-and-three-original-execute-profiles')
    assert sadist['nativeFields']['code'] == 'AHab' and sadist['buff']['id'] == 'B02R'
    assert sadist['targetTypes'] == ['self']
    assert all(rank['manaRegenHundredths'] == 1 for rank in sadist['levels'])
    assert [rank['lifePerEvaluationHundredths'] for rank in sadist['levels']] == [100, 200, 300, 400]
    assert [rank['manaPerEvaluationHundredths'] for rank in sadist['levels']] == [200, 400, 600, 1000]
    assert sadist['periodUs'] == 1000000 and sadist['timerEvaluations'] == 6 and sadist['heroMultiplier'] == 10
    assert sadist['deathEvaluationBeforeCleanup'] is True and sadist['liveRank'] is True
    assert 'GetTriggerEvalCount(t)>5 or GetTriggerEventId()==EVENT_WIDGET_DEATH' in combat.function('PQ4')
    assert data['nativeContracts']['deadStateWrites']['runtimeIntegrated'] is True
    report['cases'].append('Q14-QI4-independent-live-rank-six-second-stacks-hero10-multiplier-and-final-death-state-write-port')
    assert scythe['nativeFields']['code'] == 'AHtb' and scythe['buff']['id'] == 'B02S'
    assert [rank['damageMultiplierBasisPoints'] for rank in scythe['levels']] == [4000, 6000, 9000]
    assert [rank['mana'] for rank in scythe['levels']] == [175, 340, 500]
    assert [rank['cooldownMs'] for rank in scythe['levels']] == [100000, 85000, 70000]
    assert scythe['damageDelayUs'] == scythe['creditDurationUs'] == 1500000
    assert scythe['creditFlagKey'] == 4333 and scythe['buybackFlagKey'] == 4418 and scythe['buybackDurationUs'] == 1510000
    assert scythe['respawnPreScaleAddMs'] == 30000 and scythe['globalCasterToken'] == 'necrolyte:ZJI'
    assert scythe['scepter']['ability'] == 'A08P' and scythe['scepter']['bookAbility'] == 'A0UD'
    assert [rank['damageMultiplierBasisPoints'] for rank in scythe['scepter']['levels']] == [6000, 9000, 12000]
    assert all(rank['cooldownMs'] == 70000 for rank in scythe['scepter']['levels'])
    assert scythe['scepter']['nativeInventoryItemId'] in scythe['scepter']['itemIds']
    assert 'set UX1=ZJI' in combat.function('OPO') and 'set ABO=R2I(ABO+30)' in combat.function('OPO')
    assert data['nativeContracts']['deathTerms']['runtimeIntegrated'] is True
    assert data['nativeContracts']['deathTerms']['nativeRuntimeObserved'] is False
    report['cases'].append('A067-A08P-captured-ratio-live-variant-Q54-missing-life-global-ZJI-SCI-flags-and-pre-scale-OPO-death-terms')
    assert data['nativeLifeProof']['sha256'] == '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a'
    assert hashlib.sha256((ROOT / data['nativeLifeProof']['path']).read_bytes()).hexdigest() == data['nativeLifeProof']['sha256']
    for name, expected in data['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == expected
    for resource in data['resources']:
        assert combat.store.contains(resource), resource
        combat.read(resource)
    assert not [path for record in data['modelSoundEvents'].values() for path in record['missingFiles']]
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, ensure_ascii=False, indent=2) + '\n')
    report['resources'] = len(data['resources'])
    report['sourceFunctions'] = data['sourceFunctions']
    report['pendingNativeContracts'] = data['nativeContracts']
    report['cases'].append('sealed-native-LIFE-proof-original-function-members-and-all-original-model-icon-SND-resources-authenticated')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
