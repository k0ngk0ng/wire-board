import re

from economy_data import integer, rawcode


def require(value, label):
    if not value:
        raise ValueError('DotA 6.83d Shrapnel source mismatch: ' + label)


def one(script, pattern):
    matches = re.findall(pattern, script, re.MULTILINE)
    require(len(matches) == 1, pattern)
    return matches[0]


def charges(combat, scripts):
    init = scripts['YT1']
    require('UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function NR3))' in init, 'cast registration')
    require('UMI(t,EVENT_PLAYER_HERO_SKILL)\ncall TriggerAddCondition(t,Condition(function S03))' in init, 'learn registration')
    aliases = re.findall(r'set DSI\[(\d+)\]=(\d+)', init)
    require([n for n, _ in aliases] == ['0', '1', '2', '3'], 'charge slots')
    require([raw for _, raw in aliases] == re.findall(r'GetSpellAbilityId\(\)==(\d+)', scripts['NR3']) and 'call NT3()' in scripts['NR3'], 'cast aliases')
    ids = [rawcode(value) for _, value in aliases]
    require(ids == ['A2ZR', 'A2ZQ', 'A064', 'A2ZP'], 'runtime abilities')
    skill = one(scripts['S03'], r'if GetLearnedSkill\(\)==(\d+) and IsUnitIllusion\(GetTriggerUnit\(\)\)==false then\nif GetUnitAbilityLevel\(GetTriggerUnit\(\),\1\)==1 then\ncall NU3\(\)')
    require(rawcode(skill) == 'A2ZO', 'learned ability')
    learned = scripts['NU3']
    key, maximum = one(learned, r'call SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\),\((\d+)\)\)\ncall IA1\(P7I,DSI\[\2\]\)')
    period = integer(one(learned, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function NP3\)\)'), 1000)
    counter, ticks = one(learned, r'call SaveInteger\(LY,\(S5I\),\((\d+)\),\((\d+)\)\)')
    tick = scripts['NP3']
    require(f'local integer JGO=(LoadInteger(LY,(GetHandleId(P7I)),({key})))' in tick and f'local integer NPI=(LoadInteger(LY,(S5I),({counter})))' in tick, 'charge keys')
    require(f'local integer NQ3={maximum}\nif JGO<NQ3 then\nset NPI=NPI-1' in tick, 'freeze at cap')
    require(f'if NPI==0 then\ncall UnitRemoveAbility(P7I,DSI[JGO])\nset NPI={ticks}\ncall SaveInteger(LY,(S5I),({counter}),(NPI))\nset JGO=JGO+1' in tick, 'refill')
    require(f'if JGO>0 then' in scripts['NT3'] and f'set JGO=JGO-1\ncall SaveInteger(LY,(GetHandleId(P7I)),({key}),(JGO))\ncall IA1(P7I,DSI[JGO])' in scripts['NT3'], 'consume')
    require((int(maximum), period, int(ticks)) == (3, 1000, 40), 'charge timer')
    for index, ident in enumerate(ids):
        row = combat.tables['AbilityData'][ident]
        require(row['code'] == 'AHbz' and combat.ability_func[ident]['Order'] == 'blizzard', 'runtime order')
        require((int(row.get('Cost1', 0)), int(row['Area1']), int(row['Rng1']), integer(row.get('Cool1', 0), 1000)) == (50 if index else 0, 450, 1800, 0), 'runtime levels')
    return ids, int(maximum), period, int(ticks)


def targeting(scripts):
    start = scripts['NT3']
    duration, radius = one(start, r'I41\(GetOwningPlayer\(P7I\),([\d.]+),x,y,(\d+)\)')
    require((integer(duration, 1000), int(radius)) == (9400, 360), 'vision')
    require('CreateFogModifierRadius(p,FOG_OF_WAR_VISIBLE,x,y,r,true,true)\ncall FogModifierStart(I31)' in scripts['I41'], 'visible fog')
    require('TriggerRegisterTimerEvent(t,M5I,false)\ncall TriggerAddCondition(t,Condition(function I21))' in scripts['I41'] and 'call FogModifierStop(I31)\ncall DestroyFogModifier(I31)' in scripts['I21'], 'vision removal')
    marker = rawcode(one(scripts['CZ1'], r'return IsUnitEnemy\(GK,GetOwningPlayer\(GetFilterUnit\(\)\)\)and\(GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0 and IC1\(GetFilterUnit\(\)\)==false\)and\(IsUnitType\(GetFilterUnit\(\),UNIT_TYPE_ANCIENT\)==false or CI1\(GetFilterUnit\(\)\)\)'))
    ancients = [rawcode(code) for code in re.findall(r'C11==(\d+)', scripts['CI1'])]
    require(ancients == 'n004 n01G n01C n018 e00K e00I e00L e01J'.split(), 'ancient exceptions')
    require(marker == 'A04R' and 'return GetUnitTypeId(u)<1 or IsUnitType(u,UNIT_TYPE_DEAD)==true' in scripts['IC1'], 'enumeration filter')
    effect = scripts['NM3']
    require('if IsUnitType(GetEnumUnit(),UNIT_TYPE_STRUCTURE)==false then' in effect, 'building exclusion')
    key, gap, time_key = one(effect, r'if\(LoadInteger\(LY,\(GetHandleId\(GetEnumUnit\(\)\)\),\((\d+)\)\)\)==DQI or\(TimerGetElapsed\(M\)\)>\(([\d.]+)\+\(LoadReal\(LY,\(GetHandleId\(GetEnumUnit\(\)\)\),\((\d+)\)\)\)\)then')
    require((key, integer(gap, 1000), time_key) == ('836', 1100, '837'), 'zone overlap')
    require(f'call SaveInteger(LY,(GetHandleId(GetEnumUnit())),({key}),(DQI))\ncall SaveReal(LY,(GetHandleId(GetEnumUnit())),({time_key}),(((TimerGetElapsed(M)))*1.0))' in effect, 'zone memory')
    require('call P6I(DTI,GetEnumUnit(),1,DPI)\ncall IssueTargetOrder(DRI,"slow",GetEnumUnit())' in effect, 'damage before slow')
    attack, ranged, attack_type, damage_type = one(scripts['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(\w+),(\w+),(\w+),(\w+),WEAPON_TYPE_WHOKNOWS\)')
    require((attack, ranged, attack_type, damage_type) == ('true', 'true', 'ATTACK_TYPE_NORMAL', 'DAMAGE_TYPE_FIRE'), 'damage class')
    return {'visionMs': integer(duration, 1000), 'visionRadius': int(radius), 'overlapMs': integer(gap, 1000),
            'excludedMarker': marker, 'allowedAncientTypes': ancients,
            'damageProfile': {'origin': 'script', 'attack': True, 'ranged': True, 'attackType': attack_type, 'damageType': damage_type}}


def attach_shrapnel(combat, ability):
    scripts = {name: combat.function(name) for name in 'YT1 NR3 S03 NU3 NP3 NT3 I41 I21 NS3 NN3 NM3 CZ1 IC1 CI1 P6I'.split()}
    ids, maximum, period, recharge = charges(combat, scripts)
    profile = targeting(scripts)
    launch, pulse = scripts['NS3'], scripts['NN3']
    first = integer(one(scripts['NT3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function NS3\)\)'), 1000)
    interval = integer(one(launch, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function NN3\)\)\ncall TriggerEvaluate\(t\)'), 1000)
    level_id = rawcode(one(launch, r'local integer SUI=GetUnitAbilityLevel\(P7I,(\d+)\)'))
    slow_id = rawcode(one(launch, r'call IA1\(I01,(\d+)\)\ncall SetUnitAbilityLevel\(I01,\1,SUI\)\nif GetTriggerEvalCount\(t\)==1 then'))
    require((level_id, slow_id, first, interval) == ('A2ZO', 'A19F', 400, 1000), 'launch timing')
    slow = combat.tables['AbilityData'][slow_id]
    require(slow['code'] == 'Aslo' and combat.ability_func[slow_id]['Order'] == 'slow', 'slow order')
    radius, extra, scale = one(pulse, r'set DQI=S5I\nset GK=P7I\ncall GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function CZ1\)\)\nset DTI=P7I\nset DPI=SUI\*(\d+)\nset DRI=I01\ncall ForGroup\(g,function NM3\)')
    ticks = int(one(pulse, r'if GetTriggerEvalCount\(t\)==(\d+) then'))
    require((int(radius), int(extra), int(scale), ticks) == (450, 25, 12, 10), 'pulses')
    proxy = combat.tables['AbilityData'][ids[maximum]]
    require(len(ability['levels']) == int(slow['levels']) == 4, 'ranks')
    for row in ability['levels']:
        key = str(row['rank'])
        duration = integer(slow['Dur' + key], 1000)
        amount = integer(slow['DataA' + key], 10000)
        require((duration, integer(slow['HeroDur' + key], 1000), amount) == (2000, 2000, 1000 + 500 * row['rank']), 'slow magnitude')
        require(slow['BuffID' + key] == 'B0BB' and slow['targs' + key] == 'air,ground,enemy', 'slow targets')
        row.update(mana=int(proxy['Cost1']), cooldownMs=integer(proxy.get('Cool1', 0), 1000), castRange=int(proxy['Rng1']),
                   targetRadius=int(proxy['Area1']), aoe=int(radius) + int(extra), damagePerSecond=row['rank'] * int(scale),
                   tickPeriodMs=interval, ticks=ticks, durationMs=ticks * interval, initialDelayMs=2 * first,
                   moveSlowBasisPoints=amount, slowDurationMs=duration, damageType='magic')
    profile.update(chargePeriodMs=period, slowId=slow_id, slowBuff=slow['BuffID1'], targetTypes=slow['targs1'].split(','))
    shell = rawcode(one(launch, r'set I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),GetUnitX\(P7I\)'))
    fields = combat.func[shell]
    impacts = [[int(distance), int(angle)] for distance, angle in re.findall(r'(?m)^set d=(\d+)\nset a=(\d+)$', pulse)]
    require(len(impacts) == ticks - 1 and shell == 'e00J', 'artillery')
    model = one(pulse, r'set d=0\nset a=0\nset x2=.*\nset y2=.*\ncall SaveEffectHandle\(LY,\(S5I\),\(309\),\(AddSpecialEffect\("([^"]+)"')
    effect = combat.resource(model.replace('\\\\', '\\'))
    if effect not in ability['effects']:
        ability['effects'].append(effect)
    weapon = combat.tables['UnitWeapons'][shell]
    artillery = {'dummy': shell, 'count': int(one(launch, r'exitwhen i>(\d+)')), 'radius': int(one(launch, r'GetRandomReal\(0,(\d+)\)\nset a=')),
                 'delayMs': first + integer(weapon['dmgpt1'], 1000), 'model': combat.resource(fields['Missileart']), 'speed': int(fields['Missilespeed']),
                 'arcBasisPoints': integer(fields['Missilearc'], 10000), 'launchZ': int(combat.tables['UnitData'][shell]['moveHeight']) + int(weapon['launchZ']), 'impacts': impacts}
    ability.update(order=combat.ability_func[ids[maximum]]['Order'], maxCharges=maximum, chargeRestoreMs=period * recharge,
                   runtimeAbilities=ids, scriptFunctions=list(scripts), artillery=artillery, shrapnel=profile)
