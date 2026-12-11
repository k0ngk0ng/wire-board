import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/ursa'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Ursa Warrior native objects, exact JASS watches/bit groups and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from ursa_data import build_ursa
    combat = CombatData(AssetStore(root))
    data = build_ursa(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'ursa', 'id': 'Huth', 'abilities': ['A03Y', 'A1P9', 'A2X2', 'A0LC'], 'tavern': 'n007', 'button': [2, 0]}
    assert len(data['appearance']['properNames']) == 13 and data['appearance']['properNames'].count('Fuzzy Wuzzy') == 2
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\creeps\furbolgtracker\furbolgtracker.mdx' and hero['modelScale'] == '1.2' and hero['attackProjectileSpeed'] == 0
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False}
    assert data['sourceObjects']['abilityOverrides']['member'] == 'war3map.w3a' and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['none', 'none', 'passive', 'none']
    shock = skills['A03Y']
    assert [rank['damage'] for rank in shock['levels']] == [90, 140, 190, 240]
    assert [rank['moveSlowBasisPoints'] for rank in shock['levels']] == [2500, 3500, 4500, 5500]
    assert all(rank['mana'] == 75 and rank['cooldownMs'] == 6000 and rank['durationMs'] == 4000 and rank['aoe'] == 385 and rank['attackSlowBasisPoints'] == 0 for rank in shock['levels'])
    assert shock['effect']['model'] == r'abilities\spells\orc\warstomp\warstompcaster.mdx' and shock['effect']['attachment'] == 'origin'
    assert shock['buff']['id'] == 'B02G' and shock['buff']['attachment'] == 'overhead'
    assert shock['nativeFields']['code'] == 'AHtc' and shock['targetTypes'] == ['ground', 'neutral', 'organic']
    report['cases'].append('native-ahtc-four-damages385-ground-organic-four-second-move-only-slow-and-original-stomp-stasis-resources')
    overpower = skills['A1P9']
    assert [rank['mana'] for rank in overpower['levels']] == [45, 55, 65, 75]
    assert [rank['attacks'] for rank in overpower['levels']] == [3, 4, 5, 6]
    assert all(rank['cooldownMs'] == 10000 for rank in overpower['levels'])
    assert overpower['durationMs'] == 15000 and overpower['attackBasisPoints'] == 40000
    assert overpower['abilityIds'] == ['A1N3', 'A1N6', 'A1N7'] and overpower['buff']['id'] == 'B0CH'
    assert overpower['effectAbility'] == 'A1N5' and overpower['effect']['attachment'] == 'overhead'
    assert overpower['effect']['model'] == r'abilities\spells\orc\trollberserk\headhunterweaponsleft.mdx'
    assert overpower['recastDetachAfterMs'] == 1000 and overpower['recastDetachStrict']
    assert len(overpower['dispelAbilities']) == 8 and overpower['consumedAt'] == 'ATTACKED-start-any-target'
    report['cases'].append('o34-native400ias-hidden-spellbook-effect-three-to-six-starts-fifteen-seconds-and-o24-e31-cleanup')
    fury = skills['A2X2']
    assert [rank['damageStep'] for rank in fury['levels']] == [15, 20, 25, 30]
    assert fury['nativeEvasionBasisPoints'] == [0, 0, 0, 0]
    assert fury['registeredOnRealFirstLearnOnly'] and fury['damageWatchMs'] == 1000 and fury['attackGuardMs'] == 200 and fury['attackGuardNativeInteger'] == 4274
    assert fury['temporaryDamageMs'] == 310 and fury['woundDurationMs'] == 15000 and fury['woundPollMs'] == 1000 and fury['strictExpiry']
    assert fury['countNativeKey'] == 824 and fury['expiryNativeKey'] == 825 and fury['firstCount'] == 2 and fury['damageCap'] == 500
    assert fury['effect']['model'] == r'abilities\spells\nightelf\battleroar\roartarget.mdx' and fury['effect']['attachment'] == 'overhead'
    assert fury['damageGroup']['helper'] == 'G41' and fury['damageGroup']['array'] == 'CS' and fury['damageGroup']['mask'] == 511
    assert [entry['id'] for entry in fury['damageGroup']['bits']] == ['A2XY', 'A2XX', 'A2XW', 'A2XV', 'A2Y2', 'A2Y0', 'A2Y1', 'A2XZ', 'A2Y3']
    assert fury['simulationProfile']['firstApplication'] == 'post-damage-watch-G41-no-extra-spell-damage' and not fury['simulationProfile']['nativeObserved']
    report['cases'].append('original-fury-ow4-watch-guard-zero-damage-source-check-two-first-count-target-timers-cap500-and-cs-bits')
    enrage = skills['A0LC']
    assert [rank['currentHealthBasisPoints'] for rank in enrage['levels']] == [500, 600, 700]
    assert all(rank['mana'] == 0 and rank['cooldownMs'] == 25000 and rank['durationMs'] == 15000 for rank in enrage['levels'])
    assert enrage['pollMs'] == 250 and enrage['refreshOnAnySpellEffect'] and enrage['attackObserverBodyEmpty']
    assert enrage['buff']['id'] == 'B02H' and enrage['buff']['attachments'] == ['hand,left', 'hand,right']
    assert enrage['buff']['model'] == r'abilities\spells\orc\bloodlust\bloodlusttarget.mdx'
    assert enrage['damageGroup']['helper'] == 'G21' and enrage['damageGroup']['array'] == 'BS' and enrage['damageGroup']['mask'] == 511
    assert [entry['id'] for entry in enrage['damageGroup']['bits']] == ['A17F', 'A17G', 'A17H', 'A17C', 'A17D', 'A17E', 'A17J', 'A17I', 'A17L']
    assert [entry['damage'] for entry in enrage['damageGroup']['bits']] == [1, 2, 4, 8, 16, 32, 64, 128, 256]
    assert enrage['scepter'] == {'supported': False, 'source': 'EF1', 'hero': 'Huth'}
    assert enrage['simulationProfile']['damageArithmetic'] == 'float32-current-life-times-float32-base-plus-per-rank-then-R2I-low-nine-bits'
    report['cases'].append('classic-enrage-current-life250ms-any-spell-refresh-empty-o94-dual-hand-bloodlust-bs-low-nine-bits-without-modern-reduction')
    for name in ['O24', 'O34', 'O44', 'JY1', 'O54', 'O74', 'O84', 'O94', 'JJ1', 'OA4', 'OB4', 'OE4', 'OF4', 'OG4', 'OH4', 'OV4', 'OW4', 'OX4', 'OZ4', 'JK1', 'G21', 'G41', 'E31', 'SCI', 'SBI', 'EF1', 'main']:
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
