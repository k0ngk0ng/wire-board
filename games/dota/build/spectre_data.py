import re

from combat_data import clean, sound_events
from combat_feedback_data import original_sequences
from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero
from riki_data import interface_error_sound


def find(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Spectre source changed: ' + pattern)
    return match


def returned(body):
    return rawcode(find(body, r'return (\d+)')[1])


def effect(combat, body):
    path = find(body, r'AddSpecialEffect(?:Target)?\("([^"]+)"')
    point = re.search(r'AddSpecialEffectTarget\("[^"]+",[^,]+,"([^"]+)"', body)
    name = combat.resource(path[1].replace('\\\\', '\\'))
    data = combat.read(name)
    sequences = {row['name']: row for row in original_sequences(data)}
    selected = next(key for key in ['death', 'birth', 'stand'] if key in sequences)
    return {
        'model': name, 'attachment': point[1] if point else 'origin', 'sequence': selected,
        'modelDurationMs': sequences[selected]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data)),
    }


def sound(combat, body, name):
    match = find(body, r'CreateSound\("([^"]+)",false,(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)')
    path = combat.resource(match[1].replace('\\\\', '\\'))
    combat.read(path)
    source = {
        'source': r'scripts\war3map.j', 'function': name, 'looping': False, 'is3d': match[2] == 'true',
        'global': match[2] == 'false', 'stopWhenOutOfRange': match[3] == 'true', 'fadeInMs': int(match[4]),
        'fadeOutMs': int(match[5]), 'eax': match[6],
    }
    if source['is3d']:
        source['distanceCutoff'] = int(find(body, r'SetSoundDistanceCutoff\(PGI,(\d+)\)')[1])
    return {'paths': [path], 'source': source}


def profile(body):
    damage = find(body, r',true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+),WEAPON_TYPE_WHOKNOWS\)')
    return {'attackType': damage[1], 'damageType': damage[2], 'attack': True, 'ranged': True, 'origin': 'script'}


def aura(combat, ident):
    row = combat.tables['AbilityData'][ident]
    if row['code'] != 'AOae' or any(row['Area' + str(rank)] != row['Area1'] or row['BuffID' + str(rank)] != row['BuffID1'] for rank in range(1, 5)):
        raise ValueError('Spectral Dagger aura changed')
    return {'id': ident, 'radius': int(row['Area1']), 'buff': row['BuffID1']}


def build_dagger(combat, bodies, spell, summons):
    cast = bodies['CS5']
    path_id = returned(bodies['SpectralDagger_ShadowPathUnit'])
    missile_id = returned(bodies['SpectralDagger_DaggerUnit'])
    positive = aura(combat, returned(bodies['SpectralDagger_PositiveEffect']))
    negative = aura(combat, returned(bodies['SpectralDagger_NegativeEffect']))
    if positive['buff'] != returned(bodies['SpectralDagger_PositiveBuff']):
        raise ValueError('Spectre collision gate no longer matches the original aura')
    for ident in [path_id, missile_id]:
        summons[ident] = combat.unit(ident)
    timer = find(bodies['CK5'], r'UnitApplyTimedLife\(I01,(\d+),(\d+)\)')
    trail = find(bodies['CH5'], r'UnitApplyTimedLife\(I01,(\d+),(\d+)\)')
    for function in ['CJ5', 'CK5']:
        body = bodies[function]
        find(body, r'if\(LoadBoolean\(LY,\(S5I\),\(384\)\)\)then')
        find(body, r'GroupEnumUnitsInRange\(Z51,IV1,IW1,150,QL1\)')
        if rawcode(find(body, r'CreateUnit\(GetOwningPlayer\(SFI\),\((\d+)\)')[1]) != path_id:
            raise ValueError('Spectral Dagger path unit changed')
    multiplier = int(find(bodies['CJ5'], r'set JO=(\d+)\*GetUnitAbilityLevel')[1])
    for level in spell['levels']:
        column = 'DataA' + str(level['rank'])
        level['damageHundredths'] = multiplier * level['rank'] * 100
        level['speedBasisPoints'] = integer(combat.tables['AbilityData'][positive['id']][column], 10000)
        level['slowBasisPoints'] = -integer(combat.tables['AbilityData'][negative['id']][column], 10000)
    bounds = find(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = int(find(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    spell.update({
        'periodUs': {kind: integer(find(cast, r'TimerStart\(t,([\d.]+),true,function ' + name)[1], 1000000) for kind, name in [('point', 'CK5'), ('unit', 'CJ5')]},
        'step': int(find(bodies['CJ5'], r'GetUnitX\(IG1\)\+(\d+)\*Cos')[1]),
        'radius': int(find(bodies['CK5'], r'GroupEnumUnitsInRange\(Z51,IV1,IW1,(\d+)')[1]),
        'length': int(find(cast, r'QXI\+(\d+)\*Cos')[1]),
        'arrivalSquared': int(find(bodies['CJ5'], r'\(IW1-QKI\)<(\d+) then')[1]),
        'mapBounds': [integer(bounds[1]) + margin, integer(bounds[2]) + margin, integer(bounds[3]) - margin, integer(bounds[4]) - margin],
        'excludedMarker': rawcode(find(bodies['CY5'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'minimumLifeExclusive': integer(find(bodies['CY5'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'pathUnit': path_id, 'projectile': missile_id, 'positive': positive, 'negative': negative,
        'followPeriodMs': integer(find(bodies['CX5'], r'TimerStart\(t,([\d.]+),true,function CH5')[1], 1000),
        'phasePeriodMs': integer(find(cast, r'TimerStart\(t,([\d.]+),true,function CM5')[1], 1000),
        'phaseLimitMs': integer(find(bodies['CM5'], r'if DC1>(\d+) then')[1], 1000),
        'trailLimitMs': integer(find(bodies['CH5'], r'if DC1>(\d+) or')[1], 1000),
        'pathMs': integer(timer[2], 1000), 'trailMs': integer(trail[2], 1000), 'timedLifeBuff': rawcode(timer[1]),
        'trailSquared': int(find(bodies['CH5'], r'\(IW1-CW5\)>(\d+) then')[1]),
        'dropItems': [rawcode(value) for value in re.findall(r'==(\d+)\)then', bodies['CL5'])],
        'damageProfile': profile(bodies['CX5']), 'soundKey': 'spectreDagger',
        'scriptFunctions': ['MT1','CS5','CK5','CJ5','CY5','CX5','CH5','CM5','CL5','PTI','PUI','NKI','NYI','NXI'],
        'simulationProfile': {'motion': 'integer microsecond timers with fixed256 positions', 'auras': 'strongest in-range native level at each authority frame'},
        'pendingNativeChecks': ['ANcl unit and point admission', 'Native AOae application and linger', 'Collision resolution at terrain edges and inventory drop flags', 'Subframe group order and homing at removed handles'],
    })


def build_passives(combat, bodies, desolate, dispersion):
    cast = bodies['CP5']
    gate = find(cast, r'SCI\(Z4O,(\d+),([\d.]+)\)')
    damage = find(cast, r'UnitDamageTarget\(Z4O,OU3,(\d+)\+(\d+)\*GetUnitAbilityLevel')
    for level in desolate['levels']:
        level['damageHundredths'] = 100 * (int(damage[1]) + int(damage[2]) * level['rank'])
    desolate.update({
        'gateMs': integer(gate[2], 1000), 'gateKey': int(gate[1]),
        'radius': sum(map(int, find(cast, r'GetUnitY\(OU3\),(\d+\+\d+)')[1].split('+'))),
        'excludedMarker': rawcode(find(bodies['CR5'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'minimumLifeExclusive': integer(find(bodies['CR5'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'damageProfile': profile(cast), 'effect': effect(combat, cast),
        'scriptFunctions': ['MR1','CT5','CR5','CP5','SCI','SBI'],
        'pendingNativeChecks': ['Hero and illusion classification at attack start', 'HERO DIVINE damage against immune and invulnerable units', 'DeathandDecayTarget destroyed stand duration'],
    })
    pulse = bodies['CU5']
    ratio = find(pulse, r'PAI\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    limits = find(bodies['RSI'], r'return (\d+)<d and d<(\d+)')
    falloff = find(bodies['CQ5'], r'if d<(\d+) then\nset VM2=1\nelseif d<(\d+) then\nset VM2=\(\d+-d\)/(\d+)')
    for level in dispersion['levels']:
        level['basisPoints'] = integer(ratio[1], 10000) + integer(ratio[2], 10000) * level['rank']
    dispersion.update({
        'minimumExclusive': integer(limits[1], 100), 'maximumExclusive': integer(limits[2], 100),
        'radius': int(find(pulse, r'GetUnitY\(SFI\),(\d+)')[1]),
        'distanceOffset': int(find(bodies['CQ5'], r'GetEnumUnit\(\)\)-(\d+)')[1]),
        'fullRange': int(falloff[1]), 'endRange': int(falloff[2]), 'falloff': int(falloff[3]),
        'blockedBy': rawcode(find(pulse, r'GetUnitAbilityLevel\(SFI,(\d+)\)==0')[1]),
        'excludedMarker': rawcode(find(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'effect': effect(combat, bodies['CQ5']), 'damageProfile': profile(bodies['P6I'].split('P9I==3 then')[1]),
        'scriptFunctions': ['MP1','DI5','D05','CU5','RSI','CQ5','QGI','QFI','QEI','C51','P6I'],
        'simulationProfile': {'damage': 'HERO MAGIC normalized to pure', 'healing': 'QGI immediate or QEI on post-damage event before next action'},
        'pendingNativeChecks': ['QFI zero-duration timer and nested native damage ordering', 'Original HERO MAGIC damage matrix', 'Real precision at RSI and distance boundaries'],
    })


def build_haunt(combat, bodies, haunt, reality, summons):
    carrier = bodies['DO5']
    proxy = rawcode(find(carrier, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    summons[proxy] = combat.unit(proxy)
    image = returned(bodies['Haunt_ImageCode'])
    fields = combat.tables['AbilityData'][image]
    buff = returned(bodies['Haunt_ImageBuffCode'])
    if fields['code'] != 'AIil' or any(fields['BuffID' + str(i)] != buff for i in range(1, 4)):
        raise ValueError('Original Haunt image changed')
    for level in haunt['levels']:
        i = str(level['rank'])
        level['imageMs'] = integer(fields['HeroDur' + i], 1000)
        level['outgoingBasisPoints'] = integer(fields['DataA' + i], 10000)
        level['incomingBasisPoints'] = integer(fields['DataB' + i], 10000)
    spawn = bodies['D65']
    haunt.update({
        'proxy': proxy, 'image': image, 'buff': buff, 'reality': reality['id'],
        'orderId': int(find(carrier, r'IssueTargetOrderById\(I01,(\d+)')[1]),
        'followOrderId': int(find(spawn, r'IssueTargetOrderById\(IYO,(\d+)')[1]),
        'speed': int(find(spawn, r'SetUnitMoveSpeed\(IYO,(\d+)')[1]),
        'periodMs': integer(find(spawn, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'attackEvaluation': int(find(bodies['D35'], r'if D45>(\d+) then')[1]) + 1,
        'initialAlpha': int(find(spawn, r'SetUnitVertexColor\(IYO,255,255,255,(\d+)')[1]),
        'activeAlpha': int(find(bodies['D35'], r'SetUnitVertexColor\(IYO,255,255,255,(\d+)')[1]),
        'effect': effect(combat, spawn), 'soundKey': 'spectreHaunt',
        'scriptFunctions': ['MQ1','D15','DO5','D25','D35','D55','D65','D75','D85','D95'],
        'simulationProfile': {'image': 'real noncontrollable, phased summon with a copy of current attack, armor and life', 'follow': 'initial follow then paired attack after two evaluations'},
        'pendingNativeChecks': ['AIil object delay, stats and passive inheritance', 'Dead or hidden enemy hero group admission', 'Illusion targeting and expiry in native Warcraft III'],
    })
    body = bodies['DD5']
    code = rawcode(find(body, r'GetObjectName\((\d+)\)')[1])
    label = find(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([\d.]+),"\|c(\w+)"')
    reality.update({
        'animation': '', 'cameraDistance': int(find(body, r'GetUnitY\(P8I\)\)>(\d+) then')[1]),
        'error': {'rawcode': code, 'text': clean(combat.strings[code]['Name']), 'sound': 'spectreNoImage',
                  'nativePositionHundredths': [integer(label[i], 100) for i in [1, 2]], 'lifetimeMs': integer(label[3], 1000),
                  'color': [int(label[4][index:index+2], 16) for index in [0, 2, 4, 6]]},
        'scriptFunctions': ['MU1','DE5','DD5','DC5','DB5','DA5','PZI'],
        'pendingNativeChecks': ['Native SPELL_CAST and forced attack issue phase', 'Native equal-distance image enumeration and local camera position'],
    })


def build_spectre(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'ZE1 WF1 main MT1 MR1 MP1 MQ1 MU1 CH5 CX5 CY5 CJ5 CK5 CL5 CM5 CN5 CS5 CT5 CR5 CP5 CQ5 CU5 D05 DI5 D15 DO5 D25 D35 D55 D65 D75 D85 D95 DA5 DB5 DC5 DD5 DE5'.split()
    names += 'SpectralDagger_CastCode SpectralDagger_PositiveEffect SpectralDagger_NegativeEffect SpectralDagger_PositiveBuff SpectralDagger_ShadowPathUnit SpectralDagger_DaggerUnit Desolate_AbilityId Haunt_AbilityCode Haunt_ImageCode Haunt_ImageBuffCode Haunt_RealityCode'.split()
    names += 'QGI QFI QEI P6I C51 CI1 IC1 QLI QMI RSI PTI PUI SCI SBI NKI NYI NXI PZI'.split()
    bodies = {name: combat.function(name) for name in names}
    index = find(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("MT1"\)\ncall ExecuteFunc\("MR1"\)\ncall ExecuteFunc\("MP1"\)\ncall ExecuteFunc\("MQ1"\)\ncall ExecuteFunc\("MU1"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = [returned(bodies['SpectralDagger_CastCode']), returned(bodies['Desolate_AbilityId']), rawcode(find(bodies['DI5'], r'GetLearnedSkill\(\)==(\d+)')[1]), returned(bodies['Haunt_AbilityCode'])]
    reality = returned(bodies['Haunt_RealityCode'])
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if ident != 'E01B' or len(taverns) != 1 or set(combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',')) != set(skills + ['Aamk']):
        raise ValueError('Spectre hero registration changed')
    spec = {'id': ident, 'key': 'spectre', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'abilities': skills,
            'auxiliaryAbilities': [{'abilityId': reality, 'command': 5, 'rankSlot': 3, 'cooldownSlot': 5, 'fixedRank': 1}]}
    build_hero(combat, spec)
    abilities = {}
    summons = {}
    for key, mode in zip([*skills, reality], ['unit-or-point', 'passive', 'passive', 'none', 'point'], strict=True):
        row = combat.ability(key)
        row.update({'kind': 'passive' if mode == 'passive' else 'active', 'target': mode, 'nativeRuntimeObserved': False,
                    'targetTypes': [entry for entry in row['nativeFields']['targs1'].split(',') if entry != '_']})
        if 'DataF1' in row['nativeFields']:
            row['nativeOrder'] = row['nativeFields']['DataF1']
        abilities[key] = row
    build_dagger(combat, bodies, abilities[skills[0]], summons)
    build_passives(combat, bodies, abilities[skills[1]], abilities[skills[2]])
    build_haunt(combat, bodies, abilities[skills[3]], abilities[reality], summons)
    sounds = {'spectreDagger': sound(combat, bodies['CX5'], 'CX5'), 'spectreHaunt': sound(combat, bodies['D75'], 'D75'),
              'spectreNoImage': interface_error_sound(combat, bodies['PZI'])}
    resources = combat.resources - before
    resources.add(abilities[reality]['icon'])
    for unit in summons.values():
        resources.add(unit['model'])
        if unit['shadow']:
            resources.add(unit['shadow']['texture'])
    for entry in sounds.values():
        resources.update(entry['paths'])
    pending = [item for spell in abilities.values() for item in spell['pendingNativeChecks']]
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons, 'explicitSounds': sounds,
            'resources': sorted(resources), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
