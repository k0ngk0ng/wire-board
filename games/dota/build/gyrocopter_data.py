from copy import copy
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_effect, original_buff, projectile_data, resource_closure
from queen_of_pain_data import label_sound
from venomancer_data import unit_data


def check(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Aurel Vlaicu 6.83d script mismatch ' + pattern)
    return found


def timer(body, repeating=False):
    pattern = r'TriggerRegisterTimerEvent\(t,([\d.]+),' + ('true' if repeating else 'false') + r'\)'
    return integer(check(body, pattern)[1], 1000000)


def spray_data(combat, bodies, spell):
    marker = rawcode(check(bodies['ML5'], r'IA1\(P7I,(\d+)\)')[1])
    stop = rawcode(check(bodies['MK5'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1])
    row = combat.tables['AbilityData'][marker]
    if marker != stop or row['code'] != 'Apxf' or 'EVENT_UNIT_DEATH' not in bodies['ML5']:
        raise ValueError('Original Rocket Barrage lifetime changed')
    spell.update(marker=marker, sprayFields=row, durationUs=timer(bodies['ML5']), projectile=projectile_data(combat, marker),
                 sprayTargets=row['targs1'].split(','), scriptFunctions=['RK1', 'MM5', 'ML5', 'MK5', 'IA1'])
    for level in spell['levels']:
        n = str(level['rank'])
        level.update(damageHundredths=integer(row['DataA' + n], 100), damageRadius=integer(row['Area' + n]),
                     periodUs=integer(row['Cool' + n], 1000000), targetDurationUs=integer(row['Dur' + n], 1000000))


def ward_block(combat, missile):
    rows = combat.tables['AbilityData']
    result = {}
    for ident in missile['nativeAbilityIds']:
        row = rows[ident]
        if row['code'] != 'Assk':
            continue
        kinds = row['targs1'].split(',')
        key = 'hero' if 'hero' in kinds else 'structure' if 'structure' in kinds and 'ground' not in kinds else 'unit'
        if integer(row['DataA1']) != 100 or row['DataD1'] != '1' or row['DataE1'] != '1' or key in result:
            raise ValueError('Homing Missile damage filter changed')
        result[key] = {'ability': ident, 'targets': kinds, 'minimum': integer(row.get('DataB1', 0), 100),
                       'minimumPresent': 'DataB1' in row, 'reduction': integer(row['DataC1'], 100)}
    if set(result) != {'hero', 'structure', 'unit'}:
        raise ValueError('Incomplete Assk tiers for Homing Missile')
    return result


def homing_data(combat, bodies, spell):
    start, update, stun = bodies['MS5'], bodies['MN5'], bodies['DD1']
    formation = [rawcode(n) for n in re.findall(r'set RII=(\d+)', start)]
    units = {key: unit_data(combat, key) for key in formation}
    filters = [ward_block(combat, unit) for unit in units.values()]
    if any(values != filters[0] for values in filters):
        raise ValueError('Homing Missile Assk rules diverge by level')
    period = timer(start, True)
    motion = check(update, r'set x=II3\+\((\d+)\+(\w+)\*NPI\*([\d.]+)\)\*([\d.]+)\*Cos')
    acceleration = integer(check(combat.jass, r'(?m)^constant real ' + motion[2] + r'=([\d.]+)$')[1])
    move = check(update, r'elseif NPI<(\d+)/([\d.]+) then')
    share = check(update, r'if NPI==(\d+)/([\d.]+) then')
    if any(integer(value, 1000000) != period for value in (motion[3], motion[4], move[2], share[2])):
        raise ValueError('Original Homing Missile clocks do not match')
    damage = check(update, r'set DH1=d/(\d+)\*\((\d+)\*GetUnitAbilityLevel')
    visual = check(start, r'local string s="([^"]+)"')
    attach = check(start, r'AddSpecialEffectTarget\(s,P8I,"([^"]+)"\)')
    duration = check(update, r'DD1\(P7I,P8I,(\d+)\+([\d.]+)\*SUI\)')
    carrier = rawcode(check(stun, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])
    units[carrier] = unit_data(combat, carrier)
    ability = rawcode(check(stun, r'UnitAddAbility\(I01,(\d+)\)')[1])
    native = combat.tables['AbilityData'][ability]
    buff, = {value for key, value in native.items() if key.startswith('BuffID')}
    tiers = [(integer(cutoff, 1000000), integer(level)) for cutoff, level in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    spell.update(offset=integer(check(start, r'PTI\(GetUnitX\(P7I\)\+(\d+)\*Cos')[1]),
                 margin=integer(check(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
                 periodUs=period, moveAt=integer(move[1], 1000000) // period, shareAt=integer(share[1], 1000000) // period,
                 baseSpeed=integer(motion[1]), acceleration=acceleration, distanceCap=integer(damage[1]),
                 hitRadius=integer(check(update, r'QNI\(x,y,GetUnitX\(P8I\),GetUnitY\(P8I\)\)<(\d+)')[1]),
                 minimumHundredths=integer(check(update, r'RMaxBJ\(DH1,(\d+)\)')[1], 100),
                 targetEffect=original_effect(combat, visual[1], attach[1]), damageBlock=filters[0],
                 stun={'proxy': carrier, 'ability': ability, 'order': combat.ability_func[ability]['Order'], 'buff': original_buff(combat, buff)},
                 scriptFunctions='RL1 MT5 MS5 MN5 NNI DD1 DB1 PTI PUI UEI QNI P6I'.split())
    for level, key in zip(spell['levels'], formation, strict=True):
        request = integer(duration[1], 1000000) + level['rank'] * integer(duration[2], 1000000)
        rank = next(value for cutoff, value in tiers if request >= cutoff)
        level.update(unit=key, maximumHundredths=integer(damage[2], 100) * level['rank'], stunRank=rank,
                     stunMs=integer(native['HeroDur' + str(rank)], 1000), unitStunMs=integer(native['Dur' + str(rank)], 1000))
    return units


def flak_data(combat, bodies, spell):
    start, hit, attack = bodies['N55'], bodies['NO5'], bodies['N45']
    rows = combat.tables['AbilityData']
    into = rawcode(check(start, r'UnitAddAbility\(P7I,(\d+)\)')[1])
    back = rawcode(check(bodies['N35'], r'UnitAddAbility\(P7I,(\d+)\)')[1])
    transformed = rows[into]['DataA1']
    form = combat.unit(transformed)
    ability = rawcode(check(attack, r'UnitRemoveAbility\(P7I,(\d+)\)')[1])
    buff = rawcode(check(attack, r'UnitRemoveAbility\(P7I,\d+\)\ncall UnitRemoveAbility\(P7I,(\d+)\)')[1])
    row = rows[ability]
    if rows[into]['code'] != 'Abrf' or rows[back]['DataA1'] != 'E02N' or ability not in form['nativeAbilityIds'] or row['code'] != 'Aroc':
        raise ValueError('Original Flak Cannon form or secondary attack changed')
    initial = integer(check(start, r'SaveInteger\(LY,\(S5I\),\(34\),\((\d+)\)\)')[1])
    limit = integer(check(attack, r'if NPI>(\d+)\+SUI then')[1])
    for level in spell['levels']:
        level['attacks'] = limit + level['rank'] - initial
    spell.update(durationUs=timer(start), watchUs=timer(attack), initialCount=initial,
                 minimumHundredths=integer(check(hit, r'GetEventDamage\(\)>(\d+)')[1], 100), inAbility=into, outAbility=back,
                 form={name: form[name] for name in ['id', 'model', 'nativeAbilityIds', 'attackTargetTypes', 'weaponType', 'attackProjectileSpeed', 'projectile']},
                 barrage=ability, buff=original_buff(combat, buff), radius=integer(row['Area1']), targetLimit=integer(row['DataC1']),
                 sourceTargets=row['targs1'].split(','), barrageFields=row, secondaryProjectile=projectile_data(combat, ability),
                 blockedForms=[rawcode(n) for n in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['P2I'])],
                 restorePeriodUs=timer(bodies['N35'], True), scriptFunctions='RN1 N75 N65 N55 N45 NO5 N35 N25 P2I ES1'.split())


def scepter_data(combat, bodies, normal, upgraded):
    rows = combat.tables['AbilityData']
    unit = r'EE1==1160786510 or EE1==1160786511 then\nreturn '
    alias = check(bodies['ED1'], unit + r'(\w+)')[1]
    book = rawcode(check(bodies['EF1'], unit + r'(\d+)')[1])
    replacement = rows[book]['DataA1']
    pairs = {rows[replacement]['Data' + column + '1'] for column in 'CDEF'}
    if rows[replacement]['code'] != 'ANeg' or pairs != {normal + ',' + upgraded} or 'FR0[' + alias + ']' not in bodies['N55']:
        raise ValueError('Gyrocopter Scepter ability mapping changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {alias}
    items = set()
    main = None
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        labels = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        match = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if match and labels & aliases:
            ident = rawcode(match[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
                if alias in labels:
                    main = ident
    if not main:
        raise ValueError('Gyrocopter Scepter inventory alias missing')
    return {'ability': upgraded, 'book': book, 'replacement': replacement, 'item': main, 'itemIds': sorted(items)}


def call_data(combat, bodies, spell, upgraded):
    prepare, tick = bodies['NI5'], bodies['N05']
    rows = combat.tables['AbilityData']
    slows = []
    for apply, remove in [('MQ5', 'MR5'), ('MU5', 'MP5')]:
        book = rawcode(check(bodies[apply], r'IA1\(GetEnumUnit\(\),(\d+)\)')[1])
        ability = rows[book]['DataA1']
        row = rows[ability]
        removed = [rawcode(v) for v in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies[remove])]
        if removed != [book, row['BuffID1']] or row['code'] != 'Aasl' or row['targs1'] != 'self':
            raise ValueError('Original Call Down slow changed')
        slows.append({'book': book, 'ability': ability, 'buff': original_buff(combat, row['BuffID1']),
                      'durationMs': timer(bodies[apply]) // 1000, 'moveBasisPoints': -integer(row['DataA1'], 10000)})
    first = check(bodies['MQ5'], r'P6I\(XGI,GetEnumUnit\(\),1,SUI\*(\d+)\+(\d+)\)')
    second = check(bodies['MU5'], r'P6I\(XGI,GetEnumUnit\(\),1,SUI\*(\d+)\+(\d+)\+(\d+)\)')
    for definition in [spell, upgraded]:
        for level in definition['levels']:
            level['firstHundredths'] = level['rank'] * integer(first[1], 100) + integer(first[2], 100)
            level['secondHundredths'] = level['rank'] * integer(second[1], 100) + integer(second[2], 100) + (integer(second[3], 100) if definition is upgraded else 0)
    warnings = check(prepare, r'set s="([^"]+)"')
    launch = check(tick, r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)')
    fall, impact, again, end = re.findall(r'AddSpecialEffect\("([^"]+)",x,y\)', tick)
    if (fall, impact) != (again, end):
        raise ValueError('Call Down original cascade changed')
    spell.update(timesUs=[integer(t, 1000000) for t in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', prepare)],
                 radius=sum(map(integer, check(tick, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),').groups())),
                 visionRadius=integer(check(prepare, r'FOG_OF_WAR_VISIBLE,x,y,(\d+),true,true')[1]),
                 excludedMarker=rawcode(check(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
                 allowedAncientTypes=[rawcode(v) for v in re.findall(r'C11==(\d+)', bodies['CI1'])],
                 noSlowTypes=[rawcode(v) for v in re.findall(r'id==(\d+)', bodies['BJ1'])],
                 warning=original_effect(combat, warnings[1]), launch=original_effect(combat, launch[1], launch[2]),
                 fall=original_effect(combat, fall), impact=original_effect(combat, impact), slows=slows,
                 scepter=scepter_data(combat, bodies, spell['id'], upgraded['id']),
                 scriptFunctions='RM1 N15 NI5 N05 MQ5 MU5 MR5 MP5 CA1 CI1 BJ1 P6I EF1 ED1 EH1'.split())


def build_gyrocopter(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'E02N'
    names = 'WF1 RK1 RL1 RM1 RN1 MM5 ML5 MK5 MT5 MS5 MN5 N15 NI5 N05 MQ5 MU5 MR5 MP5 N75 N65 N55 N45 NO5 N35 N25 P2I NNI DD1 DB1 ES1 PTI PUI P0I CA1 CI1 BJ1 QNI UEI P6I IC1 IA1 EF1 ED1 EH1 main'
    bodies = {name: combat.function(name) for name in names.split()}
    point = combat.tables['UnitData'][ident]['points']
    registration = check(bodies['WF1'], r'elseif WG1==' + point + r' then\n([\s\S]+?)elseif')[1]
    tavern, = [k for k, v in combat.func.items() if ident in v.get('Sellunits', '').split(',')]
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    spec = {'id': ident, 'key': 'gyrocopter', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident]['Buttonpos'].split(',')], 'abilities': keys}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    special = rawcode(check(bodies['N15'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities = {key: combat.ability(key) for key in [*keys, special]}
    for spell, mode in zip(abilities.values(), ['none', 'unit', 'none', 'point', 'point'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update(target=mode, targetTypes=[t for t in targets if t and t != '_'], nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell'), nativeRuntimeObserved=False,
                     researchHotkey=clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey'])))
    spray, missile, flak, down, upgraded = abilities.values()
    spray_data(combat, bodies, spray)
    units = homing_data(combat, bodies, missile)
    flak_data(combat, bodies, flak)
    call_data(combat, bodies, down, upgraded)
    packet = check(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    for spell in [missile, down]:
        spell['damageProfile'] = {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1}
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'gyrocopter' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    metadata, model_sounds = resource_closure(combat, [path for path in combat.resources if path.endswith('.mdx')])
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registration), 'summonedUnits': units,
            'explicitSounds': sounds, 'modelSoundDependencies': model_sounds, 'modelDependencies': metadata,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Apxf first shot, random target selection, target refresh and flight immunity in Warcraft III.',
                                    'Assk multi-layer priority, attack matrix, damage-trigger evaluation order and non-weapon damage.',
                                    'SetUnitPosition bounds, native movement angle, projectile vision, hit distance and float32 rounding.',
                                    'Aroc primary damage inheritance, attack modifiers, disjoint, accuracy and overlapping watchers.',
                                    'Call Down Aasl immunity, dispel and animation timing relative to its two damage events.']}
