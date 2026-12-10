import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/axe'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d Axe objects, full JASS and original resources', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from axe_data import build_axe
    combat = CombatData(AssetStore(root))
    data = build_axe(combat)
    spec = data['heroSpec']
    assert spec == {'key': 'axe', 'id': 'Opgh', 'abilities': ['A0I6', 'A0S1', 'A0C6', 'A0E2'], 'tavern': 'n0GK', 'button': [0, 0]}
    assert data['appearance']['properNames'].count('Mogul Kahn') == 6
    assert data['appearance']['properNames'][-1] == 'Mogul Kahnt Touch This'
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in spec['abilities']] == ['none', 'unit', 'passive', 'unit']
    call = skills['A0I6']
    assert [rank['mana'] for rank in call['levels']] == [80, 90, 100, 110]
    assert [rank['cooldownMs'] for rank in call['levels']] == [16000, 14000, 12000, 10000]
    assert [rank['durationMs'] for rank in call['levels']] == [2000, 2400, 2800, 3200]
    assert all(rank['armorHundredths'] == 4000 for rank in call['levels'])
    assert call['radius'] == 325 and call['periodMs'] == 200 and call['armorAbility'] == 'A0I5'
    assert call['excludedBuffs'] == ['B008', 'Bcyc', 'Bcy2'] and call['internalOrderBypass'] == 851973
    assert call['effect']['attachment'] == 'chest'
    report['cases'].append('original325-fixed-group200ms-taunt-two-to-three-point-two-seconds-and40armor')
    hunger = skills['A0S1']
    assert [rank['damage'] for rank in hunger['levels']] == [16, 24, 32, 40]
    assert [rank['cooldownMs'] for rank in hunger['levels']] == [20000, 15000, 10000, 5000]
    assert all(rank['mana'] == 75 and rank['castRange'] == 750 for rank in hunger['levels'])
    assert hunger['periodMs'] == 1000 and hunger['ticks'] == 10 and hunger['slowBasisPoints'] == 1200
    assert hunger['buff'] == 'B0DO' and hunger['containerAbility'] == 'A1W3' and hunger['slowAbility'] == 'A1W2'
    assert hunger['speed']['periodMs'] == 100 and hunger['speed']['radius'] == 9999 and hunger['speed']['center'] == [0, 0]
    assert [rank['moveBasisPoints'] for rank in hunger['speed']['levels']] == [1200, 2400, 3600, 4800, 6000, 7200]
    assert hunger['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE' and hunger['finalDamageAttemptAfterCleanup']
    assert not hunger['evaluationProfile']['nativeRuntimeObserved']
    report['cases'].append('ten-final-tick-fire-damage-death-credit-refresh-and-global100ms-hunger-speed')
    helix = skills['A0C6']
    assert [rank['damage'] for rank in helix['levels']] == [100, 135, 170, 205]
    assert [rank['procCooldownMs'] for rank in helix['levels']] == [450, 400, 350, 300]
    assert helix['radius'] == 300 and helix['buff'] == 'B03P' and helix['trigger'] == 'attackStart'
    assert helix['prd'] == {'coefficientMillionths': 55700, 'drawScale': 1000, 'strictComparison': 'lessThan', 'failureKey': 823, 'cooldownKey': 4267, 'nativeRandomObserved': False}
    assert helix['siegeMarkerExceptions'] == ['umtw', 'u00R', 'ebal', 'e026']
    assert helix['animation'] == 'spin' and helix['animationResetMs'] == 600
    assert helix['nativeAuraManaRegenHundredths'] == 1 and helix['aura']['declaredModel'].endswith('.mdl ')
    assert not helix['aura']['nativeWhitespaceObserved'] and helix['aura']['model'] == r'abilities\spells\orc\commandaura\commandauratarget.mdx'
    report['cases'].append('attacked-event-b03p-strict5570-prd-physical300radius-and-independent-spin-reset')
    culling = skills['A0E2']
    assert [rank['damage'] for rank in culling['levels']] == [150, 250, 300]
    assert [rank['threshold'] for rank in culling['levels']] == [250, 325, 400]
    assert [rank['mana'] for rank in culling['levels']] == [60, 120, 180]
    assert [rank['cooldownMs'] for rank in culling['levels']] == [75000, 65000, 55000]
    assert [rank['threshold'] for rank in culling['scepter']['levels']] == [300, 425, 550]
    assert all(rank['cooldownMs'] == 6000 for rank in culling['scepter']['levels'])
    assert culling['scepter']['ability'] == 'A1MR' and culling['scepter']['upgradeAbility'] == 'A1MT'
    assert {'I00O', 'I0AY'} <= set(culling['scepter']['itemIds'])
    assert culling['executeDamage'] == 100000000 and culling['removeAbilities'] == ['Aetl']
    assert culling['nativeExecuteDamageProfile'] == {'attackType': 'ATTACK_TYPE_MELEE', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': False}
    assert culling['allyBuff']['radius'] == 925 and culling['allyBuff']['durationMs'] == 6000 and culling['allyBuff']['scepterDurationMs'] == 10000
    assert culling['allyBuff']['moveBasisPoints'] == culling['allyBuff']['attackBasisPoints'] == 4000
    assert culling['allyBuff']['buff']['id'] == 'B0FV' and culling['allyBuff']['auxiliaryEffect']['model'].endswith('axeultimsbuff.mdx')
    assert culling['sound']['path'] == r'abilities\spells\human\flare\flaretarget2.wav' and culling['sound']['volume'] == 100
    assert data['explicitSounds']['axeCulling']['paths'] == [culling['sound']['path']]
    assert data['explicitSounds']['axeCulling']['source']['is3d'] and not data['explicitSounds']['axeCulling']['source']['looping']
    report['cases'].append('inclusive-pre-damage-thresholds-hero-only-reset-scepter-execute-and-original925-haste')
    assert culling['spellBlockBuffs'] == hunger['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV']
    assert data['magicImmunity']['abilities'] == ['A0S6', 'A179', 'ACmi', 'A0SU', 'B014', 'A0H3']
    assert data['magicImmunity']['nativeIntegerKey'] == 4252
    expected = {'DS4', 'DM4', 'DL4', 'DY4', 'DN4', 'DJ4', 'DT4', 'DV4', 'DF4', 'DG4', 'DX4', 'DW4', 'DZ4', 'DH4', 'CA1', 'DQ4', 'DP4', 'DR4', 'K31', 'C71', 'E04', 'EI4', 'DU4', 'AX1', 'AW1', 'AZ1', 'CR1', 'OE1', 'OD1', 'SCI', 'SBI', 'NNI', 'RKI', 'RLI', 'T2I', 'P6I', 'EF1', 'EH1', 'F9O', 'main', 'CullingBlade_RawCode'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and data['pendingNativeChecks']
    report['cases'].append('separate-nni-rki-full-authenticated-functions-and-original-art-sound-manifest')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
