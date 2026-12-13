import re

from economy_data import integer, rawcode
from extract import model_path
from venomancer_data import original_effect


def require(ok, field):
    if not ok:
        raise ValueError('Town Portal source changed at ' + field)


def capture(script, pattern):
    found = re.search(pattern, script, re.M)
    require(found, pattern)
    return found


def portal_art(combat, scripts):
    origin_id = rawcode(capture(scripts['XWO'], r'^return (\d+)$')[1])
    require(origin_id == 'h0AX', 'origin')
    origin = original_effect(combat, model_path(combat.tables['UnitUI'][origin_id]['file']))
    departure = original_effect(combat, capture(scripts['XYO'], r'^return"([^"]+)"$')[1])
    fallback = original_effect(combat, capture(scripts['XXO'], r'endif\nreturn"([^"]+)"')[1])
    effects = [origin['model'], departure['model'], fallback['model']]
    prefix = r'(?:else)?if MLI==GetPlayerId\(([BC]O)\[(\d+)\]\)then\nreturn'
    proxies = re.findall(prefix + r' (\d+)', scripts['XVO'])
    arrivals = re.findall(prefix + r'"([^"]+)"', scripts['XXO'])
    slots = [(side, str(number)) for side in ['BO', 'CO'] for number in range(1, 6)]
    require([(s, i) for s, i, _ in proxies] == [(s, i) for s, i, _ in arrivals] == slots, 'seat colors')
    colors = {}
    for (side, number, code), (_, _, path) in zip(proxies, arrivals):
        unit = combat.tables['UnitUI'][rawcode(code)]
        portal = original_effect(combat, model_path(unit['file']))
        arrival = original_effect(combat, path)
        require(portal['nativeSequences'] == origin['nativeSequences'] and arrival['nativeSequences'] == fallback['nativeSequences'], 'paired sequences')
        require(portal['model'].split('_')[-1] == arrival['model'].split('_')[-1] and integer(unit['modelScale'], 100) == 100, 'paired models')
        colors[str(int(number) + (0 if side == 'BO' else 6))] = {'portal': portal['model'], 'arrival': arrival['model']}
        effects.extend([portal['model'], arrival['model']])
    sequences = origin['nativeSequences']
    require(list(sequences) == ['birth', 'stand', 'standwhite', 'death'] and len(set(effects)) == 23, 'portal states')
    return {'effects': effects, 'colors': colors, 'origin': origin['model'], 'departure': departure['model'],
            'portalMs': sequences['stand']['durationMs'], 'deathMs': sequences['death']['durationMs'],
            'departureMs': departure['modelDurationMs'], 'arrivalMs': fallback['modelDurationMs']}


def build_town_portal(combat, item):
    ability = combat.tables['AbilityData']['A1R5']
    require(item['abilities'] == ['A1R5'] and item['cooldownGroup'] == 'A0CX' and item['perishable'] and item['stackable'], 'item')
    require((ability['code'], ability['Cost1'], ability['Cool1'], ability['Rng1']) == ('ANto', '75', '65', '99999'), 'ANto')
    scripts = {name: combat.function(name) for name in 'NAO Y3O Y1O XRO XVO XWO XXO XYO XKO XJO XZO XHO RYI RWI RXI PTI PUI TII I41 AI1 UPI Y0O'.split()}
    main = combat.function('main')
    require('UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function NAO))' in main and 'call Y3O()' in scripts['NAO'], 'NAO')
    require('if GetSpellAbilityId()==1093751349 and RYI(GetTriggerUnit())==false then\ncall Y1O()' in scripts['Y3O'], 'Y3O')
    require('return RWI(SWI)or RXI(SWI)' in scripts['RYI'], 'RYI')
    excluded = [rawcode(code) for label in ['RWI', 'RXI'] for code in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', scripts[label])]
    start, finish = scripts['Y1O'], scripts['XRO']
    require('set P8I=XKO(SFI,x,y)' in start and 'set AK=99999' in scripts['XKO'] and 'x,y,99999,Condition(function XJO)' in scripts['XKO'], 'XKO')
    predicate = scripts['XJO']
    marker = rawcode(capture(predicate, r'UNIT_TYPE_STRUCTURE\)and GetUnitState\(GetFilterUnit\(\),UNIT_STATE_LIFE\)>0 and GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0 and IsUnitAlly\(GetFilterUnit\(\),GetOwningPlayer\(HK\)\)==true')[1])
    exclusions = [rawcode(code) for code in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)', predicate)]
    require(marker == 'Asud' and exclusions == ['u00S', 'ncop', 'emow', 'uzig'] and 'UNIT_TYPE_ANCIENT)==false then' in predicate and 'if d<AK then' in predicate, 'XJO')
    radius = int(capture(combat.jass, r'^constant real MS0=(\d+)$')[1])
    history = integer(capture(combat.jass, r'^constant real MN0=(\d+)$')[1], 1000)
    require((radius, history) == (575, 25000), 'ranges')
    require('if IsPointInRegion(MT0,x,y)==true then\nreturn NPI' in scripts['XZO'] and 'if(GW1<ML0[i]+MN0)and(QNI(x,y,MJ0[i],MK0[i])<MS0*2+50)and IsPlayerAlly(Player(id),MY0[i])==true then' in scripts['XZO'], 'XZO')
    require('if IsPointInRegion(MT0,x,y)==false then' in scripts['XHO'] and 'call XHO(GetPlayerId(GetOwningPlayer(SFI)),x,y)' in start, 'XHO')
    zones = re.findall(r'call RegionAddRect\(MT0,(\w+)\)', main)
    require(zones == ['VB', 'WB'], 'MT0')
    home = [[integer(value, 256) for value in capture(main, r'set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')] for name in zones]
    fountains = re.findall(r'set x=GetUnitX\((\w+)\)\nset y=GetUnitY\(\1\)', start)
    require(fountains == ['PQ', 'BX0', 'P8I'], 'fountain targets')
    require('>MS0 then' in start and '<50 then' in start and 'if IsPointInRegion(LN,x,y)==true then' in start and 'set x=PTI(x)\nset y=PUI(y)' in start, 'point clamping')
    for axis, trig in [('X', 'Cos'), ('Y', 'Sin')]:
        require(re.findall(r'GetUnit' + axis + r'\(P8I\)\+(\w+)\*' + trig + r'\(a\)', start) == ['MS0', '120', '200'], 'offset ' + axis)
    require('set XQO=CreateUnit(GetOwningPlayer(SFI),XVO(id),x,y,0)' in start and 'set XPO=CreateUnit(GetOwningPlayer(SFI),XWO(id),GetUnitX(SFI),GetUnitY(SFI),0)' in start, 'portal units')
    require('CreateUbersplat(GetUnitX(SFI),GetUnitY(SFI),"SCTP",255,255,255,255,false,false)' in start and 'SetUbersplatRenderAlways(AR1,true)' in start, 'SCTP')
    require('((4256)),(1)' in start and '((4256)),(2)' in finish, 'marker')
    timing = capture(start, r'set YOO=([\d.]+)\nif NPI>0 then\nset YOO=([\d.]+)\+([\d.]+)\*NPI')
    normal, extended, step = [integer(value, 1000) for value in timing.groups()]
    require((normal, extended, step) == (3000, 4500, 500), 'channel')
    require('TriggerRegisterTimerEvent(t,YOO-3,false)\ncall TriggerRegisterTimerEvent(t,YOO,false)\ncall TriggerRegisterUnitEvent(t,SFI,EVENT_UNIT_SPELL_ENDCAST)\ncall TriggerAddCondition(t,Condition(function XRO))' in start, 'timers')
    require('I41(GetOwningPlayer(SFI),YOO,x,y,200)' in start and 'AI1(SFI,XF,x,y,2400)' in start and 'PingMinimapEx(x,y,3,255,255,255,false)' in start, 'vision and hint')
    for unit in ['XPO', 'XQO']:
        require('SetUnitAnimationByIndex(' + unit + ',2)' in start and 'SetUnitAnimationByIndex(' + unit + ',1)' in finish and 'KillUnit(' + unit + ')' in finish, 'animation')
    require('GetTriggerEventId()==EVENT_UNIT_SPELL_ENDCAST then\nif GetSpellAbilityId()==1093751349 then' in finish and 'DestroyUbersplat(AR1)' in finish, 'interrupt')
    require('if NPI==2 then\ncall DestroyEffect(AddSpecialEffect(XYO(id),GetUnitX(SFI),GetUnitY(SFI)))\ncall DestroyEffect(AddSpecialEffect(XXO(id),x,y))\ncall SetUnitX(SFI,x)\ncall SetUnitY(SFI,y)' in finish and 'call UPI(x,y,240)' in finish, 'finish')
    return {'type': 'teleport', 'family': 'townPortal', 'target': 'alliedBuildingOrPoint', 'managesVisuals': True,
            'sourceFunctions': list(scripts), 'excludedCasters': excluded, 'excludedAbility': marker, 'exclusions': exclusions,
            'channelMs': normal, 'concurrentFirstMs': extended + step, 'concurrentStepMs': step, 'historyMs': history,
            'historyRadius': radius * 2 + 50, 'noDelay': home, 'maximumOffset': radius, 'minimumOffset': 50,
            'centerOffset': 120, 'regionOffset': 200, 'searchRadius': 99999, 'markerKey': 4256, 'fountains': fountains[:2],
            'treeRadius': 240, 'visionRadius': 200, 'pingMs': 3000, 'hintRadius': 2400, 'soundKey': 'itemTravelHint',
            'nativeRuntimeObserved': False, **portal_art(combat, scripts)}
