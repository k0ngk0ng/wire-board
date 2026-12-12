import re

from economy_data import integer, rawcode
from extract import model_path, slk


def find(text, expression):
    hit = re.search(expression, text)
    if not hit:
        raise ValueError('Original buyback dispatch changed: ' + expression)
    return hit


def ms(text, expression):
    return integer(find(text, expression)[1], 1000)


def value(row, key):
    return row[key].strip('"').encode('latin1').decode('utf-8')


def circles(combat, body):
    setup = body['HD1']
    xy = {key: unit for key, unit in re.findall(r'local real (\w+)=GetUnit[XY]\((\w+)\)', setup)}
    owners = {name: int(seat) for seat, name in re.findall(r'set D30\[(\d+)\]=(\w+)', setup)}
    seats = {name: (0 if side == 'BO' else 1, int(index)) for side, index, name in re.findall(r'set D30\[GetPlayerId\((BO|CO)\[(\d+)\]\)\]=(\w+)', body['ZO1'])}
    other_alpha = int(find(setup, r'local integer Z01=(\d+)')[1])
    sellers = []
    for name, player, number, x, y, facing in re.findall(r'set (\w+)=CreateUnit\(Player\((\d+)\),(\d+),(\w+),(\w+),(\d+)\)', setup):
        unit_id = rawcode(number)
        team, index = seats[name]
        if not (xy[x] == xy[y] and owners[name] == int(player) == team * 6 + index and unit_id == 'ncop'):
            raise ValueError('Circle of Power original slot mapping changed')
        point = find(combat.jass, r'set ' + xy[x] + r'=CreateUnit\(p,(\d+),([-\d.]+),([-\d.]+),')
        if rawcode(point[1]) != 'n01F':
            raise ValueError('Circle of Power lost map marker')
        tint = find(setup, r'if GetLocalPlayer\(\)==Player\(' + player + r'\)then\ncall SetUnitVertexColor\(' + name + r',255,255,255,(\d+)\)\nelse\ncall SetUnitVertexColor\(' + name + r',255,255,255,Z01\)')
        ui = combat.tables['UnitUI'][unit_id]
        sellers.append({
            'id': unit_id, 'name': value(combat.strings[unit_id], 'Name'), 'seat': int(player), 'team': team,
            'x': integer(point[2]), 'y': integer(point[3]), 'facing': int(facing),
            'icon': combat.resource(combat.func[unit_id]['Art']), 'model': combat.resource(model_path(ui['file'])),
            'modelScale': float(ui['modelScale']), 'selectionScale': float(ui['scale']),
            'ownerAlpha': int(tint[1]), 'otherAlpha': other_alpha, 'hideOnMinimap': ui['hideOnMinimap'] == '1',
        })
    if sorted(row['seat'] for row in sellers) != [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]:
        raise ValueError('Original buyback seller count changed')
    return sorted(sellers, key=lambda row: row['seat'])


def centers(combat, body):
    result = []
    for rect in re.findall(r'set x=GetRectCenterX\((\w+)\)', body['WD1']):
        coords = find(combat.jass, r'set ' + rect + r'=Rect\(([^)]+)\)')[1]
        x1, y1, x2, y2 = map(integer, coords.split(','))
        result.append([(x1 + x2) // 2, (y1 + y2) // 2])
    if len(result) != 2:
        raise ValueError('Missing buyback revival centers')
    return result


def price(body):
    source = body['GV1']
    minute = find(source, r'local real BX1=\(R2I\(GW1\)/(\d+)\)-\((\d+)/(\d+)\)')
    cost = find(source, r'local real GX1=(\d+)\+SUI\*SUI\*([\d.]+)\+BX1\*(\d+)')
    return {
        'base': int(cost[1]), 'levelSquaredTenths': integer(cost[2], 10),
        'minuteSeconds': int(minute[1]), 'minuteOffset': int(minute[2]) // int(minute[3]), 'perMinute': int(cost[3]),
        'divisor': int(find(source, r'R2I\(GX1/(\d+)\)')[1]),
        'first': int(find(source, r'IMaxBJ\(MLI,(\d+)\)')[1]), 'last': int(find(source, r'IMinBJ\(MLI,(\d+)\)')[1]),
    }


def offer(combat, unit_id):
    fields = combat.func[unit_id]
    strings = combat.strings[unit_id]
    return {
        'icon': combat.resource(fields['Art']), 'button': list(map(int, fields['Buttonpos'].split(','))),
        'hotkey': value(strings, 'Hotkey'), 'tip': value(strings, 'Tip'), 'ubertip': value(strings, 'Ubertip'),
    }


def stock(combat, body, pricing):
    ids = {int(index): rawcode(code) for index, code in re.findall(r'set ZS\[(\d+)\]=(\d+)', body['main'])}
    costs = {int(index): int(gold) for index, gold in re.findall(r'set WS\[(\d+)\]=(\d+)', body['main'])}
    expected = set(range(pricing['first'], pricing['last'] + 1))
    if set(ids) != expected or set(costs) != expected or len(set(ids.values())) != len(expected):
        raise ValueError('Missing or duplicate buyback tier')
    threshold = int(find(body['ENO'], r'GetUnitPointValue\(GetSoldUnit\(\)\)>=(\d+)')[1])
    command = offer(combat, ids[pricing['first']])
    art = command['icon'].rsplit('\\', 1)[-1]
    disabled = combat.resource('ReplaceableTextures\\CommandButtonsDisabled\\DIS' + art)
    tiers = []
    for index in sorted(ids):
        unit_id = ids[index]
        row = combat.tables['UnitBalance'][unit_id]
        if int(row['goldcost']) != costs[index] or int(row['stockMax']) != 1 or int(row['stockRegen']) != 1:
            raise ValueError('Buyback cost or stock disagrees with original unit ' + unit_id)
        if int(combat.tables['UnitData'][unit_id]['points']) >= threshold or offer(combat, unit_id) != command:
            raise ValueError('Buyback selection or command card changed ' + unit_id)
        tiers.append({'unitId': unit_id, 'cost': costs[index], 'name': value(combat.strings[unit_id], 'Name')})
    locked = rawcode(find(body['GN1'], r'call AddUnitToStock\(GJ1,(\d+),0,1\)')[1])
    duration = ms(body['GN1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')
    row = combat.tables['UnitBalance'][locked]
    if duration != integer(row['stockRegen'], 1000) or int(row['stockMax']) != 1:
        raise ValueError('Buyback stock and cooldown timer disagree')
    fields = offer(combat, locked)
    if any(fields[key] != command[key] for key in ['icon', 'hotkey', 'button']):
        raise ValueError('Buyback cooldown moved to another card')
    return {
        **command, 'disabledIcon': disabled, 'tiers': tiers, 'cooldownMs': duration,
        'cooldownUnit': {'unitId': locked, 'name': value(combat.strings[locked], 'Name'), 'tip': fields['tip'], 'ubertip': fields['ubertip']},
    }


def vision(combat, body):
    default = rawcode(find(body['GE1'], r'local integer GF1=(\d+)')[1])
    mapping = {}
    for condition, number in re.findall(r'if ([^\n]+) then\nset GF1=(\d+)', body['GE1']):
        for unit in re.findall(r'RII==(\d+)', condition):
            mapping[rawcode(unit)] = rawcode(number)
    dummies = {}
    for unit in sorted({default, *mapping.values()}):
        row = combat.tables['UnitBalance'][unit]
        if combat.tables['UnitData'][unit]['movetp'] != 'foot' or 'Aloc' not in combat.tables['UnitAbilities'][unit]['abilList']:
            raise ValueError('Buyback vision dummy type changed')
        dummies[unit] = [int(row['sight']), int(row['nsight'])]
    return {'default': default, 'byUnit': mapping, 'dummies': dummies}


def revival(combat, body):
    source = body['VS1']
    speaker = find(source, r'call OQ1\((\w+),GetOwningPlayer\(SFI\)\)')[1]
    file = find(body['main'], r'set ' + speaker + r'=CreateSound\("([^"]+)",false,false,true,')[1]
    label = find(body['main'], r'SetSoundParamsFromLabel\(' + speaker + r',"([^"]+)"\)')[1]
    table = r'UI\SoundInfo\AnimSounds.slk'
    row = slk(combat.read(table))[label]
    path = combat.resource(file.replace('\\\\', '\\'))
    if path != combat.resource(row['DirectoryBase'] + row['FileNames']):
        raise ValueError('Revival sound file differs from its native label')
    audio = {
        'source': table, 'label': label, 'file': path, 'ownerOnly': True, 'is3d': False, 'global': True,
        'channel': int(find(body['main'], r'SetSoundChannel\(' + speaker + r',(\d+)\)')[1]),
        'durationMs': int(find(body['main'], r'SetSoundDuration\(' + speaker + r',(\d+)\)')[1]),
        'volume': int(row['Volume']), 'pitch': float(row['Pitch']),
    }
    aliases = dict(re.findall(r'(?m)^(?:set|integer) ([A-Z0-9]+(?:\[\d+\])?)=(\d+)$', combat.jass))
    unconditional = source.split('call GA1(')[0] + source.rsplit('endif\n', 1)[1]
    codes = re.findall(r'call UnitRemoveAbility\(SFI,([^)]+)\)', unconditional)
    cleanup = {rawcode(int(code) if code.isdigit() else aliases.get(code, 0)) for code in codes}
    return {
        'soundKey': 'buybackRevive', 'soundPath': path, 'soundSource': audio,
        'silentUnits': [rawcode(unit) for unit in re.findall(r'GetUnitTypeId\(SFI\)!=(\d+)', source)],
        'reviveCleanup': sorted(cleanup - {None}),
        'ownerMessageMs': ms(source, r'DisplayTimedTextToPlayer\(GetLocalPlayer\(\),0,0,([\d.]+),'),
    }


def build_buyback(combat):
    names = 'main HD1 ZO1 ENO D7O D6O D5O GZ1 GV1 GK1 GL1 GN1 GM1 GH1 GE1 GG1 IU2 BQ2 QP1 WD1 OPO NGO UB1 UD1 UA1 U91 R1I O0O O6O UT1 VS1 OQ1 WB1 VQ1 VP1'.split()
    body = {name: combat.function(name) for name in names}
    for name, token in [
        ('main', 'call TriggerAddCondition(t,Condition(function ENO))'), ('ENO', 'call D7O()'),
        ('D7O', 'GetOwningPlayer(GetSoldUnit())==GetOwningPlayer(GetSellingUnit())'), ('D7O', 'set LW0=true\ncall ReviveHero('),
        ('D7O', 'call GN1(GetOwningPlayer(GetSoldUnit()))'), ('D7O', 'set EL0[GetPlayerId(GetOwningPlayer(GetSoldUnit()))]=IMaxBJ(0,EL0['),
        ('GZ1', 'if EE1==ZS[i]then'), ('GV1', 'TimerGetElapsed(M)-N'), ('IU2', 'set N=TimerGetElapsed(M)'),
        ('GK1', 'call AddUnitToStock(GJ1,ZS[GV1(SUI)],1,1)'), ('GM1', 'call AddUnitToStock(GJ1,ZS[GV1(SUI)],1,1)'),
        ('GN1', 'call GH1(SFI)'), ('GG1', 'call KillUnit(I01)'), ('OPO', 'set ABO=ABO+YS[GetPlayerId(I6O)]'),
        ('UB1', 'if JS[id]<(TimerGetElapsed(M))then'), ('UD1', 'if UC1<EL0[id]then'),
        ('UA1', 'Condition(function U91)'), ('U91', 'set EK0[id]=GetPlayerState('),
        ('OQ1', 'if GetLocalPlayer()==PVI'), ('VS1', 'call PauseUnit(SFI,false)'),
        ('VS1', 'call SetUnitInvulnerable(SFI,false)'), ('VS1', 'call SetUnitPathing(SFI,true)'),
        ('VS1', 'call SetUnitFlyHeight(SFI,GetUnitDefaultFlyHeight(SFI),0)'),
    ]:
        if token not in body[name]:
            raise ValueError('Original buyback function changed: ' + name)
    pricing = price(body)
    aegis = int(find(body['NGO'], r'SCI\(SFI,(\d+),')[1])
    scythe = int(find(body['OPO'], r'local boolean AHO=[^\n]*?\(\((\d+)\)\)')[1])
    if '((' + str(aegis) + '))' not in body['D7O'] or 'XS[GetPlayerId' not in body['D7O']:
        raise ValueError('Buyback death restrictions changed')
    blocked = rawcode(find(body['D7O'], r'GetObjectName\((\d+)\)')[1])
    revived = rawcode(find(body['D5O'], r'GetObjectName\((\d+)\)')[1])
    owner = rawcode(find(body['VS1'], r'GetObjectName\((\d+)\)')[1])
    return {
        **stock(combat, body, pricing), 'sellers': circles(combat, body), 'respawnCenters': centers(combat, body),
        **revival(combat, body),
        'stockRefreshMs': ms(body['IU2'], r'TriggerRegisterTimerEvent\(HS,([\d.]+),true\)'),
        'pricing': pricing, 'aegisFlag': aegis, 'scytheFlag': scythe,
        'nextDeathBasisPoints': integer(find(body['WD1'], r'set YS\[[^\n]*?\*([\d.]+)\)')[1], 10000),
        'goldPollMs': ms(body['main'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function UB1\)'),
        'reliablePollMs': ms(body['main'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall UMI\(t,EVENT_PLAYER_UNIT_SELL\)\ncall TriggerAddCondition\(t,Condition\(function UD1\)'),
        'sightPollMs': ms(body['GH1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)'), 'vision': vision(combat, body),
        'messages': {'blocked': value(combat.strings[blocked], 'Name'), 'revived': value(combat.strings[revived], 'Name'), 'owner': value(combat.strings[owner], 'Name')},
        'announcementMs': ms(body['D6O'], r'DisplayTimedTextToPlayer\(GetLocalPlayer\(\),0,0,([\d.]+),'),
        'sourceFunctions': names, 'nativeRuntimeObserved': False,
    }
