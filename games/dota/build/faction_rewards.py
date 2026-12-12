import re
from collections import Counter

from economy_data import integer, rawcode


def require(condition, name):
    if not condition:
        raise ValueError('DotA 6.83d faction rewards mismatch: ' + name)


def player_slots(scripts):
    main, init = scripts['main'], scripts['Z91']
    slots = {(side, int(slot)): int(owner) for side, slot, owner in re.findall(r'(?m)^set ([BC]O)\[(\d)\]=Player\((\d+)\)$', main)}
    enabled = re.findall(r'(?m)^call SetPlayerState\(([BC]O)\[(\d)\],PLAYER_STATE_GIVES_BOUNTY,1\)$', init)
    require(len(slots) == len(enabled) == 12 and {(side, int(i)) for side, i in enabled} == set(slots), 'bounty players')
    army = [slots[side, 0] for side in ('BO', 'CO')]
    observers = [int(n) for n in re.findall(r'(?m)^set [BC]O\[0\]=Player\((\d+)\)$', init)]
    require(army == [0, 6] and observers == [13, 14] and 'PLAYER_STATE_OBSERVER' in init, 'army owners')
    return {'armyPlayers': army, 'observerArmyPlayers': observers, 'bountyEnabledPlayers': sorted(slots.values())}


def departure(scripts):
    leave, remove, timer, payout = (scripts[name] for name in ['VJ1', 'FB2', 'VX1', 'VZ1'])
    require('call VX1(GetTriggerPlayer())' in leave and 'call VX1(Player(MLI))' in remove, 'departure registration')
    interval = re.search(r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function VZ1\)\)', timer)
    threshold = re.search(r'if ROI>(\d+) then\ncall SetPlayerState\(VV1,PLAYER_STATE_RESOURCE_GOLD,0\)', payout)
    require(interval and threshold and 'if RX0[GetPlayerId(VV1)]==false and JL==true then' in payout, 'departed player balance')
    require('PLAYER_SLOT_STATE_PLAYING' in scripts['T3I'] and 'MAP_CONTROL_USER' in scripts['T3I'], 'active user')
    require('T3I(GetEnumPlayer())' in scripts['T7I'] and 'ForForce(f,function T7I)' in scripts['T8I'], 'active user count')
    for side in ('BO', 'CO'):
        require(f'if T3I({side}[TGI])then\ncall SetPlayerState({side}[TGI],PLAYER_STATE_RESOURCE_GOLD,GetPlayerState({side}[TGI],PLAYER_STATE_RESOURCE_GOLD)+ROI/VW1)' in payout, 'departed gold division')
    return {'intervalMs': integer(interval[1], 1000), 'thresholdExclusive': int(threshold[1]),
            'activeUsersOnly': True, 'integerDivision': True, 'switchGuard': True}


def team_rewards(scripts):
    award, tower, barracks = (scripts[name] for name in ['R1I', 'R3I', 'R6I'])
    credit = [
        'if ROI>0 then',
        'set EL0[GetPlayerId(MDI)]=EL0[GetPlayerId(MDI)]+ROI',
        'set EK0[GetPlayerId(MDI)]=EK0[GetPlayerId(MDI)]+ROI',
        'set t=CreateTextTag()',
        'call SetPlayerState(MDI,PLAYER_STATE_RESOURCE_GOLD,GetPlayerState(MDI,PLAYER_STATE_RESOURCE_GOLD)+ROI)',
    ]
    require('\n'.join(credit) in award and award.count('\nif ') == 2 and 'if GetLocalPlayer()==MDI then' in award, 'unconditional reliable team credit')
    slots = [int(index) for index in re.findall(r'(?m)^call R1I\(BO\[(\d)\],R4I\)$', tower)]
    require(slots == list(range(1, 6)), 'hero slots')
    payout = ['if GetOwningPlayer(GetDyingUnit())==CO[0]then']
    payout.extend(f'call R1I(BO[{i}],R4I)' for i in slots)
    payout.append('else')
    payout.extend(f'call R1I(CO[{i}],R4I)' for i in slots)
    payout.extend(['endif', 'endfunction'])
    for body in (tower, barracks):
        require(body.endswith('\n'.join(payout)) and 'R0' not in body and 'T3I(' not in body, 'opposing five slots')
    require(tower.count('\nif') == 4 and barracks.count('\nif') == 2, 'building reward conditions')
    ordinary, marker, denied = tower.partition('if IsUnitAlly(GetDyingUnit(),p)then')
    require(marker and 'local player p=GetOwningPlayer(SWI)' in ordinary, 'tower deny condition')

    def schedule(body, tiers):
        amounts = re.findall(r'(?m)^(?:if|elseif) SUI==(\d+) then\nset R4I=(\d+)$', body)
        require([int(index) for index, _ in amounts] == list(range(1, tiers + 1)), 'building reward index')
        return [0] + [int(value) for _, value in amounts]

    values = schedule(barracks, 2)
    return {'tower': schedule(ordinary, 4), 'towerDeny': schedule(denied, 4),
            'barracks': {'ranged': values[1], 'melee': values[2]}, 'slots': slots,
            'includesDead': True, 'requiresActivePlayer': False, 'easySame': True,
            'barracksDenyReduced': False, 'oppositeOfVictim': True, 'reliable': True}


def check_towers(combat, scripts, buildings):
    main = scripts['main']
    tower_types = set()
    for team, gate, action in [('sentinel', 'AZ2', 'AJ2'), ('scourge', 'AL2', 'AS2')]:
        require(re.search(r'call UMI\((\w+),EVENT_PLAYER_UNIT_DEATH\)\ncall TriggerAddCondition\(\1,Condition\(function ' + gate + r'\)\)\ncall TriggerAddAction\(\1,function ' + action + r'\)', main), action)
        types = {rawcode(n) for n in re.findall(r'GetUnitTypeId\(GetDyingUnit\(\)\)==(\d+)', scripts[gate])}
        towers = {u['id']: u for u in buildings.values() if u['role'] == 'tower' and u['team'] == team}
        require(len(types) == 4 and {u['type'] for u in towers.values()} == types, 'tower gate ' + gate)
        tower_types.update(types)
        calls = re.findall(r'(?m)^if[ (](GetDyingUnit\(\)==[^\n]+)\n(?:call (?:FL1|BK1)\([^\n]*\n)*call R3I\(GetKillingUnit\(\),(\d+)\)$', scripts[action])
        tiers = {key: int(tier) for condition, tier in calls for key in re.findall(r'GetDyingUnit\(\)==(\w+)', condition)}
        require(Counter(tiers.values()) == {1: 3, 2: 3, 3: 3, 4: 2}, 'tier coverage ' + team)
        require(tiers == {key: u['tier'] for key, u in towers.items()}, 'tier mapping ' + team)
    upgrades = re.findall(r'SetPlayerTechResearched\(([BC]O)\[0\],(\d+),1\)', scripts['X42'])
    require([row[0] for row in upgrades] == ['BO', 'CO'] and upgrades[0][1] == upgrades[1][1], 'EM army upgrade')
    upgrade = rawcode(upgrades[0][1])
    effect = combat.tables['UpgradeData'][upgrade]
    require([effect['effect' + str(i)] for i in range(1, 5)] == ['ratx', 'rhpx', '_', '_'], 'EM effects')
    require(all(upgrade in combat.tables['UnitBalance'][key].get('upgrades', '').split(',') for key in tower_types), 'EM tower fields')
    require('set R0=true' in scripts['X42'] and 'if R0 then' in scripts['U31'], 'EM income')


def check_barracks(combat, scripts, buildings):
    barracks = {key: unit for key, unit in buildings.items() if unit['role'] in ('meleeBarracks', 'rangedBarracks')}
    require(Counter((u['team'], u['role']) for u in barracks.values()) == {(team, role): 3 for team in ('sentinel', 'scourge') for role in ('meleeBarracks', 'rangedBarracks')}, 'barracks coverage')
    targets = set()
    for trigger, handle, name in re.findall(r'call TriggerRegisterUnitEvent\((\w+),(\w+),EVENT_UNIT_DEATH\)\ncall TriggerAddAction\(\1,function (\w+)\)', scripts['main']):
        if handle not in barracks:
            continue
        body = combat.function(name)
        calls = re.findall(r'call R6I\(GetKillingUnit\(\),(\d+)\)', body)
        if not calls:
            continue
        role = barracks[handle]['role']
        require(handle not in targets and 'call DisableTrigger(' + trigger + ')' in body, 'barracks trigger ' + handle)
        require(calls == [{'rangedBarracks': '1', 'meleeBarracks': '2'}[role]], 'barracks reward ' + handle)
        targets.add(handle)
        scripts[name] = body
    require(targets == set(barracks), 'barracks death handlers')


def structure_types(combat, data, scripts):
    units = {u['id']: u for u in combat.scene['units'] if u['team'] in (0, 6)}
    buildings = {u['id']: u for u in data['structures']}
    buildings.update({u['id']: dict(u, role='fountain') for u in data['fountains']})
    require(Counter(u['team'] for u in units.values()) == {0: 34, 6: 34} and set(units) == set(buildings), 'army structures')
    for key, unit in units.items():
        require(unit['type'] == buildings[key]['type'] and buildings[key]['team'] == ('sentinel' if unit['team'] == 0 else 'scourge'), 'structure ' + key)
    check_towers(combat, scripts, buildings)
    check_barracks(combat, scripts, buildings)
    return {key: buildings[key]['type'] for key in sorted(buildings)}


def unit_rewards(combat, data, structures):
    balance = combat.tables['UnitBalance']
    types = set(structures.values())
    types.update(hero['id'] for hero in data['heroes'].values())
    for army in [data['creeps'], data['rules']['creepGrowth']['superUnits']]:
        types.update(unit['id'] for side in army.values() for unit in side.values())
    types.update(data['neutralCamps']['units'])
    types.add(data['roshan']['unit']['id'])
    types.update(key for key in data['summonedUnits'] if key != 'globalEntry')

    def collect(value):
        if isinstance(value, list):
            for entry in value:
                collect(entry)
        elif isinstance(value, dict):
            for field, entry in value.items():
                if field in ('id', 'type', 'unitType') and isinstance(entry, str) and entry in balance:
                    types.add(entry)
                elif isinstance(entry, (dict, list)):
                    collect(entry)

    for group in ('abilities', 'heroKits', 'itemCatalog', 'summonedUnits'):
        collect(data[group])
    rewards = {}
    for ident in sorted(types):
        require(ident in balance, 'unit ' + ident)
        row = balance[ident]
        base, count, sides = (int(row.get(name, 0)) for name in ['bountyplus', 'bountydice', 'bountysides'])
        require(base >= 0 and 0 <= count <= 16 and sides >= 0 and bool(count) == bool(sides), 'bounty dice ' + ident)
        rewards[ident] = {'base': base, 'count': count, 'sides': sides}
    return rewards


def build_faction_rewards(combat, data):
    names = 'main Z91 R1I R3I R6I AJ2 AS2 AZ2 AL2 X42 U31 T3I T7I T8I VJ1 FB2 VX1 VZ1'.split()
    scripts = {name: combat.function(name) for name in names}
    structures = structure_types(combat, data, scripts)
    return {'schema': 1, **player_slots(scripts), 'bountyByType': unit_rewards(combat, data, structures),
            'structureTypes': structures, 'teamGold': team_rewards(scripts), 'departedPlayer': departure(scripts),
            'sourceFunctions': list(scripts), 'nativeRuntimeObserved': False}
