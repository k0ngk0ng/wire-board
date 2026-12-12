import hashlib
import re
import struct

from combat_data import sound_events
from economy_data import integer, rawcode
from extract import slk, string_sections
from hero_data import build_hero


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Bloodseeker original source changed: ' + pattern)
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
                raise ValueError('Bloodseeker original effect has malformed sequences')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Bloodseeker original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def viewer_unit(combat, ident):
    balance = combat.tables['UnitBalance'][ident]
    data = combat.tables['UnitData'][ident]
    graphics = combat.tables['UnitUI'][ident]
    return {'id': ident, 'hp': integer(balance['HP']), 'sight': {'day': integer(balance['sight']), 'night': integer(balance['nsight'])}, 'movementType': data['movetp'], 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'model': None, 'nativeModelField': graphics['file'], 'deathMs': integer(data['death'], 1000), 'nativeFields': {'balance': balance, 'data': data, 'graphics': graphics}}


def original_sound(combat, body, variable):
    declaration = require_match(body, r'set ' + variable + r'=CreateSound\("([^"]+)",(true|false),(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)')
    path = combat.resource(declaration[1].replace('\\\\', '\\'))
    combat.read(path)
    label = require_match(body, r'SetSoundParamsFromLabel\(' + variable + r',"([^"]+)"\)')[1]
    row = None
    for name in ['UnitAckSounds', 'AnimSounds', 'AbilitySounds', 'AmbienceSounds']:
        table = 'UI\\SoundInfo\\' + name + '.slk'
        row = slk(combat.read(table)).get(label)
        if row is not None:
            break
    if row is None:
        raise ValueError('Bloodseeker original sound label missing: ' + label)
    return {'paths': [path], 'source': {'label': label, 'source': table, 'looping': declaration[2] == 'true', 'is3d': declaration[3] == 'true', 'stopOutOfRange': declaration[4] == 'true', 'fadeInMs': integer(declaration[5]), 'fadeOutMs': integer(declaration[6]), 'eax': declaration[7], 'volume': integer(row['Volume']), 'durationMs': integer(require_match(body, r'SetSoundDuration\(' + variable + r',(\d+)\)')[1]), 'nativeFields': row}}


def build_bloodseeker(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['F94', 'FA4', 'FB4', 'FC4', 'FD4', 'FE4', 'FF4', 'FG4', 'FH4', 'FK4', 'FL4', 'FM4', 'FN4', 'FP4', 'FQ4', 'FR4', 'FS4', 'FT4', 'FU4', 'FV4', 'FW4', 'FZ4', 'KA1', 'H21', 'H11', 'H61', 'G21', 'DO1', 'CO1', 'CA1', 'CI1', 'IC1', 'NNI', 'P6I', 'BU1', 'BM1', 'BL1', 'RYI', 'RWI', 'RXI', 'P1I', 'P4I', 'P5I', 'PTI', 'PUI', 'QCI', 'QNI', 'TII', 'I41', 'IO1', 'PJI', 'PZI', 'IA1', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A311', 'A2X9', 'A0I8', 'A0LH']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, definition in abilities.items():
        definition.update({'target': {'A311': 'unit', 'A2X9': 'point', 'A0I8': 'passive', 'A0LH': 'unit'}[ident], 'nativeFunctions': combat.ability_func[ident], 'targetTypes': [value for value in definition['nativeFields']['targs1'].split(',') if value and value != '_'], 'nativeRuntimeObserved': False})
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    excluded_marker = rawcode(require_match(bodies['CO1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient_types = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    proxy = combat.unit(rawcode(require_match(bodies['FP4'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1]))
    rage = abilities['A311']
    duration_base = integer(require_match(bodies['FP4'], r'TriggerRegisterTimerEvent\(t,(\d+)\+SUI,false\)')[1], 1000)
    for level in rage['levels']:
        level['durationMs'] = duration_base + level['rank'] * 1000
    amplification = require_match(bodies['FR4'], r'GetEventDamage\(\)\*\((\d+)\+(\d+)\*SUI\)/(\d+)')
    rage_checks = ['Native missing ANcl Cost/Cast defaults, organic/nonancient admission and FU4 disablehelp139 SPELL_CAST versus SPELL_EFFECT ordering', 'Native HERO/MAGIC true/true settled-event extra matrix, global GYI nested event/death ordering and independent trigger enumeration', 'Native cast-time99999 CO1 snapshot, removed/recycled handles and nonhero actual-killer/neutral ownership healing semantics', 'Native hand,right/hand,left HeadhunterWEAPONSLeft persistent lifetime/release, no script purge and caster/target death overlap']
    rage.update({'costFieldsPresent': ['Cost' + str(rank) in rage['nativeFields'] for rank in range(1, 5)], 'amplificationBaseBasisPoints': integer(amplification[1], 100), 'amplificationPerRankBasisPoints': integer(amplification[2], 100), 'deathHealBasisPoints': integer(require_match(bodies['FR4'], r'UNIT_STATE_MAX_LIFE\)\*([\d.]+)')[1], 10000), 'watcherRadius': integer(require_match(bodies['FP4'], r'GroupEnumUnitsInRange\(g,0,0,(\d+)')[1]), 'excludedMarker': excluded_marker, 'disableHelpKey': integer(require_match(bodies['FU4'], r'\),\((\d+)\)\)\)then')[1]), 'proxy': proxy, 'effects': [original_effect(combat, path, attachment) for path, attachment in re.findall(r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)', bodies['FP4'])], 'healEffect': original_effect(combat, require_match(bodies['FR4'], r'AddSpecialEffectTarget\("([^"]+)"')[1]), 'spellBlockBuffs': shields, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'simulationProfile': {'damage': 'settled-event-extra-normalized-pure-with-native-tuple-retained-and-checkpointed-global-recursion-guard', 'watchers': 'cast-time-co1-living-nonstructure-non-a04r-snapshot', 'missingCost': 'zero-pending-native-default', 'nativeObserved': False}, 'scriptFunctions': ['FP4', 'FQ4', 'FR4', 'FU4', 'CO1', 'NNI', 'P6I'], 'pendingNativeChecks': rage_checks})
    rite = abilities['A2X9']
    formula = require_match(bodies['FM4'], r'P6I\(GVI,GetEnumUnit\(\),1,(\d+)\+(\d+)\*GWI\)')
    for level in rite['levels']:
        level['damageHundredths'] = (integer(formula[1]) + integer(formula[2]) * level['rank']) * 100
    silence_id = rawcode(require_match(bodies['FN4'], r'IA1\(I01,(\d+)\)')[1])
    silence_fields = combat.tables['AbilityData'][silence_id]
    silence_levels = [{'rank': rank, 'durationMs': integer(silence_fields['HeroDur' + str(rank)], 1000), 'unitDurationMs': integer(silence_fields['Dur' + str(rank)], 1000)} for rank in range(1, 5)]
    rite_checks = ['Native ANcl missing Cast field/default order creepheal versus profile channel and three-second trigger/sound/effect ordering', 'Native ANsi DataA8 silence flag,600radius organic/enemy/neutral admission, immunity and B08O purge/native zero-rank SetUnitAbilityLevel behavior', 'Native NORMAL/FIRE true/true matrix and625 CA1 independent script enumeration including mechanical/invisible/air and ancient exceptions', 'Native DestroyEffect Bloodrite and seven StampedeMissileDeath exact MDX lifetime/event audio plus IG/OG positional attenuation']
    rite.update({'delayUs': integer(require_match(bodies['FS4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'damageBaseHundredths': integer(formula[1], 100), 'damagePerRankHundredths': integer(formula[2], 100), 'damageRadius': sum(integer(value) for value in require_match(bodies['FN4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+\+\d+)')[1].split('+')), 'fogRadius': integer(require_match(bodies['FS4'], r'I41\(GetOwningPlayer\(P7I\),3,x,y,(\d+)\)')[1]), 'nativeOrder': rite['nativeFields']['DataF1'], 'profileOrder': rite['order'], 'silence': {'ability': silence_id, 'levels': silence_levels, 'nativeFields': silence_fields, 'nativeFunctions': combat.ability_func[silence_id], 'radius': integer(silence_fields['Area1']), 'disableFlags': integer(silence_fields['DataA1']), 'buff': buff_data(combat, silence_fields['BuffID1']), 'nativeEffect': original_effect(combat, combat.ability_func[silence_id]['Effectart']), 'zeroRankProfile': 'rank1-pending-native-set-level-zero'}, 'proxy': proxy, 'excludedMarker': excluded_marker, 'ancientExceptions': ancient_types, 'castEffect': original_effect(combat, require_match(bodies['FS4'], r'AddSpecialEffect\("([^"]+)"')[1]), 'impactEffect': original_effect(combat, require_match(combat.jass, r'string GXI="([^"]+)"')[1]), 'impactOffsets': [[0, 0], [200, 0], [200, -200], [200, 200], [-200, -200], [0, 200], [-200, 200]], 'soundKeys': {'cast': 'bloodseekerRiteCast', 'impact': 'bloodseekerRiteImpact'}, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'damage': 'live-rank-at-resolution-normalized-magical625-script-enumeration', 'silence': 'independent-native600organic-filter-and-source3to6second-duration', 'nativeObserved': False}, 'scriptFunctions': ['FM4', 'FN4', 'FS4', 'FT4', 'CA1', 'CI1', 'P6I'], 'pendingNativeChecks': rite_checks})
    thirst = abilities['A0I8']
    aura_ids = [rawcode(value) for value in re.findall(r'set GAI\[\d+\]=(\d+)', bodies['KA1'])]
    damage_ids = [rawcode(value) for value in re.findall(r'set BS\[\d+\]=(\d+)', bodies['main'])]
    aura_abilities = [{'id': ident, 'moveBasisPoints': integer(combat.tables['AbilityData'][ident]['DataA1'], 10000), 'nativeFields': combat.tables['AbilityData'][ident]} for ident in aura_ids]
    damage_abilities = [{'id': ident, 'damageHundredths': integer(combat.tables['AbilityData'][ident]['DataA1'], 100), 'nativeFields': combat.tables['AbilityData'][ident]} for ident in damage_ids]
    if len(aura_abilities) != 20 or len(damage_abilities) != 9:
        raise ValueError('Bloodseeker original Thirst native ability arrays changed')
    detection_id = rawcode(require_match(bodies['FF4'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    viewer = viewer_unit(combat, rawcode(require_match(bodies['FK4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    hidden_keys = [integer(value) for value in re.findall(r'\(\((\d+)\)\)', bodies['BM1'])]
    movement_keys = [integer(value) for value in re.findall(r'\(\((\d+)\)\)', bodies['P1I'])]
    thirst_checks = ['Native AEev absent DataA evasion default and AIde A214 absent DataA default remain unresolved rather than assumed zero', 'Native binary32 missing-health aggregate versus exact-rational deterministic E01 truncation and0.25second first-learn registration/illusion edge cases', 'Native Aasl DataA self-only movement stacking and original irregular GAI array including duplicate A2UL16/17 add-remove ordering', 'Native AItb DataA3 Bdet true sight, BU1/B00T/B00L interactions, shared global per-owner GGI/GFI across multiple Bloodseekers and o02C killed vision persistence', 'Native o02B100flying sight FD4 every40ms, BM14420/4421 hiding and FE4 per-player overwritten hero selection', 'Native H21/H11 inferred speed522 cap and FC4/H61 five-ms extra movement threshold0.05, P1I control flags, playable clamp, collision and teleport phase; continuous uncapped speed is a simulation profile']
    thirst.update({'kind': 'passive', 'evasionFieldsPresent': ['DataA' + str(rank) in thirst['nativeFields'] for rank in range(1, 5)], 'periodUs': integer(require_match(bodies['FK4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'visionPeriodUs': 40000, 'movementPeriodUs': 5000, 'radius': sum(integer(value) for value in require_match(bodies['FW4'], r'GroupEnumUnitsInRange\(g,GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+\+\d+)')[1].split('+')), 'maximumStacks': integer(require_match(bodies['FW4'], r'IMinBJ\(R2I\(FJ4/(\d+)\),(\d+)\)')[2]), 'damagePerStackHundredths': integer(require_match(bodies['FV4'], r'G21\(P7I,E01\*(\d+)\)')[1], 100), 'visionEntryBasisPoints': integer(require_match(bodies['FH4'], r'set JC3=([\d.]+)')[1], 10000), 'invisibleExitBasisPoints': 1500, 'auraAbilities': aura_abilities, 'damageAbilities': damage_abilities, 'buff': buff_data(combat, 'B05R'), 'viewer': viewer, 'lostVisionViewer': viewer_unit(combat, 'o02C'), 'detection': {'ability': detection_id, 'buff': combat.tables['AbilityData'][detection_id]['BuffID1'], 'nativeFields': combat.tables['AbilityData'][detection_id], 'blockedBuffs': ['B00T', 'B00L']}, 'invisibilityAbilities': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['BU1'])], 'hiddenIntegerKeys': hidden_keys, 'movementBlockedIntegerKeys': movement_keys, 'nativeIntegerKey': integer(require_match(bodies['FW4'], r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]), 'speedGateAbility': rawcode(require_match(bodies['FW4'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1]), 'speedGateMinimumStacks': 5, 'nativeSpeedCap': 522, 'excludedMarker': excluded_marker, 'ancientExceptions': ancient_types, 'simulationProfile': {'stacks': 'exact-rational-missing-life-sum-truncated-only-at-E01-boundary', 'nativeAura': 'literal-GAI-add-remove-order-including-duplicate16-removal-and-native-rank1-fields', 'reveal': 'source100radius-flying-viewer-and-marker-bound-true-sight-profile', 'movement': 'continuous-inferred-uncapped-speed-on50ms-authority-frames-native5ms-pathing-pending', 'missingEvasion': 'no-extra-evasion-pending-native-default', 'missingA214Armor': 'no-extra-armor-pending-native-default', 'nativeObserved': False}, 'scriptFunctions': ['FC4', 'FD4', 'FE4', 'FF4', 'FG4', 'FH4', 'FK4', 'FL4', 'FV4', 'FW4', 'FZ4', 'KA1', 'H21', 'H11', 'H61', 'G21', 'DO1', 'BU1', 'BM1', 'P1I'], 'pendingNativeChecks': thirst_checks})
    rupture = abilities['A0LH']
    marker = rawcode(require_match(bodies['FA4'], r'IA1\(P8I,(\d+)\)')[1])
    removed = [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['F94'])]
    rupture_checks = ['Native ANcl200ms Cast versus actual effect-frame windup, native target classes/debris/magic-immune ultimate exception and NNI shield ordering', 'Native250ms binary32 distance and strict1300teleport/5damage effect thresholds versus fixed256 integer hundredths floor profile', 'Native P6I6 SetUnitState minimum1HP, strict<2HP purge and caster-owner e00E lethal100million NORMAL damage matrix/actual-killer credit and invulnerability', 'Native grave2485 current-life-minus2HP, BL1boolean509/Avul, RWI/RXI raw-type gates and removed/dead-handle cleanup', 'Native old counter>48 executes50th sample at12.5seconds, duplicate A0IH/B08L marker ownership and chest/origin destroyed blood model lifetime; profile StormBolt is not a script launch']
    rupture.update({'periodUs': integer(require_match(bodies['FA4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'distanceCoefficientBasisPointsPerRank': integer(require_match(bodies['F94'], r'VZ3=([\d.]+)\*SUI\*d')[1], 10000), 'teleportThreshold': integer(require_match(bodies['F94'], r'if d>(\d+)')[1]), 'bloodThresholdHundredths': integer(require_match(bodies['F94'], r'if VZ3>(\d+)')[1], 100), 'expireAfterOldCounter': 4 * integer(require_match(bodies['F94'], r'KO2>4\*\((\d+)\)')[1]), 'markerAbility': marker, 'markerFields': combat.tables['AbilityData'][marker], 'buff': buff_data(combat, removed[1]), 'graveKey': 2485, 'graveMinimumLifeHundredths': 200, 'lifeLossMinimumHundredths': 100, 'executeBelowHundredths': 200, 'executeRemoveAbilities': [rawcode(require_match(bodies['P6I'], r'UnitRemoveAbility\(P8I,(\d+)\)')[1])], 'executeDamageProfile': {'attackType': 'ATTACK_TYPE_MELEE', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': False, 'damage': 100000000}, 'excludedScriptUnitTypes': [rawcode(value) for name in ['RWI', 'RXI'] for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies[name])], 'blockedBooleanKey': integer(require_match(bodies['BL1'], r'\),\((\d+)\)')[1]), 'blockedAbility': rawcode(require_match(bodies['BL1'], r'GetUnitAbilityLevel\(u,(\d+)\)')[1]), 'castEffect': original_effect(combat, require_match(bodies['FA4'], r'AddSpecialEffectTarget\("([^"]+)"')[1], 'chest'), 'bloodEffect': original_effect(combat, require_match(bodies['F94'], r'AddSpecialEffectTarget\("([^"]+)"')[1]), 'proxy': proxy, 'spellBlockBuffs': shields, 'initialDamageApplied': False, 'scriptProjectileLaunched': False, 'unusedInitialFormula': require_match(bodies['FA4'], r'local real PAI=([^\n]+)')[1], 'nativeProjectileProfile': combat.ability_func['A0LH'], 'simulationProfile': {'damage': 'direct-life-setter-no-normal-damage-event-fixed256distance-floor-hundredths-then-native-owner-proxy-execute', 'duration': '50quarter-second-evaluations-old-counter-strict-greater-than48', 'projectile': 'none-source-script-does-not-launch-profile-missile', 'nativeObserved': False}, 'scriptFunctions': ['F94', 'FA4', 'FB4', 'P6I', 'BL1', 'RYI', 'RWI', 'RXI', 'NNI'], 'pendingNativeChecks': rupture_checks})
    native_target_rules = string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
    native_target_rules.update(combat.misc)
    rupture['nativeTargetRules'] = {key: native_target_rules[key] for key in ['MagicImmunesResistUltimates', 'MagicImmunesResistDamage', 'MagicImmunesResistLeech']}
    rupture['magicImmuneTargetsAllowed'] = rupture['minHeroLevel'] > 1 and integer(native_target_rules['MagicImmunesResistUltimates']) == 0
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hvsh' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Bloodseeker original tavern changed')
    specification = {'key': 'bloodseeker', 'id': 'Hvsh', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['Hvsh']['Buttonpos'].split(',')))}
    build_hero(combat, specification)
    ability_bytes = combat.read('war3map.w3a')
    return {'heroSpec': specification, 'abilities': abilities, 'appearance': {'nativeProfile': combat.func['Hvsh'], 'nativeGraphics': combat.tables['UnitUI']['Hvsh']}, 'explicitSounds': {'bloodseekerRiteCast': original_sound(combat, bodies['main'], 'IG'), 'bloodseekerRiteImpact': original_sound(combat, bodies['main'], 'OG')}, 'sourceObjects': {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': rage_checks + rite_checks + thirst_checks + rupture_checks}
