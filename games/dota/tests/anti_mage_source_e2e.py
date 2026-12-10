import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/anti-mage'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Anti-Mage native tables, complete skill JASS, original model/audio resources and explicit native unknowns', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from anti_mage_data import build_anti_mage
    combat = CombatData(AssetStore(root))
    data = build_anti_mage(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'antiMage', 'id': 'Edem', 'abilities': ['A022', 'AEbl', 'A0KY', 'A2WE'], 'tavern': 'n01N', 'button': [0, 0]}
    assert data['appearance']['properNames'] == ['Magina', 'Magina', 'Magina', 'BurNIng', 'Magina', 'Magina', 'Magina']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['weaponType'] == 'normal' and hero['attackProjectileSpeed'] == 0 and hero['nativeAttackProjectileSpeed'] == 900
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['passive', 'point', 'passive', 'unit']
    feedback = skills['A022']
    assert [rank['heroManaBurn'] for rank in feedback['levels']] == [28, 40, 52, 64]
    assert [rank['unitManaBurn'] for rank in feedback['levels']] == [28, 40, 52, 64]
    assert all(rank['heroDamageBasisPoints'] == rank['unitDamageBasisPoints'] == 6000 for rank in feedback['levels'])
    assert feedback['effect']['model'] == r'abilities\spells\human\feedback\spellbreakerattack.mdx'
    assert feedback['nativeFields']['code'] == 'Afbk' and feedback['targetTypes'] == ['air', 'ground', 'enemy', 'neutral']
    assert feedback['nativeSummonedAttackDamage'] == [0, 0, 0, 0]
    report['cases'].append('original-afbk-four-rank-unit-and-hero-burn60percent-damage-and-native-feedback-resource')
    blink = skills['AEbl']
    assert [rank['maxRange'] for rank in blink['levels']] == [1000, 1075, 1150, 1150]
    assert [rank['cooldownMs'] for rank in blink['levels']] == [12000, 9000, 7000, 5000]
    assert all(rank['minRange'] == 200 and rank['mana'] == 60 and rank['castRange'] == 99999 and rank['nativeDurationMs'] == 400 for rank in blink['levels'])
    shadow = blink['shadow']
    assert shadow['id'] == 'h06K' and shadow['model'] == r'units\nightelf\herodemonhunter\herodemonhunter.mdx'
    assert shadow['sequence'] == 'Spell Throw' and shadow['initialAlpha'] == 175 and shadow['heroInitialAlpha'] == 0
    assert shadow['periodMs'] == 30 and shadow['evaluations'] == 40 and shadow['alphaStep'] == 4 and shadow['heroAlphaStep'] == 11
    assert shadow['timeScaleMilli'] == 500 and shadow['removeAfterMs'] == 5000 and shadow['removal'] == 'RemoveUnit'
    assert shadow['addedAbilities'] == ['Aeth', 'Aloc', 'A04R'] and shadow['heroTemporaryAbility'] == 'Aeth'
    assert shadow['sight'] == {'day': 1200, 'night': 800} and shadow['movementType'] == 'hover'
    assert blink['simulationProfile']['nativeObserved'] is False
    report['cases'].append('native-aebl-four-ranges-min200-and-original-u72-u62-u32-shadow30ms-alpha-sequence-five-second-remove')
    shield = skills['A0KY']
    assert [rank['damageTakenBasisPoints'] for rank in shield['levels']] == [7400, 6600, 5800, 5000]
    assert shield['nativeFields']['code'] == 'AIdd' and shield['inventoryRefresh']['function'] == 'G2O' and shield['inventoryRefresh']['ability'] == 'A0KY'
    assert shield['inventoryRefresh']['removeThenAdd'] and shield['inventoryRefresh']['restoresLearnedLevel']
    assert shield['simulationProfile']['composition'] == 'multiplicative-after-standard-hero-and-item-resistance'
    report['cases'].append('classic-passive-aidd-four-ranks-and-source-g2o-item-rank-restoration-without-counterspell')
    void = skills['A2WE']
    assert [rank['mana'] for rank in void['levels']] == [125, 200, 275]
    assert [rank['missingManaDamageBasisPoints'] for rank in void['levels']] == [6000, 8500, 11000]
    assert all(rank['castRange'] == 600 and rank['cooldownMs'] == 70000 and rank['aoe'] == 500 and rank['stunMs'] == 250 for rank in void['levels'])
    assert [rank['requestedStunMs'] for rank in void['levels']] == [100, 200, 300]
    assert void['enumerationRadius'] == 525 and void['captureAt'] == 'SPELL_EFFECT-before-enumeration'
    assert void['stun']['ability'] == 'A0X6' and void['stun']['rank'] == 1 and void['stun']['proxy']['id'] == 'e00E' and void['stun']['proxyOwner'] == 'target-owner'
    assert void['damageProfile'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1}
    assert void['excludedMarker'] == 'A04R' and len(void['allowedAncientTypes']) == 8
    assert [entry['attachment'] for entry in void['scriptEffects']] == ['chest', 'chest', 'origin']
    assert [entry['model'] for entry in void['scriptEffects']] == [r'abilities\weapons\dragonhawkmissile\dragonhawkmissile.mdx', r'abilities\weapons\spiritofvengeancemissile\spiritofvengeancemissile.mdx', r'war3mapimported\enchantment.mdx']
    assert void['nativeTargetEffect']['model'] == r'abilities\spells\nightelf\blink\blinkcaster.mdx'
    assert void['scepter'] == {'supported': False, 'source': 'EF1', 'hero': 'Edem'}
    sound = data['explicitSounds']['antiMageManaVoid']
    assert sound['paths'] == [r'sound\buildings\death\nightelfbuildingdeathsmall1.wav']
    assert sound['source']['durationMs'] == 3675 and sound['source']['label'] == 'DeathNightElfBuildingCancel'
    report['cases'].append('qn2-captured-deficit-p6i1-fire525-c51-filters-dd1-db1-all250ms-original-four-models-and-pc-sound-no-scepter')
    for name in ['QN2', 'QM2', 'QS2', 'WZ1', 'DD1', 'DB1', 'C51', 'CI1', 'U72', 'U62', 'U32', 'U82', 'WV1', 'ON1', 'OM1', 'G2O', 'EF1', 'NNI', 'P6I', 'main']:
        assert name in combat.functions
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and not ability['nativeRuntimeObserved']
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
