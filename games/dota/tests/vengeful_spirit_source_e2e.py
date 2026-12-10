import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/vengeful-spirit'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d Vengeful Spirit native objects, complete JASS and resources', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from vengeful_spirit_data import build_vengeful_spirit
    combat = CombatData(AssetStore(root))
    data = build_vengeful_spirit(combat)
    spec = data['heroSpec']
    assert spec == {'key': 'vengefulSpirit', 'id': 'Hvwd', 'abilities': ['A02A', 'A17O', 'ACac', 'A0IN'], 'tavern': 'n007', 'button': [3, 0]}
    assert data['appearance']['properNames'] == ['Shendelzare Silkwood', '820', 'Shendelzare Silkwood', 'Shendelzare Silkwood']
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in spec['abilities']] == ['unit', 'point', 'passive', 'unit']
    missile = skills['A02A']
    assert [rank['damage'] for rank in missile['levels']] == [100, 175, 250, 325]
    assert [rank['stunMs'] for rank in missile['levels']] == [1450, 1550, 1650, 1750]
    assert [rank['mana'] for rank in missile['levels']] == [110, 120, 130, 140]
    assert [rank['cooldownMs'] for rank in missile['levels']] == [13000, 12000, 11000, 10000]
    assert all(rank['castRange'] == 500 for rank in missile['levels'])
    assert missile['projectileSpeed'] == 1250 and missile['homing'] and missile['stunBuff']['id'] == 'BPSE'
    assert missile['casterEffect']['attachment'] == 'weapon' and missile['casterEffect']['model'].endswith('manaflaremissile.mdx')
    assert missile['casterEffectEvent'] == 'EVENT_PLAYER_UNIT_SPELL_CAST'
    report['cases'].append('original-ah tb-four-rank-missile-homing-stun-and-cast-start-weapon-art'.replace('ah tb', 'ahtb'))
    wave = skills['A17O']
    assert [rank['damage'] for rank in wave['levels']] == [30, 50, 70, 90]
    assert all(rank['mana'] == 40 and rank['cooldownMs'] == 20000 and rank['castRange'] == 1700 for rank in wave['levels'])
    assert wave['periodMs'] == 100 and wave['centers'] == 10 and wave['stepDistance'] == 200 and wave['damageRadius'] == 325
    assert wave['armor']['ability'] == 'A0AP' and wave['armor']['radius'] == 300 and wave['armor']['durationMs'] == 15000
    assert wave['armor']['buff']['id'] == 'B02W' and [rank['armorHundredths'] for rank in wave['levels']] == [-300, -400, -500, -600]
    assert wave['etherealAbilities'] == ['Aetl', 'B01N']
    assert wave['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_UNIVERSAL' and wave['etherealDamageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert wave['visionProxy']['id'] == 'e02A' and wave['visionProxy']['hp'] == 100
    assert wave['visionProxy']['sight'] == {'day': 500, 'night': 500} and wave['visionProxy']['nativeAbilityIds'] == ['A04R', 'Aloc']
    assert wave['vision']['everyNthTick'] == 2 and wave['vision']['fogFlashMs'] == 3000 and not wave['vision']['nativeCorpseTimingObserved']
    assert wave['clip']['margin'] == 50 and not wave['clip']['nativeInitialPlayableAreaObserved']
    report['cases'].append('ten-source100ms-steps-single-hit325-vs-native300-howl-and-original-dead-vision-proxy')
    aura = skills['ACac']
    assert [rank['damageBasisPoints'] for rank in aura['levels']] == [1200, 2000, 2800, 3600]
    assert all(rank['aoe'] == 900 for rank in aura['levels']) and aura['buff']['id'] == 'BOac'
    assert aura['affectsMelee'] and aura['affectsRanged'] and aura['illusionsBestowAuras']
    assert aura['deathAura']['containerAbilities'] == ['A2WV', 'A2WY', 'A2WW', 'A2WX']
    assert [rank['damageBasisPoints'] for rank in aura['deathAura']['levels']] == [-1200, -2000, -2800, -3600]
    assert aura['deathAura']['pollMs'] == 1000 and aura['deathAura']['monitorPersistsAfterRemoval']
    assert not aura['deathAura']['registersOnIllusions'] and aura['deathAura']['heroKillerIncludesIllusions']
    report['cases'].append('native-base-percentage-aura-illusion-bestow-and-original-persistent-negative-death-monitors')
    swap = skills['A0IN']
    assert [rank['castRange'] for rank in swap['levels']] == [700, 950, 1200]
    assert [rank['mana'] for rank in swap['levels']] == [100, 150, 200]
    assert all(rank['cooldownMs'] == 45000 for rank in swap['levels'])
    assert swap['scepter']['ability'] == 'A1AW' and swap['scepter']['upgradeAbility'] == 'A1BA'
    assert all(rank['cooldownMs'] == 10000 for rank in swap['scepter']['levels'])
    assert {'I00O', 'I0AY'} <= set(swap['scepter']['itemIds']) and not swap['scepter']['createsDeathIllusion']
    assert swap['zeroTimerMs'] == 0 and swap['treeSquareRadius'] == 300 and swap['targetFlag'] == {'key': 4407, 'durationMs': 1000}
    assert swap['pathingBypass']['durationMs'] == 5000 and len(swap['pathingBypass']['regions']) == 4
    assert swap['castStartError']['text'] == 'Cannot use nether swap here' and swap['castStartError']['object'] == 'n03B'
    assert swap['castStartError']['lifetimeMs'] == 2000 and swap['castStartError']['color'] == [255, 255, 204, 0]
    assert swap['castStartError']['nativePositionHundredths'] == [50, -100]
    assert swap['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV'] and swap['friendlyBypassesSpellBlock']
    lightning = swap['lightning']
    assert lightning['type'] == 'SPLK' and lightning['width'] == 45 and lightning['segmentLength'] == 100
    assert lightning['noiseBasisPoints'] == 400 and lightning['uvScaleBasisPoints'] == 5000
    assert lightning['scriptColorBasisPoints'] == [5000, 0, 10000, 10000] and lightning['scriptDurationMs'] == 300
    assert lightning['texture'] == r'replaceabletextures\weather\lightningspirit.blp'
    assert data['explicitSounds']['vengeSwapError']['paths'] == [r'sound\interface\error.wav']
    report['cases'].append('original-scepter-creep-swap-zero-timer-captured-points-square-trees-native-region-and-splk')
    expected = {'OQ4', 'OJ4', 'OK4', 'OL4', 'OM4', 'OY4', 'A04', 'A14', 'AI4', 'OU4', 'ZMO', 'ON4', 'OP4', 'OR4', 'OS4', 'OT4', 'B31', 'B41', 'JL1', 'JM1', 'JN1', 'JS1', 'WF1', 'PTI', 'PUI', 'UEI', 'P6I', 'PJI', 'PZI', 'UGI', 'UFI', 'UPI', 'URI', 'RJI', 'N1I', 'NNI', 'RKI', 'CI1', 'EF1', 'ED1', 'EH1', 'F9O', 'main'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and data['pendingNativeChecks']
    report['cases'].append('authenticated-functions-original-art-audio-manifest-and-explicit-native-limits')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
