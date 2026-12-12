import re


def build_setup_modes(combat):
    from economy_data import integer, rawcode
    names = 'main W82 Z91 ZE1 R02 TVI WS2 TWI TYI WM2 LX2 XI2 LD2 LF2 LC2 ModeSD_Chosen QP1 X42 U31 EM2 IU2 VU2 G82 GA2'.split()
    bodies = {name: combat.function(name) for name in names}

    def take(key, pattern):
        found = re.search(pattern, bodies[key])
        if not found:
            raise ValueError('Missing 6.83d mode source ' + key + ' ' + pattern)
        return found[1]

    ids = {}
    for key, command, handler in [('ap', 'ap', 'WS2'), ('ar', 'ar', 'WM2'), ('sd', 'sd', 'XI2'), ('easy', 'em', 'X42')]:
        ids[key] = int(take('W82', r'set WB2\[(\d+)\]="' + command + '"'))
        if 'call PMI("' + handler + '",' + command.upper() + ')' not in bodies['W82']:
            raise ValueError('Changed original mode handler ' + handler)
    numbers = {key: int(take('ZE1', r'set ' + key + r'=(\d+)')) for key in ['DE0', 'DF0', 'DG0', 'DH0', 'DV0', 'DX0', 'DJ0']}
    table = {int(index): rawcode(value) for index, value in re.findall(r'set DC0\[(\d+)\]=(\d+)', bodies['ZE1'])}
    heroes = [table[index] for index in range(numbers['DE0'], numbers['DH0'] + 1)]
    if numbers['DE0'] != 1 or numbers['DG0'] != numbers['DF0'] + 1 or len(table) != len(heroes):
        raise ValueError('Original faction ranges changed')
    if not all(int(combat.tables['UnitData'][hero]['points']) == index for index, hero in enumerate(heroes, 1)):
        raise ValueError('Original hero point value does not match DC0 index')
    attributes, pools = [], []
    for key, size in re.findall(r'GetUnitPointValueByType\((\w+)\[GetRandomInt\(1,(\w+)\)\]\)', bodies['LD2']):
        rows = {}
        for index, literal, indirect in re.findall(r'set ' + key + r'\[(\d+)\]=(?:(\d+)|DC0\[(\d+)\])', bodies['ZE1']):
            rows[int(index)] = rawcode(literal) if literal else table[int(indirect)]
        pool = [rows[i] for i in range(1, numbers[size] + 1)]
        attrs = {combat.tables['UnitBalance'][ident]['Primary'] for ident in pool}
        if len(attrs) != 1:
            raise ValueError('Mixed attributes in Single Draft pool ' + key)
        attributes.append(attrs.pop())
        pools.append(pool)
    if len(pools) != 3 or sorted(sum(pools, [])) != sorted(heroes):
        raise ValueError('Incomplete Single Draft pools')
    if 'set R[R4O]=true' not in bodies['LF2'] or 'set VO[TJI]=VO[ZO]' not in bodies['TYI']:
        raise ValueError('Original non-replacement draw changed')
    team = int(take('Z91', r'PLAYER_STATE_RESOURCE_GOLD,\((\d+)/ZB1\)'))
    price = int(take('ModeSD_Chosen', r'GetPlayerState\(p,PLAYER_STATE_RESOURCE_GOLD\)-(\d+)'))
    refund = int(take('QP1', r'if\(J2\)then\ncall SetPlayerState\(T4I,PLAYER_STATE_RESOURCE_GOLD,(\d+)\+'))
    if any(int(combat.tables['UnitBalance'][ident]['goldcost']) != price for ident in heroes):
        raise ValueError('Nonuniform native hero costs')
    if 'set J2=false' not in bodies['W82'] or 'set K0=true' not in bodies['WS2'] or 'if J2 then' not in bodies['R02']:
        raise ValueError('Original pick refunds changed')
    balance = combat.tables['UnitBalance']
    stocks = {integer(balance[ident]['stockStart'], 1000) for ident in heroes}
    if len(stocks) != 1 or any(int(balance[ident]['stockMax']) != 1 for ident in heroes):
        raise ValueError('Original tavern stock changed')
    base_time = int(re.search(r'(?m)^integer BL=(\d+)$', combat.jass)[1])
    extra = int(take('VU2', r'TimerStart\(OL,BL\+(\d+)'))
    durations = {'ap': int(take('WS2', r'set BL=(\d+)')), 'sd': int(take('XI2', r'set BL=(\d+)')), 'ar': base_time, 'normal': base_time}
    centers = []
    for key in ['N4', 'S4']:
        x1, y1, x2, y2 = [integer(v) for v in take('main', r'set ' + key + r'=Rect\(([-.,\d]+)\)').split(',')]
        centers.append([(x1 + x2) // 2, (y1 + y2) // 2])
    marker = rawcode(take('Z91', r'CreateUnitAtLoc\(BO\[x\],(\d+),ZC1,'))
    opening = {
        'durationMs': {key: (value + extra) * 1000 for key, value in durations.items()},
        'stockMs': stocks.pop(), 'centers': centers, 'sight': int(balance[marker]['sight']),
        'penaltyBelowMs': integer(take('IU2', r'elseif r<(\d+) and r>0 then'), 1000),
        'penaltyGold': int(take('IU2', r'GetPlayerState\(p,PLAYER_STATE_RESOURCE_GOLD\)-(\d+)\)')),
        'penaltyPollCount': int(take('IU2', r'ModuloInteger\(GetTriggerEvalCount\(GetTriggeringTrigger\(\)\),(\d+)\)')),
        'dayScaleMilli': integer(take('main', r'SetTimeOfDayScale\(([\d.]+)'), 1000),
        'waveScaleMilli': integer(take('IU2', r'SetTimeOfDayScale\(([\d.]+)'), 1000),
    }
    upgrade = rawcode(take('X42', r'SetPlayerTechResearched\(BO\[0\],(\d+),1\)'))
    effect = combat.tables['UpgradeData'][upgrade]
    if effect['effect1'] != 'ratx' or effect['effect2'] != 'rhpx' or effect['maxlevel'] != '1':
        raise ValueError('Unexpected Easy Mode upgrade fields')
    types = sorted(key for key, row in combat.tables['UnitBalance'].items() if upgrade in row.get('upgrades', '').split(','))
    rates = re.findall(r'SetPlayerHandicapXP\([BC]O\[\d+\],([\d.]+)\)', bodies['X42'])
    if len(rates) != 10 or len(set(rates)) != 1:
        raise ValueError('Unexpected Easy Mode player coverage')
    easy = {'upgrade': upgrade, 'towerTypes': types, 'attackDelta': integer(effect['base1']), 'hpDelta': integer(effect['base2']),
            'experienceBasisPoints': integer(rates[0], 10000), 'passive': int(take('U31', r'if R0 then\nset ROI=(\d+)')),
            'periodMs': integer(take('main', r'TriggerRegisterTimerEvent\(EW0,([\d.]+),true\)'), 1000)}
    return {'schema': 1, 'ids': ids, 'heroes': heroes, 'sentinelCount': numbers['DF0'], 'attributes': attributes, 'pools': pools,
            'arStepMs': integer(take('WM2', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)'), 1000),
            'gold': {'team': team, 'price': price, 'normalRefund': refund, 'apDebit': price},
            'opening': opening,
            'easy': easy, 'sourceFunctions': names, 'nativeRuntimeObserved': False}
