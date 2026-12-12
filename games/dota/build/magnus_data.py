import hashlib
import re

from economy_data import integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from jakiro_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def require_match(body, pattern):
    result = re.search(pattern, body)
    if result is None:
        raise ValueError('Magnataur original source changed: ' + pattern)
    return result


def build_magnus(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('R04 RI4 R14 LI1 RO4 R24 R34 L11 R44 R54 R64 RF4 RG4 RH4 LO1 WF1 PPI Q0I UEI QNI IC1 CI1 D21 RKI SCI SBI P1I P6I IA1 UPI BN1 main').split()
    bodies = {name: combat.function(name) for name in names}
    for key in ['LI1', 'L11', 'LO1']:
        if 'call ExecuteFunc("' + key + '")' not in bodies['WF1']:
            raise ValueError('Missing Magnataur registration ' + key)
    raw = combat.tables['UnitAbilities']['UC11']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A02S', 'A037', 'A1RD', 'A29L']:
        raise ValueError('Magnataur ability buttons changed')
    hero = combat.unit('UC11')
    sequences = original_effect(combat, hero['model'])['nativeSequences']
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    abilities = {key: combat.ability(key) for key in skills}
    native = combat.tables['AbilityData']
    for index, (key, spell) in enumerate(abilities.items()):
        functions = combat.ability_func[key]
        spell.update({'target': ['point', 'unit', 'point', 'none'][index], 'kind': 'active', 'nativeFunctions': functions, 'targetTypes': native[key]['targs1'].split(','), 'nativeRuntimeObserved': False, 'animation': functions.get('Animnames', 'spell')})
    wave, empower, skewer, reverse = (abilities[key] for key in skills)
    wave.update({'projectile': original_effect(combat, wave['nativeFunctions']['Missileart']), 'speed': integer(wave['nativeFunctions']['Missilespeed'])})
    for level in wave['levels']:
        rank = str(level['rank'])
        row = wave['nativeFields']
        level.update({'distance': integer(row['DataC' + rank]), 'finalRadius': integer(row['DataD' + rank]), 'damageHundredths': integer(row['DataA' + rank], 100), 'damageCapHundredths': integer(row['DataB' + rank], 100)})
    books = [rawcode(value) for value in re.findall(r'set OO1=(\d+)', bodies['R24'])]
    if books != [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['RO4'])]:
        raise ValueError('Empower spellbook cleanup changed')
    for level in empower['levels']:
        book = books[level['rank'] - 1]
        cleave, bonus = native[book]['DataA1'].split(',')
        if native[cleave]['code'] != 'ANca' or native[bonus]['code'] != 'AOac' or native[bonus]['targs1'] != 'self':
            raise ValueError('Magnataur Empower book changed')
        level.update({'book': book, 'cleave': cleave, 'bonus': bonus, 'cleaveBasisPoints': integer(native[cleave]['DataA1'], 10000), 'cleaveRadius': integer(native[cleave]['Area1']), 'bonusBasisPoints': integer(native[bonus]['DataA1'], 10000), 'bonusBuff': native[bonus]['BuffID1']})
    buff = buff_data(combat, rawcode(require_match(bodies['RO4'], r'GetUnitAbilityLevel\(P8I,(\d+)\)')[1]))
    cleave_art = combat.ability_func[empower['levels'][0]['cleave']]
    empower.update({
        'buff': buff, 'attachments': [value for name, value in buff['nativeFunctions'].items() if re.fullmatch(r'Targetattach\d*', name)],
        'pollMs': integer(require_match(bodies['R24'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'effect': original_effect(combat, cleave_art['Specialart'], cleave_art['Specialattach']), 'sound': 'magnusEmpower',
    })
    sounds = {empower['sound']: label_sound(combat, empower['nativeFunctions']['Effectsound'])}
    release, march, launch = (bodies[key] for key in ['R54', 'R64', 'RF4'])
    distance = require_match(launch, r'local real QWI=(\d+)\+(\d+)\*SUI\+(\d+)')
    damage = integer(require_match(release, r'P6I\(P7I,P8I,1,(\d+)\*SUI\)')[1], 100)
    if 'UnitDamageTarget(P7I,P8I,PAI,true,true,ATTACK_TYPE_NORMAL,DAMAGE_TYPE_FIRE' not in bodies['P6I']:
        raise ValueError('Skewer damage profile changed')
    for level in skewer['levels']:
        level.update({'maximumDistance': integer(distance[1]) + integer(distance[2]) * level['rank'] + integer(distance[3]), 'damageHundredths': damage * level['rank']})
    slow_book = rawcode(require_match(release, r'IA1\(P8I,(\d+)\)')[1])
    slow = native[slow_book]['DataA1']
    slow_buff = buff_data(combat, native[slow]['BuffID1'])
    marker = require_match(march, r'SCI\(R74,(\d+),([\d.]+)\)')
    if str(marker[1]) not in bodies['P1I']:
        raise ValueError('Missing original forced movement key')
    region_ids = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', bodies['main'])
    regions = [[integer(value, 256) for value in require_match(bodies['main'], r'set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')] for name in region_ids]
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    margin = integer(require_match(bodies['PPI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    if 'GetRectMinY(bj_mapInitialPlayableArea)+' + str(margin) not in bodies['Q0I']:
        raise ValueError('Skewer playable area margins diverged')
    skewer_radius = require_match(march, r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+)\+(\d+),Condition\(function D21')
    frames = list(sequences)
    cast_index = integer(require_match(bodies['RH4'], r'SetUnitAnimationByIndex\(GetTriggerUnit\(\),(\d+)\)')[1])
    flight_index = integer(require_match(launch, r'SetUnitAnimationByIndex\(P7I,(\d+)\)')[1])
    reset_index = integer(re.findall(r'SetUnitAnimationByIndex\(P7I,(\d+)\)', march)[-1])
    trees = require_match(march, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)==0 then\ncall UPI\(IV1,IW1,(\d+)\)')
    marker_id = rawcode(require_match(bodies['D21'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    skewer.update({
        'castAnimation': frames[cast_index], 'flightAnimation': frames[flight_index], 'releaseAnimation': frames[reset_index], 'animation': frames[cast_index],
        'speedMilli': integer(require_match(launch, r'SetUnitTimeScale\(P7I,([\d.]+)\)')[1], 1000),
        'periodUs': integer(require_match(launch, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
        'step': integer(require_match(launch, r'R2I\(QNI\(QXI,QYI,QJI,QKI\)/([\d.]+)\)')[1]),
        'limit': len(re.findall(r'call SaveUnitHandle\(LY,\(S5I\),\(\d+\),\(null\)\)', launch)),
        'radius': integer(skewer_radius[1]) + integer(skewer_radius[2]), 'excludedMarker': marker_id,
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'markerKey': integer(marker[1]), 'markerMs': integer(marker[2], 1000),
        'slowBook': slow_book, 'slowAbility': slow, 'slowBuff': slow_buff, 'slowBasisPoints': -integer(native[slow]['DataA1'], 10000),
        'slowMs': integer(require_match(release, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'margin': margin, 'bounds': [value + (margin if index < 2 else -margin) * 256 for index, value in enumerate(bounds)],
        'regions': regions, 'searchStep': integer(require_match(bodies['BN1'], r'set IV1=x\+i\*(\d+)')[1]), 'searchCount': integer(require_match(bodies['BN1'], r'exitwhen i>(\d+)')[1]),
        'boulderEvery': integer(require_match(march, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)==0 then\ncall DestroyEffect')[1]),
        'treesEvery': integer(trees[1]), 'treeRadius': integer(trees[2]),
        'passengerTrees': integer(require_match(march, r'UPI\(GetUnitX\(R74\),GetUnitY\(R74\),(\d+)\)')[1]),
        'finalTrees': integer(re.findall(r'UPI\(IV1,IW1,(\d+)\)', march)[-1]),
        'tusk': original_effect(combat, require_match(launch, r'AddSpecialEffectTarget\("([^"]+)",P7I,"head"')[1], 'head'),
        'boulder': original_effect(combat, require_match(march, r'AddSpecialEffect\("([^"]+)",IV1,IW1')[1]),
        'blood': original_effect(combat, require_match(release, r'AddSpecialEffectTarget\("([^"]+)",P8I,"chest"')[1], 'chest'),
        'damageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1},
    })
    body = bodies['RI4']
    radius = require_match(body, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function R04')
    random = require_match(bodies['R04'], r'GetRandomReal\((\d+),(\d+)\)')
    if bodies['R04'].count(random[0]) != 2 or body.index('GroupEnumUnitsInRange') > body.index('call IssueImmediateOrder(I01,"stomp")'):
        raise ValueError('Reverse Polarity ordering changed')
    proxy = unit_data(combat, rawcode(require_match(body, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]))
    stomp = rawcode(require_match(body, r'call IA1\(I01,(\d+)\)')[1])
    row = native[stomp]
    for level in reverse['levels']:
        rank = str(level['rank'])
        level.update({'aoe': integer(row['Area' + rank]), 'damageHundredths': integer(row['DataA' + rank], 100), 'stunMs': integer(row['HeroDur' + rank], 1000), 'unitStunMs': integer(row['Dur' + rank], 1000)})
    reverse.update({
        'proxy': proxy, 'radius': integer(radius[1]) + integer(radius[2]),
        'offset': integer(require_match(body, r'GetUnitX\(SFI\)\+(\d+)\*Cos')[1]), 'minimum': integer(random[1]), 'maximum': integer(random[2]),
        'stomp': {'ability': stomp, 'nativeFields': row, 'nativeFunctions': combat.ability_func[stomp], 'buff': buff_data(combat, row['BuffID1'])},
        'effect': original_effect(combat, reverse['nativeFunctions']['Casterart']),
    })
    taverns = [key for key, row in combat.func.items() if 'UC11' in row.get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Magnataur tavern membership changed')
    model_sounds = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'magnus', 'id': 'UC11', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['UC11']['Buttonpos'].split(',')]},
        'abilities': abilities, 'summonedUnits': {proxy['id']: proxy}, 'explicitSounds': sounds, 'modelSoundEvents': model_sounds,
        'appearance': {'nativeSequences': sequences, 'rawHeroAbilityOrder': raw}, 'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Original AOsh swept volume, flight subframes and terrain distortion',
            'Ainf native buff purge, simultaneous spellbook refresh, ranged owners and ANca cleave geometry',
            'R64 FirstOfGroup order, interruptions, pathing relocation at LN edges and JASS floating point steps',
            'RI4 independent native random draws, AOws order delay, immunity and final life precision',
        ],
    }
