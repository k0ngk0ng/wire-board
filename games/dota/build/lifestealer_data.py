import hashlib
import re

from economy_data import integer, rawcode
from hero_data import build_hero
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def required(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Lifestealer script field changed: ' + pattern)
    return match


def damage_profile(body, mode):
    packet = required(body, r'P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    return {'p6iMode': mode, 'attack': packet[1] == 'true', 'ranged': packet[2] == 'true', 'attackType': packet[3], 'damageType': packet[4]}


def build_lifestealer(combat):
    before = set(combat.resources)
    functions = 'PG4 PF4 PH4 PK4 PJ4 PY4 PX4 PW4 PV4 PZ4 P24 P34 PO4 P44 P94 PD4 PE4 P84 P74 P54 P64 CA1 CI1 IC1 IJ1 ID1 DU1 TM1 NNI SCI SBI UMI RSI NKI NXI NYI IA1 PJI PZI TII OE1 OD1 P6I main'.split()
    bodies = {name: combat.function(name) for name in functions}
    raw = combat.tables['UnitAbilities']['U00C']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A2TT', 'A0SS', 'A194', 'A0SW']:
        raise ValueError('Lifestealer native skill order changed')
    for key, name in zip(skills, ['PG4', 'PZ4', 'P34', 'P94']):
        token = str(int.from_bytes(key.encode('ascii'), 'big'))
        if not re.search(r'GetUnitAbilityLevel\(\w+,' + token + r'\)', bodies[name]):
            raise ValueError('Lifestealer JASS skill binding changed: ' + key)
    consume_id = rawcode(required(bodies['P94'], r'IA1\(I01,(\d+)\)')[1])
    if consume_id != rawcode(required(bodies['P84'], r'GetSpellAbilityId\(\)==(\d+)')[1]):
        raise ValueError('Lifestealer Consume binding changed')
    taverns = [unit['type'] for unit in combat.scene['units'] if 'U00C' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')]
    if set(taverns) != {'n0GK'}:
        raise ValueError('Lifestealer tavern changed')
    auxiliary = {'command': 5, 'abilityId': consume_id, 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5, 'immediateOrder': True}
    spec = {'key': 'lifestealer', 'id': 'U00C', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(v) for v in combat.func['U00C']['Buttonpos'].split(',')], 'auxiliaryAbilities': [auxiliary]}
    hero = build_hero(combat, spec)
    abilities = {}
    for key, target in zip([*skills, consume_id], ['none', 'passive', 'unit', 'unit', 'none']):
        definition = combat.ability(key)
        profile = combat.ability_func[key]
        definition.update({'kind': 'passive' if target == 'passive' else 'active', 'target': target, 'nativeFunctions': profile, 'animation': profile.get('Animnames', 'spell').replace(',', ' '), 'targetTypes': [value for value in definition['nativeFields']['targs1'].split(',') if value not in ('', '_')], 'nativeRuntimeObserved': False})
        abilities[key] = definition
    rage, feast, wound, infest = [abilities[key] for key in skills]
    book, speed = [rawcode(value) for value in re.findall(r'IA1\(SFI,(\d+)\)', bodies['PG4'])]
    table = combat.tables['AbilityData']
    immunity = table[book]['DataA1']
    if table[immunity]['code'] != 'Amim' or table[speed]['code'] != 'AIas':
        raise ValueError('Unexpected Rage carrier')
    base_duration = integer(required(bodies['PG4'], r'TriggerRegisterTimerEvent\(t,(\d+)\+SUI,false\)')[1], 1000)
    for rank in rage['levels']:
        rank['durationMs'] = base_duration + rank['rank'] * 1000
        rank['attackBasisPoints'] = integer(table[speed]['DataA' + str(rank['rank'])], 10000)
    du1 = [rawcode(value) for value in re.findall(r'(?m)^set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)$', bodies['TM1'])]
    du1.append(rawcode(required(bodies['DU1'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1]))
    cleanse = du1 + [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(SFI,(\d+)\)', bodies['PG4'])]
    hands = [original_effect(combat, model, point) for model, point in re.findall(r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"', bodies['PG4'])]
    rage.update({
        'book': book, 'speedAbility': speed, 'immunity': immunity, 'hands': hands, 'cleanse': cleanse,
        'vertexColor': [int(value) for value in required(bodies['PG4'], r'SetUnitVertexColor\(SFI,(\d+),(\d+),(\d+),255\)').groups()],
        'restoreVertexColor': [int(value) for value in required(bodies['PF4'], r'else\ncall SetUnitVertexColor\(SFI,(\d+),(\d+),(\d+),255\)').groups()],
        'carrierFields': {key: table[key] for key in [book, speed, immunity]}, 'scriptFunctions': ['PG4', 'PF4', 'PH4', 'IA1', 'DU1', 'TM1']
    })
    feast_ratio = required(bodies['PZ4'], r'local real PAI=\(([\d.]+)\+([\d.]+)\*SUI\)\*GetUnitState\(P8I,UNIT_STATE_LIFE\)')
    for rank in feast['levels']:
        rank['lifeBasisPoints'] = integer(feast_ratio[1], 10000) + integer(feast_ratio[2], 10000) * rank['rank']
    gate = required(bodies['PX4'], r'SCI\(P7I,(\d+),([\d.]+)\)')
    marker = rawcode(required(bodies['PZ4'], r'GetUnitAbilityLevel\(P8I,(\d+)\)==0')[1])
    effect = required(bodies['PZ4'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"')
    feast.update({
        'gateKey': int(gate[1]), 'gateMs': integer(gate[2], 1000),
        'listenerMs': integer(required(bodies['PW4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'excludedType': rawcode(required(bodies['PY4'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)')[1]),
        'excludedMarker': marker, 'doom': rawcode(required(bodies['PZ4'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1]),
        'effect': original_effect(combat, effect[1], effect[2]),
        'profile': damage_profile(bodies['P6I'], int(required(bodies['PZ4'], r'P6I\(P7I,P8I,(\d+),PAI\)')[1])),
        'scriptFunctions': ['PK4', 'PJ4', 'PY4', 'PX4', 'PW4', 'PV4', 'PZ4', 'SCI', 'SBI', 'P6I']
    })
    slow_id = rawcode(required(bodies['PO4'], r'IA1\(I01,(\d+)\)')[1])
    proxy_id = rawcode(required(bodies['PO4'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])
    slow = table[slow_id]
    amounts = required(bodies['P24'], r'AB3=\(([\d.]+)\+SUI\*([\d.]+)\)/100.0')
    for rank in wound['levels']:
        rank['healBasisPoints'] = integer(amounts[1], 100) + integer(amounts[2], 100) * rank['rank']
    limits = required(bodies['RSI'], r'return (\d+)<d and d<(\d+)')
    wound.update({
        'slowId': slow_id, 'proxyId': proxy_id, 'slowFields': slow, 'buff': buff_data(combat, slow['BuffID1']),
        'slowRanks': [int(value) for value in re.findall(r'SetUnitAbilityLevel\(I01,\d+,(\d+)\)', bodies['PO4'])],
        'slowLevels': [{'rank': rank, 'moveBasisPoints': integer(slow['DataA' + str(rank)], 10000), 'durationMs': integer(slow['HeroDur' + str(rank)], 1000), 'unitDurationMs': integer(slow['Dur' + str(rank)], 1000)} for rank in range(1, int(slow['levels']) + 1)],
        'strictDamageHundredths': [integer(value, 100) for value in limits.groups()],
        'firstUs': integer(required(bodies['P34'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000000),
        'periodUs': integer(required(bodies['P34'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000000),
        'endIndex': int(required(bodies['P24'], r'if NPI==(\d+) then')[1]), 'excludedMarker': marker,
        'effect': original_effect(combat, required(bodies['P24'], r'AddSpecialEffectTarget\("([^"]+)"')[1]),
        'scriptFunctions': ['P34', 'P24', 'PO4', 'P44', 'NNI', 'RSI']
    })
    dummy = required(bodies['P94'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),(-?\d+),(-?\d+),0\)')
    controller_id = rawcode(dummy[1])
    charm_id = rawcode(required(bodies['P94'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    projectile = required(bodies['P54'], r'IJ1\(P7I,P8I,(\d+),"P64",(\d+),false\)')
    missile_id, projectile_speed = rawcode(projectile[1]), int(projectile[2])
    period = integer(required(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000000)
    area = required(bodies['P74'], r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition\(function CA1\)')
    damage = required(bodies['P54'], r'SUI\*(\d+)\+(\d+)')
    for rank in infest['levels']:
        rank['damageHundredths'] = integer(damage[1], 100) * rank['rank'] + integer(damage[2], 100)
    consumes = re.findall(r'P6I\(SFI,P8I,(\d+),(\d+)\)', bodies['P84'])
    if len(consumes) != 3 or len(set(amount for _, amount in consumes)) != 1:
        raise ValueError('Lifestealer Consume profiles changed')
    marker_art = [original_effect(combat, value, 'overhead') for value in re.findall(r'local string P[ABC]4="([^"]+)"', bodies['P94'])]
    infest.update({
        'activeKey': int(required(bodies['P94'], r'SaveInteger\(LY,\(GetHandleId\(\(SFI\)\)\),\(\((\d+)\)\),\(1\)\)')[1]),
        'followMs': integer(required(bodies['P94'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'victoryMs': integer(required(bodies['P84'], r'OE1\(SFI,([\d.]+)\)')[1], 1000),
        'controlId': controller_id, 'controlLocation': [int(dummy[2]), int(dummy[3])],
        'controlAbility': consume_id, 'charmId': charm_id, 'charmMaxLevel': int(table[charm_id]['DataA1']),
        'charmFields': table[charm_id], 'proxyId': proxy_id, 'cleanse': du1,
        'errorText': combat.strings[rawcode(required(bodies['PE4'], r'GetObjectName\((\d+)\)')[1])]['Name'].strip('"'),
        'markers': marker_art, 'burst': original_effect(combat, required(bodies['P84'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'radius': sum(int(value) for value in area.groups()), 'excludedMarker': marker,
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'missile': {'id': missile_id, 'speed': projectile_speed, 'stepFixed': projectile_speed * period * 256 // 1000000, 'periodUs': period, 'disjoint': False},
        'profile': damage_profile(bodies['P6I'], 1),
        'consumeProfiles': [damage_profile(bodies['P6I'], int(mode)) for mode, _ in consumes],
        'consumeDamageHundredths': integer(consumes[0][1], 100),
        'scriptFunctions': ['P94', 'PD4', 'PE4', 'P84', 'P74', 'P54', 'P64', 'IJ1', 'ID1', 'N1I', 'CA1', 'CI1', 'TII', 'P6I']
    })
    units = {key: unit_data(combat, key) for key in [controller_id, missile_id]}
    models = {value for value in combat.resources - before if value.endswith('.mdx')}
    sound_events = model_audio(combat, models)
    return {
        'heroSpec': spec, 'abilities': abilities, 'summonedUnits': units, 'explicitSounds': {},
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'modelSoundEvents': sound_events, 'nativeRuntimeObserved': False,
        'sourceFunctions': {key: hashlib.sha256(body.encode('latin1')).hexdigest() for key, body in bodies.items()},
        'resources': sorted(combat.resources - before),
        'pendingNativeChecks': [
            'Rage AEfk omitted native damage and visual tint, Feast nested callbacks and original real rounding',
            'AOcl carrier defaults and native slow reapplication timing under the 50ms authority clock',
            'Charm admission for higher-level creeps, selection context and native SetUnitPosition collision',
            'Infest native timer ties, control proxy selection and exact effect lifetimes'
        ]
    }
