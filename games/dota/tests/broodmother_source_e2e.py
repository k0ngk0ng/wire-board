import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/broodmother'
out.mkdir(exist_ok=True, parents=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from broodmother_data import build_broodmother

    combat = CombatData(AssetStore(root))
    kit = build_broodmother(combat)
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec == {'key': 'broodmother', 'id': 'U006', 'abilities': ['A0BH','A2ZS','A0BK','A0WQ'], 'tavern': 'n005', 'button': [2,0]}
    hero = build_hero(combat, spec)
    assert hero['properName'] == 'Black Arachnia' and hero['primary'] == 'AGI'
    assert hero['model'] == r'units\creeps\spiderblack\spiderblack.mdx'
    assert hero['attributesLevel1'] == {'STR': 17, 'AGI': 18, 'INT': 18}
    assert hero['attributeGainHundredths'] == {'STR': 250, 'AGI': 220, 'INT': 200}
    assert [hero['attackMin'], hero['attackMax'], hero['moveSpeed'], hero['castPointMs'], hero['baseAttackPointMs']] == [44,50,295,200,400]
    spawn, web, bite, hunger = [kit['abilities'][code] for code in spec['abilities']]
    assert [row['target'] for row in (spawn,web,bite,hunger)] == ['unit','point','passive','none']
    assert [row['hotkey'] for row in (spawn,web,bite,hunger)] == ['W','B','P','T']
    assert bite['name'] == 'Incapacitating Bite' and bite['icon'].endswith('btnreddragondevour.blp')
    report['cases'].append('U006 native hero, original item skill slot A0BK and four legal native button positions')
    assert spawn['summonMetadata']['field'] == 'Cast' and spawn['summonMetadata']['displayName'] == 'WESTRING_AEVAL_NPA6'
    assert spawn['projectile']['speed'] == 1200 and spawn['projectile']['model'].endswith('webmissile.mdx')
    assert [spawn[k] for k in ['damagePerRank','pollMs','maxPolls','unitId','lifeBuff']] == [75,10,300,'n019','BFig']
    assert spawn['buff']['id'] == 'B0E7' and spawn['buff']['attachment'] == 'overhead'
    for i, rank in enumerate(spawn['levels'], 1):
        assert [rank[k] for k in ['rank','count','castTimeMs','durationMs','lifetimeMs','mana','cooldownMs','castRange']] == [i,i,0,2000,60000,120,10000,700]
    assert spawn['child']['unitId'] == 'n01E' and spawn['child']['ability'] == 'A002' and spawn['child']['lifetimeMs'] == 60000
    assert spawn['child']['durationMs'] == 2000 and spawn['child']['buff']['id'] == 'BNpa'
    assert [spawn['poison'][key] for key in ['ability','damage','slowBasisPoints','durationMs','heroMs']] == ['A0BJ',8,1500,6000,2000]
    units = kit['summonedUnits']
    assert units['n019']['hp'] == 450 and units['n01E']['hp'] == 175
    assert units['n019']['attackType'] == 'chaos' and units['n01E']['attackType'] == 'normal'
    report['cases'].append('ANpa Npa6, GX4 timing, n019 A002 n01E chain and A0BJ')
    assert web['charges'] == ['A2ZU','A2ZX','A2ZW','A2ZT','A2ZV']
    for count, code in enumerate(web['charges']):
        action = kit['abilities'][code]
        assert action['levels'][0]['mana'] == (50 if count else 0)
        assert action['levels'][0]['cooldownMs'] == 0 and action['levels'][0]['aoe'] == 900
        assert action['icon'].endswith('btnweb.blp' if count else 'btncancel.blp')
        assert str(count) in action['description']
    assert [web[k] for k in ['initial','rechargeMs','rechargeCount','webLimitPerRank','radius','pollMs','damageLockMs','minimumDamage']] == [1,1000,40,2,900,200,6000,2]
    assert [web[k] for k in ['counter','webCounter','damageKey','unitId','bonus','buff','ghost','doubleBuff','heroInvis','summonInvis']] == [830,279,785,'o003','A0BF','B01C','Aeth','B0HI','A021','A29C']
    assert web['damageException'] == 'A0RN' and web['neutralException'] == 'n00L' and web['clearRange'] == 50
    assert web['heroFadeMs'] == web['summonFadeMs'] == 2000 and web['summonAcquire']
    assert web['noCharges']['text'] == 'No more charges' and web['noCharges']['object'] == 'n0NY'
    assert kit['explicitSounds'][web['noCharges']['sound']]['source']['ownerOnly']
    assert units['o003']['model'] == r'war3mapimported\spinweb.mdx' and units['o003']['sight']['day'] == 75
    assert [r['container'] for r in web['levels']] == ['A304','A305','A303','A302']
    assert [r['regenHundredths'] for r in web['levels']] == [200,400,600,800]
    assert [r['moveBasisPoints'] for r in web['levels']] == [2000,2500,3000,3500]
    assert all(r['doubleBasisPoints'] == r['moveBasisPoints'] for r in web['levels'])
    report['cases'].append('GJI variants, G04 G34 GG4 GF4 GC4 GD4 G64 HJO and AUau Aasl Apiv')
    assert bite['nativeFields']['code'] == 'AIsb' and bite['buff']['id'] == 'B01D'
    assert [r['ability'] for r in bite['levels']] == ['A0BM','A0BL','A0BN','A0BO']
    assert [r['missBasisPoints'] for r in bite['levels']] == [3000,4000,5000,6000]
    assert [r['slowBasisPoints'] for r in bite['levels']] == [1000,2000,3000,4000]
    assert all(r['durationMs'] == 4000 and r['heroMs'] == 2000 for r in bite['levels'])
    report['cases'].append('AIsb four original Orb of Slow ANdh grants and B01D')
    assert hunger['book'] == 'A0WR' and hunger['buff'] == 'B01E'
    assert hunger['durationMs'] == 14000 and hunger['effect']['model'].endswith('vamppotioncaster.mdx')
    assert [r['damage'] for r in hunger['levels']] == [60,80,100]
    assert [r['lifestealBasisPoints'] for r in hunger['levels']] == [6000,8000,10000]
    assert all(r['cooldownMs'] == 45000 and r['mana'] == 100 for r in hunger['levels'])
    assert hunger['purges'] == ['AIpg','A02V','ACpu','A18D','A1OU','AIcy','A1SA','A2T2']
    report['cases'].append('GV4 GZ4 E31 A0WR flat damage, lifesteal and original effect')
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
