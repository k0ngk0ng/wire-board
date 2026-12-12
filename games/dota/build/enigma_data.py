import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import slk
from hero_data import build_hero
from jakiro_data import label_sound
from undying_data import damage_profile
from vengeful_spirit_data import interface_error
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def required(body, pattern):
    result=re.search(pattern,body)
    if result is None:
        raise ValueError('Enigma native map binding changed: '+pattern)
    return result


def error_info(message,body):
    row=required(body,r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([\d.]+),"\|c([a-f0-9]+)"')
    return {'text':message,'color':[int(row[4][i:i+2],16) for i in range(0,8,2)],'lifetimeMs':integer(row[3],1000),
            'nativePositionHundredths':[integer(row[1],100),integer(row[2],100)],'sound':'enigmaError'}


def scepter_info(combat,scripts,normal,enhanced):
    ident=int.from_bytes(b'Uktl','big')
    alias=required(scripts['ED1'],rf'EE1=={ident} then\nreturn (\w+)')[1]
    book=rawcode(required(scripts['EF1'],rf'EE1=={ident} then\nreturn (\d+)')[1])
    table=combat.tables['AbilityData']
    upgrade=table[book]['DataA1']
    if table[upgrade]['DataC1']!=normal+','+enhanced:
        raise ValueError('Enigma A2TY native replacement changed')
    names=set(re.findall(r'E81==(\w+)',scripts['EH1']))
    ids={}
    for block in scripts['main'].split('set GO0=GO0+1\n')[1:]:
        aliases=set(re.findall(r'(?m)^set (\w+)=GO0$',block))&names
        item=re.search(r'(?m)^set FR0\[GO0\]=(\d+)$',block)
        if aliases and item:
            code=rawcode(item[1])
            if combat.tables['ItemData'][code]['class']=='Permanent':
                ids.update({name:code for name in aliases})
    return {'book':book,'upgrade':upgrade,'ability':enhanced,'itemIds':sorted(set(ids.values())),'holder':ids[alias]}


def malefice_data(combat,scripts,ability):
    stun_id=rawcode(required(scripts['DD1'],r'UnitAddAbility\(I01,(\d+)')[1])
    stun=combat.tables['AbilityData'][stun_id]
    records=re.findall(r'set PAI=(\d+)\nset FU3=([\d.]+)',scripts['FQ3'])
    thresholds=[(integer(duration,1000),int(index)) for duration,index in re.findall(r'DC1>=([\d.]+) then\nreturn (\d+)',scripts['DB1'])]
    for level,(damage,seconds) in zip(ability['levels'],records,strict=True):
        rank=next(index for threshold,index in thresholds if integer(seconds,1000)>=threshold)
        level.update(damage=int(damage),stunMs=integer(stun['HeroDur'+str(rank)],1000),stunRank=rank)
    ability.update(hitsMs=[0]+[integer(value,1000) for value in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false',scripts['GI3'])],
                   stunId=stun_id,buff=stun['BuffID1'],proxy=rawcode(required(scripts['DD1'],r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1]),
                   stunOrder=required(scripts['DD1'],r'IssueTargetOrder\(I01,"(\w+)"')[1],damageProfile=damage_profile(scripts['P6I'],1),
                   scriptFunctions=['XY1','G13','GI3','G03','FQ3','DD1','DB1','NNI','P6I'])


def conversion_data(combat,scripts,ability):
    body=scripts['GO3']
    summon=rawcode(required(body,r'IA1\(I01,(\d+)')[1])
    fields=combat.tables['AbilityData'][summon]
    metadata=slk(combat.read(r'Units\AbilityMetaData.slk'))
    if fields['code']!='ANlm' or [metadata['Nlm'+str(i)]['data'] for i in range(2,7)]!=list('23456'):
        raise ValueError('Enigma ANlm metadata changed')
    for level in ability['levels']:
        n=str(level['rank'])
        level.update(unitId=fields['UnitID'+n],durationMs=integer(fields['Dur'+n],1000),count=integer(fields['DataA'+n]),
                     splitDelayMs=integer(fields['DataB'+n],1000),splitHits=integer(fields['DataC'+n]),
                     splitBonusMs=integer(fields.get('DataE'+n,0),1000),generations=integer(fields['DataF'+n]))
    maximum=int(required(scripts['G23'],r'G33>(\d+)')[1])
    message=rawcode(required(scripts['G23'],r'GetObjectName\((\d+)')[1])
    packets=[{'mode':int(mode),'damage':int(amount),'profile':damage_profile(scripts['P6I'],int(mode))} for mode,amount in re.findall(r'P6I\(P7I,P8I,(\d+),(\d+)\)',body)]
    buff=fields['BuffID1']
    art=combat.ability_func[buff]
    ability.update({
        'summonAbility':summon,'proxy':rawcode(required(body,r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'setHp':int(required(body,r'SetUnitState\(P8I,UNIT_STATE_LIFE,(\d+)')[1]),'packets':packets,'maxLevel':maximum,
        'highLevels':{key:integer(row['level']) for key,row in combat.tables['UnitBalance'].items() if integer(row.get('level',1))>maximum},
        'error':error_info(clean(combat.strings[message]['Name']),scripts['PZI']),
        'nativeOrder':required(body,r'IssueImmediateOrder\(I01,"(\w+)"')[1],'buff':buff,
        'missile':{**original_effect(combat,art['Missileart']),'speed':integer(art['Missilespeed']),'arcBasisPoints':integer(art['Missilearc'],10000)},
        'recolorRegistered':combat.jass.count('DemonicConversion_Recolor')>1,'delayedRegistered':combat.jass.count('DemonicConversion_Delayed')>1,
        'scriptFunctions':['XK1','G43','G23','GO3','PJI','PZI','P6I','IA1'],
    })


def pulse_data(combat,scripts,ability):
    cast=scripts['FR3']
    helper=rawcode(required(cast,r'UnitAddAbility\(bj_lastCreatedUnit,(\d+)\)')[1])
    fields=combat.tables['AbilityData'][helper]
    effect=fields['EfctID1']
    base,factor=required(scripts['FN3'],r'set BNI=\(([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel').groups()
    for level in ability['levels']:
        level['maxHpBasisPoints']=integer(base,100)+integer(factor,100)*level['rank']
    ability.update({
        'helper':helper,'effectId':effect,'effect':original_effect(combat,combat.ability_func[effect]['Effectart']),
        'targetArt':buff_data(combat,fields['BuffID1']),'sound':'enigmaPulse',
        'radius':int(required(scripts['FN3'],r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'ticks':int(required(scripts['FN3'],r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'periodMs':integer(required(scripts['FS3'],r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1],1000),
        'proxy':rawcode(required(cast,r'CreateNUnitsAtLocFacingLocBJ\(1,(\d+),')[1]),
        'proxyMs':integer(required(cast,r'UnitApplyTimedLifeBJ\(([\d.]+),')[1],1000),
        'lifeBuff':rawcode(required(cast,r'UnitApplyTimedLifeBJ\([\d.]+,(\d+),')[1]),
        'marker':rawcode(required(scripts['CA1'],r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'ancientExceptions':[rawcode(value) for value in re.findall(r'C11==(\d+)',scripts['CI1'])],
        'etherealMarkers':[rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)',scripts['P6I'].split('P9I==7 then')[1].split('else')[0])],
        'universal':damage_profile(scripts['P6I'],7,1),'ethereal':damage_profile(scripts['P6I'],7),
        'scriptFunctions':['XJ1','FT3','FR3','FS3','FN3','FM3','CA1','CI1','IC1','P6I'],
    })
    return label_sound(combat,combat.ability_func[effect]['Effectsoundlooped'])


def hole_data(combat,scripts,hole,enhanced):
    cast=scripts['GF3']
    tick=scripts['GD3']
    table=combat.tables['AbilityData']
    tidal=rawcode(required(cast,r'SetUnitAbilityLevel\(GE3,(\d+),SUI')[1])
    shadows=[rawcode(value) for value in re.findall(r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\)',cast)]
    clouds=[rawcode(value) for value in re.findall(r'IA1\(I01,(\d+)\)',cast)][::-1]
    center=rawcode(required(cast,r'GE3=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    shadow=rawcode(required(cast,r'SaveUnitHandle\(LY,\(S5I\),\(250\),\(CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    fields=table[tidal]
    for ability in [hole,enhanced]:
        for rank in ability['levels']:
            n=str(rank['rank'])
            rank.update(durationMs=integer(ability['nativeFields']['DataD'+n],1000),innerRadius=integer(fields['DataB'+n]),
                        outerRadius=integer(fields['Area'+n]),innerDamage=integer(fields['DataC'+n]),outerDamage=integer(fields['DataA'+n]))
    rects={}
    for ident in re.findall(r'RectContainsCoords\((\w+),x,y\)',scripts['GH3']):
        rects[ident]=[integer(v) for v in required(scripts['main'],r'set '+ident+r'=Rect\(([-\d.,]+)\)')[1].split(',')]
    exceptions=[rawcode(code) for name,pattern in [('G73',r'id==(\d+)'),('CI1',r'C11==(\d+)'),('POI',r'id==(\d+)'),('G83',r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')] for code in re.findall(pattern,scripts[name])]
    ability_func=combat.ability_func[tidal]
    hole.update({
        'scepter':scepter_info(combat,scripts,hole['id'],enhanced['id']),'rects':rects,
        'margin':int(required(scripts['G53'],r'PlayableArea\)\+(\d+)')[1]),
        'error':error_info(required(scripts['GH3'],r'PZI\(GetOwningPlayer\(GetTriggerUnit\(\)\),"([^"]+)"')[1],scripts['PZI']),
        'center':center,'shadow':shadow,'shadowCount':shadows.count(shadow),'shadowMs':integer(required(tick,r'\(250\)\)\),\d+,([\d.]+)\)')[1],1000),
        'proxy':rawcode(required(cast,r'I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'lifeBuff':rawcode(required(tick,r'\(250\)\)\),(\d+),')[1]),'tidal':tidal,
        'targetArt':buff_data(combat,fields['BuffID1']),'centerArt':original_effect(combat,ability_func['TargetArt'],ability_func['Targetattach']),
        'clouds':clouds,'cloudBuff':table[clouds[0]]['BuffID1'],'cloudRadius':integer(table[clouds[0]]['Area1']),
        'periodMs':integer(required(cast,r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1],1000),
        'pulseEvals':[int(v) for v in re.findall(r'GetTriggerEvalCount\(t\)==(\d+)',tick)],
        'fallbackEvals':int(required(tick,r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'radius':int(required(tick,r'GroupEnumUnitsInRange\(Z51,x,y,(\d+)')[1]),
        'step':int(required(scripts['G93'],r'DistanceBetweenPoints\(GB3,GA3\)-(\d+)')[1]),
        'ancientExceptions':exceptions,'scepterDamage':damage_profile(scripts['P6I'],8),
        'scriptFunctions':['XX1','GH3','GG3','GF3','GD3','G93','G83','G73','G63','G53','POI','CI1','TOI','P6I','M7I','PZI','PJI','EF1','ED1','EH1'],
    })


def build_enigma(combat):
    before=set(combat.resources)
    names=('XY1 G13 GI3 G03 FQ3 DD1 DB1 NNI P6I XK1 G43 G23 GO3 PJI PZI IA1 DemonicConversion_Recolor DemonicConversion_Delayed '
           'XJ1 FT3 FR3 FS3 FN3 FM3 CA1 CI1 IC1 XX1 GH3 GG3 GF3 GD3 G93 G83 G73 G63 G53 POI TOI M7I EF1 ED1 EH1 P25 main')
    scripts={name:combat.function(name) for name in names.split()}
    raw=combat.tables['UnitAbilities']['Uktl']['heroAbilList'].split(',')
    skills=sorted([key for key in raw if key!='Aamk'],key=lambda key:integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    taverns={row['type'] for row in combat.scene['units'] if 'Uktl' in combat.func.get(row['type'],{}).get('Sellunits','').split(',')}
    if skills!=['A0I7','A180','A0B1','A1BX'] or taverns!={'n01D'}:
        raise ValueError('Enigma original identities changed')
    spec={'key':'enigma','id':'Uktl','abilities':skills,'button':list(map(int,combat.func['Uktl']['Buttonpos'].split(','))),'tavern':next(iter(taverns))}
    hero=build_hero(combat,spec)
    extra=rawcode(required(scripts['GG3'],r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities={}
    for key,mode,script in zip([*skills,extra],['unit','unit','point','point','point'],['G13','G43','FT3','GG3','GG3']):
        if str(int.from_bytes(key.encode('ascii'),'big')) not in scripts[script]:
            raise ValueError('Enigma spell binding changed')
        data=combat.ability(key)
        profile=combat.ability_func[key]
        data.update(target=mode,kind='active',animation=profile['Animnames'],nativeFunctions=profile,nativeRuntimeObserved=False,
                    targetTypes=[value for value in data['nativeFields']['targs1'].split(',') if value and value!='_'])
        abilities[key]=data
    mal,convert,pulse,hole=[abilities[key] for key in skills]
    malefice_data(combat,scripts,mal)
    conversion_data(combat,scripts,convert)
    sound=pulse_data(combat,scripts,pulse)
    hole_data(combat,scripts,hole,abilities[extra])
    units={key:unit_data(combat,key) for key in [hole['center'],hole['shadow'],*[r['unitId'] for r in convert['levels']]]}
    sounds={'enigmaError':interface_error(combat,scripts['PZI']),pulse['sound']:sound}
    audio=model_audio(combat,{path for path in combat.resources-before if path.endswith('.mdx')})
    return {
        'heroSpec':spec,'abilities':abilities,'summonedUnits':units,'explicitSounds':sounds,
        'resources':sorted(combat.resources-before),'modelSoundEvents':audio,
        'sourceFunctions':{name:hashlib.sha256(body.encode('latin1')).hexdigest() for name,body in scripts.items()},
        'appearance':{'sequences':original_effect(combat,hero['model'])['nativeSequences']},
        'nativeRuntimeObserved':False,
        'pendingNativeChecks':[
            'DD1 dummy stun impact timing and subsequent immunity changes',
            'ANlm attack counter, split lifetime, generation cap and native model tint',
            'AUdd visual placement and tree loss, Atdg damage interval and Aclf mask timing',
            'G93 SetUnitPositionLoc collision projection, target interruption and ENDCAST timer ordering',
        ],
    }
