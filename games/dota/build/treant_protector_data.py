import re

from economy_data import integer, rawcode
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect


def source(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Original Treant Protector script differs: ' + pattern)
    return found


def candidate_ids(combat, bodies):
    hero_id = str(int.from_bytes(b'Hamg', 'big'))
    alias = source(bodies['ED1'], 'EE1==' + hero_id + r' then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    if alias not in aliases or 'FR0[' + alias + ']and GetUnitTypeId(SFI)==' + hero_id not in bodies['X8O']:
        raise ValueError('Missing Treant Scepter handoff')
    ids = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        identities = set(re.findall(r'(?m)^set (\w+)=GO0$', block)) & aliases
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if identities and item:
            code = rawcode(item[1])
            if combat.tables['ItemData'][code]['class'] == 'Permanent':
                ids.update({name: code for name in identities})
    return [ids[alias], *sorted(set(ids.values()) - {ids[alias]})]


def build_treant_protector(combat):
    before = set(combat.resources)
    names = 'WF1 YW1 M53 M63 M73 M83 YX1 M93 MA3 MB3 MC3 MD3 ME3 MF3 I51 I61 RJI N1I YY1 ML3 MM3 MN3 MS3 QEI QFI QGI CW1 BQ1 YK1 MT3 MP3 MQ3 MU3 N03 IJ1 ID1 CT1 IC1 CI1 NNI YL1 MG3 MH3 MZ3 MV3 XBO X8O ED1 EH1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif(WG1==14)then\n')[1].split('elseif')[0])
    if triggers != ['YW1', 'YX1', 'YY1', 'YJ1', 'YK1', 'YL1']:
        raise ValueError('Wrong Rooftrellen initializer sequence')
    skills = [rawcode(source(bodies[name], r'GetSpellAbilityId\(\)==(\d+)')[1]) for name in ['MF3', 'N03', 'MS3', 'M53']]
    eye = rawcode(source(bodies['MV3'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    if skills != ['A01Z', 'A26N', 'A2ML', 'A07Z'] or eye != 'A01V' or 'call IA1(GK,' + str(int.from_bytes(eye.encode(), 'big')) + ')' not in bodies['XBO']:
        raise ValueError('Wrong Treant Protector ability aliases')
    abilities = {code: combat.ability(code) for code in [*skills, eye]}
    guise, seed, armor, growth, eyes = abilities.values()
    for ability, target in zip(abilities.values(), ['unit', 'unit', 'unit-or-point', 'none', 'point']):
        ability['target'] = target
    table = combat.tables['AbilityData']
    filter_marker = rawcode(source(bodies['CT1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    friendly_ancients = [rawcode(code) for code in re.findall(r'C11==(\d+)', bodies['CI1'])]
    speed_book = rawcode(source(bodies['ME3'], r'IA1\(GetSpellTargetUnit\(\),(\d+)\)')[1])
    speed = table[table[speed_book]['DataA1']]
    guise.update({
        'treeRange': integer(source(bodies['MC3'], r'I61\(GetUnitX\(SFI\),GetUnitY\(SFI\),(\d+)\)')[1]),
        'treeTypes': [rawcode(code) for code in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])],
        'shelterType': rawcode(source(bodies['MA3'], r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')[1]),
        'fadeMs': integer(guise['nativeFields']['DataA1'], 1000),
        'periodMs': integer(source(bodies['ME3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'graceMs': integer(source(bodies['MC3'], r'TimerGetElapsed\(M\)\)\+([\d.]+)')[1], 1000),
        'buff': guise['nativeFields']['BuffID1'],
        'speedBook': speed_book,
        'speedBuff': speed['BuffID1'],
        'moveBasisPoints': integer(speed['DataA1'], 10000),
        'selfMarker': rawcode(source(bodies['MD3'], r'IA1\(P7I,(\d+)\)')[1]),
        'selfRefresh': rawcode(source(bodies['M93'], r'IA1\(I01,(\d+)\)')[1]),
        'selfMarkerMs': integer(source(bodies['ME3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'art': original_effect(combat, combat.ability_func[skills[0]]['Targetart'], combat.ability_func[skills[0]]['Targetattach']),
        'scriptFunctions': 'YX1 ME3 MC3 MD3 M93 I61 MB3 MA3 RJI'.split()
    })
    if len(guise['treeTypes']) != 6 or 'Rect(x-d,y-d,x+d,y+d)' not in bodies['I61'] or 'NPI>(150*SUI)' not in bodies['MC3']:
        raise ValueError('Original Guise tree or timer logic changed')
    timers = re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),(true|false)\)', bodies['MU3'])
    if len(timers) != 3 or timers[0][1] != 'true' or 'call MU3()' not in bodies['N03'] or 'NNI(GetSpellTargetUnit())==false' not in bodies['N03']:
        raise ValueError('Original direct Leech Seed entry changed')
    interval = integer(timers[0][0], 1000)
    pulses = integer(source(bodies['MQ3'], r'NPI>(\d+) then')[1]) + 1
    slow_book = rawcode(source(bodies['MU3'], r'IA1\(P8I,(\d+)\)')[1])
    slow = table[table[slow_book]['DataA1']]
    missile = source(bodies['MP3'], r'IJ1\(DKI,GetEnumUnit\(\),(\d+),"MT3",(\d+),false\)')
    pulse_art = source(bodies['MQ3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"(\w+)"\)')
    for rank in seed['levels']:
        rank['pulse'] = integer(source(bodies['MQ3'], r'set DLI=(\d+)\*SUI')[1]) * rank['rank']
    seed.update({
        'pulseMs': [integer(timers[1][0], 1000), *(interval * i for i in range(1, pulses - 1)), integer(timers[2][0], 1000)],
        'radius': integer(source(bodies['MQ3'], r'GetUnitY\(P8I\),(\d+),Condition\(function CT1\)')[1]),
        'stepMs': integer(source(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'speed': integer(missile[2]),
        'missile': combat.unit(rawcode(missile[1])),
        'slowBook': slow_book,
        'slowBuff': slow['BuffID1'],
        'moveSlowBasisPoints': -integer(slow['DataA1'], 10000),
        'art': original_effect(combat, pulse_art[1], pulse_art[2]),
        'slowArt': original_effect(combat, combat.ability_func[slow['BuffID1']]['Targetart'], 'overhead'),
        'excludedMarker': filter_marker,
        'allowedAncientTypes': friendly_ancients,
        'scriptFunctions': 'YK1 N03 MU3 MQ3 CT1 MP3 IJ1 ID1 MT3 NNI'.split()
    })
    books = [rawcode(code) for code in re.findall(r'(?:local integer|set) OO1=(\d+)', bodies['MN3'])]
    block = integer(source(bodies['MM3'], r'RMinBJ\(GetEventDamage\(\),(\d+)\*GetUnitAbilityLevel')[1])
    charges = integer(source(bodies['MM3'], r'NPI>\(SUI\+(\d+)-1\)')[1])
    for rank, book in zip(armor['levels'], books, strict=True):
        regen, defense, aura = table[book]['DataA1'].split(',')
        rank.update({'book': book, 'healPerSecond': integer(table[regen]['DataA1']), 'block': rank['rank'] * block, 'charges': charges + rank['rank'], 'buff': table[aura]['BuffID1'], 'defense': integer(table[defense].get('DataA1', 0))})
    armor.update({
        'thresholdHundredths': integer(source(bodies['MM3'], r'GetEventDamage\(\)>(\d+) then')[1], 100),
        'durationMs': integer(source(bodies['MN3'], r'TriggerRegisterTimerEvent\(t,(\d+),false')[1], 1000),
        'searchRadius': integer(source(bodies['MN3'], r'GroupEnumUnitsInRange\(g,0,0,(\d+),Condition\(function CW1\)')[1]),
        'structures': re.findall(r'if u==(\w+) then', bodies['BQ1']),
        'excludedMarker': filter_marker,
        'allowedAncientTypes': friendly_ancients,
        'scriptFunctions': 'YY1 MS3 MN3 MM3 ML3 BQ1 CW1 QGI QFI QEI'.split()
    })
    normal = rawcode(source(bodies['M73'], r'IA1\(I01,(\d+)\)')[1])
    enhanced = rawcode(source(bodies['MG3'], r'IA1\(I01,(\d+)\)')[1])
    if any(table[code]['code'] != 'AEer' for code in [normal, enhanced]):
        raise ValueError('Overgrowth proxy no longer uses Entangling Roots')
    for level in growth['levels']:
        index = str(level['rank'])
        level.update({'durationMs': integer(table[normal]['HeroDur' + index], 1000), 'unitDurationMs': integer(table[normal]['Dur' + index], 1000)})
    buff = table[normal]['BuffID1']
    growth.update({
        'proxy': combat.unit(rawcode(source(bodies['M73'], r'CreateUnit\(GetOwningPlayer\(PKI\),(\d+)')[1])),
        'rootAbility': normal,
        'radius': integer(source(bodies['M83'], r'GetUnitY\(PKI\),(\d+),QL1')[1]),
        'buff': buff,
        'art': original_effect(combat, combat.ability_func[buff]['Targetart'], combat.ability_func[buff]['Targetattach']),
        'scepter': {'itemIds': candidate_ids(combat, bodies), 'rootAbility': enhanced, 'radius': integer(source(bodies['MH3'], r'GetUnitY\(I01\),(\d+),Condition')[1]), 'damagePerSecond': integer(table[enhanced]['DataA1']), 'ability': eye},
        'scriptFunctions': 'YW1 M53 M63 M73 M83 MH3 MG3'.split()
    })
    observer = rawcode(source(bodies['MZ3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    observer_unit = combat.tables['UnitBalance'][observer]
    if observer_unit['sight'] != observer_unit['nsight'] or combat.tables['UnitUI'][observer]['file'] != '_':
        raise ValueError('Original Eyes in the Forest marker changed')
    eyes.update({'observerType': observer, 'sightRadius': integer(observer_unit['sight']), 'flying': combat.tables['UnitData'][observer]['movetp'] == 'fly', 'checkMs': integer(source(bodies['MZ3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000), 'scriptFunctions': 'X8O XBO YL1 MV3 MZ3 MH3 MG3'.split()})
    unit = combat.unit('Hamg')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    taverns = {entry['type'] for entry in combat.scene['units'] if 'Hamg' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Treant Protector tavern')
    specification = {'key': 'treantProtector', 'id': 'Hamg', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Hamg']['Buttonpos'].split(',')], 'auxiliaryAbilities': [{'command': 5, 'abilityId': eye, 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5}]}
    kit = {'heroSpec': specification, 'abilities': abilities, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'Aivs fade, loss of shelter and self-spell timing relative to native order and attack events',
        'Zero and 30ms script timer scheduling and native QGI full-life ordering on a 50ms host frame',
        'AEer dispel, magic immunity, overlap and damage phase when a ward and Rooftrellen both apply roots',
        'Point to live tree selection versus original widget hit testing and Aesn owl lifetime'
    ]}
    attach_global_entry_profiles(kit, build_global_entry(combat))
    kit['resources'] = sorted(combat.resources - before)
    return kit
