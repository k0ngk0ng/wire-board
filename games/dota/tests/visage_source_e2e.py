import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/visage'
out.mkdir(exist_ok=True, parents=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from visage_data import build_visage

    combat = CombatData(AssetStore(root))
    kit = build_visage(combat)
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec['key']=='visage' and spec['id']=='UC60' and spec['abilities']==['A08X','A1NA','A0VX','A1NE']
    assert spec['button']==[3,0] and spec['tavern']=='n0LH'
    assert spec['auxiliaryAbilities']==[{'command':5,'abilityId':'A1O1','rankSlot':1,'cooldownSlot':4,'fixedRank':1}]
    hero=build_hero(combat,spec)
    assert hero['properName']=='Visage' and hero['name']=="Necro'lic" and hero['model']==r'units\orc\spiritwyvern\spiritwyvern.mdx'
    assert [hero[key] for key in ['attackMin','attackMax','moveSpeed','range','baseAttackPointMs','castPointMs']]==[48,58,285,600,460,200]
    assert hero['attributeAbility']['id']=='A0NR'
    chill,soul,cloak,summon=[kit['abilities'][key] for key in spec['abilities']]
    assert [a['hotkey'] for a in (chill,soul,cloak,summon)]==['G','C','V','T']
    assert [a['target'] for a in (chill,soul,cloak,summon)]==['unit','unit','passive','none']
    report['cases'].append('UC60 original SpiritWyvern, n0LH, skills, original passive display')
    assert [chill[k] for k in ['helper','proxy','boon','debuff']]==['A09C','e00E','Bcrs','Bcri']
    assert [r['durationMs'] for r in chill['levels']]==[3000,4000,5000,6000]
    assert [r['cooldownMs'] for r in chill['levels']]==[16000,14000,12000,10000]
    assert all([r[k] for k in ['mana','castRange','moveSlow','attackSlow','moveBonus','attackBonus']]==[100,700,3200,6400,3200,6400] for r in chill['levels'])
    assert chill['boonArt']['attachment']==chill['debuffArt']['attachment']=='overhead'
    report['cases'].append('HD5 HE5 target and owner speed changes, Ablo and Acri art')
    assert [r['mana'] for r in soul['levels']]==[170,160,150,140]
    assert [r['cap'] for r in soul['levels']]==[3,4,5,6]
    assert all(r['cooldownMs']==4000 and r['castRange']==1000 for r in soul['levels'])
    assert [soul[k] for k in ['radius','lower','upper','perCharge','lifeMs','damageBase','damagePerCharge','suppressedMs','periodMs','speed']]==[1400,2,3000,110,6000,20,65,4000,30,1000]
    assert [soul[k] for k in ['meterKey','countKey','suppressionKey','missile','neutral']]==[443,450,2484,'h0BE','n00L']
    assert soul['tag']=={'height':0,'fontSizeMillionths':23000,'activeRgb':[0,204,0],'symbol':'|','separator':' ','ownerOnly':True,'permanent':True}
    assert [a['id'] for a in soul['indicators']]==['A1O1','A1O2','A1NZ','A1N9','A1NY','A1O0','A1O3']
    assert [a['id'] for a in soul['fullIndicators']]==['A1O7','A1O8','A1O9']
    assert soul['fullIndicators'][2]['damageTakenBasisPoints']==4000 and soul['fullIndicators'][2]['button'] is None
    assert [len(row['art']) for row in soul['orbs']]==[1,2,3,4,5,6] and len(soul['hands']['art'])==2
    assert kit['summonedUnits']['h0BE']['model'].endswith('skeletalmagemissile.mdx')
    report['cases'].append('ZB5 strict O72 damage listener, Z15/Z25/Z35 counters, Z85 IJ1 Z65 missile and live visual variants')
    assert [cloak[k] for k in ['innateBook','innate','baseMultiplier','countKey','maxLayers','minimumDamage','restoreMs']]==['A2TS','A2TR',12000,425,4,2,6000]
    for level,armor,resistance in zip(cloak['levels'],[1,2,4,5],[3,6,12,16]):
        assert len(level['layers'])==4
        for index,entry in enumerate(level['layers'],1):
            assert entry['armor']==armor*index and entry['damageTakenBasisPoints']==10000-100*resistance*index
    report['cases'].append('A2TR, HX5 independent timers and sixteen HH5 native book pairs')
    assert summon['scepter']['holder']=='I0OS' and summon['scepter']['ability']=='A2IG' and 'I0AY' in summon['scepter']['itemIds']
    assert [summon[k] for k in ['initial','periodMs','rechargeCount','proxy','stomp','stompBuff']]==[7,1000,15,'e00E','A1NF','BPSE']
    assert [r['cooldownMs'] for r in summon['levels']]==[180000,160000,140000]
    assert [r['perCharge'] for r in summon['levels']]==[8,14,22]
    assert [r['healHundredths'] for r in summon['levels']]==[5000,6875,8750]
    assert [r['stunMs'] for r in summon['levels']]==[1000,1250,1500]
    assert [r['damage'] for r in summon['levels']]==[60,100,140]
    assert [r['fliers'] for r in summon['levels']]==[['u014','u01D','u01R'],['u015','u01E','u01S'],['u016','u01F','u01T']]
    assert [r['stones'] for r in summon['levels']]==[['u017','u01A','u01U'],['u019','u01B','u01V'],['u018','u01C','u01W']]
    assert summon['offsets']==[[75,75],[-75,-75],[75,0]]
    assert [entry['bonus'] for entry in summon['bits']]==[1,2,4,8,16,32,64,128,256]
    for i,r in enumerate(summon['levels']):
        assert r['stompRadius']==325 and r['stompDelayMs']==1000 and r['mana']==150
        for body,stone,command in zip(r['fliers'],r['stones'],r['commands']):
            flyer=kit['summonedUnits'][body]
            statue=kit['summonedUnits'][stone]
            assert flyer['hp']==300+i*150 and flyer['movementType']=='fly' and 'Amim' in flyer['nativeAbilityIds']
            assert statue['hp']==400+i*150 and 'Avul' in statue['nativeAbilityIds'] and 'stand alternate' in statue['nativeSequences']
            form=kit['abilities'][command]
            assert form['hotkey']=='F' and form['button']==[0,2]
            assert [form[k] for k in ['flight','stone','castMs','durationMs','landMs','takeoffMs','cooldownMs']]==[body,stone,700,8000,500,500,26000]
    report['cases'].append('HP5 HT5 G21, three original flying and stone families, nine F orders, stomp and Scepter')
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
