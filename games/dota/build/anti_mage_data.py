import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Anti-Mage original script changed: ' + pattern)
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
                raise ValueError('Anti-Mage original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Anti-Mage original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def proxy_data(combat, ident):
    balance = combat.tables['UnitBalance'][ident]
    return {'id': ident, 'hp': integer(balance['HP']), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'unitTypes': [], 'targetTypes': combat.tables['UnitData'][ident]['targType'].split(','), 'movementType': combat.tables['UnitData'][ident]['movetp'], 'nativeData': combat.tables['UnitData'][ident], 'nativeBalance': balance, 'nativeModel': combat.tables['UnitUI'][ident]['file']}


def real32(value):
    return struct.unpack('<f', struct.pack('<f', float(value)))[0]


def build_anti_mage(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['QN2', 'QM2', 'QS2', 'WZ1', 'DD1', 'DB1', 'C51', 'CI1', 'U72', 'U62', 'U32', 'U82', 'WV1', 'ON1', 'OM1', 'G2O', 'EF1', 'NNI', 'P6I', 'main', 'IA1', 'IC1', 'ZBO']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A022', 'AEbl', 'A0KY', 'A2WE']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    feedback = abilities['A022']
    row = combat.tables['AbilityData']['A022']
    for level in feedback['levels']:
        suffix = str(level['rank'])
        level.update({'unitManaBurn': integer(row['DataA' + suffix]), 'unitDamageBasisPoints': integer(row['DataB' + suffix], 10000), 'heroManaBurn': integer(row['DataC' + suffix]), 'heroDamageBasisPoints': integer(row['DataD' + suffix], 10000)})
    feedback_checks = ['Native Afbk orb priority, critical/lifesteal/illusion behavior and same-hit versus separate damage event grouping', 'Native Afbk mana debit, source attribution, mana-bearing mechanical/building/summoned admission and magic immunity', 'Native Feedback impact attachment, original model lifetime and mana/health fractional rounding']
    feedback.update({'target': 'passive', 'kind': 'passive', 'effect': original_effect(combat, combat.ability_func['A022']['Specialart']), 'nativeSummonedAttackDamage': [integer(row.get('DataE' + str(rank), 0)) for rank in range(1, 5)], 'damageProfile': {'attackType': 'hero', 'nativeAttackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': False}, 'simulationProfile': {'damage': 'accepted-primary-hit-separate-physical', 'rounding': 'burned-mana-hundredths-times-native-basis-points-floored-once', 'immunity': 'no-mana-burn-or-feedback-damage', 'nativeObserved': False}, 'scriptFunctions': ['ZBO'], 'pendingNativeChecks': feedback_checks})
    blink = abilities['AEbl']
    row = combat.tables['AbilityData']['AEbl']
    for level in blink['levels']:
        suffix = str(level['rank'])
        level.update({'maxRange': integer(row['DataA' + suffix]), 'minRange': integer(row['DataB' + suffix]), 'nativeDurationMs': integer(row['Dur' + suffix], 1000)})
    shadow_id = rawcode(require_match(bodies['U72'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    shadow = combat.unit(shadow_id)
    values = require_match(bodies['U32'], r'R2I\(\(\(([\d.]+)-([\d.]+)\)/([\d.]+)\)/([\d.]+)\)')
    evaluations = int(real32(real32(real32(real32(values[1]) - real32(values[2])) / real32(values[3])) / real32(values[4])))
    initial_alpha = integer(require_match(bodies['U62'], r'SetUnitVertexColor\(I01,255,255,255,(\d+)\)')[1])
    alpha_multiplier = require_match(bodies['U32'], r'R2I\(\(255/R2O\)\*([\d.]+)\)')[1]
    shadow.update({'sequence': require_match(bodies['U72'], r'SetUnitAnimation\(I01,"([^"]+)"\)')[1], 'initialAlpha': initial_alpha, 'heroInitialAlpha': integer(require_match(bodies['U62'], r'SetUnitVertexColor\(SFI,255,255,255,(\d+)\)')[1]), 'periodMs': integer(require_match(bodies['U62'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'evaluations': evaluations, 'alphaStep': int(real32(real32(initial_alpha) / real32(evaluations))), 'heroAlphaStep': int(real32(real32(real32(255) / real32(evaluations)) * real32(alpha_multiplier))), 'timeScaleMilli': integer(require_match(bodies['U62'], r'SetUnitTimeScale\(I01,([\d.]+)\)')[1], 1000), 'removeAfterMs': integer(require_match(bodies['U72'], r'ON1\(I01,([\d.]+)\)')[1], 1000), 'removal': 'RemoveUnit', 'addedAbilities': [rawcode(value) for value in re.findall(r'call IA1\(I01,(\d+)\)', bodies['U72'])], 'heroTemporaryAbility': rawcode(require_match(bodies['U72'], r'call IA1\(SFI,(\d+)\)')[1]), 'nativeVertexColor': [255, 255, 255], 'nativeModelScale': combat.tables['UnitUI'][shadow_id]['modelScale']})
    blink_checks = ['Native AEbl minimum/maximum range, blocked terrain/collision resolution and400ms duration relative to SPELL_EFFECT/relocation', 'Native blink disjoint admission, physical/native versus scripted projectile handling and zero-distance casts', 'Native U72 SPELL_CAST shadow creation, cancellation/death and U62 effect coordinates relative to native movement', 'Native U32 float32 R2I arithmetic,30ms rendering versus50ms simulation sampling, animation and alpha clamp', 'Native h06K pathing/Aeth/Aloc/A04R, shadowsight,5second RemoveUnit and independent model/audio lifecycle']
    blink.update({'target': 'point', 'kind': 'active', 'animation': combat.ability_func['AEbl']['Animnames'], 'shadow': shadow, 'simulationProfile': {'relocation': 'accepted-spell-effect', 'range': 'minimum-maximum-clamped-rounded-fixed256-distance', 'pathing': 'nearest-original-grid-cell', 'shadowOrigin': 'pre-relocation-spell-effect-position', 'nativeObserved': False}, 'scriptFunctions': ['U72', 'U62', 'U32', 'U82', 'WV1', 'ON1', 'OM1'], 'pendingNativeChecks': blink_checks})
    shield = abilities['A0KY']
    row = combat.tables['AbilityData']['A0KY']
    for level in shield['levels']:
        level['damageTakenBasisPoints'] = integer(row['DataE' + str(level['rank'])], 10000)
    branch = require_match(bodies['G2O'], r'GetUnitTypeId\(SFI\)==' + str(int.from_bytes(b'Edem', 'big')) + r' then\nset IB1=(\d+)')
    shield_checks = ['Native AIdd same-code item/hero resistance ordering, strongest item selection, Null Field/Veil and G2O rank restoration', 'Native damage-type applicability, item/hero intermediate fractional rounding and illusion inheritance', 'Native passive Spell Shield data presentation and no active Counterspell ability']
    shield.update({'target': 'passive', 'kind': 'passive', 'inventoryRefresh': {'function': 'G2O', 'ability': rawcode(branch[1]), 'removeThenAdd': 'UnitRemoveAbility(SFI,IB1)\ncall UnitAddAbility(SFI,IB1)' in bodies['G2O'], 'restoresLearnedLevel': 'SetUnitAbilityLevel(SFI,IB1,SUI)' in bodies['G2O']}, 'simulationProfile': {'composition': 'multiplicative-after-standard-hero-and-item-resistance', 'rounding': 'integer-hundredths-floor-after-each-stage', 'nativeObserved': False}, 'scriptFunctions': ['G2O'], 'pendingNativeChecks': shield_checks})
    void = abilities['A2WE']
    coefficient = require_match(bodies['QN2'], r'local real PAI=\(([\d.]+)\+([\d.]+)\*SUI\)\*\(GetUnitState\(P8I,UNIT_STATE_MAX_MANA\)-GetUnitState\(P8I,UNIT_STATE_MANA\)\)')
    stun_factor = integer(require_match(bodies['QN2'], r'DD1\(SFI,P8I,([\d.]+)\*SUI\)')[1], 1000)
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    thresholds = [{'minimumMs': integer(value, 1000), 'rank': integer(rank)} for value, rank in re.findall(r'(?:if|elseif) DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    for level in void['levels']:
        requested = stun_factor * level['rank']
        stun_rank = next((entry['rank'] for entry in thresholds if requested >= entry['minimumMs']), 1)
        level.update({'missingManaDamageBasisPoints': integer(coefficient[1], 10000) + integer(coefficient[2], 10000) * level['rank'], 'requestedStunMs': requested, 'stunMs': integer(stun_row['HeroDur' + str(stun_rank)], 1000)})
    target_effects = [original_effect(combat, path, attachment) for path, attachment in re.findall(r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)', bodies['QN2'])]
    ground_effect = require_match(bodies['QN2'], r'AddSpecialEffect\("([^"]+)",GetUnitX\(P8I\),GetUnitY\(P8I\)\)')
    target_effects.append(original_effect(combat, ground_effect[1]))
    source = require_match(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')
    stun_buff = combat.ability_func[stun_row['BuffID1']]
    stun_art = {'id': stun_row['BuffID1'], **original_effect(combat, stun_buff['Targetart'], stun_buff.get('Targetattach', 'overhead'))}
    if re.search(r'EE1==' + str(int.from_bytes(b'Edem', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Anti-Mage original Scepter support changed')
    radius = require_match(bodies['QN2'], r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition\(function C51\)')
    void_checks = ['Native ANcl universal target admission, magic-immune primary/no-mana targets, NNI effect ordering and follow-through', 'Native DD1 target-owned e00E/A0X6 cast-point, immunity/friendly admission and all-three-ranks250ms DB1 clamping', 'Native P6I1 normal-attack/fire damage type, spell immunity/resistance and source attribution', 'Native GroupEnumUnitsInRange525 collision boundary, C51/CI1 targets and simultaneous death ordering', 'Native four original model effect activation/release, chest/origin anchors and PC spatial sound lifecycle', 'Native EF1 absence of Edem Scepter replacement and version-specific skill identity']
    void.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A2WE']['Animnames'], 'captureAt': 'SPELL_EFFECT-before-enumeration', 'enumerationRadius': integer(radius[1]) + integer(radius[2]), 'excludedMarker': rawcode(require_match(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'stun': {'ability': stun_id, 'rank': 1, 'buff': stun_art, 'proxy': proxy_data(combat, rawcode(source[1])), 'proxyOwner': 'target-owner', 'nativeFields': stun_row, 'thresholds': thresholds}, 'damageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1}, 'scriptEffects': target_effects, 'nativeTargetEffect': original_effect(combat, combat.ability_func['A2WE']['Targetart'], combat.ability_func['A2WE']['Targetattach']), 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'Edem'}, 'simulationProfile': {'damage': 'immediate-captured-deficit-magic-damage', 'stun': 'immediate-target-owned-dd1-allied-stun', 'nativeObserved': False}, 'scriptFunctions': ['QN2', 'QM2', 'QS2', 'WZ1', 'DD1', 'DB1', 'C51', 'CI1', 'NNI', 'P6I', 'EF1', 'main'], 'pendingNativeChecks': void_checks})
    sound = require_match(bodies['main'], r'set PC=CreateSound\("([^"]+)",(true|false),(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    combat.read(sound_path)
    explicit_sounds = {'antiMageManaVoid': {'paths': [sound_path], 'source': {'function': 'main/QN2', 'label': require_match(bodies['main'], r'SetSoundParamsFromLabel\(PC,"([^"]+)"\)')[1], 'durationMs': integer(require_match(bodies['main'], r'SetSoundDuration\(PC,(\d+)\)')[1]), 'looping': sound[2] == 'true', 'is3d': sound[3] == 'true', 'stopWhenOutOfRange': sound[4] == 'true', 'fadeInMs': integer(sound[5]), 'fadeOutMs': integer(sound[6]), 'eax': sound[7], 'volumePercent': integer(require_match(bodies['QN2'], r'PlaySoundOnUnitBJ\(PC,(\d+),P8I\)')[1])}}}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Edem' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Anti-Mage original tavern changed')
    profile = combat.func['Edem']
    return {'heroSpec': {'key': 'antiMage', 'id': 'Edem', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['Edem']['Propernames'].split(',')], 'nativeProfile': profile}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': feedback_checks + blink_checks + shield_checks + void_checks}
