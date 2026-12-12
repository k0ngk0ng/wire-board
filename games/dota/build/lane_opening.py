import re

from economy_data import integer, rawcode


def require(source, pattern):
    found = re.search(pattern, source, re.MULTILINE)
    if not found:
        raise ValueError('Original lane dispatch changed ' + pattern)
    return found


def lane_opening(combat, lanes, point):
    main = combat.function('main')
    spawn = combat.function('SPO')
    adjustment = {}
    for handler, modifier in [('SVO', 'SHO'), ('SZO', 'SGO')]:
        active = combat.function(handler)
        end = require(active, r'if\(TimerGetElapsed\(M\)\)<(\d+)\*(\d+) then')
        if 'call ForGroup(g,function ' + modifier + ')' not in active:
            raise ValueError('Unexpected side lane handler')
        tag = require(combat.function(modifier), r'AX1\(GetEnumUnit\(\),(\d+),1,(\d+),(\d+)\)')
        key, buff = rawcode(tag[1]), rawcode(tag[3])
        row = combat.tables['AbilityData'][key]
        if row['code'] != 'Aasl' or row['BuffID1'] != buff or row['targs1'] != 'self':
            raise ValueError('Unexpected creep self aura')
        adjustment[handler] = {
            'ability': key, 'buff': buff, 'moveBasisPoints': integer(row['DataA1'], 10000),
            'durationMs': integer(tag[2], 1000), 'beforeMs': int(end[1]) * integer(end[2], 1000),
        }
    library = combat.read(r'Scripts\Blizzard.j').decode('latin1')
    facing = integer(require(library, r'constant real\s+bj_UNIT_FACING\s*=\s*([\d.]+)')[1])
    calls = re.findall(r'call CreateNUnitsAtLoc\((NI|SI),(\d+),([BC]O)\[0\],(\w+),bj_UNIT_FACING\)\nendif\n(?:call (SZO|SVO)\(bj_lastCreatedGroup\)\n)?call SSO\(bj_lastCreatedGroup,(\d+)\)', spawn)
    if len(calls) != 18:
        raise ValueError('Incomplete three lane spawn order')
    for count, unit, owner, position, buff, index in calls:
        track = lanes[['top', 'middle', 'bottom'][int(index) - 2]]['sentinel' if owner == 'BO' else 'scourge']
        rect = require(main, r'^set ' + position + r'=GetRectCenter\((\w+)\)$')[1]
        key = 'spawn' if count == 'NI' else 'rangedSpawn'
        origin = point(rect)
        if track.setdefault(key, origin) != origin:
            raise ValueError('Original lane spawn anchor mismatch')
        if rawcode(unit) in ['umtw', 'ebal']:
            if buff:
                raise ValueError('Siege unit should not receive a speed change')
        elif buff and track.setdefault('openingSpeed', adjustment[buff]) != adjustment[buff]:
            raise ValueError('Original melee and ranged speed adjustments differ')
    lead = integer(require(combat.function('IU2'), r'elseif r==(\d+) then\nset t=CreateTrigger\(\)\ncall TriggerRegisterTimerEvent\(t,30,true\)')[1], 1000)
    if 'call SXO(true)' not in combat.function('SNO') or 'call SXO(false)' not in spawn:
        raise ValueError('Barracks work trigger changed')
    if 'stand work alternate' not in combat.function('SXO'):
        raise ValueError('Barracks work animation changed')
    return {'facingDegrees': facing, 'workLeadMs': lead}
