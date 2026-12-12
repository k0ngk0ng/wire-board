from copy import copy
import hashlib
import re

from economy_data import integer, rawcode
from extract import model_dependencies
from hero_data import build_hero
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def capture(body, pattern):
    group = re.search(pattern, body)
    if not group:
        raise ValueError('Missing Ember Spirit field ' + pattern)
    return group


def period(body):
    return integer(capture(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)


def art(combat, body):
    path, point = capture(body, r'AddSpecialEffectTarget\("([^"]+)",[^"]+,"([^"]+)"\)').groups()
    return original_effect(combat, path, point)


def created(body):
    return rawcode(capture(body, r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+)')[1])


def chains_data(combat, body, spell):
    root_id = rawcode(capture(body['PU5'], r'UnitAddAbility\(I01,(\d+)')[1])
    root = combat.tables['AbilityData'][root_id]
    values = re.findall(r'set MKO=(\d+)\nset PAI=(\d+)', body['PQ5'])
    for level, (count, damage) in zip(spell['levels'], values, strict=True):
        duration = integer(root['HeroDur' + str(level['rank'])], 1000)
        level.update({'durationMs': duration, 'pulses': integer(count), 'damageHundredths': integer(damage, 100)})
    shot = capture(body['Q05'], r'IJ1\(P7I,u1,(\d+),"PU5",(\d+),false\)')
    spell.update({
        'radius': integer(capture(body['Q05'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'maximum': integer(capture(body['Q05'], r'or VB2==(\d+)')[1]), 'proxy': rawcode(shot[1]), 'speed': integer(shot[2]),
        'flightMs': period(body['IJ1']), 'caster': created(body['PU5']), 'ensnare': root_id,
        'damageMs': period(body['PU5']), 'buff': buff_data(combat, root['BuffID1'].split(',')[0]),
        'excludeId': rawcode(capture(body['CF1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'allowedAncients': [rawcode(v) for v in re.findall(r'C11==(\d+)', body['CI1'])],
    })


def fist_data(combat, body, spell):
    cast, cycle, strike = [body[key] for key in ['PT5', 'PS5', 'PN5']]
    radius = capture(cast, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)\*SUI\+(\d+)')
    variants = re.findall(r'IA1\(P7I,(\d+)\)', body['PM5'])
    for level, value in zip(spell['levels'], variants, strict=True):
        bonus_id = rawcode(value)
        level.update({'radius': integer(radius[1]) + level['rank'] * integer(radius[2]) + integer(radius[3]),
                      'bonus': integer(combat.tables['AbilityData'][bonus_id]['DataA1']), 'bonusAbility': bonus_id})
    reduce = rawcode(capture(strike, r'IA1\(P7I,(\d+)\)')[1])
    form_id = rawcode(capture(body['PP5'], r'GetUnitTypeId\(IYO\)==(\d+)')[1])
    spell.update({
        'periodMs': period(cast), 'origin': created(cast), 'form': combat.unit(form_id), 'effect': art(combat, strike),
        'offset': integer(capture(strike, r'GetUnitX\(P8I\)\+(\d+)\*Cos')[1]),
        'vision': integer(capture(cast, r'FOG_OF_WAR_VISIBLE,x,y,(\d+)')[1]),
        'activeKey': integer(capture(cast, r'\(\((\d+)\)\),\(1\)')[1]), 'dashKey': integer(capture(cycle, r'\(\((\d+)\)\)\)\)==1')[1]),
        'originOpacity': integer(capture(cast, r'SetUnitVertexColor\(I01,255,255,255,(\d+)')[1]),
        'opacityByte': integer(capture(cast, r'SetUnitVertexColor\(P7I,255,255,255,(\d+)')[1]),
        'timeScaleMilli': integer(capture(cast, r'SetUnitTimeScale\(P7I,([\d.]+)')[1], 1000),
        'nonheroFactor': integer(combat.tables['AbilityData'][reduce]['DataB1'], 10000), 'penalty': reduce,
        'cleanse': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(\w+,(\d+)\)', body['BF1'] + body['PY5'])],
        'speedBook': rawcode(capture(body['PL5'], r'IA1\(P7I,(\d+)')[1]),
    })


def guard_data(combat, body, spell):
    cast, tick, damage = [body[name] for name in ['PW5', 'PV5', 'PZ5']]
    shell = rawcode(capture(cast, r'UnitAddAbility\(I01,(\d+)')[1])
    fields = combat.tables['AbilityData'][shell]
    formula = capture(damage, r'P6I\(YUI,GetEnumUnit\(\),1,\((\d+)\+(\d+)\*J0I\)/(\d+)\)')
    for level in spell['levels']:
        suffix = str(level['rank'])
        level.update({'capacity': integer(fields['DataC' + suffix], 100), 'durationMs': integer(fields['HeroDur' + suffix], 1000),
                      'damageHundredths': (integer(formula[1], 100) + level['rank'] * integer(formula[2], 100)) // integer(formula[3])})
    radius = capture(tick, r'GetUnitY\(P7I\),(\d+)\+(\d+),Condition')
    spell.update({
        'radius': integer(radius[1]) + integer(radius[2]), 'periodMs': period(cast), 'shell': shell, 'caster': created(cast),
        'effect': art(combat, cast), 'burn': art(combat, damage), 'markers': fields['BuffID1'].split(','),
        'buff': buff_data(combat, fields['BuffID1'].split(',')[0]),
        'remove': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P7I,(\d+)\)', tick)],
    })


def remnant_data(combat, body, spell, dash):
    learn, restore, cast, move = [body[name] for name in ['QN5', 'QM5', 'QF5', 'QE5']]
    variants = re.findall(r'set J5I\[(\d+)\]=(\d+)', body['PE1'])
    speed = capture(move, r'GetUnitMoveSpeed\(P7I\)\*([\d.]+)\*([\d.]+)')
    life = capture(cast, r'UnitApplyTimedLife\(QG5,(\d+),(\d+)\)')
    mounts = re.findall(r'AddSpecialEffectTarget\("([^"]+)",QG5,"([^"]+)"\)', cast)
    spell.update({
        'variants': [combat.ability(rawcode(value)) for index, value in sorted(variants)],
        'proxy': created(cast), 'periodMs': period(cast), 'moveBasisPoints': integer(speed[1], 10000),
        'initial': integer(capture(restore, r'if JGO<(\d+)')[1]), 'pollMs': period(learn),
        'firstTicks': integer(capture(learn, r'\(34\),\((\d+)\)')[1]), 'refillTicks': integer(capture(restore, r'set NPI=(\d+)')[1]),
        'chargeKey': integer(capture(learn, r'GetHandleId\(P7I\)\),\((\d+)\)')[1]),
        'countKey': integer(capture(cast, r'local integer QC5=\(LoadInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'timedBuff': rawcode(life[1]), 'durationMs': integer(life[2], 1000),
        'effects': [original_effect(combat, path, attachment) for path, attachment in mounts],
        'opacityByte': integer(capture(cast, r'SetUnitVertexColor\(QG5,255,255,255,(\d+)')[1]),
        'timeScaleMilli': integer(capture(cast, r'SetUnitTimeScale\(QG5,(\d+)')[1], 1000),
    })
    launch, pulse = body['QK5'], body['Q95']
    radius = capture(pulse, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),')
    explosion = capture(pulse, r'U7I\("([^"]+)",x,y,([\d.]+)\)')
    offset = capture(body['Q85'], r'P6I\(J1I,GetEnumUnit\(\),1,(\d+)\+JII\*(\d+)\)')
    for level in dash['levels']:
        level['damageHundredths'] = integer(offset[1], 100) + integer(offset[2], 100) * level['rank']
    dash.update({
        'marker': rawcode(capture(launch, r'IA1\(P7I,(\d+)')[1]), 'periodMs': period(launch),
        'explosion': original_effect(combat, explosion[1]), 'explosionMs': integer(explosion[2], 1000),
        'burn': art(combat, body['Q85']), 'radius': integer(radius[1]) + integer(radius[2]),
        'treeRadius': integer(capture(body['QY5'], r'UPI\(IV1,IW1,(\d+)\)')[1]),
        'speed': integer(capture(body['QX5'], r'IT3/([\d.]+)')[1]),
        'maxMs': integer(capture(body['QX5'], r'if Q4I>([\d.]+)')[1], 1000),
        'refund': integer(capture(body['QJ5'], r'UNIT_STATE_MANA\)\+(\d+)')[1]),
    })


def build_ember_spirit(parent):
    combat = copy(parent)
    combat.resources = set()
    names = 'WF1 PB1 PC1 PD1 PE1 PZ5 PV5 PW5 PX5 PY5 PJ5 PK5 PL5 PM5 PN5 PS5 PT5 PR5 PP5 PQ5 PU5 Q05 QI5 Q15 Q25 Q35 Q45 Q75 Q85 Q95 QA5 QE5 QF5 QH5 QZ5 QV5 QW5 QX5 QY5 QJ5 QK5 QL5 QM5 QN5 QS5 BF1 CG1 CF1 CA1 CI1 IJ1 ID1 P6I IC1 RKI'.split()
    body = {key: combat.function(key) for key in names}
    registration = re.findall(r'ExecuteFunc\("(PB1|PC1|PD1|PE1)"\)', body['WF1'])
    slots = [rawcode(capture(body[name], r'(?:GetSpellAbilityId|GetLearnedSkill)\(\)==(\d+)')[1]) for name in ['QI5', 'PR5', 'PX5', 'QS5']]
    ident = combat.tables['AbilityData'][rawcode(capture(body['PT5'], r'UnitAddAbility\(P7I,(\d+)')[1])]['UnitID1']
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    extra = rawcode(capture(body['QL5'], r'elseif GetSpellAbilityId\(\)==(\d+)')[1])
    specification = {
        'id': ident, 'key': 'emberSpirit', 'abilities': slots, 'tavern': tavern,
        'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))),
        'auxiliaryAbilities': [{'command': 5, 'abilityId': extra, 'rankSlot': 3, 'cooldownSlot': 4}],
    }
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in [*slots, extra]}
    for definition, target in zip(abilities.values(), ['none', 'point', 'none', 'point', 'point'], strict=True):
        profile = combat.ability_func[definition['id']]
        definition.update({'kind': 'active', 'target': target, 'animation': profile.get('Animnames', 'spell'),
                           'nativeFunctions': profile, 'nativeRuntimeObserved': False})
    chains, fist, guard, remnant, dash = abilities.values()
    chains_data(combat, body, chains)
    fist_data(combat, body, fist)
    guard_data(combat, body, guard)
    remnant_data(combat, body, remnant, dash)
    units = {}
    for unit_id in [chains['proxy'], fist['origin'], remnant['proxy']]:
        unit = combat.unit(unit_id)
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
        units[unit_id] = unit
    sound = combat.tables['UnitUI'][ident]['unitSound']
    banks = {'emberSpirit' + key: label_sound(combat, sound + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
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
            'GroupPickRandomUnit native enumeration, IJ1 overshoot, Aens interruption and zero-second first tick phase',
            'N0MH form transition, native attack bonus stacking and PN5 timing at extreme attack speeds',
            'Aams priority relative to spell resistance and the PV5 expiration frame',
            'Remnant ownership and firing during Sleight, f32 homing and Q95 damage relative to QY5 timer',
        ],
    }
