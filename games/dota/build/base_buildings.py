from collections import Counter
import math
import re
import struct

from destructible_data import cells_for
from experience_data import unit_experience_table
from economy_data import integer, rawcode
from pathing import texture_mask


def build_base_buildings(combat):
    names = ['main', 'HB1', 'HC1', 'BK1', 'AZ2', 'AL2', 'AJ2', 'AS2', 'SPO', 'Z91', 'R1I', 'R3I', 'R6I', 'ARO', 'ALO', 'AKO', 'SQI', 'ASO', 'B81', 'ANO', 'O92', 'PLI', 'OU2', 'OQ2', 'XJO', 'BH5']
    bodies = {name: combat.function(name) for name in names}

    def find(name, pattern):
        match = re.search(pattern, bodies[name])
        if not match:
            raise ValueError('Original base building rule changed in ' + name + ' ' + pattern)
        return match

    find('BK1', r'SetUnitInvulnerable\(u,b\)')
    find('Z91', r'SetPlayerState\(BO\[0\],PLAYER_STATE_GIVES_BOUNTY,1\)')
    find('Z91', r'SetPlayerState\(CO\[0\],PLAYER_STATE_GIVES_BOUNTY,1\)')
    find('main', r'call Z91\(\)')
    find('main', r'call UMI\(t,EVENT_PLAYER_UNIT_DEATH\)\ncall TriggerAddCondition\(t,Condition\(function ARO\)\)')
    find('ARO', r'set FH0=AMO/NPI\ncall ForGroup\(g2,function ANO\)')
    find('ALO', r'set AMO=SQI\(GetUnitLevel\(P7I\)\)')
    find('ANO', r'call AddHeroXP\(GetEnumUnit\(\),FH0,true\)')
    experience = unit_experience_table(bodies['SQI'], combat.misc)
    radius = sum(map(integer, find('ASO', r'GetUnitY\(P8I\)\)>(\d+)\+(\d+) then').groups()))
    excluded = [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['B81'])]
    overrides = {rawcode(value) for value in re.findall(r'call AXO\((\d+),\d+\)', bodies['main'])}
    day = find('PLI', r'GetTimeOfDay\(\)>([\d.]+) and GetTimeOfDay\(\)<([\d.]+)')
    timing = find('main', r'Condition\(function O92\)\)\ncall TriggerRegisterTimerEvent\(t,([\d.]+),true\)')
    wells = re.findall(r'set u=(\w+)\nif u!=null and GetUnitState\(u,UNIT_STATE_LIFE\)>(\d+) then\nset OA2=GetUnitState\(u,UNIT_STATE_MANA\)\nif OB2 then\nset OA2=QDI\(OA2-(\d+),0\)\nelse\nset OA2=QCI\(OA2\+(\d+),(\d+)\)', bodies['O92'])
    if len(wells) != 11 or len({match[1:] for match in wells}) != 1 or 'local boolean OB2=PLI()' not in bodies['O92']:
        raise ValueError('Original moon well timers differ')
    minimum, loss, gain, cap = map(integer, wells[0][1:])
    reservoir = {'periodMs': integer(timing[1], 1000), 'dayLoss': loss, 'nightGain': gain, 'limit': cap, 'minimumLife': minimum, 'dayStart': integer(day[1]), 'dayEnd': integer(day[2])}
    classes = {'emow': 11, 'eaow': 2, 'edob': 2, 'uzig': 11, 'usap': 2, 'ubon': 2}
    units = [u for u in combat.scene['units'] if u['team'] in [0, 6] and combat.tables['UnitBalance'][u['type']].get('isbldg') == '1']
    if Counter(u['team'] for u in units) != {0: 34, 6: 34}:
        raise ValueError('Unexpected number of original faction buildings')
    units = [u for u in units if u['type'] in classes]
    if Counter(u['type'] for u in units) != classes or {u['id'] for u in units if u['type'] == 'emow'} != {match[0] for match in wells}:
        raise ValueError('Original base building placement differs')
    for side, owner, init, gate, unlock in [(0, 'BO', 'HB1', 'AZ2', 'AJ2'), (6, 'CO', 'HC1', 'AL2', 'AS2')]:
        group = [u for u in units if u['team'] == side]
        keys = {u['id'] for u in group}
        if len(keys) != 15:
            raise ValueError('Unexpected additional building faction count')
        for unit in group:
            line = 'set ' + unit['id'] + '=CreateUnit(' + owner + '[0],' + str(int.from_bytes(unit['type'].encode(), 'big')) + ','
            protect = 'call BK1(' + unit['id'] + ',true)'
            if any(line not in bodies[name] or protect not in bodies[name] for name in ['main', init]) or 'call BK1(' + unit['id'] + ',false)' in bodies['SPO']:
                raise ValueError('Original protected building initialization changed ' + unit['id'])
        tower_types = {rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetDyingUnit\(\)\)==(\d+)', bodies[gate])}
        if tower_types.intersection(classes):
            raise ValueError('A base building became a tower reward source')
        triggers = []
        for tower, body in re.findall(r'(?m)^if\(GetDyingUnit\(\)==(\w+)\)then\n([\s\S]*?)^endif$', bodies[unlock]):
            affected = set(re.findall(r'call BK1\((\w+),false\)', body)) & keys
            if not affected:
                continue
            if affected != keys or 'call R3I(GetKillingUnit(),3)' not in body:
                raise ValueError('A base building is no longer protected until a third tower falls')
            triggers.append(tower)
        if len(triggers) != 3:
            raise ValueError('Expected one third tower gate per lane')
    source = combat.read('war3map.wpm')
    if struct.unpack_from('<4sIII', source) != (b'MP3W', 0, 512, 512):
        raise ValueError('Unexpected original base building pathing size')
    templates = {}
    occupied = set()
    buildings = []
    for unit in units:
        ident = unit['type']
        balance = combat.tables['UnitBalance'][ident]
        native = combat.tables['UnitData'][ident]
        if ident in overrides or balance.get('level') not in (None, '1') or native.get('targType') != 'structure':
            raise ValueError('Original base building level or class differs ' + ident)
        record = combat.unit(ident)
        root = record['nativeRootAbility']
        if root and (root != 'Aro1' or integer(combat.tables['AbilityData'][root].get('DataA1', 0))):
            raise ValueError('Unexpected rooted attack mask ' + ident)
        if record['attackMin'] or record['attackMax'] or record['trueSightRadius']:
            raise ValueError('A base building has an active weapon or detector ' + ident)
        if ident == 'emow':
            if 'Ambt' not in record['nativeAbilityIds'] or combat.tables['AbilityData']['Ambt']['targs1'] != 'none' or record['maxMana'] != cap:
                raise ValueError('Original Moon Well target or capacity changed')
            record['moonWell'] = dict(reservoir)
        path = native['pathTex']
        if path not in templates:
            templates[path] = texture_mask(combat.read(path))
        cells = cells_for(templates[path], unit['x'], unit['y'], math.radians(unit['facing']))
        if not cells or any(index in occupied for index, _ in cells):
            raise ValueError('Missing or overlapping base building footprint ' + unit['id'])
        occupied.update(index for index, _ in cells)
        record.update({
            'id': unit['id'], 'type': ident, 'team': 'sentinel' if unit['team'] == 0 else 'scourge',
            'role': 'baseBuilding', 'xy': [unit['x'], unit['y']], 'facing': unit['facing'],
            'range': 0, 'moveSpeed': 0, 'attackTargetTypes': [],
            'bountyDice': {'base': integer(balance['bountyplus']), 'count': integer(balance['bountydice']), 'sides': integer(balance['bountysides'])},
            'teamGold': 0, 'experience': experience[int(balance.get('level', 0))], 'experienceRadius': radius,
            'experienceExcludedTypes': excluded, 'experienceLevelInferred': 'level' not in balance,
            'pathingCells': [[index, mask & ~source[index + 16]] for index, mask in cells if mask & ~source[index + 16]]
        })
        buildings.append(record)
    return buildings
