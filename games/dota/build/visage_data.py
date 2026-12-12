import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from undying_data import damage_profile
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def required(body, pattern):
    result=re.search(pattern,body)
    if result is None:
        raise ValueError('Visage original map binding changed: '+pattern)
    return result


def timer(body, repeat='false'):
    return integer(required(body,rf'TriggerRegisterTimerEvent\(t,([\d.]+),{repeat}\)')[1],1000)


def grant_art(combat,code):
    row=combat.ability_func[code]
    paths=row['TargetArt'].split(',')
    entries=[]
    for index in range(int(row['Targetattachcount'])):
        entries.append(original_effect(combat,paths[index%len(paths)],row['Targetattach'+(str(index) if index else '')]))
    return {'id':code,'art':entries}


def indicator(combat,code):
    row=combat.ability_func[code]
    data=combat.tables['AbilityData'][code]
    multiplier=10000-integer(data['DataB1'],10000) if data['code']=='AIsr' else 10000
    return {'id':code,'name':clean(combat.ability_strings[code]['Name']),'icon':combat.resource(row['Art']),
            'button':list(map(int,row['Buttonpos'].split(','))) if 'Buttonpos' in row else None,'damageTakenBasisPoints':multiplier}


def soul_data(combat,scripts,ability):
    body=scripts['Z85']
    missile=required(body,r'IJ1\(P7I,P8I,(\d+),"Z65",(\d+),false\)')
    packet=required(body,r'\(\((\d+)\+SUI\*(\d+)\)\*1.0\)')
    marker=required(body,r'SCI\(P7I,(\d+),([\d.]+)\)')
    effect=required(body,r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)')
    thresholds=required(scripts['RSI'],r'return (\d+)<d and d<(\d+)')
    base=int(required(scripts['Z35'],r'SUI=Q9I\(SUI,(\d+)\+GetUnitAbilityLevel')[1])
    for rank in ability['levels']:
        rank['cap']=rank['rank']+base
    text=scripts['Z15']
    color=required(text,r'c1="\|c[0-9a-f]{2}([0-9a-f]{6})"')[1]
    tag={'height':int(required(text,r'SetTextTagPosUnit\(tt,P7I,(\d+)\)')[1]),
         'fontSizeMillionths':integer(required(text,r'SetTextTagText\(tt,FB1,([\d.]+)\)')[1],1000000),
         'activeRgb':[int(color[index:index+2],16) for index in range(0,6,2)],
         'symbol':required(text,r'local string c="([^"]+)"')[1].replace('||','|'),'separator':required(text,r'local string p="([^"]+)"')[1],
         'ownerOnly':'GetOwningPlayer(P7I)==GetLocalPlayer()' in text,'permanent':'SetTextTagPermanent(tt,true)' in text}
    source=scripts['Z25']
    displayed=[rawcode(value) for value in re.findall(r'UnitRemoveAbility\(SFI,(\d+)\)',source.split('elseif SUI==1',1)[0])]
    effects=[rawcode(value) for value in re.findall(r'IA1\(SFI,(\d+)\)',source)]
    regular=[effects[0],*displayed[3:9]]
    full=displayed[:3]
    orbs=displayed[9:15]
    if len(orbs)!=6 or set(effects)!=set(regular+full+orbs+[effects[-1]]):
        raise ValueError('Visage Z25 indicator or attachment sequence changed')
    ability.update({
        'radius':int(required(scripts['ZB5'],r'QLI\(ZC5,ZD5\)<(\d+)')[1]),
        'lower':int(thresholds[1]),'upper':int(thresholds[2]),
        'neutral':rawcode(required(scripts['ZB5'],r'GetUnitTypeId\(GetEventDamageSource\(\)\)==(\d+)')[1]),
        'excludedVictims':[rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)',scripts['O72'])],
        'meterKey':int(required(scripts['ZB5'],r'LoadReal\(LY,\(GetHandleId\(ZC5\)\),\((\d+)\)')[1]),
        'countKey':int(required(scripts['Z35'],r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]),
        'perCharge':int(required(scripts['Z35'],r'Z45=(\d+)')[1]),'lifeMs':timer(scripts['ZB5']),
        'damageBase':int(packet[1]),'damagePerCharge':int(packet[2]),'damageProfile':damage_profile(scripts['P6I'],1),
        'suppressionKey':int(marker[1]),'suppressedMs':integer(marker[2],1000),
        'missile':rawcode(missile[1]),'speed':int(missile[2]),'periodMs':timer(scripts['IJ1'],'true'),
        'effect':original_effect(combat,effect[1],effect[2]),'tag':tag,
        'indicators':[indicator(combat,ident) for ident in regular],
        'fullIndicators':[indicator(combat,ident) for ident in full],
        'orbs':[grant_art(combat,ident) for ident in orbs],'hands':grant_art(combat,effects[-1]),
        'scriptFunctions':['MH1','ZH5','ZG5','ZF5','ZB5','ZA5','Z95','Z85','Z75','Z65','Z55','Z35','Z25','Z15','RSI','T2I','O42','O52','O62','O72','IJ1','ID1','P6I','SCI','SBI'],
    })


def cloak_data(combat,scripts,ability):
    table=combat.tables['AbilityData']
    innate=next(key for key in combat.tables['UnitAbilities']['UC60']['abilList'].split(',') if key!='AInv')
    base=table[innate]['DataA1']
    books=[rawcode(value) for value in re.findall(r'IA1\(P7I,(\d+)\)',scripts['HH5'])]
    maximum=int(required(scripts['HV5'],r'HZ5=Q9I\(HZ5\+1,(\d+)\)')[1])
    for rank in ability['levels']:
        values=[]
        for book in books[(rank['rank']-1)*maximum:rank['rank']*maximum]:
            armor,resist=table[book]['DataA1'].split(',')
            if table[armor]['code']!='AIde' or table[resist]['code']!='AIdd':
                raise ValueError('Visage Gravekeeper cloak subabilities changed')
            values.append({'book':book,'armorId':armor,'resistId':resist,'armor':integer(table[armor]['DataA1']),
                           'damageTakenBasisPoints':integer(table[resist]['DataE1'],10000)})
        rank['layers']=values
    ability.update(innateBook=innate,innate=base,baseMultiplier=integer(table[base]['DataE1'],10000),
                   countKey=int(required(scripts['HY5'],r'SaveInteger\(LY,\(S5I\),\((\d+)\),\(4\)')[1]),maxLayers=maximum,
                   minimumDamage=int(required(scripts['HX5'],r'GetEventDamage\(\)>(\d+)')[1]),restoreMs=timer(scripts['HX5']),
                   scriptFunctions=['G2O','MZ1','HK5','HJ5','HY5','HX5','HV5','HH5','T2I','IA1'])


def scepter(combat,scripts,key,enhanced):
    ident=int.from_bytes(b'UC60','big')
    token=required(scripts['ED1'],rf'EE1=={ident} then\nreturn (\w+)')[1]
    upgrade=rawcode(required(scripts['EF1'],rf'EE1=={ident} then\nreturn (\d+)')[1])
    if combat.tables['AbilityData'][upgrade]['DataC1']!=key+','+enhanced:
        raise ValueError('Visage Scepter replacement changed')
    aliases=set(re.findall(r'E81==(\w+)',scripts['EH1']))
    holders={}
    for block in scripts['main'].split('set GO0=GO0+1\n')[1:]:
        names=set(re.findall(r'(?m)^set (\w+)=GO0$',block))&aliases
        item=re.search(r'(?m)^set FR0\[GO0\]=(\d+)$',block)
        if item and names:
            code=rawcode(item[1])
            if combat.tables['ItemData'][code]['class']=='Permanent':
                holders.update({alias:code for alias in names})
    return {'ability':enhanced,'upgrade':upgrade,'holder':holders[token],'itemIds':sorted(set(holders.values()))}


def original(combat,key,mode):
    data=combat.ability(key)
    profile=combat.ability_func[key]
    data.update(kind='passive' if mode=='passive' else 'active',target=mode,nativeFunctions=profile,nativeRuntimeObserved=False,
                animation=profile.get('Animnames','spell').replace(',',' '),targetTypes=[value for value in data['nativeFields'].get('targs1','').split(',') if value and value!='_'])
    return data


def familiar_data(combat,scripts,abilities,ability,enhanced):
    cast=scripts['HP5']
    commands=[rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)',scripts['ZI5'])][2:]
    table=combat.tables['AbilityData']
    families={}
    units={}
    for key in commands:
        fields=table[key]
        data=original(combat,key,'none')
        flight,stone=fields['DataA1'],fields['UnitID1']
        data.update(flight=flight,stone=stone,castMs=integer(fields['Cast1'],1000),durationMs=integer(fields['HeroDur1'],1000),
                    cooldownMs=integer(fields['Cool1'],1000),landMs=integer(fields['DataC1'],1000),takeoffMs=integer(fields['DataD1'],1000))
        abilities[key]=data
        families[flight]=(stone,key)
        units[flight]=unit_data(combat,flight)
        units[stone]=unit_data(combat,stone)
        if 'stand alternate' not in units[stone]['nativeSequences'] or 'Avul' not in units[stone]['nativeAbilityIds']:
            raise ValueError('Visage missing native stone pose')
        units[stone]['animationProperties']=['alternate']
    spawns={}
    offsets={}
    for handle,identifier,x,y in re.findall(r'set (\w+)=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x([+-]\d+),y([+-]\d+)?,GetUnitFacing',cast):
        spawns.setdefault(handle,[]).append(rawcode(identifier))
        offsets[handle]=[int(x),int(y or 0)]
    multipliers=list(map(int,re.findall(r'set HS5=(\d+)',scripts['HM5'])))
    heal=required(scripts['HT5'],r'UNIT_STATE_LIFE\)\+([\d.]+)\+([\d.]+)\*SUI')
    spell=rawcode(required(scripts['HL5'],r'IA1\(I01,(\d+)\)')[1])
    stomp=table[spell]
    for rank in ability['levels']:
        index=rank['rank']-1
        n=str(index+1)
        fliers=[entries[index] for entries in spawns.values()]
        rank.update(fliers=fliers,stones=[families[key][0] for key in fliers],commands=[families[key][1] for key in fliers],perCharge=multipliers[index],
                    healHundredths=integer(heal[1],100)+integer(heal[2],100)*rank['rank'],stunMs=integer(stomp['HeroDur'+n],1000),
                    damage=integer(stomp['DataA'+n]),stompRadius=integer(stomp['Area'+n]),stompDelayMs=integer(stomp['Cast'+n],1000))
    bits=[]
    for number,value in re.findall(r'(?m)^set BS\[(\d+)\]=(\d+)$',combat.jass):
        key=rawcode(value)
        bit=integer(table[key]['DataA1'])
        if int(number)!=len(bits) or bit!=1<<int(number):
            raise ValueError('Visage G21 bonus bits changed')
        bits.append({'id':key,'bonus':bit})
    effect=required(cast,r'AddSpecialEffectTarget\("([^"]+)",HQ5,"([^"]+)"\)')
    ability.update({
        'scepter':scepter(combat,scripts,ability['id'],enhanced),'offsets':list(offsets.values()),'bits':bits,
        'initial':int(required(cast,r'SaveInteger\(LY,\(S5I\),\(194\),\((\d+)\)')[1]),'periodMs':timer(cast,'true'),
        'rechargeCount':int(required(scripts['HT5'],r'ModuloInteger\(QX2,(\d+)\)')[1]),
        'proxy':rawcode(required(scripts['HL5'],r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'stomp':spell,'stompBuff':stomp['BuffID1'],'stompArt':original_effect(combat,combat.ability_func[spell]['Casterart']),
        'effect':original_effect(combat,effect[1],effect[2]),
        'scriptFunctions':['MF1','ZI5','HP5','HR5','HT5','HM5','HL5','G21','EF1','ED1','EH1','IA1'],
    })
    return units


def build_visage(combat):
    before=set(combat.resources)
    for suffix,destination in [('Func',combat.ability_func),('Strings',combat.ability_strings)]:
        for family in ['Common','Item']:
            for key,record in string_sections(combat.read('Units\\'+family+'Ability'+suffix+'.txt')).items():
                destination.setdefault(key,record)
    names=('MG1 HE5 HD5 G2O MZ1 HK5 HJ5 HY5 HX5 HV5 HH5 MF1 ZI5 HP5 HR5 HT5 HM5 HL5 G21 EF1 ED1 EH1 IA1 MH1 ZH5 '
           'ZG5 ZF5 ZB5 ZA5 Z95 Z85 Z75 Z65 Z55 Z35 Z25 Z15 RSI T2I O42 O52 O62 O72 IJ1 ID1 P6I SCI SBI main')
    scripts={name:combat.function(name) for name in names.split()}
    keys=combat.tables['UnitAbilities']['UC60']['heroAbilList'].split(',')
    skills=sorted([key for key in keys if key!='A0NR'],key=lambda key:integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    taverns={unit['type'] for unit in combat.scene['units'] if 'UC60' in combat.func.get(unit['type'],{}).get('Sellunits','').split(',')}
    if skills!=['A08X','A1NA','A0VX','A1NE'] or taverns!={'n0LH'}:
        raise ValueError('Visage skills or native tavern changed')
    indicators=rawcode(required(scripts['Z25'],r'IA1\(SFI,(\d+)\)')[1])
    spec={'key':'visage','id':'UC60','button':list(map(int,combat.func['UC60']['Buttonpos'].split(','))),'abilities':skills,'tavern':next(iter(taverns)),
          'auxiliaryAbilities':[{'command':5,'abilityId':indicators,'rankSlot':1,'cooldownSlot':4,'fixedRank':1}]}
    hero=build_hero(combat,spec)
    enhanced=rawcode(required(scripts['ZI5'],r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities={key:original(combat,key,mode) for key,mode in zip([*skills,enhanced,indicators],['unit','unit','passive','none','none','passive'])}
    chill,soul,cloak,summon=[abilities[key] for key in skills]
    proxy=rawcode(required(scripts['HE5'],r'CreateNUnitsAtLocFacingLocBJ\(1,(\d+),')[1])
    helper=rawcode(required(scripts['HE5'],r'UnitAddAbility\(bj_lastCreatedUnit,(\d+)\)')[1])
    fields=chill['nativeFields']
    bloodlust=combat.tables['AbilityData'][helper]
    for rank in chill['levels']:
        n=str(rank['rank'])
        rank.update(moveSlow=integer(fields['DataA'+n],10000),attackSlow=integer(fields['DataB'+n],10000),
                    moveBonus=integer(bloodlust['DataB'+n],10000),attackBonus=integer(bloodlust['DataA'+n],10000),
                    bonusMs=integer(bloodlust['HeroDur'+n],1000))
    chill.update(helper=helper,proxy=proxy,boon=bloodlust['BuffID1'],debuff=fields['BuffID1'],
                 boonArt=buff_data(combat,bloodlust['BuffID1']),debuffArt=buff_data(combat,fields['BuffID1']),scriptFunctions=['MG1','HD5','HE5'])
    soul_data(combat,scripts,soul)
    cloak_data(combat,scripts,cloak)
    units=familiar_data(combat,scripts,abilities,summon,enhanced)
    units[soul['missile']]=unit_data(combat,soul['missile'])
    audio=model_audio(combat,{path for path in combat.resources-before if path.endswith('.mdx')})
    return {
        'heroSpec':spec,'abilities':abilities,'summonedUnits':units,
        'sourceFunctions':{key:hashlib.sha256(body.encode('latin1')).hexdigest() for key,body in scripts.items()},
        'resources':sorted(combat.resources-before),'modelSoundEvents':audio,
        'appearance':{'sequences':original_effect(combat,hero['model'])['nativeSequences']},
        'nativeRuntimeObserved':False,
        'pendingNativeChecks':[
            'Acri and Ablo application order with immunity, NNI and spell block',
            'Z15 projection, Z25 atypical A1O8/A1O9 branches, 30 ms missile time ties',
            'A2TR and Gravekeeper AIdd multipliers, stack changes at level up',
            'Native familiar attack release, Stone Form morph and stomp timing, automatic owner selection',
        ],
    }
