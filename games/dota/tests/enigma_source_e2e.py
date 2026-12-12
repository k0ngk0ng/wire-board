import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/enigma'
out.mkdir(exist_ok=True, parents=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from enigma_data import build_enigma

    combat = CombatData(AssetStore(root))
    kit = build_enigma(combat)
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec == {'key':'enigma','id':'Uktl','button':[0,1],'tavern':'n01D','abilities':['A0I7','A180','A0B1','A1BX']}
    hero=build_hero(combat,spec)
    assert hero['model']=='voidwalker.mdx' and hero['properName']=='Darchrow'
    assert [hero[k] for k in ['attackMin','attackMax','moveSpeed','range','baseAttackPointMs','castPointMs']]==[42,48,300,500,400,300]
    assert hero['attributesLevel1']=={'STR':17,'AGI':14,'INT':20}
    assert hero['attributeGainHundredths']=={'STR':210,'AGI':100,'INT':340}
    mal,convert,pulse,hole=[kit['abilities'][code] for code in spec['abilities']]
    assert [a['hotkey'] for a in (mal,convert,pulse,hole)]==['F','C','D','B']
    assert [a['target'] for a in (mal,convert,pulse,hole)]==['unit','unit','point','point']
    report['cases'].append('Uktl original slots, template stats, portrait and timings')
    assert mal['hitsMs']==[0,2000,4000] and mal['stunId']=='A0X6' and mal['buff']=='BPSE'
    assert [r['damage'] for r in mal['levels']]==[25,40,55,70]
    assert [r['stunMs'] for r in mal['levels']]==[250,500,750,1000]
    assert [r['mana'] for r in mal['levels']]==[110,130,150,160]
    assert [r['stunRank'] for r in mal['levels']]==[1,2,3,4]
    assert all(r['castRange']==600 and r['cooldownMs']==15000 for r in mal['levels'])
    report['cases'].append('G13 GI3 FQ3 DD1 DB1 delayed stun and original damage')
    assert convert['maxLevel']==4 and convert['proxy']=='e00E' and convert['summonAbility']=='A17Z'
    assert convert['order']=='thunderbolt' and convert['nativeOrder']=='lavamonster' and convert['error']['text']=='That creature is too powerful.'
    assert convert['setHp']==1 and [p['mode'] for p in convert['packets']]==[2,1,3] and all(p['damage']==20 for p in convert['packets'])
    assert [r['unitId'] for r in convert['levels']]==['hwat','hwt2','hwt3','h006']
    assert all([r[k] for k in ['mana','cooldownMs','castRange','durationMs','count','splitHits','splitDelayMs','generations']]==[170,35000,700,35000,3,6,10,2] for r in convert['levels'])
    units=kit['summonedUnits']
    assert [units[r['unitId']]['hp'] for r in convert['levels']]==[180,200,220,240]
    assert all(units[r['unitId']]['attackProjectileSpeed']==900 and units[r['unitId']]['spellResistances'][0]['damageTakenBasisPoints']==5000 for r in convert['levels'])
    assert not convert['delayedRegistered'] and not convert['recolorRegistered']
    report['cases'].append('G23 GO3 and A17Z conversion and ANlm native split fields')
    assert [pulse[k] for k in ['radius','periodMs','ticks','proxyMs','helper','effectId']]==[625,1000,11,11000,'A0B2','X005']
    assert [r['maxHpBasisPoints'] for r in pulse['levels']]==[300,375,450,525]
    assert [r['mana'] for r in pulse['levels']]==[95,110,125,140]
    assert pulse['effect']['model'].endswith('deathanddecaytarget.mdx')
    assert kit['explicitSounds'][pulse['sound']]['source']['label']=='DeathAndDecayLoop'
    assert pulse['universal']['damageType']=='DAMAGE_TYPE_UNIVERSAL'
    report['cases'].append('FR3 FS3 FN3 FM3 X005 and 11 exact P6I mode 7 ticks')
    assert [hole[k] for k in ['radius','step','periodMs','margin','center','shadow','shadowCount','shadowMs','tidal']]==[425,2,50,150,'u004','h06R',4,1000,'A0C0']
    assert hole['clouds']==['A0X3','A0X4'] and hole['pulseEvals']==[20,40,60,80]
    assert len(hole['rects'])==6 and hole['error']['text']=='Cannot cast Blackhole here'
    assert [r['mana'] for r in hole['levels']]==[275,350,425]
    assert [r['cooldownMs'] for r in hole['levels']]==[200000,190000,180000]
    assert [r['outerDamage'] for r in hole['levels']]==[25,50,75]
    assert [r['innerDamage'] for r in hole['levels']]==[50,100,150]
    assert all(r['innerRadius']==200 and r['outerRadius']==400 and r['durationMs']==4000 and r['castRange']==275 for r in hole['levels'])
    assert hole['scepter']['ability']=='A2TX' and hole['scepter']['holder']=='I0PW' and 'I0AY' in hole['scepter']['itemIds']
    assert units['u004']['model']==r'effects\blackhole.mdx' and units['h06R']['shadow']['width']==2000
    report['cases'].append('GF3 GD3 G83 G93 GH3, Atdg, Aclf, A2TX, u004 center and original shadows')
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
