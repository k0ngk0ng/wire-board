import re


def build_setup_modes(combat):
    from economy_data import integer, rawcode
    names = 'main W82 Z91 ZE1 R02 TVI WS2 TWI TYI WM2 LX2 XI2 LD2 LF2 LC2 ModeSD_Chosen QP1 X42 U31 EM2'.split()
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
            'gold': {'team': team, 'price': price, 'normalRefund': refund, 'apDebitVerified': False},
            'easy': easy, 'sourceFunctions': names, 'nativeRuntimeObserved': False}
