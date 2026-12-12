from copy import copy
import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies
from hero_data import build_hero
from impale_data import stun_rank
from lion_data import error_sound
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect
from weaver_data import bounds


def capture(body, pattern):
    group = re.search(pattern, body)
    if not group:
        raise ValueError('Missing Earth Spirit field ' + pattern)
    return group


def period(body):
    return integer(capture(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)


def constant(combat, key):
    return integer(capture(combat.jass, rf'(?m)^constant real {key}=([\d.]+)$')[1])


def error(combat, body):
    ident = rawcode(capture(body, r'GetObjectName\((\d+)\)')[1])
    return clean(combat.strings[ident]['Name'])


def attachment(combat, body):
    path, node = capture(body, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)').groups()
    return original_effect(combat, path, node)


def effect(combat, body, index=0):
    return original_effect(combat, re.findall(r'AddSpecialEffect\("([^"]+)"', body)[index])


def radius(body, predicate):
    base, extra = capture(body, r'(\d+)\+(\d+),Condition\(function ' + predicate + r'\)').groups()
    return integer(base) + integer(extra)


def stone_data(combat, body, spell):
    register, cast = body['EB6'], body['EG6']
    variants = []
    for index, value in sorted(re.findall(r'set L7I\[(\d+)\]=(\d+)', body['QA1'])):
        key = rawcode(value)
        variant = combat.ability(key)
        variant['description'] = clean(combat.ability_strings[key]['Ubertip'].split('","')[0])
        variants.append(variant)
    charge = capture(register, r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\),\((\d+)\)')
    life = capture(cast, r'UnitApplyTimedLife\(E76,(\d+),(\d+)\)')
    spell.update({
        'variants': variants, 'description': variants[-1]['description'],
        'unit': rawcode(capture(cast, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'maximum': integer(charge[2]), 'chargeKey': integer(charge[1]),
        'countKey': integer(capture(cast, r'local integer EE6=\(LoadInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'pollMs': period(register), 'rechargeMs': constant(combat, 'LOI') * 1000,
        'timedBuff': rawcode(life[1]), 'durationMs': integer(life[2], 1000),
    })


def smash_data(combat, body, spell):
    cast, move, hit = body['EY6'], body['EW6'], body['EV6']
    length = capture(cast, r'local real d=(\d+)\+(\d+)\*SUI')
    stun = capture(hit, r'DD1\(LEI,GetEnumUnit\(\),([\d.]+)\+([\d.]+)\*LGI\)')
    bolt = rawcode(capture(body['DD1'], r'UnitAddAbility\(I01,(\d+)')[1])
    table = combat.tables['AbilityData'][bolt]
    for level in spell['levels']:
        requested = integer(stun[1], 1000) + integer(stun[2], 1000) * level['rank']
        rank, duration = stun_rank(body, table, requested)
        level.update({'distance': integer(length[1]) + level['rank'] * integer(length[2]), 'stunRank': rank, 'stunMs': duration})
    names = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', body['main'])
    rects = {key: [integer(value, 256) for value in coords.split(',')] for key, coords in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', body['main'])}
    spell.update({
        'searchRadius': radius(cast, 'EX6'), 'radius': radius(move, 'CA1'),
        'blockedRects': [rects[key] for key in names], 'mapBounds': bounds(combat, body),
        'excludedMarker': rawcode(capture(body['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'allowedAncients': [rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])],
        'blockedTarget': rawcode(capture(body['EJ6'], r'GetUnitTypeId\(P8I\)==(\d+)')[1]),
        'error': error(combat, body['EJ6']), 'effect': effect(combat, move), 'stunBuff': table['BuffID1'],
        'speed': constant(combat, 'LCI'), 'periodMs': period(cast),
        'stoneDistance': integer(capture(cast, r'set d=(\d+)')[1]),
        'markerKey': integer(capture(cast, r'SaveInteger\(LY,\(GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)')[1]),
        'treeRadius': integer(capture(move, r'UPI\(x,y,(\d+)\)')[1]),
        'damageHundredths': integer(capture(move, r'set LHI=(\d+)')[1], 100),
        'blockBuff': rawcode(capture(move, r'GetUnitAbilityLevel\(P8I,(\d+)\)')[1]),
    })


def roll_data(combat, body, spell):
    cast, move = body['E66'], body['E26']
    morph = rawcode(capture(cast, r'UnitAddAbility\(P7I,(\d+)')[1])
    form = combat.unit(combat.tables['AbilityData'][morph]['DataA1'])
    form['nativeSequences'] = original_effect(combat, form['model'])['nativeSequences']
    slow = capture(body['E06'], r'AX1\(\(GetEnumUnit\(\)\),(\d+),1,(\d+),(\d+)\)')
    base, extended = re.findall(r'E63>(\d+)', move)
    spell.update({
        'formId': form['id'], 'form': form, 'periodMs': period(cast),
        'proxy': rawcode(capture(cast, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'speed': constant(combat, 'L2I'), 'distance': integer(base), 'extendedDistance': integer(extended),
        'waitSteps': integer(capture(move, r'if GetTriggerEvalCount\(t\)>(\d+) then')[1]),
        'lastStep': integer(capture(move, r'GetTriggerEvalCount\(t\)>(\d+) or L8I')[1]),
        'radius': radius(move, 'CA1'), 'stoneRadius': radius(move, 'EO6'),
        'damageHundredths': integer(capture(move, r'set L9I=(\d+)')[1], 100),
        'treeRadius': integer(capture(move, r'UPI\(GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\)')[1]),
        'offset': integer(capture(move, r'GetUnitX\(L4I\)\+(\d+)\*Cos')[1]),
        'slowAbility': rawcode(slow[1]), 'slowMs': integer(slow[2], 1000), 'slowBuff': rawcode(slow[3]),
        'slowBasisPoints': -integer(combat.tables['AbilityData'][rawcode(slow[1])]['DataA1'], 10000),
        'stopBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(\(u\),\((\d+)\)\)', body['BG1'])],
        'stopKeys': [integer(value) for value in re.findall(r'\(\((\d{4})\)\)', body['BG1'])],
    })


def grip_data(combat, body, spell):
    cast, move = body['DT6'], body['DK6']
    ability = rawcode(capture(body['DH6'], r'UnitAddAbility\(I01,(\d+)')[1])
    row = combat.tables['AbilityData'][ability]
    formula = capture(body['DX6'], r'P6I\(KQI,GetEnumUnit\(\),1,(\d+)\*KUI-(\d+)\)')
    for level in spell['levels']:
        level.update({'silenceMs': integer(row['HeroDur' + str(level['rank'])], 1000),
                      'damageHundredths': integer(formula[1], 100) * level['rank'] - integer(formula[2], 100)})
    spell.update({
        'silence': ability, 'buff': buff_data(combat, row['BuffID1']), 'speed': constant(combat, 'KRI'),
        'periodMs': period(cast), 'searchRadius': radius(cast, 'DN6'), 'radius': radius(move, 'CA1'),
        'effect': attachment(combat, cast), 'error': error(combat, body['DR6']),
        'offset': integer(capture(cast, r'set x=x\+(\d+)\*Cos')[1]),
        'markerKey': integer(capture(body['DS6'], r'\(\((\d+)\)\),\(1\)')[1]),
        'treeRadius': integer(capture(body['DY6'], r'UPI\(x,y,(\d+)\)')[1]),
        'proxy': rawcode(capture(body['DH6'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1]),
    })


def magnet_data(combat, body, spell):
    cast, hit, tick = body['F26'], body['F16'], body['FI6']
    formula = capture(tick, r'P6I\(P7I,P8I,1,\((\d+)\+(\d+)\*SUI\)/(\d+)\)')
    for level in spell['levels']:
        level['damageHundredths'] = (integer(formula[1], 100) + level['rank'] * integer(formula[2], 100)) // integer(formula[3])
    bonus = integer(capture(cast, r'V83\+(\d+),Condition')[1])
    life = capture(cast, r'UnitApplyTimedLife\(P8I,(\d+),(\d+)\)')
    spell.update({
        'radius': integer(capture(cast, r'local real V83=(\d+)')[1]) + bonus,
        'stoneRadius': integer(capture(cast, r'set V83=(\d+)')[1]) + bonus,
        'detectRadius': radius(tick, 'F06'), 'periodMs': period(hit),
        'durationMs': integer(capture(hit, r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000),
        'tickEvery': integer(capture(tick, r'ModuloInteger\(NPI,(\d+)\)')[1]),
        'markerKey': integer(capture(hit, r'\(\((\d+)\)\),\(1\)')[1]),
        'stoneKey': integer(capture(cast, r'\(\((\d+)\)\),\(1\)')[1]),
        'timedBuff': rawcode(life[1]), 'stoneMs': integer(life[2], 1000),
        'effect': effect(combat, cast, 1), 'stoneEffect': effect(combat, cast), 'marker': attachment(combat, hit),
    })


def petrify_data(combat, body, spell):
    aliases = set(re.findall(r'E81==(\w+)', body['EH1']))
    native_alias = capture(body['ED1'], r'EE1==1311788373 or EE1==1311788375 then\nreturn (\w+)')[1]
    items, native = set(), []
    for block in body['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if item and names & aliases:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
            if native_alias in names:
                native.append(ident)
    if len(native) != 1 or native[0] not in items or 'FR0[' + native_alias + ']' not in body['X8O']:
        raise ValueError('Unrecognized Earth Spirit Scepter alias')
    stone, vision = [rawcode(value) for value in re.findall(r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+)', body['ES6'])]
    spell.update({
        'stone': stone, 'vision': vision, 'itemIds': sorted(items), 'nativeItem': native[0],
        'description': clean(combat.ability_strings[spell['id']]['Ubertip'].split('","')[0]),
        'disableHelpKey': integer(capture(body['ER6'], r'\((\d+)\)\)\)and GetSpellTargetUnit')[1]),
        'durationMs': integer(capture(body['ES6'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'radius': radius(body['EM6'], 'CA1'), 'damageHundredths': integer(capture(body['EM6'], r'set LYI=(\d+)')[1], 100),
        'error': error(combat, body['ER6']),
    })


def build_earth_spirit(parent):
    combat = copy(parent)
    combat.resources = set()
    names = 'main WF1 Q71 Q81 Q91 QA1 QB1 QC1 QD1 DG6 DH6 DZ6 DV6 DW6 DX6 DY6 DJ6 DK6 DN6 DS6 DT6 DR6 DP6 DQ6 DU6 E06 EI6 E16 EO6 E26 E66 E96 EA6 EB6 EC6 EF6 EG6 EZ6 EV6 EW6 EX6 EY6 EJ6 EK6 EL6 EM6 ES6 ET6 ER6 EP6 XCO EQ6 F06 FI6 F16 FO6 F26 EU6 F36 F46 F56 F66 ED1 EH1 EF1 X8O PTI PUI CA1 CI1 IC1 BG1 NNI DD1 DB1 P6I PJI PZI'.split()
    body = {name: combat.function(name) for name in names}
    registration = re.findall(r'ExecuteFunc\("(Q71|Q81|Q91|QA1|QB1|QC1|QD1)"\)', body['WF1'])
    ident = rawcode(capture(body['E96'], r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')[1])
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    slots = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'A0NR']
    slots.sort(key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    rock = rawcode(capture(body['QA1'], r'set L7I\[6\]=(\d+)')[1])
    petrify = rawcode(capture(body['XCO'], r'IA1\(GK,(\d+)')[1])
    specification = {
        'id': ident, 'key': 'earthSpirit', 'abilities': slots, 'tavern': tavern,
        'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))),
        'auxiliaryAbilities': [{'command': slot, 'abilityId': key, 'rankSlot': 0, 'cooldownSlot': slot - 1, 'fixedRank': 1} for slot, key in [(5, rock), (6, petrify)]],
    }
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in [*slots, rock, petrify]}
    modes = ['unit-or-point', 'point', 'unit-or-point', 'none', 'point', 'unit']
    for definition, target in zip(abilities.values(), modes, strict=True):
        profile = combat.ability_func[definition['id']]
        definition.update({'kind': 'active', 'target': target, 'animation': profile.get('Animnames', 'spell'),
                           'nativeFunctions': profile, 'nativeRuntimeObserved': False})
    smash, roll, grip, magnet, stone, petrify = abilities.values()
    stone_data(combat, body, stone)
    smash_data(combat, body, smash)
    roll_data(combat, body, roll)
    grip_data(combat, body, grip)
    magnet_data(combat, body, magnet)
    petrify_data(combat, body, petrify)
    units = {}
    for key in [stone['unit'], petrify['stone']]:
        unit = combat.unit(key)
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
        units[key] = unit
    for key in [roll['proxy'], petrify['vision']]:
        units[key] = model_free_unit(combat, key)
    sound = combat.tables['UnitUI'][ident]['unitSound']
    banks = {'earthSpirit' + key: label_sound(combat, sound + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    banks['earthSpiritError'] = error_sound(combat, body['PZI'])
    pending = [path for path in combat.resources if path.endswith('.mdx')]
    models = set()
    while pending:
        path = pending.pop()
        if path in models:
            continue
        models.add(path)
        for dependency in model_dependencies(combat.read(path)):
            child = combat.resource(dependency)
            if child and child.endswith('.mdx'):
                pending.append(child)
    sounds = model_audio(combat, models)
    parent.resources.update(combat.resources)
    return {
        'heroSpec': specification, 'abilities': abilities, 'registrationOrder': registration, 'summonedUnits': units,
        'explicitSounds': banks, 'resources': sorted(combat.resources),
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'sourceFunctions': {name: hashlib.sha256(value.encode('latin1')).hexdigest() for name, value in body.items()},
        'modelSoundEvents': sounds, 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'EA6 binary32 charge accumulation, group enumeration and placement of stones on collision boundaries',
            'EY6 facing, native LN clipping, unit and stone displacement when player orders interrupt a cast',
            'N0MW transition, native E26 collision sequence and attack after landing, BG1 interruption',
            'A2TG native debuff admission and cross-hero propagation over consecutive 30ms ticks',
            'F16 refresh at exact expiry and EM6 selection, disable-help, spell shield and restoration order',
        ],
    }
