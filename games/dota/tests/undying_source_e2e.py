import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/undying'
out.mkdir(exist_ok=True, parents=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from undying_data import build_undying

    combat = CombatData(AssetStore(root))
    kit = build_undying(combat)
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec == {'key': 'undying', 'id': 'H00R', 'abilities': ['A15S', 'A0R5', 'A15V', 'A15J'], 'tavern': 'n0GK', 'button': [3, 2]}
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Undying' and hero['properName'] == 'Dirge'
    assert hero['model'] == r'units\creeps\zombie\zombie.mdx'
    assert hero['attributesLevel1'] == {'STR': 22, 'AGI': 10, 'INT': 27}
    assert hero['attributeGainHundredths'] == {'STR': 210, 'AGI': 80, 'INT': 250}
    assert [hero['attackMin'], hero['attackMax'], hero['range'], hero['moveSpeed']] == [54, 62, 128, 310]
    assert [hero['baseAttackPointMs'], hero['baseAttackTimeMs'], hero['castPointMs']] == [300, 1700, 450]
    assert hero['attributeAbility']['id'] == 'A0NR' and all(hero['attributeAbility']['hiddenByRank'])
    decay, rip, tomb, golem = [kit['abilities'][code] for code in spec['abilities']]
    assert [a['target'] for a in (decay, rip, tomb, golem)] == ['point', 'unit', 'point', 'none']
    assert [a['hotkey'] for a in (decay, rip, tomb, golem)] == ['D', 'R', 'T', 'F']
    report['cases'].append('H00R Dirge, attributes, original model, four native buttons and command timing')
    assert [r['damage'] for r in decay['levels']] == [20, 60, 100, 140]
    assert [r['mana'] for r in decay['levels']] == [70, 90, 110, 130]
    assert [r['cooldownMs'] for r in decay['levels']] == [10000, 8000, 6000, 4000]
    assert all(r['aoe'] == 325 and r['castRange'] == 625 for r in decay['levels'])
    assert [decay['radius'], decay['maxSteal'], decay['minStrength'], decay['durationMs']] == [350, 4, 1, 40000]
    assert decay['excludedHeroes'] == ['H00J', 'N0MM'] and decay['marker'] == 'A04R'
    assert decay['effect']['model'] == r'effects\decaygreen_groundonly_1.mdx'
    assert decay['caster']['model'].endswith('raiseskeleton.mdx') and decay['visualUnit'] == 'h07J'
    report['cases'].append('VO4 CE1 V14 V04 decay source and distinct cursor and script radii')
    assert [r['perUnit'] for r in rip['levels']] == [18, 22, 26, 30]
    assert [r['count'] for r in rip['levels']] == [11, 13, 15, 17]
    assert [r['cooldownMs'] for r in rip['levels']] == [24000, 18000, 12000, 6000]
    assert [r['mana'] for r in rip['levels']] == [50, 75, 100, 125]
    assert rip['radius'] == 1325 and rip['floorHp'] == 1 and rip['exempt'] == 'n0F5'
    assert rip['lightning']['type'] == 'SPLK' and rip['lightning']['durationMs'] == 600
    assert rip['lightning']['scriptColorBasisPoints'] == [1000, 6000, 4400, 9000]
    report['cases'].append('V34 equality, V74 caster radius, V54 V64 A41 settlement and original SPLK')
    assert [r['unitId'] for r in tomb['levels']] == ['n0FJ', 'n0FI', 'n0F6', 'n0FH']
    assert [r['radius'] for r in tomb['levels']] == [625, 825, 1025, 1225]
    assert [r['durationMs'] for r in tomb['levels']] == [15000, 20000, 25000, 30000]
    assert [r['lowHp'] for r in tomb['levels']] == [100, 200, 300, 400]
    assert [r['lowBasisPoints'] for r in tomb['levels']] == [2000, 2500, 3000, 3500]
    assert [r['mana'] for r in tomb['levels']] == [120, 130, 140, 150]
    assert [tomb['spawnMs'], tomb['pollMs'], tomb['hiddenPolls'], tomb['clearRange'], tomb['margin']] == [3000, 500, 4, 300, 50]
    assert tomb['immediate'] and tomb['lifeBuff'] == 'BTLF' and tomb['cleanupAboveHp'] == 1
    assert [tomb['fogMs'], tomb['fogRadius']] == [400, 600]
    assert [tomb['zombie'], tomb['acolyte'], tomb['caster']] == ['n0F5', 'h07H', 'e01V']
    assert tomb['acolyteAngles'] == [0, 120, 240] and tomb['acolyteRadius'] == 200
    assert tomb['strike']['slowBasisPoints'] == 700 and tomb['strike']['durationMs'] == 2500
    assert [tomb['lust'][k] for k in ['ability','buff','attackBasisPoints','moveBasisPoints','durationMs']] == ['A176','B0AN',5000,5000,60000]
    assert len(tomb['lust']['art']) == 2 and kit['explicitSounds'][tomb['soundKey']]['paths'][0].endswith('acolytemining.wav')
    units = kit['summonedUnits']
    for r in tomb['levels']:
        unit = units[r['unitId']]
        assert unit['hp'] == 200 * r['rank'] and unit['bountyMin'] == 50 + 25 * r['rank']
        assert unit['model'] == r'war3mapimported\tombstone01.mdx'
        assert 'stand work' in unit['nativeSequences']
    assert 'stand work gold' in units[tomb['acolyte']]['nativeSequences']
    assert units[tomb['zombie']]['moveSpeed'] == 375
    report['cases'].append('VW4 VG4 C81 VA4 VD4 VF4 timing, models, TF sound, A15Z, A176 and original tombstones')
    assert golem['form']['id'] == 'H07I' and golem['form']['model'].endswith('fleshgolem.mdx')
    assert golem['buff'] == 'B0AH' and golem['book'] == 'A17A' and golem['bookHideMs'] == 10
    assert [(a['id'], a['radius'], a['slowBasisPoints']) for a in golem['auras']] == [('A177',750,500),('A15K',250,1000),('A178',550,500)]
    assert all(r['mana'] == 100 and r['cooldownMs'] == 75000 and r['durationMs'] == 30000 for r in golem['levels'])
    assert [r['amplificationBasisPoints'] for r in golem['levels']] == [2000, 2500, 3000]
    assert [r['scepterBasisPoints'] for r in golem['levels']] == [3000, 3500, 4000]
    assert [golem[k] for k in ['registerRadius','damageRadius','minimumDamage','fullRadius','falloffStart','falloffBasisPoints']] == [750,775,4,200,150,1500]
    assert [golem[k] for k in ['scepterItem','soul','soulSpeed','soulPeriodMs']] == ['I0L5','h07Y',600,30]
    assert {'I0AY', 'I0L5'} <= set(golem['scepterItems'])
    assert all(combat.tables['ItemData'][code]['class'] == 'Permanent' for code in golem['scepterItems'])
    assert {'ED1', 'EH1', 'F9O'} <= set(kit['sourceFunctions'])
    assert golem['healBasisPoints'] == [600,200] and golem['scepterHealBasisPoints'] == [1000,300]
    assert golem['universal']['damageType'] == 'DAMAGE_TYPE_UNIVERSAL' and golem['ethereal']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    report['cases'].append('H07I AEme, A17A, VM4, VS4 and IJ1 h07Y, VJ4 with original Dirge Scepter')
    for key, digest in kit['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(key).encode('latin1')).hexdigest() == digest
    for path in kit['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    report.update(sourceFunctions=kit['sourceFunctions'], resourceCount=len(kit['resources']), archiveEvidence=combat.store.archives[0].evidence)
    kit['hero'] = hero
    (out / 'data.json').write_text(json.dumps(kit, indent=2, ensure_ascii=False) + '\n')
    (out / 'members.json').write_text(json.dumps(combat.members, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report['cases']))
