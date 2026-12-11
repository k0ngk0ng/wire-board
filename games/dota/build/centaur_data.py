import re
import struct

from economy_data import integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Centaur original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Centaur original model sequence size changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Centaur original model sequence is absent')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment.replace(' ', ''), 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    fields = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': fields}
    if fields.get('Targetart'):
        result.update(original_effect(combat, fields['Targetart'], fields.get('Targetattach', 'origin')))
    if fields.get('Buffart'):
        result['icon'] = combat.resource(fields['Buffart'])
    return result


def build_centaur(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['A33', 'A43', 'A63', 'A73', 'A93', 'AA3', 'AC3', 'AD3', 'AE3', 'AF3', 'AG3', 'CE1', 'CA1', 'CI1', 'CN1', 'T2I', 'IC1', 'RKI', 'AX1', 'AW1', 'SCI', 'P6I', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['H000']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    stomp = abilities['A00S']
    for level in stomp['levels']:
        level['damageHundredths'] = integer(stomp['nativeFields']['DataA' + str(level['rank'])], 100)
    stomp.update({'target': 'none', 'effect': original_effect(combat, combat.ability_func['A00S']['Casterart']), 'buff': original_buff(combat, stomp['nativeFields']['BuffID1']), 'simulationProfile': {'targets': 'living-enemy-ground-organic-nonstructure-nonward-nonmagicimmune', 'range': 'inclusive-fixed256-center315', 'damage': 'normalized-magic-resistance-before-bpse-stun', 'nativeObserved': False}, 'pendingNativeChecks': ['Native AOws organic ground target classification and collision-radius boundary', 'Original attack/damage types, spell immunity, damage-stun ordering and BPSE refresh', 'Original spell slam sequence, cast timing and WarStompCaster lifecycle']})
    marker = require_match(bodies['CE1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==(\d+)')
    exceptions = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    edge = abilities['A2ON']
    edge_damage = require_match(bodies['A73'], r'set B3I=(\d+)\+SUI\*(\d+)')
    threshold = require_match(bodies['A73'], r'UNIT_STATE_LIFE\)<=A83\*([\d.]+)')
    adjustment = require_match(bodies['A73'], r'UNIT_STATE_LIFE\)/([\d.]+)-(\d+)')
    radius = require_match(bodies['A73'], r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition\(function CE1\)')
    if threshold[1] != adjustment[1] or 'call P6I(B2I,GetEnumUnit(),1,B3I)' not in bodies['A63']:
        raise ValueError('Centaur original self damage profile changed')
    for level in edge['levels']:
        level['damageHundredths'] = integer(edge_damage[1], 100) + level['rank'] * integer(edge_damage[2], 100)
    edge.update({'target': 'unit', 'scriptRadius': integer(radius[1]) + integer(radius[2]), 'excludedMarker': rawcode(marker[1]), 'excludedMarkerLevel': integer(marker[2]), 'ancientExceptions': exceptions, 'selfDamageThresholdBasisPoints': integer(threshold[1], 10000), 'selfDamageAdjustmentHundredths': integer(adjustment[2], 100), 'casterEffect': original_effect(combat, require_match(bodies['A93'], r'AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"')[1], require_match(bodies['A93'], r'AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"')[2]), 'effect': original_effect(combat, require_match(bodies['A73'], r'AddSpecialEffect\("([^"]+)"')[1]), 'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'self': 'literal-A73-current-life-threefourths-comparison-and-raw-transform', 'nonpositiveTransformedDamage': 'zero-native-negative-admission-pending', 'splash': 'literal-CE1-target-center215-before-self-damage', 'nativeObserved': False}, 'pendingNativeChecks': ['Native ANcl organic primary admission and target spell immunity', 'UnitDamageTarget negative transformed damage admission, float32 rounding and additional resistance', 'CE1 group center/collision and native zero timer/damage event interleaving', 'Original spell throw cast start hand effect and destroyed-effect ground lifecycle']})
    returned = abilities['A00V']
    base = require_match(bodies['A43'], r'PAI=\((\d+)\+(\d+)\*SUI\)\+\(([\d.]+)\+([\d.]+)\*SUI\)\*A53')
    excluded = require_match(bodies['A33'], r'GetUnitAbilityLevel\(GetAttacker\(\),(\d+)\)!=(\d+)')
    if rawcode(require_match(bodies['A33'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1]) != returned['id'] or 'call P6I(P7I,P8I,2,PAI)' not in bodies['A43']:
        raise ValueError('Centaur Return original registration changed')
    for level in returned['levels']:
        rank = level['rank']
        level.update({'baseDamageHundredths': integer(base[1], 100) + integer(base[2], 100) * rank, 'strengthDamageBasisPoints': integer(base[3], 10000) + integer(base[4], 10000) * rank})
    returned.update({'target': 'passive', 'kind': 'passive', 'excludedMarker': rawcode(excluded[1]), 'excludedMarkerLevel': integer(excluded[2]), 'excludedAttackerType': rawcode(require_match(bodies['A33'], r'GetUnitTypeId\(GetAttacker\(\)\)!=(\d+)')[1]), 'attackPhase': 'EVENT_PLAYER_UNIT_ATTACKED', 'buff': original_buff(combat, returned['nativeFields']['BuffID1']), 'damageProfile': {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'simulationProfile': {'phase': 'attack-start-not-impact', 'damage': 'current-integer-strength-physical-armor-no-extra-native-thorns', 'nativeObserved': False}, 'pendingNativeChecks': ['Original attack event/return kill ordering and illusion ability inheritance', 'AEah absent DataA default, native retaliation art and independent thorns stacks', 'Physical attack type and damage event/armor/reflection interaction']})
    stampede = abilities['A2O6']
    for level in stampede['levels']:
        level['strengthMultiplier'] = level['rank']
    speed_id = rawcode(require_match(bodies['AD3'], r'call IA1\(P7I,(\d+)\)')[1])
    speed = combat.tables['AbilityData'][speed_id]
    slow_book_id = rawcode(require_match(bodies['AA3'], r'call IA1\(GetEnumUnit\(\),(\d+)\)')[1])
    slow_book = combat.tables['AbilityData'][slow_book_id]
    slow_id = slow_book['DataA1']
    slow = combat.tables['AbilityData'][slow_id]
    tick = require_match(bodies['AD3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')
    duration = require_match(bodies['AC3'], r'GetTriggerEvalCount\(t\)>=R2I\((\d+)\*([\d.]+)\)')
    impact = require_match(bodies['AA3'], r'call SCI\(GetEnumUnit\(\),(\d+),([\d.]+)\)')
    collision = require_match(bodies['AC3'], r'GetUnitY\(P7I\),(\d+)\+(\d+),Condition\(function CA1\)')
    slow_duration = require_match(bodies['AA3'], r'call AX1\(GetEnumUnit\(\),(\d+),1,([\d.]+),(\d+)\)')
    feet = [original_effect(combat, path, attachment) for path, attachment in re.findall(r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"', bodies['AD3'])]
    sound_path = require_match(bodies['AF3'], r'CreateSound\("([^"]+)"')[1]
    sound_key = 'centaurStampede'
    sound = combat.resource(sound_path.replace('\\\\', '\\'))
    stampede.update({'target': 'none', 'durationMs': integer(duration[2], 1000), 'tickMs': integer(tick[1], 1000), 'terminalEvaluation': integer(duration[1]) * integer(duration[2], 100) // 100, 'initialDelayMs': integer(require_match(bodies['AF3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'collisionRadius': integer(collision[1]) + integer(collision[2]), 'speedAbility': speed_id, 'speedBasisPoints': integer(speed['DataA1'], 10000), 'buff': speed['BuffID1'], 'slowAbility': slow_id, 'slowSpellbook': slow_book_id, 'slowBuff': rawcode(slow_duration[3]), 'slowDurationMs': integer(slow_duration[2], 1000), 'slowBasisPoints': -integer(slow['DataA1'], 10000), 'impactMarker': integer(impact[1]), 'impactMarkerDurationMs': integer(impact[2], 1000), 'excludedMarker': rawcode(marker[1]), 'excludedMarkerLevel': integer(marker[2]), 'ancientExceptions': exceptions, 'footEffects': feet, 'sound': sound_key, 'speedNativeFields': speed, 'slowNativeFields': slow, 'spellbookNativeFields': slow_book, 'simulationProfile': {'capture': 'zero-timer-next50ms-CN1-living-friendly-player-owned-nonstructure-marker-zero', 'scan': 'independent50ms-AC3-evaluations1through74-terminal75-no-hit', 'collision': 'pathing-disabled-until-owner-death-or-expiry-restore-true', 'damage': 'colliding-ally-P6I1-current-Centaur-strength-times-captured-rank', 'hitMark': 'shared4332-for3750ms-only-after-nonimmune-admission', 'nativeObserved': False}, 'pendingNativeChecks': ['Original zero timer group capture and per-target75 evaluation phase', 'Original Aasl1000percent speed and minus100percent slow with all other move modifiers', 'Native SetUnitPathing terrain/collision behavior and overlapping Stampedes', 'Original current-strength collision source damage/credit and group enumeration order', 'Original both foot attachments and persistent destroyed-effect/audio lifecycle']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'H000' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or len(feet) != 2:
        raise ValueError('Centaur original tavern or foot attachments changed')
    return {'heroSpec': {'key': 'centaur', 'id': 'H000', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['H000']['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'sequences': original_effect(combat, combat.unit('H000')['model'])['nativeSequences']}, 'explicitSounds': {sound_key: {'paths': [sound], 'source': {'function': 'AF3', 'spatial': False, 'loop': False, 'nativeRuntimeObserved': False}}}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': [value for ability in abilities.values() for value in ability['pendingNativeChecks']]}
