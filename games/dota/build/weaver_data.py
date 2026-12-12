from copy import copy
import hashlib
import re

from economy_data import integer, rawcode
from extract import model_dependencies, slk, string_sections
from hero_data import build_hero
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def capture(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Missing 6.83d Weaver source field ' + pattern)
    return match


def bounds(combat, bodies):
    library = combat.read(r'Scripts\Blizzard.j').decode('latin1').replace('\r\n', '\n')
    rectangle = capture(library, r'(?m)^function InitMapRects [\s\S]*?^endfunction$')[0]
    if 'GetCameraBoundMinX()-GetCameraMargin(CAMERA_MARGIN_LEFT)' not in rectangle:
        raise ValueError('Initial playable rectangle cannot be resolved')
    edges = capture(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = integer(capture(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    if f'GetRectMaxY(bj_mapInitialPlayableArea)-{margin}' not in bodies['PUI']:
        raise ValueError('Unexpected coordinate margin')
    return [integer(edges[1]) + margin, integer(edges[2]) + margin, integer(edges[3]) - margin, integer(edges[4]) - margin]


def swarm_fields(combat, bodies, ability):
    spawn, move, latch, follow = (bodies[name] for name in ['VP5', 'VR5', 'VN5', 'VM5'])
    types = [rawcode(value) for value in re.findall(r'set RII=(\d+)', spawn)]
    units = {ident: combat.unit(ident) for ident in types}
    lifetime = capture(latch, r'UnitApplyTimedLife\(VS5,(\d+),(\d+)\+(\d+)\*SUI\)')
    for rank, ident in zip(ability['levels'], types, strict=True):
        rank['parasite'] = ident
        rank['lifetimeMs'] = integer(lifetime[2], 1000) + rank['rank'] * integer(lifetime[3], 1000)
    armor_id = rawcode(capture(latch, r'call IA1\(P8I,(\d+)\)')[1])
    armor = combat.tables['AbilityData'][armor_id]
    strike = capture(follow, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    blocks = {}
    for ident in units[types[0]]['nativeAbilityIds']:
        row = combat.tables['AbilityData'].get(ident, {})
        if row.get('code') != 'Assk':
            continue
        category = 'hero' if 'hero' in row['targs1'].split(',') else 'other'
        blocks[category] = {'id': ident, 'minimum': integer(row['DataB1'], 100), 'reduction': integer(row['DataC1'], 100), 'nativeFields': row}
    ability.update({
        'count': integer(capture(spawn, r'exitwhen i>(\d+)')[1]),
        'spread': integer(capture(spawn, r'GetRandomInt\(-(\d+),\1\)')[1]),
        'periodMs': integer(capture(spawn, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'step': integer(capture(move, r'PTI\(x\+(\d+)\*Cos\(a\)\)')[1]),
        'radius': integer(capture(move, r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'steps': integer(capture(move, r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'attachmentKey': integer(capture(move, r'SaveInteger\(LY,\(GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)')[1]),
        'followMs': integer(capture(latch, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'offset': integer(capture(follow, r'SetUnitX\(P7I,GetUnitX\(P8I\)-(\d+)\)')[1]),
        'orderPeriod': integer(capture(follow, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)')[1]),
        'invulnerableId': rawcode(capture(latch, r'UnitRemoveAbility\(VS5,(\d+)\)')[1]),
        'excludeId': rawcode(capture(bodies['VT5'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'lifeBuff': rawcode(lifetime[1]),
        'permittedAncients': [rawcode(number) for number in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'invisibilityIds': [rawcode(number) for number in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['BU1'])],
        'mapBounds': bounds(combat, bodies),
        'armorId': armor_id,
        'armorRanks': [integer(armor.get('DataA' + str(rank), 0), 100) for rank in range(1, integer(armor['levels']) + 1)],
        'strike': original_effect(combat, strike[1], strike[2]),
        'damageBlock': blocks,
    })
    return units


def wind_fields(combat, bodies, ability):
    pulse_id = rawcode(capture(bodies['VC5'], r'call IA1\(SFI,(\d+)\)')[1])
    row = combat.tables['AbilityData'][pulse_id]
    native = combat.ability_func[pulse_id]
    ability.update({
        'pulseId': pulse_id,
        'pulseFields': row,
        'buff': buff_data(combat, ability['nativeFields']['BuffID1']),
        'marker': buff_data(combat, row['BuffID1']),
        'pollMs': integer(capture(bodies['VC5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'projectile': {'model': combat.resource(native['Missileart']), 'speed': integer(native['Missilespeed']), 'homing': native['MissileHoming'] == '1'},
    })
    for rank in ability['levels']:
        suffix = str(rank['rank'])
        rank.update({
            'fadeMs': integer(ability['nativeFields']['DataA' + suffix], 1000),
            'speedBasisPoints': integer(ability['nativeFields']['DataB' + suffix], 10000),
            'pulseMs': integer(row['Cool' + suffix], 1000),
            'radius': integer(row['Area' + suffix]),
            'damageHundredths': integer(row['DataA' + suffix], 100),
            'markerMs': integer(row['HeroDur' + suffix], 1000),
        })


def geminate_fields(combat, ability):
    ability['kind'] = 'passive'
    ability['variants'] = []
    ability['source'].extend([r'Units\ItemAbilityFunc.txt', r'Units\ItemAbilityStrings.txt'])
    for rank in ability['levels']:
        ident = ability['nativeFields']['UnitID' + str(rank['rank'])]
        child = combat.ability(ident)
        profile = combat.ability_func[ident]
        child['projectile'] = {'model': combat.resource(profile['Missileart']), 'speed': integer(profile['Missilespeed']), 'homing': profile['MissileHoming'] == '1'}
        rank.update({'cooldownMs': child['levels'][0]['cooldownMs'], 'castRange': child['levels'][0]['castRange'], 'orb': ident})
        ability['variants'].append(child)


def lapse_fields(combat, bodies, ability):
    source = bodies['VZ5']
    slots = integer(capture(bodies['VV5'], r'local integer THI=(\d+)')[1])
    ability.update({
        'intervalMs': integer(capture(bodies['KO4'], r'TriggerRegisterTimerEventPeriodic\(t,([\d.]+)\)')[1], 1000),
        'historySlots': slots,
        'recordSlot': integer(capture(source, r'\(7200\+(\d+)\)')[1]),
        'minimumLife': integer(capture(source, r'GetUnitState\(PKI,UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'minimumMana': integer(capture(source, r'local real OA2=QDI\(.+?,(\d+)\)')[1], 100),
        'manaDelayMs': integer(capture(bodies['VF5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'removeAbilities': [rawcode(value) for value in re.findall(r'call EI1\((\d+)\)', bodies['main'])],
        'effect': original_effect(combat, capture(source, r'AddSpecialEffect\("([^"]+)"')[1]),
    })


def build_weaver(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for kind, table in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        entries = string_sections(combat.read('Units\\ItemAbility' + kind + '.txt'))
        table['A0CG'] = entries['A0CG']
    names = 'main WF1 MV1 MW1 MX1 MY1 N1I K14 KO4 VV5 VH5 VZ5 VF5 VE5 EO1 EI1 QDI VD5 VC5 VB5 VQ5 VP5 VR5 VT5 VN5 VM5 PTI PUI UEI IA1 BU1 CI1 IC1'.split()
    bodies = {name: combat.function(name) for name in names}
    registration = re.findall(r'ExecuteFunc\("(M[VWXY]1)"\)', bodies['WF1'])
    ident = rawcode(capture(bodies['K14'], r'elseif\(GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    slots = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'Aamk']
    specification = {'id': ident, 'key': 'weaver', 'abilities': slots, 'tavern': tavern, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(',')))}
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in slots}
    for definition, target in zip(abilities.values(), ['point', 'none', 'passive', 'none'], strict=True):
        profile = combat.ability_func[definition['id']]
        definition.update({'target': target, 'animation': profile.get('Animnames', ''), 'nativeFunctions': profile})
    swarm, wind, gem, lapse = abilities.values()
    summons = swarm_fields(combat, bodies, swarm)
    wind_fields(combat, bodies, wind)
    geminate_fields(combat, gem)
    lapse_fields(combat, bodies, lapse)
    sound = combat.tables['UnitUI'][ident]['unitSound']
    banks = {'weaver' + key: label_sound(combat, sound + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sound_path = r'UI\SoundInfo\AbilitySounds.slk'
    label = wind['nativeFunctions']['Effectsound']
    row = slk(combat.read(sound_path))[label]
    banks['weaverWindWalk'] = {'paths': [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')], 'source': {'source': sound_path, 'label': label, 'definition': row}}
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
        'heroSpec': specification, 'abilities': abilities, 'summonedUnits': summons,
        'registrationOrder': registration, 'explicitSounds': banks, 'resources': sorted(combat.resources),
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'sourceFunctions': {name: hashlib.sha256(value.encode('latin1')).hexdigest() for name, value in bodies.items()},
        'modelSoundEvents': sounds, 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Swarm native enumeration order, Assk stack order, simultaneous attack and timed life callbacks',
            'AOwk fade and collision onset, Apxf target selection, native projectile and buff removal phase',
            'AIsb extra attack release delay, other orb priorities, native independent hit and miss rolls',
            'K14 world-entry phase, zero-second VF5 mana correction and UnitRemoveBuffs default flags',
        ],
    }
