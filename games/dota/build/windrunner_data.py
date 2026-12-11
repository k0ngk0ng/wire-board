import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Windrunner original source changed: ' + pattern)
    return found


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(data):
        kind, size = struct.unpack_from('<4sI', data, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Windrunner original model sequence record changed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = data[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        cursor += 8 + size
    if not sequences:
        raise ValueError('Windrunner original effect sequence missing')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def original_proxy(combat, ident):
    definition = combat.unit(ident)
    art = original_effect(combat, definition['model'])
    return {'definition': definition, **art}


def build_windrunner(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['BY4', 'BK4', 'BL4', 'TX1', 'BM4', 'BN4', 'BS4', 'BT4', 'BR4', 'BP4', 'C04', 'CI4', 'TW1', 'C14', 'CO4', 'C44', 'C64', 'C74', 'C84', 'C94', 'TY1', 'CA4', 'CB4', 'CC4', 'TJ1', 'AH1', 'AG1', 'CE1', 'CA1', 'CI1', 'IC1', 'RJI', 'UPI', 'URI', 'PTI', 'PUI', 'P6I', 'NNI', 'EF1', 'ED1', 'EH1', 'F9O', 'main', 'IA1', 'UMI', 'NTI', 'NSI', 'S0I', 'NKI', 'NYI', 'NXI', 'N1I']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['N0EG']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A12J', 'A12K', 'A14I', 'A12P']:
        raise ValueError('Windrunner original hero ability slots changed')
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    marker = rawcode(require_match(bodies['CE1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    tree_types = [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])]
    globals_body = combat.jass.partition('endglobals')[0]
    angle = integer(require_match(globals_body, r'constant real FEI=([\d.]+)')[1], 1000000)
    tree_extent = integer(require_match(globals_body, r'constant real FGI=([\d.]+)')[1])
    unit_radius = integer(require_match(globals_body, r'constant real FFI=([\d.]+)')[1])
    shackle = abilities['A12J']
    arrow = rawcode(require_match(bodies['C04'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    stun_id = rawcode(require_match(bodies['BP4'], r'call IA1\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    lightning_id = require_match(bodies['BP4'], r'AddLightning\("([^"]+)"')[1]
    lightning_row = slk(combat.read(r'Splats\LightningData.slk'))[lightning_id]
    color = require_match(bodies['BP4'], r'SetLightningColor\(UZI,([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    lightning = {'type': lightning_id, 'texture': combat.resource(lightning_row['Dir'].rstrip('\\') + '\\' + lightning_row['file']), 'segmentLength': integer(lightning_row['AvgSegLen']), 'width': integer(lightning_row['Width']), 'noiseBasisPoints': integer(lightning_row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(lightning_row['TexCoordScale'], 10000), 'color': [integer(lightning_row[key]) for key in ['R', 'G', 'B', 'A']], 'durationMs': integer(lightning_row['Duration'], 1000), 'scriptColorBasisPoints': [integer(color[index], 10000) for index in range(1, 5)], 'nativeFields': lightning_row}
    period = integer(require_match(bodies['C04'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    step = integer(require_match(bodies['BP4'], r'GetUnitX\(IG1\)\+(\d+)\*Cos')[1])
    impact = integer(require_match(bodies['BP4'], r'GetUnitY\(P8I\)\)\<(\d+)')[1])
    link = require_match(bodies['BP4'], r'TriggerRegisterTimerEvent\(t,([\d.]+)\+SUI\*([\d.]+),false\)')
    shackle.update({'target': 'unit', 'projectile': {**original_proxy(combat, arrow), 'periodUs': period, 'stepWorld': step, 'impactDistanceExclusive': impact, 'disjointable': False}, 'stunAbility': stun_id, 'stunLevelsMs': [integer(stun_row['HeroDur' + str(rank)], 1000) for rank in range(1, 6)], 'stunNativeFields': stun_row, 'stunBuff': original_buff(combat, stun_row['BuffID1']), 'stunProxy': combat.unit(rawcode(require_match(bodies['BP4'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])), 'unitRadius': unit_radius, 'treeHalfExtent': tree_extent, 'treeLifeExclusiveHundredths': integer(require_match(bodies['BM4'], r'GetDestructableLife\(P8I\)>(\d+)')[1], 100), 'unitAngleExclusiveMicroDegrees': angle, 'treeAngleExclusiveMicroDegrees': angle - integer(require_match(bodies['BM4'], r'VOO<\(FEI-(\d+)\)')[1], 1000000), 'linkLevelsMs': [integer(link[1], 1000) + integer(link[2], 1000) * rank for rank in range(1, 5)], 'lightning': lightning, 'excludedPrimaryType': rawcode(require_match(bodies['BP4'], r'GetUnitTypeId\(P8I\)!=(\d+)')[1]), 'excludedMarker': marker, 'ancientExceptions': ancient, 'treeTypes': tree_types, 'simulationProfile': {'nativeObserved': False, 'angle': 'atan2-quantized-integer-microdegrees-unwrapped-absolute-difference', 'enumeration': 'minimum-angle-stable-unit-or-tree-id-ties', 'unitRadius': 'inclusive-fixed256-center', 'treeScan': 'inclusive-fixed256-square-from-arrow', 'stun': 'same-impact-frame-native-organic-ahbt-admission', 'link': 'static-endpoint-coordinates-and-source-timer-lifetime'}, 'scriptFunctions': ['BM4', 'BN4', 'BS4', 'BT4', 'BR4', 'BP4', 'C04', 'CI4', 'TW1', 'CE1', 'RJI', 'NNI']})
    power = abilities['A12K']
    damage = require_match(bodies['C44'], r'PAI=\((\d+)\+(\d+)\*SUI\)\*\(C54\)')
    for level in power['levels']:
        level['damageHundredths'] = integer(damage[1], 100) + integer(damage[2], 100) * level['rank']
    power_arrow = rawcode(require_match(bodies['C44'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    camera = require_match(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    radius = require_match(bodies['CO4'], r'GetTriggerEvalCount\(t\)>(\d+) then\nset d=(\d+)\nelse\nset d=(\d+)')
    retention = require_match(bodies['CO4'], r'GetUnitX\(IG1\)\+\((\d+)\*Pow\(([\d.]+),C34\)\*Pow\(([\d.]+),C24\)\)\*Cos')
    power.update({'target': 'point', 'chargeMs': integer(require_match(bodies['C44'], r'\(358\)\)\),([\d.]+)\)')[1], 1000), 'periodUs': integer(require_match(bodies['C44'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'maximumEvaluations': integer(require_match(bodies['CO4'], r'GetTriggerEvalCount\(t\)>(\d+) then\ncall KillUnit')[1]) + 1, 'stepWorld': integer(retention[1]), 'unitRetentionBasisPoints': integer(retention[2], 10000), 'treeRetentionBasisPoints': integer(retention[3], 10000), 'initialRadiusEvaluations': integer(radius[1]), 'initialRadius': integer(radius[3]), 'laterRadius': integer(radius[2]), 'treeHalfExtent': integer(require_match(bodies['CO4'], r'UPI\(x,y,(\d+)\)')[1]), 'projectile': original_proxy(combat, power_arrow), 'effect': original_effect(combat, require_match(bodies['CO4'], r'AddSpecialEffect\("([^"]+)"')[1]), 'excludedBuff': rawcode(require_match(bodies['C14'], r'GetUnitAbilityLevel\(GetEnumUnit\(\),(\d+)\)==0')[1]), 'excludedMarker': marker, 'ancientExceptions': ancient, 'treeTypes': tree_types, 'clip': {'margin': integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]), 'simulationInitialPlayableArea': [integer(camera[index]) for index in range(1, 5)], 'nativeInitialPlayableAreaObserved': False}, 'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'nativeObserved': False, 'clock': 'integer-us-subtimers-dispatched-on-next50ms-rule-frame', 'chargeStart': 'accepted-effect-frame-channel-before-effect-native-phase-pending', 'damageRank': 'current-endcast-learned-rank', 'decay': 'exact-rational-powers-rounded-nearest-hundredth-for-damage-and-fixed256-for-step', 'enumeration': 'ascending-stable-unit-id-per-source-scan', 'proxy': 'real-source-with-ownerActor-and-creditHero-rewards', 'castEndDeath': 'effect-seen-endcast-releases-even-after-caster-death'}, 'scriptFunctions': ['C14', 'CO4', 'C44', 'C64', 'C74', 'C84', 'C94', 'TY1', 'CA1', 'UPI', 'URI', 'PTI', 'PUI', 'P6I']})
    wind = abilities['A14I']
    books = [rawcode(value) for value in re.findall(r'set BJ4=(\d+)', bodies['BK4'])]
    ranks = []
    for rank, book in enumerate(books, 1):
        contents = combat.tables['AbilityData'][book]['DataA1'].split(',')
        move, evasion, slow = [combat.tables['AbilityData'][ident] for ident in contents]
        ranks.append({'rank': rank, 'book': book, 'bookContents': contents, 'moveAbility': contents[0], 'evasionAbility': contents[1], 'slowAbility': contents[2], 'moveBasisPoints': integer(move['DataA1'], 10000), 'evasionBasisPoints': integer(evasion['DataA1'], 10000), 'slowBasisPoints': -integer(slow['DataA1'], 10000), 'slowRadius': integer(slow['Area1']), 'buff': move['BuffID1'], 'slowBuff': slow['BuffID1'], 'durationMs': (2 + rank) * 1000, 'visualDurationMs': (2 + rank) * 1000 + 100, 'nativeBookFields': combat.tables['AbilityData'][book], 'nativeMoveFields': move, 'nativeEvasionFields': evasion, 'nativeSlowFields': slow})
    tornado = original_effect(combat, require_match(bodies['BK4'], r'AddSpecialEffectTarget\("([^"]+)"')[1])
    wind.update({'target': 'none', 'ranks': ranks, 'periodUs': integer(require_match(bodies['BK4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'effect': tornado, 'attachments': re.findall(r'AddSpecialEffectTarget\("[^"]+",P7I,"([^"]+)"', bodies['BK4']), 'buff': original_buff(combat, ranks[0]['buff']), 'slowBuff': original_buff(combat, ranks[0]['slowBuff']), 'simulationProfile': {'nativeObserved': False, 'bookDeadline': 'exact-AH1-seconds', 'visualDeadline': 'BY4-strict-greater-than-rank-timer-count', 'aura': 'immediate-current-center300-strongest-native-b0a4-group-no-linger', 'auraNativeDefaultDurationObserved': False, 'auraMagicImmunity': 'include-pending-native-aasl-immunity-admission'}, 'scriptFunctions': ['BY4', 'BK4', 'BL4', 'TX1', 'AH1', 'AG1']})
    focus = abilities['A12P']
    refund = require_match(bodies['CB4'], r'RS2=([\d.]+)-SUI\*([\d.]+)')
    upgraded_refund = require_match(bodies['CB4'], r'set RS2=([\d.]+)-SUI\*([\d.]+)')
    for level in focus['levels']:
        level['damageRefundBasisPoints'] = integer(refund[1], 10000) - integer(refund[2], 10000) * level['rank']
    upgraded_id = rawcode(require_match(bodies['CC4'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        level['damageRefundBasisPoints'] = integer(upgraded_refund[1], 10000) - integer(upgraded_refund[2], 10000) * level['rank']
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==1311786311 then\nreturn (\d+)')[1])
    replacement_id = combat.tables['AbilityData'][upgrade_id]['DataA1']
    replacement = combat.tables['AbilityData'][replacement_id]
    if replacement['DataC1'] != focus['id'] + ',' + upgraded_id:
        raise ValueError('Windrunner original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        found = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and found:
            ident = rawcode(found[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    focus_book = rawcode(require_match(bodies['CB4'], r'call IA1\(P7I,(\d+)\)')[1])
    focus_contents = combat.tables['AbilityData'][focus_book]['DataA1'].split(',')
    speed_id = next(ident for ident in focus_contents if combat.tables['AbilityData'][ident]['code'] == 'Aasl')
    speed_row = combat.tables['AbilityData'][speed_id]
    focus.update({'target': 'unit', 'durationMs': integer(require_match(bodies['CB4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'book': focus_book, 'bookContents': focus_contents, 'attackSpeedAbility': speed_id, 'attackSpeedBonusBasisPoints': integer(speed_row['DataB1'], 10000), 'buff': original_buff(combat, speed_row['BuffID1']), 'effect': tornado, 'attackSpeedNativeFields': speed_row, 'reductionMarkers': list(dict.fromkeys(rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P7I,(\d+)\)', bodies['CA4']) if rawcode(value) not in [focus_book, speed_row['BuffID1']])), 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'replacementAbility': replacement_id, 'replacementFields': replacement, 'levels': upgraded['levels'], 'itemIds': sorted(set(items))}, 'simulationProfile': {'nativeObserved': False, 'damagePhase': 'pre-life-native-event-refund-capped-at-max-hp-then-full-damage', 'damageRounding': 'nearest-integer-hundredth', 'damageScope': 'all-source-damage-on-bound-target-independent-of-speed-book', 'attackSpeed': 'literal100000bp-addition-common-frame-profile-native-cap-unobserved', 'recast': 'retain-independent20s-listeners-creation-order-native-order-pending'}, 'scriptFunctions': ['CA4', 'CB4', 'CC4', 'TJ1', 'NNI', 'NKI', 'NYI', 'NXI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N0EG' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or len(ranks) != 4 or wind['attachments'] != ['hand,left', 'hand,right']:
        raise ValueError('Windrunner original tavern book or hand bindings changed')
    definition = combat.unit('N0EG')
    pending = ['Native AOcl organic target admission, extra Cast field and CHANNEL/EFFECT/ENDCAST micro-order', 'Native 33000us and20000us timer scheduling versus declared50ms substep dispatch', 'Native GroupEnumUnitsInRange collision-radius boundary and unordered stable-angle ties', 'Native unwrapped Atan2 branch boundaries versus declared integer-microdegree quantization', 'Native e00E AHtb order timing, organic/mechanical immunity changes and BPSE lifecycle', 'Native real proxy damage owner versus hero reward attribution and event observers', 'Native float32 Pow charge/decay evaluation and quantization versus exact rational simulation', 'Native bj_mapInitialPlayableArea initialization versus camera bounds and50unit clipping', 'Native Aasl missing default duration, buff activation, magic-immunity admission, linger and move stacking', 'Native maximum attack speed and slow interaction with literal1000percent Focus Fire aura', 'Native prelife damage-event life cap/refund and nested damage/death ordering', 'Native repeated Focus Fire listeners registered only at first20second timer event', 'Native ColdArrow/Ballista/Tornado/MFPB/BPSE attachments, SND and death-release rendering']
    return {'heroSpec': {'key': 'windrunner', 'id': 'N0EG', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['N0EG']['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['N0EG']['Propernames'].split(',')], 'definition': definition, 'rawHeroAbilityOrder': raw_skills}, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
