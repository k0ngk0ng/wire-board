from copy import copy
import hashlib
import re

from economy_data import integer, rawcode
from extract import model_dependencies
from hero_data import build_hero
from impale_data import buff_data
from queen_of_pain_data import label_sound
from venomancer_data import model_audio, original_effect


def capture(body, pattern):
    group = re.search(pattern, body)
    if not group:
        raise ValueError('Missing Lycanthrope source field ' + pattern)
    return group


def proxy_id(body):
    return rawcode(capture(body, r'CreateUnit\(\S+?,(\d+),0,0,0\)')[1])


def timer(body, repeating):
    return integer(capture(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),' + ('true' if repeating else 'false') + r'\)')[1], 1000)


def selectable_unit(combat, ident):
    unit = combat.unit(ident)
    unit['portrait'] = combat.resource(unit['model'][:-4] + '_portrait.mdx')
    unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
    unit['selectionScale'] = combat.tables['UnitUI'][ident]['scale']
    return unit


def summon_fields(combat, definition, form):
    units = {}
    fields = definition['nativeFields']
    for level in definition['levels']:
        suffix = str(level['rank'])
        unit_id = fields['UnitID' + suffix]
        level.update({'wolf': unit_id, 'count': integer(fields['DataB' + suffix])})
        wolf = selectable_unit(combat, unit_id)
        units[unit_id] = wolf
    critical, = [key for key in form['nativeAbilityIds'] if combat.tables['AbilityData'][key]['code'] == 'AOcr']
    stealth, = [key for key in wolf['nativeAbilityIds'] if combat.tables['AbilityData'][key]['code'] == 'Apiv']
    strike, hide = [combat.tables['AbilityData'][key] for key in [critical, stealth]]
    definition.update({
        'buff': buff_data(combat, fields['BuffID1']),
        'effect': original_effect(combat, definition['nativeFunctions']['Specialart']),
        'critical': {'id': critical, 'chanceBasisPoints': integer(strike['DataA1'], 100), 'multiplierBasisPoints': integer(strike['DataB1'], 10000), 'neverMiss': strike.get('DataE1') == '1'},
        'invisibility': {'id': stealth, 'fadeMs': integer(hide['Dur1'], 1000), 'breakOnAttack': hide.get('DataA1') == '1'},
    })
    return units


def howl_fields(combat, bodies, definition):
    cast = bodies['T44']
    auras = re.findall(r'set T54=(\d+)\nset T64=(\d+)', cast)
    for level, (hero, unit) in zip(definition['levels'], auras, strict=True):
        first, second = rawcode(hero), rawcode(unit)
        heroes, others = (combat.tables['AbilityData'][key] for key in [first, second])
        if heroes['targs1'] != 'hero,player,self' or others['targs1'] != 'nonhero,player,self' or any(row['code'] != 'AOac' or row['DataD1'] != '1' for row in [heroes, others]):
            raise ValueError('Unexpected Howl recipient or damage mode')
        level.update({'heroAura': first, 'unitAura': second, 'heroDamage': integer(heroes['DataA1']), 'unitDamage': integer(others['DataA1'])})
    life = capture(cast, r'UnitApplyTimedLife\(I01,(\d+),(\d+)\)')
    definition.update({
        'teamSize': integer(capture(cast, r'exitwhen i>(\d+)')[1]), 'proxy': proxy_id(cast),
        'timedBuff': rawcode(life[1]), 'durationMs': integer(life[2], 1000), 'radius': integer(heroes['Area1']),
        'buff': buff_data(combat, heroes['BuffID1']),
        'effect': original_effect(combat, definition['nativeFunctions']['Casterart']),
    })


def feral_fields(combat, bodies, definition):
    learn = bodies['T24']
    variants = re.findall(r'IA1\(I01,(\d+)\)', learn)
    for level, ident in zip(definition['levels'], variants, strict=True):
        key = rawcode(ident)
        aura = combat.tables['AbilityData'][key]
        if aura['code'] != 'AOac' or aura['targs1'] != 'player,self' or aura.get('DataD1', '0') != '0':
            raise ValueError('Unexpected Feral Impulse aura')
        level.update({
            'damageAura': key, 'damageBuff': aura['BuffID1'], 'damageRadius': integer(aura['Area1']),
            'damageBasisPoints': integer(aura['DataA1'], 10000),
            'attackBasisPoints': integer(definition['nativeFields']['DataB' + str(level['rank'])], 10000),
        })
    definition.update({
        'proxy': proxy_id(learn), 'periodMs': timer(learn, True),
        'handleKey': integer(capture(learn, r'SaveUnitHandle\(LY,\(GetHandleId\(SFI\)\),\((\d+)\)')[1]),
        'buff': buff_data(combat, definition['nativeFields']['BuffID1']),
    })


def transform_fields(combat, bodies, definition):
    prepare, start, cleanup = [bodies[key] for key in ['TI4', 'T04', 'SQ4']]
    fields = definition['nativeFields']
    form = selectable_unit(combat, fields['UnitID1'])
    duration = integer(capture(prepare, r'local real DC1=(\d+)')[1], 1000)
    for level in definition['levels']:
        if level['durationMs'] != duration:
            raise ValueError('Unexpected Shapeshift timing')
        level['morphMs'] = integer(fields['Dur' + str(level['rank'])], 1000)
    aura_id = rawcode(capture(prepare, r'IA1\(I01,(\d+)\)')[1])
    aura = combat.tables['AbilityData'][aura_id]
    effects = re.findall(r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"', start)
    if effects != re.findall(r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"', bodies['SP4']):
        raise ValueError('Shape transition effects differ')
    color = capture(bodies['A71'], r'SetUnitVertexColor\(u,(\d+),(\d+),(\d+),(\d+)\)')
    definition.update({
        'form': form, 'buff': buff_data(combat, fields['BuffID1']), 'proxy': proxy_id(prepare),
        'speedAura': aura_id, 'speedBuff': aura['BuffID1'], 'moveBasisPoints': integer(aura['DataA1'], 10000),
        'timedBuff': rawcode(capture(prepare, r'UnitApplyTimedLife\(I01,(\d+),DC1\)')[1]),
        'speed': integer(capture(bodies['SU4'], r'H61\(SFI,H71,H81,(\d+)\)')[1]),
        'periodMs': timer(start, True), 'startMs': timer(prepare, False), 'returnMs': timer(cleanup, False),
        'blockedKeys': [integer(number) for number in re.findall(r'\(\((\d{4})\)\)', bodies['P1I'])],
        'opacityByte': integer(capture(prepare, r'A91\(SFI,DC1,(\d+)\)')[1]),
        'tint': [integer(value) for value in color.groups()[:3]], 'restoredOpacity': integer(color[4]),
        'tintPeriodMs': timer(bodies['A91'], True),
        'tintDivisor': integer(capture(bodies['A71'], r'GetTriggerEvalCount\(t\)/(\d+)>R2I')[1]),
        'effects': [original_effect(combat, path, node) for path, node in effects],
    })
    return form


def build_lycan(parent):
    combat = copy(parent)
    combat.resources = set()
    names = 'WF1 T51 T61 T71 T14 T24 T34 T44 T74 TO4 TI4 T04 SU4 SQ4 SP4 A91 A71 H61 P1I QNI TI1 TII PTI PUI OPO AZO G92 H12 IA1 IC1'.split()
    bodies = {key: combat.function(key) for key in names}
    registration = re.findall(r'ExecuteFunc\("(T51|T61|T71)"\)', bodies['WF1'])
    ident = rawcode(capture(bodies['T14'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    slots = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'Aamk']
    slots.sort(key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    specification = {'id': ident, 'key': 'lycan', 'abilities': slots, 'tavern': tavern, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(',')))}
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in slots}
    for definition, target in zip(abilities.values(), ['none', 'none', 'passive', 'none'], strict=True):
        profile = combat.ability_func[definition['id']]
        definition.update({
            'kind': 'passive' if target == 'passive' else 'active', 'target': target,
            'animation': profile.get('Animnames', 'spell'), 'nativeFunctions': profile, 'nativeRuntimeObserved': False,
        })
    wolves, howl, feral, transform = abilities.values()
    form = transform_fields(combat, bodies, transform)
    units = summon_fields(combat, wolves, form)
    howl_fields(combat, bodies, howl)
    feral_fields(combat, bodies, feral)
    proxy = feral['proxy']
    if proxy != howl['proxy'] or proxy != transform['proxy']:
        raise ValueError('Aura proxies differ')
    units[proxy] = combat.unit(proxy)
    banks = {}
    for prefix, unit in [('lycan', ident), ('lycanWolf', wolves['levels'][0]['wolf']), ('lycanForm', form['id'])]:
        sound = combat.tables['UnitUI'][unit]['unitSound']
        banks[prefix + 'Select'] = label_sound(combat, sound + 'What')
        if prefix != 'lycanForm':
            banks[prefix + 'Move'] = label_sound(combat, sound + 'Yes')
            banks[prefix + 'Attack'] = label_sound(combat, sound + 'YesAttack')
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
            'AOsf formation, replacement policy, Apiv fade and AOcr PRD counter reset relative to attack cancellation',
            'Native AOae and AOac tick, stacking, death, purge and linger against TO4 separate proxy timing',
            'AEme native morph lock, HP conservation, E015 model and animation transitions versus T04 and SP4',
            'H61 per-five-millisecond over-cap motion approximated on 50ms command frames, P1I locks and terrain clipping',
            'A71 integer division, vertex tint and original model animation audio synchronization',
        ],
    }
