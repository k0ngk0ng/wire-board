import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/abaddon'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Udea objects and exact CP4 CR4 DI4 D94 DD4 DE4 QGI source with original resource closure', 'cases': [], 'nativeRuntimeObserved': False, 'selectableReady': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from abaddon_data import build_abaddon
    combat = CombatData(AssetStore(root))
    data = build_abaddon(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'abaddon', 'id': 'Udea', 'abilities': ['A0I3', 'A0MF', 'A0MG', 'A0NS'], 'tavern': 'n0GK', 'button': [0, 1]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['name'] == 'Lord of Avernus' and hero['properNames'] == ['Abaddon']
    assert hero['model'] == r'units\undead\herodeathknight\herodeathknight.mdx' and hero['portrait'] == r'units\undead\herodeathknight\herodeathknight_portrait.mdx'
    assert hero['moveSpeed'] == 310 and hero['range'] == 128 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 560 and hero['castPointMs'] == 452
    assert hero['attributesLevel1'] == {'STR': 23, 'AGI': 17, 'INT': 21} and hero['attributeGainHundredths'] == {'STR': 270, 'AGI': 150, 'INT': 200}
    assert hero['attackMin'] == 55 and hero['attackMax'] == 65 and hero['modelScale'] == '1'
    skills = data['abilities']
    coil = skills['A0I3']
    assert coil['nativeFields']['code'] == 'ANcl' and coil['target'] == 'unit' and coil['targetTypes'] == ['air', 'enemies', 'friend', 'ground', 'notself']
    assert [rank['damageHundredths'] for rank in coil['levels']] == [10000, 15000, 20000, 25000]
    assert [rank['selfDamageHundredths'] for rank in coil['levels']] == [7500, 10000, 12500, 15000]
    assert [rank['mana'] for rank in coil['levels']] == [50, 60, 70, 80] and all(rank['cooldownMs'] == 5000 and rank['castRange'] == 800 for rank in coil['levels'])
    assert coil['selfDamageDelayUs'] == 0 and coil['healingLifeThresholdHundredths'] == 100 and len(coil['spellBlockBuffs']) == 3
    assert coil['effect']['model'] == r'abilities\spells\undead\animatedead\animatedeadtarget.mdx' and not coil.get('projectile')
    assert coil['targetDamageProfile']['attack'] is False and coil['selfDamageProfile']['attackType'] == 'ATTACK_TYPE_HERO'
    report['cases'].append('udea-original-identity-four-rank-immediate-coil-and-source75-through150-zero-timer-self-damage-not-inconsistent-research-tooltip')
    shield = skills['A0MF']
    assert shield['nativeFields']['code'] == 'AOcl' and [rank['capacityHundredths'] for rank in shield['levels']] == [11000, 14000, 17000, 20000]
    assert [rank['cooldownMs'] for rank in shield['levels']] == [12000, 10000, 8000, 6000] and [rank['mana'] for rank in shield['levels']] == [100, 105, 110, 115]
    assert all(rank['durationMs'] == 15000 and rank['castRange'] == 500 for rank in shield['levels']) and shield['breakComparison'] == 'strictlyGreaterThanRemaining'
    assert shield['scriptRadius'] == 700 and shield['excludedMarker'] == 'A04R' and shield['excludedMarkerLevel'] == 0 and shield['doomBuff'] == 'BNdo'
    assert shield['damageAbility']['id'] == 'A0MJ' and shield['damageAbility']['nativeFields']['code'] == 'ANfl' and all(rank['damageHundredths'] == rank['capacityHundredths'] for rank in shield['levels'])
    assert shield['purgeAbilityIds'] == ['AIpg', 'A02V', 'ACpu', 'A18D', 'A1OU', 'AIcy', 'A1SA', 'A2T2'] and shield['effect']['model'] == r'war3mapimported\defensive barrier big.mdx'
    assert shield['damageAbility']['targetTypes'] == ['air', 'enemies', 'ground', 'organic'] and shield['damageAbility']['effect']['model'] == r'abilities\spells\undead\deathcoil\deathcoilspecialart.mdx'
    report['cases'].append('source-di4-strict-damage-break-shared-shield700-visible-alive-nonstructure-exact-marker-zero-and-native-anfl-organic-explosion')
    frost = skills['A0MG']
    assert frost['nativeFields']['code'] == 'Apoi' and frost['kind'] == 'passive' and frost['target'] == 'passive' and frost['buff']['id'] == 'B066'
    assert [rank['moveSlowBasisPoints'] for rank in frost['levels']] == [500, 1000, 1500, 2000] and [rank['attackSlowBasisPoints'] for rank in frost['levels']] == [500, 1000, 1500, 2000]
    assert all(rank['durationMs'] == 2500 and rank['poisonDamageHundredthsPerSecond'] == 1 for rank in frost['levels'])
    assert frost['haste']['id'] == 'A0MH' and frost['haste']['buff']['id'] == 'B065' and not frost['haste']['buff'].get('model')
    assert [rank['attackBonusBasisPoints'] for rank in frost['haste']['levels']] == [1000, 2000, 3000, 4000] and all(rank['durationMs'] == 4500 and rank['moveBonusBasisPoints'] == 1500 for rank in frost['haste']['levels'])
    assert frost['savedRankKey'] == 203 and frost['triggerPhase'] == 'EVENT_PLAYER_UNIT_ATTACKED' and frost['buff']['attachment'] == 'chest'
    report['cases'].append('source-attack-start203-rank-handoff-four-bloodlust-haste-ranks-and-separate-native-on-hit-poison-mark')
    borrowed = skills['A0NS']
    assert borrowed['nativeFields']['code'] == 'AOwk' and borrowed['target'] == 'none' and [rank['durationMs'] for rank in borrowed['levels']] == [4000, 5000, 6000]
    assert [rank['cooldownMs'] for rank in borrowed['levels']] == [60000, 50000, 40000] and all(rank['mana'] == 0 for rank in borrowed['levels'])
    assert borrowed['autoLifeThresholdHundredths'] == 40000 and borrowed['activeKey'] == 4250 and borrowed['cooldownKey'] == 4251 and borrowed['guard']['strictLifeThresholdHundredths'] == 100
    assert borrowed['scepter']['ability'] == 'A1DA' and borrowed['scepter']['upgradeAbility'] == 'A1DE' and borrowed['scepter']['replacementFields']['DataC1'] == 'A0NS,A1DA'
    assert borrowed['scepter']['bookAbility'] == 'A1D3' and borrowed['scepter']['bookFields']['code'] == 'Aspb' and borrowed['scepter']['bookFields']['DataA1'] == 'A1DE'
    assert [rank['durationMs'] for rank in borrowed['scepter']['levels']] == [5000, 6000, 7000] and borrowed['scepter']['redirectBasisPoints'] == 3500 and borrowed['scepter']['radius'] == 900 and borrowed['scepter']['strictRange']
    assert borrowed['effect']['model'] == r'abilities\spells\undead\unsummon\unsummontarget.mdx' and borrowed['scepter']['itemIds']
    assert data['cleanse']['clearsUnknownPrivateState'] is False and data['cleanse']['nativeNegativeDispelObserved'] is False and data['cleanse']['explicitAbilityIds']
    assert data['cleanse']['removeNegativeBuffs'] is True and data['cleanse']['removePositiveBuffs'] is False
    for name, target in [('D94', 'SFI'), ('DO4', 'P8I')]:
        body = combat.function(name)
        assert body.index(f'call UnitRemoveBuffs({target},false,true)') < body.index(f'call DU1({target},0,0)')
    report['cases'].append('source-d94-double-qgi-pre-life-self-conversion-strict400-auto-and900-35percent-five-six-seven-second-direct-scepter')
    assert set(['CP4', 'CR4', 'DI4', 'D94', 'DD4', 'DE4', 'QGI', 'QFI', 'QEI', 'DO4', 'D04', 'C81', 'DU1']) <= set(combat.functions)
    assert data['resourceClosure'] and any(entry['path'].endswith('.blp') for entry in data['resourceClosure']) and any(entry['path'].endswith('.wav') for entry in data['resourceClosure'])
    for entry in data['resourceClosure']:
        blob = combat.read(entry['path'])
        assert hashlib.sha256(blob).hexdigest() == entry['sha256'] and len(blob) == entry['bytes']
    repeated = build_abaddon(combat)
    assert repeated['resourceClosure'] == data['resourceClosure'] and repeated['explicitSounds'] == data['explicitSounds']
    report['cases'].append('resource-closure-and-original-sounds-are-idempotent-after-shared-assets-already-enter-combat-resource-set')
    for definition in skills.values():
        assert definition['pendingNativeChecks'] and definition['nativeRuntimeObserved'] is False
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'resourceClosure': data['resourceClosure'], 'hero': hero})
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
