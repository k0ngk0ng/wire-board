import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/nyx-assassin'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from nyx_assassin_data import build_nyx_assassin
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_nyx_assassin(combat)
    assert set(combat.ability_func) == original
    assert data['heroSpec'] == {'id': 'U000', 'key': 'nyxAssassin', 'tavern': 'n005', 'button': [3, 0], 'abilities': ['A0X7', 'A1H5', 'A2KO', 'A09U']}
    assert data['registrationOrder'] == ['TO1', 'T21', 'T41']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\undead\herocryptlord\herocryptlord.mdx'
    assert [hero[k] for k in ['range', 'castPointMs', 'baseAttackPointMs', 'attackMin', 'attackMax']] == [128, 400, 460, 49, 53]
    abilities = [data['abilities'][i] for i in hero['abilities']]
    assert [v['hotkey'] for v in abilities] == ['E', 'R', 'D', 'V']
    assert [v['nativeFields']['code'] for v in abilities] == ['ANcl', 'ANcl', 'AEfk', 'AOwk']
    assert [v['target'] for v in abilities] == ['point', 'unit', 'none', 'none']
    assert all(v['kind'] == 'active' for v in abilities)
    report['cases'].append('U000 unique tavern, WF1 registration and ability button order')
    impale, burn, shell, vendetta = abilities
    assert all(v['castRange'] == 750 and v['cooldownMs'] == 13000 for v in impale['levels'])
    assert [v['mana'] for v in impale['levels']] == [95, 115, 135, 155]
    assert [v['damage'] for v in impale['levels']] == [80, 140, 200, 260]
    assert [v['stunMs'] for v in impale['levels']] == [750, 1250, 1750, 2250]
    assert [v['nativeRank'] for v in impale['stun']['levels']] == [3, 6, 10, 14]
    assert [impale[k] for k in ['length', 'radius', 'speed', 'periodUs', 'stepFixed']] == [700, 150, 1600, 62500, 25600]
    assert [impale['lift'][k] for k in ['durationMs', 'periodUs', 'landingEvaluation', 'heightBase', 'apexEvaluation']] == [520, 20000, 26, 375, 13]
    assert impale['stun']['ability'] == 'A0X6' and impale['stun']['buff']['id'] == 'BPSE'
    assert impale['excludedMarker'] == 'A04R' and impale['excludedNativeIntegerKey'] == 4253
    assert impale['scriptFunctions'][:2] == ['QB4', 'QC4']
    assert impale['nativeFields']['DataB1'] == '2' and combat.tables['AbilityData']['A0X5']['DataB1'] == '3'
    report['cases'].append('QB4 point target, DS1 samples, DG1 pause, DE1 landing and DD1 stun ranks')
    assert all(v['castRange'] == 600 and v['mana'] == 100 for v in burn['levels'])
    assert [v['cooldownMs'] for v in burn['levels']] == [28000, 20000, 12000, 4000]
    assert [v['multiplierBasisPoints'] for v in burn['levels']] == [35000, 40000, 45000, 50000]
    assert burn['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE'
    assert burn['effect']['attachment'] == 'chest' and burn['effect']['model'] == r'abilities\spells\nightelf\manaburn\manaburntarget.mdx'
    assert burn['lightning']['type'] == 'MBUR' and burn['lightning']['width'] == 45
    assert burn['lightning']['texture'] == r'replaceabletextures\weather\manaburnbeam.blp'
    assert burn['lightningPeriodMs'] == 25 and burn['lightningLifetimeMs'] == 500
    assert burn['floatingText']['colorRgba'] == [82, 82, 255, 255]
    assert [burn['floatingText'][k] for k in ['fontSizeMillionths', 'lifetimeMs', 'fadeMs', 'height']] == [23000, 3000, 2000, 64]
    report['cases'].append('QE4 and QD4 intelligence burn, actual MBUR beam, AY1 timing and UYI text')
    assert all(v['mana'] == 40 for v in shell['levels'])
    assert [v['cooldownMs'] for v in shell['levels']] == [23000, 20000, 17000, 14000]
    assert [v['requestedStunMs'] for v in shell['levels']] == [600, 1200, 1800, 2400]
    assert [v['stunRank'] for v in shell['levels']] == [2, 5, 11, 15]
    assert [v['stunMs'] for v in shell['levels']] == [500, 1200, 1800, 2400]
    assert [shell[k] for k in ['durationMs', 'minimumExclusive', 'maximumExclusive', 'minimumLife', 'proxyId', 'marker']] == [2250, 200, 300000, 100, 'A04R', 'A2KP']
    assert shell['nativeDamageProfile']['attackType'] == 'ATTACK_TYPE_HERO' and shell['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert [v['attachment'] for v in shell['attachments']] == ['chest,left', 'chest,right', 'chest,mount,left', 'chest,mount,right']
    assert len({v['model'] for v in shell['attachments']}) == 4 and all('thornyshieldtarget' in v['model'] for v in shell['attachments'])
    report['cases'].append('QZ4 strict RSI thresholds, QGI compensation, DD1 discrete ranks and four native A2KP mounts')
    assert vendetta['buff']['id'] == 'B00K'
    assert [v['durationMs'] for v in vendetta['levels']] == [20010, 35010, 50010]
    assert [v['mana'] for v in vendetta['levels']] == [160, 210, 260]
    assert [v['cooldownMs'] for v in vendetta['levels']] == [70000, 60000, 50000]
    assert [v['moveBasisPoints'] for v in vendetta['levels']] == [1600, 1800, 2000]
    assert [v['backstabDamage'] for v in vendetta['levels']] == [250, 400, 550]
    assert all(v['fadeMs'] == 0 for v in vendetta['levels'])
    report['cases'].append('Three learned AOwk ranks, no inheritance from unused fourth rank')
    resources = set(data['resources'])
    assert len(resources) == len(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['nyxAssassinWindWalk', 'nyxAssassinSelect', 'nyxAssassinMove', 'nyxAssassinAttack', 'nyxAssassinReady']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    for key in ['model', 'portrait', 'icon']:
        assert hero[key] in resources
    assert burn['lightning']['texture'] in resources
    assert not any('chaoswarlock' in path or 'polymorph' in path for path in resources)
    for value in (impale['hitEffect'], impale['trailEffect'], burn['effect'], *shell['attachments']):
        assert value['model'] in resources
    report['cases'].append('Hero, icons, original sounds, skill assets and nested model closure')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
