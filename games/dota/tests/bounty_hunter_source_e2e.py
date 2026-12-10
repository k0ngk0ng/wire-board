import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/bounty-hunter'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d Bounty Hunter objects, complete JASS dependencies and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from bounty_hunter_data import build_bounty_hunter
    combat = CombatData(AssetStore(root))
    data = build_bounty_hunter(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'bountyHunter', 'id': 'Naka', 'abilities': ['A004', 'A1IQ', 'A07A', 'A0B4'], 'tavern': 'n007', 'button': [0, 1]}
    assert data['appearance']['properNames'] == ['Gondar']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['weaponType'] == 'normal' and hero['attackProjectileSpeed'] == 0
    assert combat.func['Naka']['Missilespeed'] == '1200' and not combat.func['Naka']['Missileart']
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'passive', 'none', 'unit']
    toss = skills['A004']
    assert [rank['damage'] for rank in toss['levels']] == [100, 200, 250, 325]
    assert [rank['mana'] for rank in toss['levels']] == [90, 115, 135, 155]
    assert all(rank['castRange'] == 650 and rank['cooldownMs'] == 10000 and rank['stunMs'] == 10 for rank in toss['levels'])
    assert toss['projectileSpeed'] == 1000 and toss['homing']
    assert toss['projectile']['model'] == r'abilities\weapons\sentinelmissile\sentinelmissile.mdx'
    assert toss['bounce']['radius'] == 900 and toss['bounce']['timerSpeed'] == 1000
    assert toss['bounce']['requiredBuff'] == 'B00L' and toss['bounce']['excludedCasterMarker'] == 'A04R'
    assert toss['bounce']['selection'] == 'random-unvisited-native-group'
    assert toss['bounce']['filters'] == ['not-in-visited-group', 'B00L-present']
    assert toss['bounce']['proxy']['id'] == 'e00E' and toss['bounce']['proxy']['nativeAbilityIds'] == ['A04R', 'Aloc']
    assert toss['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV']
    report['cases'].append('authenticated-ah-tb-four-ranks-original-sentinel-and-ip3-ir3-random900-distance1000-bounce-proxy')
    jinada = skills['A1IQ']
    assert jinada['periodMs'] == 500 and jinada['watchMs'] == 2500 and jinada['damageThreshold'] == 40 and jinada['strictCooldown']
    assert jinada['registeredOnRealFirstLearnOnly'] and jinada['nativeEvasionBasisPoints'] == [0, 0, 0, 0]
    assert [rank['procCooldownMs'] for rank in jinada['levels']] == [12000, 10000, 8000, 6000]
    assert [rank['criticalBasisPoints'] for rank in jinada['levels']] == [15000, 17500, 20000, 22500]
    assert [rank['container'] for rank in jinada['levels']] == ['A1J4', 'A1J3', 'A1J5', 'A1IU']
    assert [rank['criticalAbility'] for rank in jinada['levels']] == ['A1J2', 'A1IT', 'A1J1', 'A1J0']
    assert jinada['maim']['durationMs'] == 3000 and jinada['maim']['moveSlowBasisPoints'] == jinada['maim']['attackSlowBasisPoints'] == 2500
    assert jinada['maim']['container'] == 'A1IW' and jinada['maim']['ability'] == 'A1IX' and jinada['maim']['buff']['id'] == 'B0CA'
    assert jinada['readyEffect']['model'] == r'war3mapimported\jinadafx.mdx' and jinada['readyEffect']['attachment'] == 'weapon'
    assert jinada['thresholdExceptions'] == ['umtw', 'ebal']
    report['cases'].append('ih3-strict500ms-readiness-four-native-crit-spellbooks-if3-source-damage40-watch-and-self-slow-aura')
    wind = skills['A07A']
    assert [rank['fadeMs'] for rank in wind['levels']] == [1000, 750, 500, 250]
    assert [rank['attackGuardMs'] for rank in wind['levels']] == [990, 740, 490, 240]
    assert [rank['durationMs'] for rank in wind['levels']] == [20000, 25000, 30000, 35000]
    assert [rank['backstabDamage'] for rank in wind['levels']] == [30, 60, 90, 120]
    assert all(rank['mana'] == 50 and rank['cooldownMs'] == 15000 and rank['nativeDamage'] == rank['moveBasisPoints'] == 0 for rank in wind['levels'])
    assert wind['watchMs'] == 2000 and wind['damageGuardMs'] == 500 and wind['buff']['id'] == 'B068'
    assert wind['damageProfile'] == {'attackType': 'hero', 'nativeAttackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    assert wind['sound'] == 'WindWalk'
    assert wind['floatingText'] == {'textExpression': 'I2S(R2I(30*SUI))', 'anchor': 'source', 'height': 64, 'fontSizeMillionths': 27000, 'velocityMillionths': [0, 35500], 'fadeMs': 2000, 'lifetimeMs': 1000, 'colorRgba': [216, 0, 0, 216], 'visibility': 'source-visible-to-local-or-observer', 'permanent': False}
    report['cases'].append('native-aowk-four-fades-ik3-fade-minus10ms-ix3-current-rank-physical30-and500ms-reentry-guard')
    track = skills['A0B4']
    assert all(rank['durationMs'] == 30000 and rank['castRange'] == 1200 and rank['mana'] == 50 and rank['cooldownMs'] == 4000 for rank in track['levels'])
    assert [rank['ownerGold'] for rank in track['levels']] == [200, 275, 350]
    assert [rank['allyGold'] for rank in track['levels']] == [50, 100, 150]
    assert track['allyRadius'] == 950 and track['allyRadiusStrict'] and track['rewardIndependentOfBuff']
    assert track['buff']['id'] == 'B00L' and track['armorReduction'] == 0
    assert track['aura']['ability'] == 'A115' and track['aura']['radius'] == 900 and track['aura']['moveBasisPoints'] == 2000 and track['aura']['attackBasisPoints'] == 0
    assert track['aura']['buff']['id'] == 'B062' and track['proxy']['id'] == 'e01V' and track['proxyOwner'] == 'target-owner'
    assert track['periodMs'] == 100 and track['cleanupAfterEvaluations'] == 10
    assert track['effect']['model'] == r'war3mapimported\trackbuff.mdx' and track['effect']['attachment'] == 'overhead'
    assert track['effectAudience'] == 'enemies-of-target-owner-and-observers'
    assert track['scepter'] == {'supported': False, 'source': 'EF1', 'hero': 'Naka'}
    assert track['floatingText'] == {'textExpression': '"+"+I2S(ROI)', 'anchor': 'recipient-main-hero', 'height': 100, 'fontSizeMillionths': 25000, 'velocityMillionths': [0, 30000], 'fadeMs': 2000, 'lifetimeMs': 3000, 'colorRgba': [255, 220, 0, 255], 'visibility': 'recipient-local-player-only', 'permanent': False}
    report['cases'].append('native-faeriefire-zero-armor-target-owned900-aura-original-grace-and-950strict-bounty-without-scepter')
    for name in ['I83', 'I93', 'IA3', 'IB3', 'IC3', 'ID3', 'IE3', 'IF3', 'IG3', 'IH3', 'IV3', 'IW3', 'IX3', 'IY3', 'IJ3', 'IK3', 'IL3', 'IM3', 'IR3', 'IP3', 'IQ3', 'O03', 'WT1', 'WR1', 'WQ1', 'WP1', 'EF1', 'P6I', 'NNI', 'QLI', 'SCI']:
        assert name in combat.functions
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and not ability['nativeRuntimeObserved']
    assert data['pendingNativeChecks'] and not data['nativeRuntimeObserved']
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    report['cases'].append('complete-function-digests-original-resource-bytes-and-per-skill-native-observation-unknowns')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
