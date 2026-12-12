from copy import copy
import re
import struct

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from hero_data import build_hero
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def source_match(text, pattern):
    match = re.search(pattern, text)
    if not match:
        raise ValueError('Huskar 6.83d source mismatch ' + pattern)
    return match


def sequence_names(data):
    offset = 4
    while offset + 8 <= len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS' and size % 132 == 0 and offset + 8 + size <= len(data):
            return [data[i:i + 80].partition(b'\0')[0].decode('ascii').strip() for i in range(offset + 8, offset + 8 + size, 132)]
        offset += size + 8
    raise ValueError('Missing original HeadHunter sequences')


def spell_effects(combat, body):
    return [original_effect(combat, name, attachment) for name, attachment in re.findall(r'AddSpecialEffectTarget\("([^"]+)",\w+,"([^"]+)"\)', body)]


def period(body):
    return integer(source_match(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)


def build_vitality(combat, bodies, heal):
    marker = rawcode(source_match(bodies['HK3'], r'IA1\(P8I,(\d+)\)')[1])
    ticks = integer(source_match(bodies['HK3'], r'TriggerRegisterTimerEvent\(t,1/([\d.]+),true\)')[1])
    formula = source_match(bodies['HX3'], r'if QZI/R2O>([\d.]+) then\nset HJ3=I2R\(SUI\)/(\d+)\*([\d.]+)\*HY3\+(\d+)\nelse\nset HJ3=([\d.]+)\*SUI\*HY3\+(\d+)')
    duration = source_match(bodies['HX3'], r'GetTriggerEvalCount\(t\)>(\d+)\*([\d.]+)')
    if formula[4] != formula[6] or ticks != integer(duration[2]) or 1000000 % ticks:
        raise ValueError('Unsupported Inner Vitality healing timer')
    heal.update({
        'marker': marker, 'buff': buff_data(combat, combat.tables['AbilityData'][marker]['BuffID1']),
        'effect': spell_effects(combat, bodies['HK3'])[0], 'periodUs': 1000000 // ticks, 'ticksPerSecond': ticks,
        'evaluations': integer(duration[1]) * ticks, 'thresholdBasisPoints': integer(formula[1], 10000),
        'baseHundredths': integer(formula[4], 100), 'scriptFunctions': ['S01', 'HL3', 'HK3', 'HX3', 'SHI', 'SEI'],
    })
    for level in heal['levels']:
        level['highBasisPoints'] = level['rank'] * integer(formula[3], 10000) // integer(formula[2])
        level['lowBasisPoints'] = level['rank'] * integer(formula[5], 10000)


def build_spear(combat, bodies, spear):
    row = spear['nativeFunctions']
    cost = source_match(bodies['HP3'], r'UNIT_STATE_LIFE\)-(\d+),(\d+)\)')
    marker = rawcode(source_match(bodies['HP3'], r'UnitRemoveAbility\(GetTriggerUnit\(\),(\d+)\)')[1])
    if set(spear['nativeFields']['BuffID1'].split(',')) != {marker}:
        raise ValueError('Burning Spear impact marker changed')
    orders = re.findall(r'OrderId\("([^"]+)"\)', bodies['HU3'])
    if orders != [row['Orderon'], row['Orderoff']]:
        raise ValueError('Burning Spear autocast order mismatch')
    spear.update({
        'attackModifier': True, 'marker': marker, 'buff': buff_data(combat, marker),
        'costHundredths': integer(cost[1], 100), 'minimumHundredths': integer(cost[2], 100),
        'periodUs': period(bodies['HT3']), 'evaluations': integer(source_match(bodies['HM3'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'effect': spell_effects(combat, bodies['HT3'])[0],
        'projectile': {'model': combat.resource(row['Missileart']), 'speed': integer(row['Missilespeed']), 'homing': row['MissileHoming'] == '1'},
        'autocast': {'onOrder': orders[0], 'offOrder': orders[1], 'activateIcon': combat.resource(row['Art']),
                     'deactivateIcon': combat.resource(row['Unart']), 'defaultEnabled': spear['id'] in combat.tables['UnitAbilities']['H00Q']['auto'].split(',')},
        'scriptFunctions': ['SI1', 'ZI3', 'Z03', 'HU3', 'HQ3', 'HP3', 'HT3', 'HM3', 'NKI', 'NYI', 'NXI', 'QDI', 'P6I'],
    })
    per_rank = integer(source_match(bodies['HM3'], r'P6I\(P7I,P8I,1,(\d+)\*GetUnitAbilityLevel')[1], 100)
    for level in spear['levels']:
        level['tickHundredths'] = per_rank * level['rank']


def build_blood(combat, bodies, blood):
    rows = combat.tables['AbilityData']
    calc = bodies['Z23']
    stacks = source_match(calc, r'QAI\(Q9I\(R2I\(100-Z43\)/(\d+),(\d+)\),(\d+)\)')
    speed = source_match(calc, r'G81\(SFI,\((\d+)\+SUI\*(\d+)\)\*Z53\)')
    resist = integer(source_match(calc, r'Z13\(SFI,\((\d+)\+SUI\)\*Z53\)')[1])
    bits = []
    for index in range(integer(source_match(bodies['G81'], r'set EU1=(\d+)')[1]) + 1):
        raw = rawcode(source_match(bodies['main'], r'set ES\[' + str(index) + r'\]=(\d+)')[1])
        value = integer(rows[raw]['DataA1'], 100)
        if rows[raw]['code'] != 'AIas' or value != 1 << index:
            raise ValueError('G81 attack-speed bit mismatch')
        bits.append({'id': raw, 'value': value})
    books = []
    for index, code in re.findall(r'set C9I\[(\d+)\]=(\d+)', bodies['S11']):
        book = rawcode(code)
        child = rows[book]['DataA1']
        if rows[book]['code'] != 'Aspb' or rows[child]['code'] != 'AIdd' or integer(index) != len(books) + 1:
            raise ValueError('Z13 original resistance book mismatch')
        books.append({'id': book, 'child': child, 'takenBasisPoints': integer(rows[child]['DataE1'], 10000)})
    if len(books) != integer(source_match(bodies['Z13'], r'exitwhen i>(\d+)')[1]):
        raise ValueError('S11 resistance book count mismatch')
    blood.update({
        'kind': 'passive', 'periodUs': period(bodies['Z73']), 'stepPercent': integer(stacks[1]),
        'maximum': integer(stacks[2]), 'minimum': integer(stacks[3]),
        'lowLifePercent': integer(source_match(calc, r'if Z43<(\d+) then')[1]),
        'disabledBuff': rawcode(source_match(calc, r'GetUnitAbilityLevel\(SFI,(\d+)\)>0')[1]),
        'speedBits': bits, 'books': books, 'bookDivisor': integer(source_match(bodies['Z13'], r'ZO3/(\d+)')[1]),
        'effects': spell_effects(combat, calc), 'scriptFunctions': ['S11', 'Z83', 'Z73', 'Z23', 'Z13', 'G81', 'Q9I', 'QAI'],
    })
    for level in blood['levels']:
        level['speedPerStack'] = integer(speed[1]) + level['rank'] * integer(speed[2])
        level['resistancePerStack'] = resist + level['rank']


def scepter_items(combat, bodies):
    alias = source_match(bodies['ED1'], r'EE1==1211117649 then\nreturn (\w+)')[1]
    accepted = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        labels = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if labels & (accepted | {alias}) and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
    return sorted(items)


def build_leap(combat, bodies, leap, upgraded, sequence):
    start, tick, hit = bodies['HV3'], bodies['HZ3'], bodies['HG3']
    rows = combat.tables['AbilityData']
    book = rawcode(source_match(bodies['EF1'], r'EE1==1211117649 then\nreturn (\d+)')[1])
    replacement = rows[book]['DataA1']
    if set(rows[replacement]['Data' + field + '1'] for field in 'CDEF') != {leap['id'] + ',' + upgraded['id']}:
        raise ValueError('Huskar Scepter replacement mismatch')
    slow = rawcode(source_match(hit, r'IA1\(I01,(\d+)\)')[1])
    row = rows[slow]
    shield = rawcode(source_match(start, r'IA1\(P7I,(\d+)\)')[1])
    proxy = unit_data(combat, rawcode(source_match(hit, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))
    self_rates = set(re.findall(r'set AB3=([\d.]+)', hit))
    if len(self_rates) != 1 or rows[rows[shield]['DataA1']]['code'] != 'Amim':
        raise ValueError('Unexpected charge immunity or self damage')
    caster_effect, target_effect = spell_effects(combat, hit)
    leap.update({
        'periodUs': period(start), 'stepDistance': integer(source_match(tick, r'set x=QXI\+(\d+)\*Cos')[1]),
        'impactDistance': integer(source_match(tick, r'QNI\(QXI,QYI,QJI,QKI\)<(\d+)')[1]),
        'displacementLimit': integer(source_match(tick, r'QNI\(II3,I13,QJI,QKI\)>(\d+)')[1]),
        'timeScaleMilli': integer(source_match(start, r'SetUnitTimeScale\(P7I,([\d.]+)\)')[1], 1000),
        'animationIndex': integer(source_match(start, r'SetUnitAnimationByIndex\(P7I,(\d+)\)')[1]),
        'chargeEffects': spell_effects(combat, start), 'casterEffect': caster_effect, 'targetEffect': target_effect,
        'immunity': [shield, rows[shield]['DataA1']], 'proxy': proxy,
        'slow': {'ability': slow, 'buff': buff_data(combat, row['BuffID1']), 'order': combat.ability_func[slow]['Order']},
        'interruptBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(\(u\),\((\d+)\)\)', bodies['BG1'])],
        'interruptIntegers': [integer(value) for value in re.findall(r'GetHandleId\(\(u\)\)\),\(\((\d+)\)\)', bodies['BG1'])],
        'selfBasisPoints': integer(next(iter(self_rates)), 10000),
        'targetBasisPoints': integer(source_match(hit, r'local real HH3=([\d.]+)')[1], 10000),
        'scepter': {'ability': upgraded['id'], 'book': book, 'replacement': replacement, 'itemIds': scepter_items(combat, bodies),
                    'targetBasisPoints': integer(source_match(hit, r'set HH3=([\d.]+)')[1], 10000)},
        'scriptFunctions': ['SO1', 'HW3', 'HV3', 'HZ3', 'HG3', 'BG1', 'NNI', 'IC1', 'IA1', 'P6I', 'QNI', 'ED1', 'EF1', 'EH1'],
    })
    leap['chargeAnimation'] = sequence[leap['animationIndex']].lower()
    for level in leap['levels']:
        rank = str(level['rank'])
        level['slowBasisPoints'] = integer(row['DataA' + rank], 10000)
        level['slowMs'] = integer(row['HeroDur' + rank], 1000)
    return proxy


def build_huskar(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'H00Q'
    graphics = combat.tables['UnitUI'][ident]
    model = graphics['file'] + '_V1'
    if integer(graphics['fileVerFlags']) != 2 or 'alternate' not in combat.func[ident]['animProps'].lower():
        raise ValueError('Huskar TFT model registration changed')
    combat.tables = {**combat.tables, 'UnitUI': {**combat.tables['UnitUI'], ident: {**graphics, 'file': model}}}
    keys = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'Aamk']
    keys.sort(key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    tavern, = [row for row, value in combat.func.items() if ident in value.get('Sellunits', '').split(',')]
    spec = {'id': ident, 'key': 'huskar', 'tavern': tavern, 'button': [integer(x) for x in combat.func[ident]['Buttonpos'].split(',')], 'abilities': keys}
    hero = build_hero(combat, spec)
    hero['attachmentProperties'] = combat.func[ident]['Attachmentlinkprops'].lower().split(',')
    sequence = sequence_names(combat.read(hero['model']))
    if sequence[17] != 'Walk Alternate - 1':
        raise ValueError('Huskar charge sequence not found')
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'sequenceNames': sequence,
                  'portraitSequences': sequence_names(combat.read(hero['portrait'])), 'fileVerFlags': graphics['fileVerFlags']}
    names = 'WF1 ZE1 S01 SI1 S11 SO1 HL3 HK3 HX3 SHI SEI ZI3 Z03 HU3 HQ3 HP3 HT3 HM3 QDI NKI NXI NYI Z83 Z73 Z23 Z13 G81 QAI Q9I HW3 HV3 HZ3 HG3 QNI NNI BG1 RKI P6I IC1 IA1 EF1 ED1 EH1 F9O main'
    bodies = {name: combat.function(name) for name in names.split()}
    point = combat.tables['UnitData'][ident]['points']
    registrations = source_match(bodies['WF1'], r'elseif WG1==' + point + r' then\n([\s\S]+?)elseif')[1]
    special = rawcode(source_match(bodies['HG3'], r'if SUI==0 then\nset SUI=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    spells = {key: combat.ability(key) for key in [*keys, special]}
    for spell, target in zip(spells.values(), ['unit', 'unit', 'passive', 'unit', 'unit'], strict=True):
        fields = combat.ability_func[spell['id']]
        strings = combat.ability_strings[spell['id']]
        spell['researchHotkey'] = clean(strings.get('Researchhotkey', spell['hotkey']))
        spell.update({'target': target, 'targetTypes': spell['nativeFields']['targs1'].split(','), 'nativeFunctions': fields,
                      'animation': fields.get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    heal, spear, blood, leap, upgraded = spells.values()
    build_vitality(combat, bodies, heal)
    build_spear(combat, bodies, spear)
    build_blood(combat, bodies, blood)
    proxy = build_leap(combat, bodies, leap, upgraded, sequence)
    packet = source_match(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    for spell in [spear, leap]:
        spell['damageProfile'] = {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1}
    voice = graphics['unitSound']
    sounds = {'huskar' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    pending = [name for name in combat.resources if name.endswith('.mdx')]
    models = set()
    while pending:
        name = pending.pop()
        if name in models:
            continue
        models.add(name)
        for dependency in model_dependencies(combat.read(name)):
            child = combat.resource(dependency)
            if child and child.endswith('.mdx') and child not in models:
                pending.append(child)
    dependencies = model_audio(combat, models)
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': spells, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registrations),
            'summonedUnits': {proxy['id']: proxy}, 'explicitSounds': sounds, 'modelSoundDependencies': dependencies,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Original AEpa B081 application and callback ordering relative to damage and disjoint.',
                                    'Native SetUnitState LIFE rounding, overlapping marker removal and dead-target clamp.',
                                    'Native AIdd damage filtering and stacking with separate spell resistance sources.',
                                    'Original 15ms charge and pathing interpolation, target immunity and slow-order timing.']}
