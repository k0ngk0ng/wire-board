import re

from economy_data import integer, rawcode
from extract import string_sections
from undying_data import damage_profile
from venomancer_data import original_effect, unit_data


def require(body, pattern):
    result=re.search(pattern,body)
    if result is None:
        raise ValueError('Reaction item source changed: '+pattern)
    return result


def attachment(combat,body):
    source=require(body,r'AddSpecialEffectTarget\("([^"]+)",\w+(?:\(\))?,"([^"]+)"\)')
    return original_effect(combat,source[1],source[2])


def source_clock(body,repeat='false'):
    return integer(require(body,rf'TriggerRegisterTimerEvent\(t,([\d.]+),{repeat}\)')[1],1000)


def active_item(catalog,source,ident,kind,target,functions):
    item=catalog[ident]
    ability=item['abilities'][0]
    row=item['nativeAbilities'][ability]
    ids=functions.split()
    if not item['usable'] or item['perishable'] or str(int.from_bytes(ability.encode('ascii'),'big')) not in source[ids[0]] or 'call '+ids[0]+'()' not in source['NAO']:
        raise ValueError('Original reaction item listener mismatch '+ident)
    return {'type':kind,'target':target,'abilityId':ability,'cooldownMs':integer(row.get('Cool1',0),1000),
            'manaCostHundredths':integer(row.get('Cost1',0),100),'castRange':integer(row.get('Rng1',0)),
            'managesVisuals':True,'effects':[],'sourceFunctions':ids,'nativeRuntimeObserved':False}


def blade_mail(combat,catalog,source):
    active=active_item(catalog,source,'I08O','bladeMail','self','K1O KIO K0O RSI P6I')
    bounds=require(source['RSI'],r'return (\d+)<d and d<(\d+)')
    art=attachment(combat,source['KIO'])
    require(source['K0O'],r'NW0=true\ncall P6I\(GetTriggerUnit\(\),GetEventDamageSource\(\),3,GetEventDamage\(\)\)\nset NW0=false')
    active.update(durationMs=source_clock(source['KIO']),art=art,effects=[art['model']],
                  marker=rawcode(require(source['K0O'],r'GetUnitAbilityLevel\(GetEventDamageSource\(\),(\d+)')[1]),
                  lower=integer(bounds[1],100),upper=integer(bounds[2],100),profile=damage_profile(source['P6I'],3))
    return active


def bloodstone(combat,catalog,source):
    active=active_item(catalog,source,'I0BK','bloodstone','point','MZO MHO MGO GTO GPO GJO GNO GMO GKO GLO IVO IHO IGO OPO D9O WI1 WD1 ZQO ZUO FYO')
    table=combat.tables['AbilityData']
    passive_chunk=source['ZQO'].split('if F01(GetManipulatedItem())==WM0 then\n')[-1].split('endif')[0]
    codes=[rawcode(value) for value in re.findall(r'IA1\(SFI,(\d+)\)',passive_chunk)]
    fields={'AIml':('hp',1),'AImm':('mana',1),'AIrm':('manaRegenBasisPoints',10000),'Arel':('hpRegenHundredths',100)}
    passives={}
    for key in codes:
        prop,scale=fields[table[key]['code']]
        passives[prop]=integer(table[key]['DataA1'],scale)
    if len(passives)!=len(fields):
        raise ValueError('Missing original WM0 passive')
    marker=rawcode(require(source['GNO'],r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    body=unit_data(combat,marker)
    art=attachment(combat,source['GLO'])
    health=require(source['GMO'],r'set JO=(\d+)\+(\d+)\*GetItemCharges')
    charges=int(require(source['D9O'],r'if EB1\(BA1\)==WM0 then\ncall SetItemCharges\(BA1,(\d+)')[1])
    if charges!=catalog['I0BK']['craftedCharges']:
        raise ValueError('Bloodstone charge disagreement')
    active.update({
        'passives':passives,'grants':codes,'markerUnit':body,'healArt':art,'effects':[art['model'],body['model']],
        'delayMs':source_clock(source['MHO']),'charges':charges,
        'periodMs':integer(require(source['main'],r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function GPO\)')[1],1000),
        'baseHeal':int(health[1]),'extraHeal':int(health[2]),'healRadius':int(require(source['GMO'],r',(\d+),Condition\(function GKO')[1]),
        'gainRadius':int(require(source['IVO'],r',(\d+),Condition\(function IHO')[1]),
        'minimumHp':integer(require(source['GKO'],r'UNIT_STATE_LIFE\)>(\d+)')[1],100),
        'marker':rawcode(require(source['GKO'],r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'goldSaved':int(require(source['OPO'],r'IAO-(\d+)\*GetItemCharges\(ES1\(AD1,FR0\[WM0\]')[1]),
        'respawnSavedMs':integer(require(source['OPO'],r'set A9O=-1\*\((\d+)\*GetItemCharges')[1],1000),
        'retainBasisPoints':integer(require(source['WI1'],r'GetItemCharges\(ES1\(W11,FR0\[WM0\]\)\)\*([\d.]+)')[1],10000),
        'excludeRevive':rawcode(require(source['WI1'],r'GetUnitTypeId\(W11\)!=(\d+)')[1]),
    })
    return active


def urn(combat,catalog,source):
    active=active_item(catalog,source,'I0KY','urnOfShadows','anyUnit','LOO L1O LIO L0O KUO INO IZO E74 E84 P6I')
    helper=rawcode(require(source['L1O'],r'UnitAddAbility\(I01,(\d+)\)')[1])
    row=combat.tables['AbilityData'][helper]
    buff=rawcode(require(source['LIO'],r'UnitRemoveAbility\(P8I,(\d+)\)')[1])
    art=combat.ability_func[buff]
    friendly=original_effect(combat,art['Targetart'],art['Targetattach'])
    hostile=attachment(combat,source['L1O'])
    damage=require(source['L0O'],r'P6I\(P7I,P8I,3,([\d.]+)/([\d.]+)\)')
    lifespan=integer(require(combat.jass,r'constant real NK0=([\d.]+)')[1],1000)
    if lifespan!=integer(row['HeroDur1'],1000) or buff not in row['BuffID1'].split(','):
        raise ValueError('Urn buff or duration disagreement')
    active.update({
        'proxy':rawcode(require(source['L1O'],r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
        'helper':helper,'buff':buff,'orderId':int(require(source['L1O'],r'IssueTargetOrderById\(I01,(\d+)')[1]),
        'gainRadius':int(require(source['INO'],r',(\d+),Condition\(function IZO')[1]),
        'marker':rawcode(require(source['IZO'],r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'first':int(require(source['IZO'],r'if EY1==0 then\nset EY1=(\d+)')[1]),
        'perDeath':int(require(source['IZO'],r'set EY1=EY1\+(\d+)')[1]),
        'durationMs':lifespan,'heal':integer(row['DataA1']),'friendlyArt':friendly,'hostileArt':hostile,
        'damageHundredths':integer(damage[1],100)//integer(damage[2]),'profile':damage_profile(source['P6I'],3),
        'tickMs':source_clock(source['L1O'],'true'),
        'ticks':int(require(source['L0O'],r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'ignored':[rawcode(value) for value in re.findall(r'id==(\d+)',source['KUO'])],
        'breakAbility':rawcode(require(source['E84'],r'GetSpellAbilityId\(\)==(\d+)')[1]),
        'neutralException':rawcode(require(source['LIO'],r'GetUnitTypeId\(GetEventDamageSource\(\)\)==(\d+)')[1]),
        'effects':[friendly['model'],hostile['model']],
    })
    return active


def reaper(combat,catalog,source):
    active=active_item(catalog,source,'I0OE','bladeOfTheReaper','anyUnit','MRO IKO IJO IXO RLI T2I IA1')
    helper=rawcode(require(source['IKO'],r'IA1\(I01,(\d+)\)')[1])
    row=combat.tables['AbilityData'][helper]
    buff=row['BuffID1']
    death=original_effect(combat,combat.ability_func[buff]['Specialart'])
    target=original_effect(combat,combat.ability_func[helper]['Targetart'])
    active.update({
        'proxy':rawcode(require(source['IKO'],r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
        'helper':helper,'buff':buff,'orderId':int(require(source['IKO'],r'IssueTargetOrderById\(I01,(\d+)')[1]),
        'locust':rawcode(require(source['IJO'],r'UnitAddAbility\(IYO,(\d+)\)')[1]),
        'redirect':rawcode(require(source['RLI'],r'GetUnitAbilityLevel\(RMI,(\d+)\)')[1]),
        'durationMs':integer(row['HeroDur1'],1000),'outgoingBasisPoints':integer(row['DataA1'],10000),
        'firstOffset':int(require(source['IJO'],r'SetUnitPosition\(IYO,GetUnitX\(P8I\)\+(\d+)')[1]),
        'followOffset':int(require(source['IXO'],r'set x=GetUnitX\(P8I\)\+(\d+)')[1]),
        'periodMs':source_clock(source['IJO'],'true'),'speed':int(require(source['IJO'],r'SetUnitMoveSpeed\(IYO,(\d+)\)')[1]),
        'targetArt':target,'deathArt':death,'effects':[target['model'],death['model']],
    })
    return active


def corruptor(combat,catalog,source,ident):
    active=active_item(catalog,source,ident,'corruptor','point','MUO MPO ERO EPO')
    ability=active['abilityId']
    bind=source['MUO'].split('GetSpellAbilityId()=='+str(int.from_bytes(ability.encode('ascii'),'big'))+' then\n',1)[1]
    unit=rawcode(require(bind,r'MPO\(GetTriggerUnit\(\),(\d+),x,y\)')[1])
    treant=unit_data(combat,unit)
    table=combat.tables['AbilityData']
    bonus,poison=catalog[ident]['abilities'][1:]
    venom=table[poison]
    buff=venom['BuffID1'].split(',')[0]
    if poison not in treant['nativeAbilityIds'] or venom['code']!='Aven' or table[bonus]['code']!='ANde':
        raise ValueError('Corruptor poison or demolition source changed')
    catalog[ident]['unresolvedAbilities']=[code for code in catalog[ident]['unresolvedAbilities'] if code not in {bonus,poison}]
    stats=table[bonus]
    hidden=next(key for key in treant['nativeAbilityIds'] if table[key]['code']=='Apiv')
    native=combat.ability_func[ability]
    poison_art=original_effect(combat,combat.ability_func[buff]['Targetart'])
    art=original_effect(combat,native['Specialart'],native['Specialattach'])
    lifetime=require(source['MPO'],r'UnitApplyTimedLife\(MQO,(\d+),([\d.]+)\)')
    active.update({
        'treant':treant,'durationMs':integer(lifetime[2],1000),'lifeBuff':rawcode(lifetime[1]),'fadeAbility':hidden,
        'fadeMs':integer(table[hidden]['Dur1'],1000),'poisonId':poison,'poisonBuff':buff,'poisonMs':integer(venom['Dur1'],1000),
        'damage':integer(venom['DataA1']),'slowBasisPoints':integer(venom['DataB1'],10000),
        'nonHeroBasisPoints':integer(stats['DataC1'],10000),'bonusId':bonus,'poisonArt':poison_art,'castArt':art,
        'effects':[treant['model'],art['model'],poison_art['model']],
        'poisonProfile':{'attackType':'ATTACK_TYPE_NORMAL','damageType':'DAMAGE_TYPE_POISON'},'tickMs':1000,'firstTickMs':10,
        'targetTypes':stats['targs1'].split(','),'missingOriginalIcon':catalog[ident].get('missingOriginalIcon'),
    })
    return active


def build_reaction_items(combat,catalog):
    for suffix,destination in [('Func',combat.ability_func),('Strings',combat.ability_strings)]:
        for family in ['Common','Item']:
            for key,row in string_sections(combat.read('Units\\'+family+'Ability'+suffix+'.txt')).items():
                destination.setdefault(key,row)
    names=('main NAO K1O KIO K0O RSI P6I MZO MHO MGO GTO GPO GJO GNO GMO GKO GLO IVO IHO IGO OPO D9O WI1 WD1 ZQO ZUO FYO '
           'LOO L1O LIO L0O KUO INO IZO E74 E84 MRO IKO IJO IXO RLI T2I IA1 MUO MPO ERO EPO')
    source={name:combat.function(name) for name in names.split()}
    for key,alias in [('I08O','V20'),('I0BK','WM0'),('I0KY','X60'),('I0OE','HU0'),('I0N3','HT0'),('I0N6','HR0')]:
        if alias not in catalog[key]['aliases']:
            raise ValueError('Original item registration changed '+key)
    return {
        'I08O':blade_mail(combat,catalog,source),
        'I0BK':bloodstone(combat,catalog,source),
        'I0KY':urn(combat,catalog,source),
        'I0OE':reaper(combat,catalog,source),
        'I0N3':corruptor(combat,catalog,source,'I0N3'),
        'I0N6':corruptor(combat,catalog,source,'I0N6'),
    }
