from copy import copy
import hashlib
import re

from economy_data import integer, rawcode
from extract import model_dependencies
from hero_data import build_hero
from lion_data import label_sound as ability_sound
from queen_of_pain_data import label_sound
from shadow_shaman_data import lightning_data
from venomancer_data import buff_data, model_audio, original_effect
from weaver_data import bounds


def capture(body, pattern):
    group = re.search(pattern, body)
    if not group:
        raise ValueError('Missing Batrider source field ' + pattern)
    return group


def period(body):
    return integer(capture(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)


def target_art(combat, body):
    art = capture(body, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    return original_effect(combat, art[1], art[2])


def add_proxy(combat, units, body):
    ident = rawcode(capture(body, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    if ident not in units:
        unit = combat.unit(ident)
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
        units[ident] = unit
    return ident


def napalm_data(combat, bodies, ability):
    start, apply, burn = (bodies[name] for name in ['EY4', 'EX4', 'EZ4'])
    stack = capture(apply, r'GetHandleId\(P8I\)\),\((\d+)\)\)\)\+1,(\d+)\)')
    limit = integer(stack[2])
    formula = capture(burn, r'set DH1=([\d.]+)\*\((\d+)\+(\d+)\*GetUnitAbilityLevel')
    stack_names = re.findall(r'UnitAddAbility\(P7I,(\w+)\[E01\]\)', bodies['DU1'])
    buff = rawcode(capture(bodies['DU1'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1])
    for rank, name in zip(ability['levels'], stack_names, strict=True):
        ids = re.findall(r'set ' + name + r'\[(\d+)\]=(\d+)', bodies['TM1'])
        if [integer(index) for index, ident in ids] != list(range(1, limit + 1)):
            raise ValueError('Unexpected TM1 stack order')
        rank['damageHundredths'] = integer(formula[2], 100) + integer(formula[3], 100) * rank['rank']
        rank['stacks'] = []
        for index, value in ids:
            ident = rawcode(value)
            fields = combat.tables['AbilityData'][ident]
            if fields['code'] != 'Aasl' or fields['BuffID1'] != buff:
                raise ValueError('Unexpected Sticky Napalm ability')
            rank['stacks'].append({'id': ident, 'slowBasisPoints': -integer(fields['DataA1'], 10000)})
    vision = capture(start, r'I41\(GetOwningPlayer\(P7I\),(\d+),x,y,(\d+)\)')
    drops = re.findall(r'AddSpecialEffect\("([^"]+)",x([+-]\d+|),y([+-]\d+|)\)', start)
    tag = capture(apply, r'UKI\(GetOwningPlayer\(P7I\),I2S\(NPI\)\+"!",(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    ability.update({
        'radius': integer(capture(start, r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function C51')[1]),
        'visionMs': integer(vision[1], 1000), 'visionRadius': integer(vision[2]),
        'effect': original_effect(combat, drops[0][0]), 'offsets': [[integer(x or 0), integer(y or 0)] for path, x, y in drops],
        'burn': target_art(combat, burn), 'buff': buff_data(combat, buff),
        'excludeId': rawcode(capture(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'allowedAncients': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'stackLimit': limit, 'stackKey': integer(stack[1]),
        'durationMs': integer(capture(apply, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'turnRateBasisPoints': integer(capture(apply, r'GetUnitDefaultTurnSpeed\(P8I\)\*([\d.]+)')[1], 10000),
        'turnPollMs': period(apply), 'fireflyFactor': integer(formula[1], 10000),
        'minimumExclusive': integer(capture(burn, r'MZ0==false and GetEventDamage\(\)>(\d+)')[1], 100),
        'nonHeroFactor': integer(capture(burn, r'set DH1=DH1\*([\d.]+)')[1], 10000),
        'floatingText': {
            'lifetimeMs': integer(tag[1], 1000), 'fontSizeMillionths': integer(tag[2], 1000000),
            'colorRgba': [integer(tag[i]) for i in range(3, 7)],
            'height': integer(capture(bodies['UKI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'velocityMillionths': [0, integer(capture(bodies['UKI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)],
            'fadeMs': integer(capture(bodies['UKI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
        },
    })


def flamebreak_data(combat, bodies, ability, units):
    move, hit, knock = (bodies[name] for name in ['EM4', 'EL4', 'EK4'])
    regions = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', bodies['main'])
    rectangles = {key: [integer(value, 256) for value in coords.split(',')] for key, coords in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', bodies['main'])}
    finish = capture(move, r'QNI\(x,y,EN4,ES4\)<(\d+) or GetTriggerEvalCount\(t\)>(\d+) then\nset P8I=null')
    distance = capture(hit, r'QDI\(\((\d+)-QNI\(G4I,G5I,GetUnitX\(P8I\),GetUnitY\(P8I\)\)\),(\d+)\)/(\d+)')
    damage = integer(capture(hit, r'P6I\(GOI,GetEnumUnit\(\),1,G3I\*(\d+)\)')[1], 100)
    for rank in ability['levels']:
        rank['damageHundredths'] = rank['rank'] * damage
    ability.update({
        'missile': add_proxy(combat, units, bodies['ET4']), 'periodMs': period(bodies['ET4']),
        'step': integer(capture(move, r'PTI\(x\+(\d+)\*Cos\(a\)')[1]),
        'finishBelow': integer(finish[1]), 'lastStep': integer(finish[2]),
        'radius': integer(re.findall(r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function CE1', move)[-1]),
        'pushMs': period(hit), 'pushCount': integer(capture(knock, r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'pushRadius': integer(distance[1]), 'minimumPush': integer(distance[2]), 'pushDivisor': integer(distance[3]),
        'treeRadius': integer(capture(knock, r'UPI\(GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+)\)')[1]),
        'blockedRects': [rectangles[key] for key in regions], 'mapBounds': bounds(combat, bodies),
    })


def firefly_data(combat, bodies, ability):
    register, trail, pulse = (bodies[name] for name in ['F14', 'FI4', 'F04'])
    damage = integer(capture(bodies['EU4'], r'P6I\(G6I,GetEnumUnit\(\),1,G9I\*(\d+)\)')[1], 100)
    for rank in ability['levels']:
        rank['damageHundredths'] = rank['rank'] * damage
    normal_id = ability['nativeFields']['DataA1']
    form = combat.unit(ability['nativeFields']['UnitID1'])
    heights = {rawcode(value): integer(height, 256) for value, height in re.findall(r'GetUnitTypeId\(P7I\)==(\d+) then\ncall SetUnitFlyHeight\(P7I,(\d+),0\)', bodies['FO4'])}
    if heights.get(form['id']) != form['defaultFlyHeightFixed'] or heights.get(normal_id) != integer(combat.tables['UnitData'][normal_id]['moveHeight'], 256):
        raise ValueError('FO4 height mismatch')
    ability.update({
        'form': form, 'buff': buff_data(combat, ability['nativeFields']['BuffID1']),
        'heightPollMs': period(bodies['F24']), 'periodMs': period(register),
        'lastStep': integer(capture(trail, r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'newFireAbove': integer(capture(trail, r'QNI\(x,y,II3,I13\)>(\d+)')[1]),
        'pulseEvery': integer(capture(trail, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)==0')[1]),
        'radius': integer(capture(pulse, r'\(2500\+i\)\)\),(\d+),Condition\(function CA1')[1]),
        'treeRadius': integer(capture(trail, r'UPI\(GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\)')[1]),
        'trail': original_effect(combat, capture(register, r'AddSpecialEffect\("([^"]+)"')[1]),
        'proxy': rawcode(capture(pulse, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        'helperAbility': rawcode(capture(pulse, r'IA1\(G7I,(\d+)\)')[1]),
    })


def lasso_data(combat, bodies, ability, units):
    setup, follow, guard = (bodies[name] for name in ['F74', 'F64', 'F84'])
    native = rawcode(capture(setup, r'IA1\(I01,(\d+)\)')[1])
    duration = capture(setup, r'\(([\d.]+)\+SUI\*([\d.]+)\)')
    fields = combat.tables['AbilityData'][native]
    for rank in ability['levels']:
        rank['durationMs'] = integer(duration[1], 1000) + rank['rank'] * integer(duration[2], 1000)
        if rank['durationMs'] != integer(fields['HeroDur' + str(rank['rank'])], 1000):
            raise ValueError('Amls watchdog duration mismatch')
    sound, victim = fields['BuffID1'].split(',')
    ability.update({
        'leash': native, 'proxy': add_proxy(combat, units, setup), 'periodMs': period(setup),
        'stolenAbility': rawcode(capture(guard, r'or GetSpellAbilityId\(\)==(\d+)')[1]),
        'blockedTarget': rawcode(capture(guard, r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)!=(\d+)')[1]),
        'dragAbove': integer(capture(follow, r'if d>(\d+) then')[1]),
        'breakAbove': integer(capture(follow, r'QNI\(x0,y0,GetUnitX\(P7I\),GetUnitY\(P7I\)\)>(\d+)')[1]),
        'treeRadius': integer(capture(follow, r'UPI\(GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+)\)')[1]),
        'disarmKey': integer(capture(bodies['BT1'], r'LoadInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'disarmId': rawcode(capture(bodies['BT1'], r'IA1\(u,(\d+)\)')[1]),
        'soundBuff': sound, 'targetBuff': victim, 'effect': target_art(combat, setup),
        'buff': buff_data(combat, victim), 'lightning': lightning_data(combat, combat.ability_func[native]['LightningEffect']),
    })


def build_batrider(parent):
    combat = copy(parent)
    combat.resources = set()
    names = 'main WF1 TM1 TN1 TS1 TT1 C51 CA1 CE1 CI1 RKI NNI UPI URI I41 I21 UKI DU1 EJ4 EW4 EX4 EY4 EZ4 ET4 ER4 EM4 EL4 EK4 PTI PUI QDI F04 EU4 F14 F24 F34 F44 F54 FI4 FO4 EQ4 EP4 DA1 F64 F74 F84 BT1 BP1 BS1 P6I V6O'.split()
    bodies = {name: combat.function(name) for name in names}
    registration = re.findall(r'ExecuteFunc\("(TM1|TN1|TS1|TT1)"\)', bodies['WF1'])
    ident = rawcode(capture(bodies['F54'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    slots = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if combat.tables['AbilityData'][key]['code'] != 'Aamk']
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    specification = {'id': ident, 'key': 'batrider', 'abilities': slots, 'tavern': tavern, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(',')))}
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in slots}
    native_damage = capture(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    for definition, target, handler in zip(abilities.values(), ['point', 'point', 'none', 'unit'], ['EJ4', 'ER4', 'F54', 'F84'], strict=True):
        if rawcode(capture(bodies[handler], r'GetSpellAbilityId\(\)==(\d+)')[1]) != definition['id']:
            raise ValueError('Unexpected spell handler')
        profile = combat.ability_func[definition['id']]
        definition.update({
            'kind': 'active', 'target': target, 'animation': profile.get('Animnames', 'spell'),
            'targetTypes': definition['nativeFields']['targs1'].split(','), 'nativeFunctions': profile,
            'nativeRuntimeObserved': False,
        })
    oil, blast, flight, lasso = abilities.values()
    for ability in [oil, blast, flight]:
        ability['damageProfile'] = {'attackType': native_damage[1], 'damageType': native_damage[2], 'attack': True, 'ranged': True}
    units = {}
    napalm_data(combat, bodies, oil)
    flamebreak_data(combat, bodies, blast, units)
    firefly_data(combat, bodies, flight)
    lasso_data(combat, bodies, lasso, units)
    sound = combat.tables['UnitUI'][ident]['unitSound']
    banks = {'batrider' + key: label_sound(combat, sound + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    banks['batriderLasso'] = ability_sound(combat, combat.ability_func[lasso['soundBuff']]['Effectsoundlooped'], True)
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
        'sourceFunctions': {name: hashlib.sha256(value.encode('latin1')).hexdigest() for name, value in bodies.items()},
        'modelSoundEvents': sounds, 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Native AHbz, Aasl aura onset and purge, SetUnitTurnSpeed interpolation and MZ0 item interaction',
            'Flamebreak f32 travel, LN regions, native SetUnitPosition collision and h0ED death animation',
            'AEme morph duration and blocked landing, native FI4 death timing and observer C2 tower targeting',
            'AOcl and Amls magic immunity, magic leash break timing and LEAS visual and sound phases',
        ],
    }
