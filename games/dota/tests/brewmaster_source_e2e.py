import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/brewmaster'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from brewmaster_data import build_brewmaster
    combat = CombatData(AssetStore(ROOT))
    package = build_brewmaster(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert package['heroSpec'] == {'key': 'brewmaster', 'id': 'Npbm', 'abilities': ['A06M', 'Acdh', 'A0MX', 'A0MQ'], 'tavern': 'n01B', 'button': [1, 1]}
    assert hero['model'] == r'units\creeps\pandarenbrewmaster\pandarenbrewmaster.mdx'
    assert (hero['castPointMs'], hero['baseAttackPointMs'], hero['moveSpeed'], hero['properName']) == (400, 350, 300, 'Mangix')
    skills = [package['abilities'][key] for key in hero['abilities']]
    clap, haze, brawler, split = skills
    assert [spell['hotkey'] for spell in skills] == ['C', 'D', 'B', 'R']
    assert [spell['nativeFields']['code'] for spell in skills] == ['AHtc', 'ANdh', 'ANdb', 'ANef']
    report['cases'].append('Npbm-placed-tavern-model-buttons-and-original-spell-objects')
    assert [r['damageHundredths'] for r in clap['levels']] == [10000, 17500, 25000, 30000]
    assert [r['mana'] for r in clap['levels']] == [90, 105, 130, 150]
    assert all(r['moveSlowBasisPoints'] == r['attackSlowBasisPoints'] == 1500 + r['rank'] * 1000 and (r['durationMs'], r['unitDurationMs'], r['cooldownMs'], r['aoe']) == (4000, 8000, 13000, 400) for r in clap['levels'])
    assert clap['buff']['id'] == 'BHtc' and clap['effect']['model'].endswith('thunderclapcaster.mdx')
    report['cases'].append('A06M-AHtc-two-slow-clocks-and-ground-effect')
    assert all((r['castRange'], r['aoe'], r['durationMs'], r['unitDurationMs'], r['mana'], r['cooldownMs']) == (850, 200, 8000, 12000, 50, 8000) for r in haze['levels'])
    assert [r['missBasisPoints'] for r in haze['levels']] == [4500, 5500, 6500, 7500]
    assert [r['moveSlowBasisPoints'] for r in haze['levels']] == [1400, 1800, 2200, 2600]
    assert haze['buff']['id'] == 'BNdh' and haze['projectile']['speed'] == 1500 and haze['projectile']['arcBasisPoints'] == 1500
    report['cases'].append('Acdh-ANdh-native-blind-duration-and-projectile')
    assert [r['idleMs'] for r in brawler['levels']] == [16000, 14000, 12000, 10000]
    assert all(r['evasionBasisPoints'] == r['chanceBasisPoints'] == (r['rank'] + 1) * 500 and r['criticalBasisPoints'] == 20000 for r in brawler['levels'])
    assert (brawler['book'], brawler['forcedAbility'], brawler['marker'], brawler['pollMs']) == ('A2XS', 'A2XT', 'A2XU', 500)
    assert (brawler['minimumExclusive'], brawler['watchMs'], brawler['neverMiss']) == (4000, 2500, True)
    assert brawler['excludedThresholdUnits'] == ['umtw', 'ebal']
    report['cases'].append('RI5-R05-TU5-Brawler-real-damage-threshold-and-GT1')
    assert split['scepter']['ability'] == 'A1B6' and split['scepter']['book'] == 'A1BE' and split['scepter']['nativeInventoryItemId'] == 'I0I7'
    assert [r['durationMs'] for r in split['levels']] == [15000, 17000, 19000]
    assert [r['cooldownMs'] for r in split['levels']] == [140000, 120000, 100000]
    assert [r['units'] for r in split['levels']] == [['npn1', 'npn2', 'npn3'], ['npn4', 'npn5', 'npn6'], ['n011', 'n012', 'n010']]
    assert (split['followMs'], split['radianceItem'], split['radiance']['id']) == (50, 'I0A8', 'A04I')
    assert [r['damageHundredths'] for r in split['immolation']] == [1500, 3000, 4500]
    assert [r['radius'] for r in split['immolation']] == [220] * 3
    assert (split['pulverize']['chanceBasisPoints'], split['pulverize']['damageHundredths'], split['pulverize']['fullRadius'], split['pulverize']['halfRadius']) == (2000, 4000, 150, 250)
    assert [package['summonedUnits'][r['units'][2]]['hp'] for r in split['levels']] == [1500, 2200, 3000]
    assert len(split['missiles']) == 3 and split['inherited'] == ['A0MX', 'Acdh', 'A06M']
    plates = package['abilities']
    assert [plates[k]['target'] for k in ['ACtb', 'ACcy', 'Adsm', 'ANwk']] == ['unit', 'unit', 'point', 'none']
    assert (plates['ACtb']['levels'][0]['damageHundredths'], plates['ACtb']['levels'][0]['durationMs']) == (5000, 2000)
    assert (plates['ACcy']['levels'][0]['durationMs'], plates['ACcy']['levels'][0]['unitDurationMs']) == (6000, 20000)
    assert (plates['ANwk']['fadeMs'], plates['ANwk']['speedBasisPoints'], plates['ANwk']['damageHundredths']) == (600, 5000, 10000)
    assert (plates['Adsm']['levels'][0]['aoe'], plates['Adsm']['summonDamageHundredths']) == (200, 20000)
    report['cases'].append('P41-TN5-TL5-TM5-summoned-heroes-and-upgrade')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    package['hero'] = hero
    report.update({'resources': len(package['resources']), 'functions': package['sourceFunctions'], 'pendingNativeChecks': package['pendingNativeChecks']})
    report['cases'].append('original-archives-models-sounds-and-JASS-digests')
    for name, output in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
