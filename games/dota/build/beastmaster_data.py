import re

from economy_data import integer, rawcode
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect


def require(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Original Beastmaster script differs at ' + pattern)
    return found


def packet(body, mode):
    found = require(body, r'if P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    return {'attack': found[1] == 'true', 'ranged': found[2] == 'true', 'attackType': found[3], 'damageType': found[4]}


def buff_art(combat, code):
    profile = combat.ability_func[code]
    return original_effect(combat, profile['Targetart'], profile.get('Targetattach', 'origin'))


def scepter(combat, bodies, ordinary, enhanced):
    upgrade = rawcode(require(bodies['EF1'], r'EE1==1211117636 then\nreturn (\d+)')[1])
    alias = require(bodies['ED1'], r'EE1==1211117636 then\nreturn (\w+)')[1]
    row = combat.tables['AbilityData'][upgrade]
    if row['code'] != 'ANeg' or row['DataC1'] != ordinary + ',' + enhanced:
        raise ValueError('Original Beastmaster engineering upgrade changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    ids = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        declared = set(re.findall(r'(?m)^set (\w+)=GO0$', block)) & aliases
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if item and declared:
            code = rawcode(item[1])
            if combat.tables['ItemData'][code]['class'] == 'Permanent':
                ids.update({name: code for name in declared})
    return {'itemIds': sorted(set(ids.values())), 'holderItem': ids[alias], 'ability': enhanced, 'upgrade': upgrade}


def build_axes(combat, bodies, axes, global_profile):
    cast, tick, hit = bodies['UF2'], bodies['UB2'], bodies['UA2']
    timer = re.findall(r'TimerStart\(\w+,([\d.]+),true,function UB2\)', cast)
    types = re.findall(r'CreateUnit\(GetOwningPlayer\(PKI\),(\d+),Ax,Ay,270.0\)', cast)
    angles = [integer(value) for value in re.findall(r'Cos\(Atan2\(Cy-Ay,Cx-Ax\)([+-]\d+)\)', cast)]
    reverse = [integer(value) for value in re.findall(r'\(292\),\(\((-?\d+)\)\*1.0\)', cast)]
    if len(timer) != 2 or len(set(timer)) != 1 or len(types) != 2 or types[0] != types[1] or reverse != [-value for value in angles]:
        raise ValueError('Unexpected paired Wild Axes timer or angular phase')
    if 'Ax*a*a+Bx*2*a*b+Cx*b*b' not in tick or 'a<0 and UD2' not in tick or 'a>1 and UD2==false' not in tick or 'GetUnitX(SFI)' not in tick:
        raise ValueError('Original mirrored quadratic return path changed')
    if 'Rect(x-d,y-d,x+d,y+d)' not in bodies['UPI'] or 'RJI(GetEnumDestructable())' not in bodies['URI']:
        raise ValueError('Wild Axes original square tree filter changed')
    distance = require(tick, r'QNI\(Ax,Ay,Cx,Cy\)/(\d+),([\d.]+)\)')
    damage = require(hit, r'P6I\(PKI,WH1,2,(\d+)\+GetUnitAbilityLevel\(PKI,\d+\)\*(\d+)\)')
    art = require(hit, r'AddSpecialEffectTarget\("([^"]+)",WH1,"(\w+)"\)')
    for rank in axes['levels']:
        rank['axeDamage'] = integer(damage[1]) + rank['rank'] * integer(damage[2])
    axes.update({
        'axe': combat.unit(rawcode(types[0])),
        'height': integer(require(cast, r'SetUnitFlyHeight\(UG2,(\d+),0\)')[1]),
        'periodMs': integer(timer[0], 1000),
        'anglesRadians': angles,
        'controlDistance': integer(require(cast, r'Ax\+(\d+)\*Cos')[1]),
        'stepMillionths': integer(require(tick, r'a-([\d.]+)/UE2')[1], 1000000),
        'minimumFactorMillionths': integer(distance[2], 1000000),
        'rangeDivisor': integer(distance[1]),
        'radius': integer(require(hit, r'GroupEnumUnitsInRange\(Z51,x,y,(\d+)')[1]),
        'treeHalfSize': integer(require(hit, r'UPI\(x,y,(\d+)\)')[1]),
        'treeTypes': [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])],
        'bounds': global_profile['rect']['boundsFixed256'],
        'boundaryMargin': integer(require(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
        'excludedMarker': rawcode(require(hit, r'GetUnitAbilityLevel\(WH1,(\d+)\)!=1')[1]),
        'art': original_effect(combat, art[1], art[2]),
        'damageProfile': packet(bodies['P6I'], 2),
        'scriptFunctions': 'WY1 U92 UF2 UB2 UA2 PTI PUI QNI P6I UPI URI RJI'.split()
    })


def build_animals(combat, bodies, hawk, boar):
    cast = bodies['I43']
    birds, boars = cast.split('if(I63)then')
    if 'KillUnit(' in bodies['I33'] or 'RemoveUnit(' in bodies['I33'] or 'II3==IO3 and I13==I23' not in bodies['UU2']:
        raise ValueError('Call of the Wild previous summons or stationary check changed')
    fade = rawcode(require(bodies['UU2'], r'IA1\(I03,(\d+)\)')[1])
    row = combat.tables['AbilityData'][fade]
    legacy = rawcode(require(bodies['UP2'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    if row['code'] != 'Apiv' or any(legacy in entry.get('abilList', '').split(',') for entry in combat.tables['UnitAbilities'].values()):
        raise ValueError('Scout Hawk visibility source changed')
    hawk.update({
        'nativeProxy': combat.unit(hawk['nativeFields']['UnitID1']),
        'fadeAbility': fade,
        'fadeMs': integer(row['Dur1'], 1000),
        'fadeRanks': [integer(value) for value in require(cast, r'if SUI==(\d+) or SUI==(\d+) then').groups()],
        'stationaryMs': integer(require(birds, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'legacyAbility': legacy,
        'scriptFunctions': 'WJ1 UQ2 I43 I33 I73 UU2 WK1 UP2 UR2 UT2'.split()
    })
    effect = require(cast, r'AddSpecialEffect\("([^"]+)",x,y\)')
    for definition, part in [(hawk, birds), (boar, boars)]:
        types = re.findall(r'CreateUnit\(T4I,(\d+),x,y,270\)', part)
        timers = re.findall(r'UnitApplyTimedLife\(.*?,(\d+),(\d+)\)', part)
        if len(types) != 4 or len(timers) != 4 or len(set(timers)) != 1:
            raise ValueError('Call of the Wild summon count or lifetime changed')
        summons = [combat.unit(rawcode(value)) for value in types]
        definition.update({'summons': summons, 'lifeBuff': rawcode(timers[0][0]), 'lifeMs': integer(timers[0][1], 1000), 'art': original_effect(combat, effect[1])})
    table = combat.tables['AbilityData']
    for rank, unit in zip(boar['levels'], boar['summons'], strict=True):
        code = next(code for code in unit['nativeAbilityIds'] if table[code]['code'] == 'Aven')
        poison = table[code]
        markers = set(poison['BuffID1'].split(','))
        if len(markers) != 1 or boar.get('buff', next(iter(markers))) not in markers:
            raise ValueError('Original Quilbeast poison marker changed')
        boar['buff'] = next(iter(markers))
        rank.update({'poisonAbility': code, 'moveSlowBasisPoints': integer(poison['DataB1'], 10000), 'attackSlowBasisPoints': integer(poison['DataC1'], 10000), 'slowMs': integer(poison['HeroDur1'], 1000), 'unitSlowMs': integer(poison['Dur1'], 1000)})
    boar['summonArt'] = boar['art']
    boar['art'] = buff_art(combat, boar['buff'])
    boar['scriptFunctions'] = 'WJ1 UQ2 I43 I33 I73'.split()


def build_roar(combat, bodies, roar, enhanced):
    wave, push = bodies['UN2'], bodies['UY2']
    centers = [integer(value) for value in re.findall(r'GetUnitX\(SFI\)\+(\d+)\*Cos\(RM2\*bj_DEGTORAD\)', wave)]
    radius = set(re.findall(r'GroupEnumUnitsInRange\(g2,x,y,(\d+),Condition\(function C51\)\)', wave))
    proxy = rawcode(require(wave, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),x,y,RM2\)')[1])
    side = rawcode(require(wave, r'IA1\(I01,(\d+)\)')[1])
    if len(centers) != 4 or len(radius) != 1 or wave.count('IssueImmediateOrder(I01,"thunderclap")') != 4 or 'call GroupRemoveUnit(g,P8I)' not in wave:
        raise ValueError('Primal Roar source or primary target exclusion changed')
    life = require(wave, r'UnitApplyTimedLife\(I01,(\d+),(\d+)\)')
    damage = require(wave, r'set AK=(\d+)\+(\d+)\*SUI')
    art = require(push, r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"(\w+)"\)')
    slow = combat.tables['AbilityData'][side]
    if slow['code'] != 'AHtc' or 'P6I(GK,GetEnumUnit(),1,AK)' not in bodies['UM2']:
        raise ValueError('Primal Roar side effect changed')
    for definition in [roar, enhanced]:
        profile = combat.ability_func[definition['id']]
        definition.update({'projectile': {'model': None, 'speed': integer(profile['Missilespeed']), 'homing': profile['MissileHoming'] == '1'}, 'stunBuff': definition['nativeFields']['BuffID1']})
        for rank in definition['levels']:
            index = str(rank['rank'])
            rank.update({
                'damage': integer(definition['nativeFields']['DataA' + index]),
                'sideDamage': integer(damage[1]) + rank['rank'] * integer(damage[2]),
                'slowMs': integer(slow['HeroDur' + index], 1000),
                'slowRadius': integer(slow['Area' + index]),
                'attackSlowBasisPoints': integer(slow['DataD' + index], 10000),
                'moveSlowBasisPoints': integer(slow['DataC' + index], 10000)
            })
    roar.update({
        'scepter': {**scepter(combat, bodies, roar['id'], enhanced['id']), 'offsets': centers},
        'offsets': centers[:-1],
        'radius': integer(next(iter(radius))),
        'sideAbility': side,
        'sideBuff': slow['BuffID1'],
        'proxy': combat.unit(proxy),
        'lifeBuff': rawcode(life[1]),
        'lifeMs': integer(life[2], 1000),
        'stepMs': integer(require(wave, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'steps': integer(require(bodies['UL2'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'pushDistance': integer(require(push, r'GetUnitX\(GetEnumUnit\(\)\)\+(\d+)\*Cos')[1]),
        'excludedMarker': rawcode(require(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'allowedAncientTypes': [rawcode(code) for code in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'damageProfile': packet(bodies['P6I'], 1),
        'art': buff_art(combat, slow['BuffID1']),
        'pushArt': original_effect(combat, art[1], art[2]),
        'casterArt': original_effect(combat, combat.ability_func[roar['id']]['CasterArt']),
        'scriptFunctions': 'WX1 US2 UN2 UM2 UL2 UY2 NNI C51 IC1 CI1 P6I ED1 EF1 EH1'.split()
    })


def build_beastmaster(combat):
    before = set(combat.resources)
    names = 'WF1 WX1 US2 UN2 UM2 UL2 UY2 NNI C51 IC1 CI1 P6I ED1 EF1 EH1 main WY1 U92 UF2 UB2 UA2 PTI PUI QNI UPI URI RJI WJ1 UQ2 I43 I33 I73 UU2 WK1 UP2 UR2 UT2'.split()
    bodies = {name: combat.function(name) for name in names}
    points = combat.tables['UnitData']['H00D']['points']
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif(WG1==' + points + ')then\n')[1].split('elseif')[0])
    if triggers != ['WX1', 'WY1', 'WJ1', 'WK1']:
        raise ValueError('Original Rexxar initialization changed')
    raw = combat.tables['UnitAbilities']['H00D']['heroAbilList'].split(',')
    skills = sorted((code for code in raw if code != 'Aamk'), key=lambda code: integer(combat.ability_func[code]['Buttonpos'].split(',')[0]))
    boar = rawcode(require(bodies['I73'], r'IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    upgraded = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['US2'])[1])
    if skills != ['A0O1', 'A0BD', 'A0OO', 'A0O2'] or boar != 'A2U5' or upgraded != 'A289':
        raise ValueError('Original Beastmaster skill aliases changed')
    abilities = {code: combat.ability(code) for code in [*skills, boar, upgraded]}
    for ability, target in zip(abilities.values(), ['unit-or-point', 'passive', 'none', 'unit', 'none', 'unit'], strict=True):
        ability['kind'] = 'passive' if target == 'passive' else 'active'
        ability['target'] = target
        ability['animation'] = combat.ability_func[ability['id']].get('Animnames', 'spell').replace(',', ' ')
    axes, aura, hawk, roar = (abilities[code] for code in skills)
    global_profile = build_global_entry(combat)
    build_axes(combat, bodies, axes, global_profile)
    buff = aura['nativeFields']['BuffID1']
    aura.update({'buff': buff, 'art': buff_art(combat, buff), 'casterArt': original_effect(combat, combat.ability_func[skills[1]]['Targetart'])})
    for rank in aura['levels']:
        rank['attackBasisPoints'] = integer(aura['nativeFields']['DataB' + str(rank['rank'])], 10000)
    build_animals(combat, bodies, hawk, abilities[boar])
    build_roar(combat, bodies, roar, abilities[upgraded])
    unit = combat.unit('H00D')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    taverns = {entry['type'] for entry in combat.scene['units'] if 'H00D' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Beastmaster tavern')
    spec = {'key': 'beastmaster', 'id': 'H00D', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['H00D']['Buttonpos'].split(',')], 'auxiliaryAbilities': [{'command': 5, 'abilityId': boar, 'rankSlot': 2, 'cooldownSlot': 5}]}
    kit = {'heroSpec': spec, 'abilities': abilities, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'UB2 native binary32 stepping at strict negative or above-one endpoints and simultaneous axe tick ordering',
        'AOae native refresh and linger with multiple aura sources, summoned placement and Apiv fade and reveal phase',
        'Aven poison stacking and ANsq generated proxy entry versus scripted summon timing',
        'AHtb and AHtc magic immunity, primary projectile service, knockback obstacle resolution and timed facing'
    ]}
    attach_global_entry_profiles(kit, global_profile)
    kit['resources'] = sorted(combat.resources - before)
    return kit
