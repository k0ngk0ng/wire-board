import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode=True
root=Path(__file__).resolve().parents[3]
out=root/'.local/dota/validation/reaction-items'
out.mkdir(parents=True,exist_ok=True)
sys.path.insert(0,str(root/'games/dota/build'))
report={'passed':False,'cases':[],'nativeRuntimeObserved':False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from economy_data import EconomyData
    from reaction_items import build_reaction_items

    combat=CombatData(AssetStore(root))
    report['mapSha256']=combat.store.archives[0].sha256
    report['jassSha256']=hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256']=='326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256']=='0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    economy=EconomyData(combat)
    registration=economy.registration()
    assert len(registration['rows'])==364 and len(economy.catalog)==313
    before=set(combat.resources)
    definitions=build_reaction_items(combat,economy.catalog)
    expected={
        'I08O':['bladeMail','self','A15W',17000,2500,0],
        'I0BK':['bloodstone','point','A2TK',300000,10000,150],
        'I0KY':['urnOfShadows','anyUnit','A1MO',7000,0,950],
        'I0OE':['bladeOfTheReaper','anyUnit','A2HQ',10000,0,800],
        'I0N3':['corruptor','point','A1ZL',30000,0,100],
        'I0N6':['corruptor','point','A1ZM',30000,0,100],
    }
    assert set(definitions)==set(expected) and not economy.catalog['I0LF']['usable']
    for key,row in expected.items():
        definition=definitions[key]
        assert [definition[k] for k in ['type','target','abilityId','cooldownMs','manaCostHundredths','castRange']]==row
        assert definition['managesVisuals'] and definition['effects']
        assert all(path in combat.resources for path in definition['effects'])
        assert economy.catalog[key]['usable'] and not economy.catalog[key]['perishable']
        assert definition['abilityId']==economy.catalog[key]['abilities'][0]
    report['cases'].append('Original inventory aliases and active profiles; empty Urn and absent original icons retained')
    mail=definitions['I08O']
    assert mail['durationMs']==4500 and [mail['lower'],mail['upper']]==[200,300000]
    assert mail['art']['model'].endswith('spikebarrier.mdx') and mail['art']['attachment']=='chest'
    assert mail['marker']=='A04R' and mail['profile']['attackType']=='ATTACK_TYPE_HERO' and mail['profile']['damageType']=='DAMAGE_TYPE_MAGIC'
    report['cases'].append('K0O KIO RSI and P6I 3 reflection fields')
    blood=definitions['I0BK']
    assert [blood[k] for k in ['delayMs','charges','periodMs','healRadius','gainRadius','baseHeal','extraHeal','goldSaved','respawnSavedMs','retainBasisPoints']]==[10,8,1000,1700,1625,500,30,25,4000,6700]
    assert blood['passives']=={'hp':500,'mana':400,'manaRegenBasisPoints':20000,'hpRegenHundredths':900}
    assert blood['markerUnit']['id']=='H00M' and blood['markerUnit']['sight']=={'day':1800,'night':1800}
    assert blood['healArt']['model'].endswith('bloodstonehealtarget.mdx')
    report['cases'].append('ZQO MGO GTO GNO GMO IVO OPO WD1 WI1 native Bloodstone lifecycle')
    urn=definitions['I0KY']
    assert [urn[k] for k in ['gainRadius','first','perDeath','heal','durationMs','helper','buff','damageHundredths','tickMs','ticks']]==[1425,2,1,400,8000,'A1MM','B0CG',1875,1000,8]
    assert urn['friendlyArt']['model'].endswith('shadowwordpurple.mdx') and urn['hostileArt']['model'].endswith('urn_enemy.mdx')
    assert urn['neutralException']=='n00L' and len(urn['ignored'])==12
    report['cases'].append('IZO INO L1O LIO KUO L0O two Urn directions and explicit targets')
    reaper=definitions['I0OE']
    assert [reaper[k] for k in ['helper','proxy','buff','durationMs','firstOffset','followOffset','speed','periodMs','orderId']]==['A2E7','e00E','B0EN',8000,100,75,522,50,852274]
    assert reaper['deathArt']['model'].endswith('mirrorimagedeathcaster.mdx')
    report['cases'].append('IKO IJO IXO original A2E7 order, flight and copy controls')
    for key,unit,bonus,slow in [('I0N3','n0LM',13200,1200),('I0N6','n0LN',11200,400)]:
        active=definitions[key]
        assert {active['bonusId'],active['poisonId']}.isdisjoint(economy.catalog[key]['unresolvedAbilities'])
        assert active['treant']['id']==unit and active['treant']['hp']==400
        assert active['treant']['model'].endswith('corruptedent.mdx')
        assert [active[k] for k in ['durationMs','lifeBuff','nonHeroBasisPoints','slowBasisPoints','poisonMs','damage','fadeMs']]==[15000,'BTLF',bonus,slow,4000,3,2000]
        assert active['poisonArt']['model'].endswith('poisonstingtarget.mdx')
    report['cases'].append('ERO EPO MUO MPO two original Corrupted Treants and Aven')
    report['resources']={path:hashlib.sha256(combat.read(path)).hexdigest() for path in sorted(combat.resources-before)}
    names=sorted(set(name for value in definitions.values() for name in value['sourceFunctions']))
    report['functions']={name:hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() for name in names}
    (out/'data.json').write_text(json.dumps(definitions,indent=2,ensure_ascii=False)+'\n')
    report['passed']=True
finally:
    (out/'source.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report['cases']))
