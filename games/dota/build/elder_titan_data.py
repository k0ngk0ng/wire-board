import hashlib
import re

from economy_data import integer, rawcode
from extract import slk, string_sections
from global_entry_data import build_global_entry
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect, unit_data


def require(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Tauren Chieftain original source changed: ' + pattern)
    return found


def number(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def codes(body, pattern):
    return [rawcode(value) for value in re.findall(pattern, body)]


def bits(combat, body, group):
    abilities = codes(body, r'set ' + group + r'\[\d+\]=(\d+)')
    return [{'id': key, 'amount': integer(combat.tables['AbilityData'][key]['DataA1'])} for key in abilities]


def scepter(combat, bodies, upgrade):
    book = rawcode(require(bodies['EF1'], r'EE1==1328558389 then\nreturn (\d+)')[1])
    table = combat.tables['AbilityData']
    if table[table[book]['DataA1']]['DataC1'] != 'A1A1,' + upgrade['id']:
        raise ValueError('Earth Splitter replacement changed')
    native_alias = require(bodies['ED1'], r'EE1==1328558389 then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    native = []
    for entry in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', entry))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', entry)
        if item and names & aliases:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
            if native_alias in names:
                native.append(ident)
    if len(native) != 1 or native[0] not in items or 'set FDO=ED1(B71)' not in bodies['F9O']:
        raise ValueError('Earth Splitter native Scepter changed')
    return {'ability': upgrade['id'], 'book': book, 'levels': upgrade['levels'], 'nativeInventoryItemId': native[0], 'itemIds': sorted(items)}


def echo_stomp(combat, bodies, spell):
    body = bodies['R83']
    units = codes(body, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')
    auxiliary = rawcode(require(body, r'IA1\(I01,(\d+)\)')[1])
    sleep = combat.tables['AbilityData'][auxiliary]
    formula = require(bodies['R73'], r'P6I\(GetTriggerUnit\(\),GetEnumUnit\(\),2,(\d+)\+(\d+)\*E5I\)')
    if len(set(units)) != 2 or 'call IssueImmediateOrder(I01,"stomp")' not in body or formula[0].replace(',2,', ',1,') not in bodies['R73']:
        raise ValueError('Echo Stomp component sources changed')
    for level in spell['levels']:
        rank = str(level['rank'])
        level.update({'channelMs': integer(spell['nativeFields']['DataA' + rank], 1000), 'damageHundredths': integer(formula[1], 100) + integer(formula[2], 100) * level['rank'], 'sleepRadius': integer(sleep['Area' + rank]), 'sleepMs': integer(sleep['HeroDur' + rank], 1000), 'unitSleepMs': integer(sleep['Dur' + rank], 1000)})
    spell.update({
        'animation': 'spell slam', 'explosion': unit_data(combat, units[0]), 'dummy': unit_data(combat, units[1]),
        'sleep': {'ability': auxiliary, 'nativeFields': sleep, 'buff': buff_data(combat, sleep['BuffID1'])},
        'channelKey': number(bodies['RB3'], r'\(\((\d+)\)\),\(1\)'), 'damageRadius': number(body, r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function C51'),
        'wakeDelayMs': number(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000), 'wakeRadius': number(bodies['R63'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),'),
        'watchMs': number(bodies['R43'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)', 1000),
        'scaleBasisPoints': number(bodies['RB3'], r'SetUnitScale\(IYO,([\d.]+),', 10000), 'timeScaleMilli': number(body, r'SetUnitTimeScale\(I01,([\d.]+)\)', 1000),
        'explosionMs': number(body, r'UnitApplyTimedLife\(I01,\d+,(\d+)\)', 1000),
    })


def ancestral_spirit(combat, bodies, spell):
    launch, timer, damage, finish = [bodies[key] for key in ['Q13', 'Q03', 'PA3', 'P63']]
    image, sight = codes(launch, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')
    hero, creep = re.findall(r'set EHI=EHI\+\(EGI\*(\d+)\)', damage)
    hero_speed, creep_speed = re.findall(r'set EZI=EZI\+(\d+)', damage)
    formula = require(timer, r'set EFI=(\d+)\+(\d+)\*SUI')
    speed = rawcode(require(finish, r'call IA1\(I01,(\d+)\)')[1])
    speed_row = combat.tables['AbilityData'][speed]
    if 'return b' not in bodies['QDI'] or 'if(a<b)then' not in bodies['QDI']:
        raise ValueError('Ancestral Spirit placement changed')
    for level in spell['levels']:
        level.update({'damageHundredths': integer(formula[1], 100) + integer(formula[2], 100) * level['rank'], 'heroDamage': integer(hero) * level['rank'], 'creepDamage': integer(creep) * level['rank']})
    margin = number(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)', 256)
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    spell.update({
        'image': unit_data(combat, image), 'sight': model_free_unit(combat, sight), 'activeKey': number(launch, r'\(\((\d+)\)\),\(1\)'),
        'spiritStomp': rawcode(require(launch, r'UnitRemoveAbility\(IYO,(\d+)\)')[1]), 'recall': rawcode(require(launch, r'UnitAddAbility\(P7I,(\d+)\)')[1]),
        'distanceMinimum': number(launch, r'QDI\(QNI\(x0,y0,lx,ly\),(\d+)\)'), 'bounds': [value + (margin if index < 2 else -margin) for index, value in enumerate(bounds)],
        'periodUs': number(launch, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000), 'returnStep': number(timer, r'set x3=GetUnitX\(IYO\)\+(\d+)\*Cos'),
        'radius': number(timer, r'GetUnitY\(IYO\),(\d+),Condition\(function CA1'), 'arrivalExclusive': number(timer, r'QNI\(x1,y1,x2,y2\)<(\d+)'),
        'returnAfter': number(timer, r'GetTriggerEvalCount\(t\)>(\d+)'), 'attackMs': number(finish, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'damageBits': bits(combat, bodies['main'], 'BS'), 'heroSpeed': integer(hero_speed), 'creepSpeed': integer(creep_speed),
        'speed': speed, 'speedBuff': buff_data(combat, speed_row['BuffID1']),
        'speedLevels': [{'rank': rank, 'durationMs': integer(speed_row['HeroDur' + str(rank)], 1000), 'basisPoints': integer(speed_row['DataB' + str(rank)], 10000)} for rank in range(1, integer(speed_row['levels']) + 1)],
        'hit': original_effect(combat, require(damage, r'AddSpecialEffectTarget\("([^"]+)"')[1], 'chest'),
        'attachments': re.findall(r'AddSpecialEffectTarget\("[^"]+",P7I,"([^"]+)"', finish),
        'weapon': original_effect(combat, require(finish, r'AddSpecialEffectTarget\("([^"]+)",P7I,"weapon"')[1], 'weapon'),
    })


def natural_order(combat, bodies, spell):
    table = combat.tables['AbilityData']
    books = codes(bodies['RE3'], r'IA1\(GetEnumUnit\(\),(\d+)\)')
    for level in spell['levels']:
        book = books[level['rank'] - 1]
        amplify, defense = table[book]['DataA1'].split(',')
        if table[amplify]['code'] != 'AIdd' or table[defense]['code'] != 'AHad' or table[defense]['DataB1'] != '1':
            raise ValueError('Natural Order original carriers changed')
        level.update({'book': book, 'amplify': amplify, 'defense': defense, 'damageTakenBasisPoints': integer(table[amplify]['DataE1'], 10000), 'armorReductionBasisPoints': -integer(table[defense]['DataA1'], 10000)})
    source = rawcode(require(bodies['RH3'], r'IA1\(P7I,(\d+)\)')[1])
    functions = combat.ability_func[source]
    formula = require(bodies['RE3'], r'GetHeroAgi\(GetEnumUnit\(\),true\)\)/(\d+)\)\*I2R\(E6I\)/(\d+)')
    spell.update({
        'periodMs': number(bodies['RH3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'radius': number(bodies['RF3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),'), 'exclusions': codes(bodies['BJ1'], r'id==(\d+)'),
        'auraAbility': source, 'aura': original_effect(combat, functions['Targetart'], functions['Targetattach']),
        'buff': buff_data(combat, table[spell['levels'][0]['defense']]['BuffID1']), 'armorBits': bits(combat, bodies['main'], 'FS'),
        'agilityDivisor': integer(formula[1]) * integer(formula[2]),
    })


def earth_splitter(combat, bodies, spell, upgrade):
    start, warning, impact, hit = [bodies[key] for key in ['PO3', 'RK3', 'RY3', 'RW3']]
    normal = rawcode(require(impact, r'local integer RJ3=(\d+)')[1])
    enhanced = rawcode(require(impact, r'set RJ3=(\d+)')[1])
    disarm = rawcode(require(bodies['BT1'], r'IA1\(u,(\d+)\)')[1])
    formula = require(hit, r'UNIT_STATE_MAX_LIFE\)\*([\d.]+)/(\d+)')
    for variant, key in [(spell, normal), (upgrade, enhanced)]:
        fields = combat.tables['AbilityData'][key]
        for level in variant['levels']:
            rank = str(level['rank'])
            level.update({'slowBasisPoints': integer(fields['DataA' + rank], 10000), 'slowMs': integer(fields['HeroDur' + rank], 1000), 'disarmMs': (level['rank'] + number(hit, r'TriggerRegisterTimerEvent\(t,RX3\+(\d+),false\)')) * 1000 if variant is upgrade else 0})
    splat = require(warning, r'CreateUbersplat\(x,y,"([^"]+)",(\d+),(\d+),(\d+),(\d+),(true|false),(true|false)\)')
    path = r'Splats\UberSplatData.slk'
    row = slk(combat.read(path))[splat[1]]
    vision = require(warning, r'I41\(GetOwningPlayer\(P7I\),(\d+),x,y,(\d+)\)')
    spell.update({
        'scepter': {**scepter(combat, bodies, upgrade), 'slow': enhanced}, 'slow': normal, 'slowBuff': buff_data(combat, combat.tables['AbilityData'][normal]['BuffID1']),
        'disarm': disarm, 'disarmKey': number(bodies['BT1'], r'\(S5I\),\((\d+)\)'), 'partBasisPoints': integer(formula[1], 10000) // integer(formula[2]),
        'periodUs': number(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000), 'step': number(warning, r'set x=x0\+(\d+)\*NPI'),
        'count': number(start, r'local integer MKO=(\d+)') + 1, 'implosionDelayUs': number(warning, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000000),
        'radius': number(impact, r'GroupEnumUnitsInRange\(g,x,y,(\d+),'), 'treeRadius': number(impact, r'UPI\(x,y,(\d+)\)'),
        'visionMs': integer(vision[1], 1000), 'visionRadius': integer(vision[2]),
        'ubersplat': {'id': splat[1], 'texture': combat.resource(row['Dir'] + '\\' + row['file'] + '.blp'), 'scale': integer(row['Scale']), 'nativeFields': row, 'source': path,
                      'birthUs': integer(row['BirthTime'], 1000000), 'pauseUs': integer(row['PauseTime'], 1000000), 'decayUs': integer(row['Decay'], 1000000), 'blendMode': integer(row['BlendMode']),
                      'createColor': [integer(splat[i]) for i in range(2, 6)], 'forcePaused': splat[6] == 'true', 'noBirthTime': splat[7] == 'true', 'renderAlways': 'SetUbersplatRenderAlways(AR1,true)' in warning},
        'boulder': original_effect(combat, require(warning, r'AddSpecialEffect\("([^"]+)"')[1]),
        'quake': original_effect(combat, require(impact, r'U7I\("([^"]+)"')[1]), 'quakeMs': number(impact, r'U7I\("[^"]+",x,y,([\d.]+)\)', 1000),
        'frontOffset': number(warning, r'set RL3=x\+(\d+)\*'), 'rearOffset': number(warning, r'set RT3=x-(\d+)\*'),
        'angleOffset': number(warning, r'bj_RADTODEG-(\d+)\)\)'), 'impactOffset': number(impact, r'\.mdl",x,y-(\d+)\)'),
    })


def build_elder_titan(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('R33 R43 R53 R63 R73 R83 R93 RB3 RC3 TU1 RD3 RE3 RF3 RH3 RZ3 TQ1 RV3 RW3 RY3 RK3 PO3 P23 TR1 '
             'P33 P43 P53 P63 PA3 PB3 PU3 Q03 Q13 QO3 TP1 WF1 QDI QNI PTI PUI T2I P6I IA1 IC1 C51 CA1 CI1 BJ1 G21 GA1 BT1 BP1 BS1 U7I UPI I41 ED1 EF1 EH1 F9O main').split()
    bodies = {name: combat.function(name) for name in names}
    if any('call ExecuteFunc("' + key + '")' not in bodies['WF1'] for key in ['TU1', 'TQ1', 'TP1', 'TR1']):
        raise ValueError('Tauren Chieftain trigger registration changed')
    raw = combat.tables['UnitAbilities']['O015']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A1AA', 'A1A8', 'A1CD', 'A1A1']:
        raise ValueError('Tauren Chieftain button order changed')
    abilities = {key: combat.ability(key) for key in [*skills, 'A2ZH', 'A2NI', 'A2LK']}
    for index, (key, skill) in enumerate(abilities.items()):
        functions = combat.ability_func[key]
        skill.update({'target': ['none', 'point', 'passive', 'point', 'point', 'none', 'none'][index], 'kind': 'passive' if index == 2 else 'active', 'nativeFunctions': functions,
                      'targetTypes': skill['nativeFields']['targs1'].split(','), 'animation': functions.get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    stomp, spirit, aura, crack = (abilities[key] for key in skills)
    echo_stomp(combat, bodies, stomp)
    ancestral_spirit(combat, bodies, spirit)
    natural_order(combat, bodies, aura)
    earth_splitter(combat, bodies, crack, abilities['A2ZH'])
    if 'ATTACK_TYPE_NORMAL,DAMAGE_TYPE_FIRE' not in bodies['P6I'] or 'ATTACK_TYPE_HERO,DAMAGE_TYPE_NORMAL' not in bodies['P6I']:
        raise ValueError('Tauren Chieftain mixed damage packets changed')
    stomp.update({'magic': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1},
                  'physical': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True, 'p6iMode': 2},
                  'excludedMarker': rawcode(require(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'ancientExceptions': codes(bodies['CI1'], r'C11==(\d+)')})
    hero = combat.unit('O015')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    taverns = [key for key, row in combat.func.items() if 'O015' in row.get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Tauren Chieftain tavern membership changed')
    resources = combat.resources - before
    sounds = model_audio(combat, {path for path in resources if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'elderTitan', 'id': 'O015', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['O015']['Buttonpos'].split(',')],
                     'auxiliaryAbilities': [{'abilityId': spirit['recall'], 'command': 5, 'rankSlot': 1, 'cooldownSlot': 4, 'fixedRank': 1, 'immediateOrder': True}]},
        'abilities': abilities, 'summonedUnits': {unit['id']: unit for unit in [stomp['dummy'], stomp['explosion'], spirit['image']]}, 'explicitSounds': {}, 'modelSoundEvents': sounds,
        'appearance': {'nativeSequences': original_effect(combat, hero['model'])['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'ANcl cast point, channel and finish ordering, B0BM native stun wake events and concurrent Echo Stomp channels',
            'Original h07U movement interpolation and owner command scheduling, A1G9 rank saturation and binary bonus overflow',
            'AOac and AHad stacking, AIdd mask and original engine armor and resistance rounding',
            'THNE clock, native displacement and tree boundaries, repeated proxy slow orders, overlapping Abun disarms',
        ],
    }
