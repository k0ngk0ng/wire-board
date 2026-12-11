from decimal import Decimal, ROUND_HALF_UP
import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Warlock original source changed: ' + pattern)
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
                raise ValueError('Warlock original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Warlock original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def lightning_data(combat, ident):
    row = slk(combat.read(r'Splats\LightningData.slk'))[ident]
    result = {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}
    if 'TexCoordScale' in row:
        result['uvScaleBasisPoints'] = integer(row['TexCoordScale'], 10000)
    return result


def evaluation_counter_profile():
    return {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}


def execution_counter_profile():
    return {'initial': 0, 'incrementBeforeAction': True, 'observed': False, 'staticVerified': True, 'phasePending': False, 'counterOffset': 92, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'evidenceIds': ['ev_138590a1b647a3549629d12aabeb82e312619d390c8016c2c94b08b68f052de1', 'ev_4bf245ced26387be610c85c19deb1c935bc246f82e76b12cb5e06034709db964', 'ev_abafc4cfc5a97a794e6268aa042f30fa7488e08409fa38bd581d17a15dbdf4d9']}


def rounded_basis_points(value):
    return int((Decimal(str(value)) * 10000).to_integral_value(rounding=ROUND_HALF_UP))


def build_warlock(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['ZU5', 'ZK5', 'ZL5', 'ZM5', 'ZN5', 'ZP5', 'ZQ5', 'ZR5', 'AU1', 'AQ1', 'A41', 'QCI', 'QDI', 'V15', 'VO5', 'V25', 'V35', 'QUI', 'ZJ5', 'ZY5', 'ZX5', 'ZW5', 'ZV5', 'ZZ5', 'V45', 'V55', 'V65', 'V75', 'V85', 'V95', 'VA5', 'NF1', 'P6I', 'PJI', 'IA1', 'CA1', 'CI1', 'NNI', 'U5I', 'UGI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['E01C']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    magic_profile = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    excluded_marker = rawcode(require_match(bodies['ZQ5'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient_types = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    bonds = abilities['A0J5']
    additional = integer(require_match(bodies['ZU5'], r'exitwhen i>\((\d+)\+SUI\)')[1])
    for level in bonds['levels']:
        level['maximumTargets'] = additional + level['rank']
    marker_id = rawcode(require_match(bodies['ZL5'], r'IA1\(GetEnumUnit\(\),\((\d+)\)\)')[1])
    marker_row = combat.tables['AbilityData'][marker_id]
    thresholds = require_match(bodies['ZP5'], r'GetEventDamage\(\)>(\d+) and GetEventDamage\(\)<(\d+)')
    link_call = require_match(bodies['ZN5'], r'UGI\("(\w+)",GetUnitX\(ZS5\),GetUnitY\(ZS5\),GetUnitX\(ZT5\),GetUnitY\(ZT5\),([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    link = lightning_data(combat, link_call[1])
    link.update({'scriptColorBasisPoints': [integer(link_call[index], 10000) for index in range(2, 6)], 'scriptDurationMs': integer(link_call[6], 1000)})
    effect_path = require_match(bodies['ZU5'], r'local string VI5="([^"]+)"')[1]
    radius = require_match(bodies['ZU5'], r'GetUnitY\(P8I\),(\d+)\+(\d+),QL1')
    bond_checks = ['Native ANcl primary nonancient/ground/air/immunity/spell-block admission versus unguarded ZK5/ZU5script, ZQ5visible725center/collision enumeration and AU1nearest-to-original-primary tie order', 'Native normalized EVENT_UNIT_DAMAGED timing before LIFE subtraction, per-recipient current-victim LIFE resampling and quarter-share f32/health quantization at strict10/6000thresholds', 'Native A41direct LIFE/max1versus strict-less P6I3real damage/kill-credit/immunity/invulnerability, own-trigger Disable/Enable and independent overlapping trigger causal order', 'Native Bonds/Grave registration order and same-event LIFE mutation, target/caster death/removed units, no-buff-guard fixed25second membership and shared A0P2cleanup', 'Native CurseTarget overhead25second target-death effect release, CLPB7000/1000/9000/10000color300mslightning and original render/audio lifecycle']
    bonds.update({'target': 'unit', 'kind': 'active', 'durationMs': integer(require_match(bodies['ZU5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'captureRadius': integer(radius[1]) + integer(radius[2]), 'selection': 'nearest-to-original-primary', 'damageShareBasisPoints': integer(require_match(bodies['ZR5'], r'local real PAI=([\d.]+)\*GetEventDamage')[1], 10000), 'eventDamageExclusiveHundredths': [integer(value, 100) for value in thresholds.groups()], 'recipientLifeExclusiveHundredths': integer(require_match(bodies['ZR5'], r'GetUnitState\(GetEnumUnit\(\),UNIT_STATE_LIFE\)>(\d+)')[1], 100), 'minimumLifeHundredths': integer(require_match(bodies['A41'], r'QDI\(GetUnitState\(u,UNIT_STATE_LIFE\)-d,(\d+)\)')[1], 100), 'samplesVictimLifePerRecipient': 'QCI(PAI,GetUnitState(GetTriggerUnit(),UNIT_STATE_LIFE))' in bodies['ZR5'], 'lethalBranchStrictLess': 'GetUnitState(GetEnumUnit(),UNIT_STATE_LIFE)<PAI' in bodies['ZR5'], 'suppressesOwnTriggerOnly': 'call DisableTrigger(t)' in bodies['ZP5'] and 'call EnableTrigger(t)' in bodies['ZP5'], 'normalBranch': 'direct-life-subtract-floor-one', 'scriptHasSpellBlockGuard': 'NNI' in bodies['ZU5'] + bodies['ZK5'], 'markerAbility': marker_id, 'markerNativeFields': marker_row, 'buff': buff_data(combat, marker_row['BuffID1']), 'excludedMarker': excluded_marker, 'effect': original_effect(combat, effect_path, 'overhead'), 'lightning': link, 'lethalDamageProfile': {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'simulationProfile': {'lifeStage': 'full-normalized-pre-life-event-local-context-and-per-recipient-current-LIFE', 'nested': 'per-checkpoint-bond-disabled-state-restored-in-finally-real-lethal-events-only', 'enumeration': 'nearest-original-primary-fixed256-distance-stable-unit-id-ties', 'quantization': 'floor-quarter-event-damage-to-integer-hundredths-before-LIFE-comparisons', 'crossHeroRegistrationOrderObserved': False, 'nativeObserved': False}, 'scriptFunctions': ['ZU5', 'ZK5', 'ZL5', 'ZM5', 'ZN5', 'ZP5', 'ZQ5', 'ZR5', 'AU1', 'AQ1', 'A41', 'QCI', 'QDI', 'P6I', 'U5I', 'UGI'], 'pendingNativeChecks': bond_checks})
    word = abilities['A0AS']
    amount = require_match(bodies['V15'], r'P6I\(P7I,P8I,1,SUI\*(\d+)\+(\d+)\)')
    for level in word['levels']:
        level['amountHundredths'] = integer(amount[1], 100) * level['rank'] + integer(amount[2], 100)
    word_markers = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', bodies['V25'])]
    word_effects = re.findall(r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)', bodies['V25'])
    variants = {key: {'markerAbility': ident, 'nativeFields': combat.tables['AbilityData'][ident], 'buff': buff_data(combat, combat.tables['AbilityData'][ident]['BuffID1']), 'effect': original_effect(combat, art[0], art[1])} for key, ident, art in zip(['heal', 'damage'], word_markers, word_effects)}
    word_checks = ['Native ANcl ally/enemy/self/ground/air/immunity admission and enemy-only NNIcondition creation versus cast resource/order timing', 'Native one-second event1..11versus event12cleanup, current A0ASrank including0, initial ally branch capture, target-death cleanup and caster-death/purge/overlap timers', 'Native P6I1damage and QUIhealing/maxLIFE cap quantization, no attack-dispel and shared A0P0/B073orA17K/B0APmarker removal', 'Native Staff_Sanctuary_Target chest versus VoodooAuraTarget overhead birth/stand/death attachment/audio and effect destruction order']
    word.update({'target': 'unit', 'kind': 'active', 'periodMs': integer(require_match(bodies['V25'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'cleanupAfterEvaluation': integer(require_match(bodies['V15'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'readsCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['V15'] + bodies['VO5'], 'immediateEvaluate': 'call TriggerEvaluate' in bodies['V25'], 'branchCapturedAtEffect': 'IsUnitAlly' in bodies['V25'] and 'IsUnitAlly' not in bodies['V15'] + bodies['VO5'], 'enemySpellBlockOnly': 'elseif NNI(GetSpellTargetUnit())==false then' in bodies['V25'], 'targetDeathCleanup': 'EVENT_UNIT_DEATH' in bodies['V25'], 'rankZeroAmountHundredths': integer(amount[2], 100), 'perRankAmountHundredths': integer(amount[1], 100), **variants, 'nativeDamageProfile': magic_profile, 'evaluationCounterProfile': evaluation_counter_profile(), 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'simulationProfile': {'timers': 'one-second-cadence-no-immediate-pulse-eleven-applications-and-twelve-second-script-cleanup', 'rankAndRelation': 'current-rank-per-tick-and-captured-initial-ally-branch', 'nativeObserved': False}, 'scriptFunctions': ['V15', 'VO5', 'V25', 'V35', 'QUI', 'NNI', 'P6I'], 'pendingNativeChecks': word_checks})
    upheaval = abilities['A06P']
    slow_id = rawcode(require_match(bodies['ZW5'], r'IA1\(I01,\((\d+)\)\)')[1])
    slow_row = combat.tables['AbilityData'][slow_id]
    slow_levels = [{'rank': rank, 'moveSlowBasisPoints': rounded_basis_points(slow_row['DataA' + str(rank)]), 'attackSlowBasisPoints': rounded_basis_points(slow_row.get('DataB' + str(rank), 0)), 'durationMs': integer(slow_row['HeroDur' + str(rank)], 1000)} for rank in range(1, integer(slow_row['levels']) + 1)]
    upheaval_proxy = combat.unit(rawcode(require_match(bodies['ZJ5'], r'CreateUnit\(GetOwningPlayer\(SFI\),\((\d+)\),')[1]))
    upheaval_checks = ['Native AHbz16waves/Cast1one-second cast phase and native channel/endcast lifetime versus source500ms actions, final event/Eval>32fallback and post-flush null-caster PJI', 'Native ZV5enemy/life>1/nonstructure/noA04R675geometry, native Aslo air/mechanical/immunity admission and no visibility/ancient script filters', 'Native action ExecCount integer-times-current-rank-divide2, SetUnitAbilityLevel0/over12default/cap behavior, A0JEnative f32-to-basis-point quantization and three-second refresh/purge/linger', 'Native any-caster SPELL_ENDCAST interruption, source owner death/removed handle, e01G10scaleSpiritWalkerChange934msbirth restarts and100msKillUnit death/audio']
    upheaval.update({'target': 'point', 'kind': 'active', 'periodMs': integer(require_match(bodies['ZJ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'scriptRadius': integer(require_match(bodies['ZX5'], r'GetUnitY\(I01\),(\d+),QL1')[1]), 'cleanupAfterEvaluation': integer(require_match(bodies['ZY5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'channelDurationMs': integer(upheaval['nativeFields']['DataA1']) * integer(upheaval['nativeFields']['Cast1'], 1000), 'readsCurrentRank': 'GetUnitAbilityLevel(SFI,' in bodies['ZY5'], 'immediateExecution': 'call TriggerExecute' in bodies['ZJ5'] or 'call ZY5(' in bodies['ZJ5'], 'slowLevelDivisor': integer(require_match(bodies['ZY5'], r'GetUnitAbilityLevel\(SFI,\(\d+\)\)/(\d+)')[1]), 'slow': {'ability': slow_id, 'nativeFields': slow_row, 'levels': slow_levels, 'buff': buff_data(combat, slow_row['BuffID1'])}, 'proxy': upheaval_proxy, 'proxyEffect': original_effect(combat, upheaval_proxy['model']), 'evaluationCounterProfile': evaluation_counter_profile(), 'executionCounterProfile': execution_counter_profile(), 'anyCasterEndcastStops': 'TriggerRegisterUnitEvent(t,SFI,EVENT_UNIT_SPELL_ENDCAST)' in bodies['ZJ5'], 'fallbackCasterReadAfterFlush': bodies['ZY5'].index('call FlushChildHashtable', bodies['ZY5'].index('elseif GetTriggerEvalCount')) < bodies['ZY5'].index('call PJI'), 'excludedMarker': excluded_marker, 'simulationProfile': {'channel': 'native16wave-times-one-second-field-endcast-before-kit-timer-on50ms-frames31actions', 'fallback': 'event33at16500ms-kills-proxy-after32actions-post-flush-caster-load-null', 'abilityLevel': 'native-default-one-for-zero-and-clamp-through12-profile-pending-native-setter-proof', 'quantization': 'native-f32-data-to-nearest-basis-point-before-comparison', 'nativeObserved': False}, 'scriptFunctions': ['ZJ5', 'ZY5', 'ZX5', 'ZW5', 'ZV5', 'ZZ5', 'PJI'], 'pendingNativeChecks': upheaval_checks})
    rain = abilities['S008']
    upgraded_id = rawcode(require_match(bodies['VA5'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for spell, ident in [(rain, 'S008'), (upgraded, upgraded_id)]:
        row = combat.tables['AbilityData'][ident]
        for level in spell['levels']:
            suffix = str(level['rank'])
            level.update({'unitId': row['UnitID' + suffix], 'summonDurationMs': integer(row['DataB' + suffix], 1000), 'impactDelayMs': integer(row['DataC' + suffix], 1000), 'nativeImpactDamageFieldPresent': 'DataA' + suffix in row, 'nativeImpactDamageHundredths': integer(row.get('DataA' + suffix, 0), 100)})
    unit_ids = [level['unitId'] for spell in [rain, upgraded] for level in spell['levels']]
    units = {ident: combat.unit(ident) for ident in unit_ids}
    for ident, definition in units.items():
        definition['deathMs'] = integer(combat.tables['UnitData'][ident].get('death', 0), 1000)
    fist_levels = []
    for ident in unit_ids[:3]:
        ability_id = next(value for value in units[ident]['nativeAbilityIds'] if combat.tables['AbilityData'][value]['code'] == 'Awar')
        row = combat.tables['AbilityData'][ability_id]
        fist_levels.append({'ability': ability_id, 'chanceBasisPoints': integer(row['DataA1'], 100), 'damageHundredths': integer(row['DataB1'], 100), 'fullRadius': integer(row['DataC1']), 'halfRadius': integer(row['DataD1']), 'nativeFields': row, 'nativeFunctions': combat.ability_func[ability_id], 'targetTypes': row['targs1'].split(',')})
    resistance_id = next(value for value in units[unit_ids[0]]['nativeAbilityIds'] if combat.tables['AbilityData'][value]['code'] == 'AIsr')
    resistance_row = combat.tables['AbilityData'][resistance_id]
    hero_number = str(int.from_bytes(b'E01C', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'S008,' + upgraded_id:
        raise ValueError('Warlock original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    immolation_amount = require_match(bodies['V45'], r'P6I\(W6I,GetEnumUnit\(\),1,(\d+)\+(\d+)\*W7I\)')
    immolation_art = require_match(bodies['V45'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"\)')
    rain_checks = ['Native AUin one-second DataCimpact and one-second stun600organic/ground/ancient/immunity target matrix, absent DataA1..3native default and source no invented impact damage profile', 'Native native60second summoned lifecycle/placement/control/owner death, six original ancient/resistant-skin unit stats, normal/Scepter collision/bounty/regen and InfernalBirth3133msversus Infernal2366msbirth/death sequences', 'Native V75unit-created registration scope, V55one-second325CA1immolation30/40/50magic owner-independent aura and native ImmolationDamage head/audio destroy timing', 'Native Awar initialized1815PRD exact installation/reset/channel40seed lifecycle, eligibility/target/attack-miss phase,100/150/200damage type300area matrix and source slam animation fallback', 'Native A03AAIsr33percent resistance/absent-flat default, stacking with item/hero resistance, removal/purge and ACrkResistantSkin target/duration matrix', 'Native A1UT/A1USScepter replacement acquisition/loss/current rank,300msV85proxy cast versus native impact/order timing, captured target/caster origin and hero-only recursion prevention']
    rain.update({'target': 'point', 'kind': 'active', 'birthEffect': original_effect(combat, combat.ability_func['S008']['Effectart']), 'immolation': {'registrationScope': 'all-six-original-unit-types-entering-world' if 'TriggerRegisterEnterRectSimple(t,GetWorldBounds())' in bodies['NF1'] else 'unverified', 'periodMs': integer(require_match(bodies['V65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'radius': integer(require_match(bodies['V55'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'damageBaseHundredths': integer(immolation_amount[1], 100), 'damagePerRankHundredths': integer(immolation_amount[2], 100), 'damageHundredths': [integer(immolation_amount[1], 100) + integer(immolation_amount[2], 100) * rank for rank in range(1, 4)], 'nativeDamageProfile': magic_profile, 'effect': original_effect(combat, immolation_art[1], immolation_art[2]), 'excludedMarker': excluded_marker, 'allowedAncientTypes': ancient_types}, 'flamingFists': {'levels': fist_levels, 'nativeRuntimeObserved': False, 'nativeRandom': {'nativeClass': 'CAbilityWarStomp', 'coefficientBasisPoints': 1815, 'drawScale': 8388608, 'channel': 40, 'comparison': 'less-than-or-equal', 'counterOffset': 136, 'constructorCounterInitial': 0, 'initializedCounterInitial': 1, 'counterResetOnSuccess': 1, 'counterIncrementOnFailure': 1, 'staticVerified': True, 'installationLifecyclePending': True, 'nativeObserved': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'evidenceIds': ['ev_52751464877e191744abed69095c853bc8d3f6c4fd4cf74d9d3c27eaa0c8b4cd', 'ev_6360cacfcba0934b108ca8b73ff83f26c94e30b016251daad8aa3921dac195a1', 'ev_11df85d6eaf4d5347113b4a9e805ea1773f090ad35aff80395d73df06a665a8a', 'ev_3970e9c49d022b64ead2dcc2d0cd89fa5b6d004da42b67af2d697f08a678d270']}, 'simulationProfile': {'chance': 'static-native-prd1815-initialized-one-f32-inclusive23bit', 'randomStream': 'deterministic-shared-u32-low23-native-channel40-state-pending', 'phase': 'landed-primary-hit-owner-hook-after-weapon-damage', 'damageType': 'pure-profile', 'nativeRngVerified': True, 'nativeSeedChannelObserved': False, 'nativeDamageTypeVerified': False, 'nativePhaseVerified': False, 'nativeObserved': False}}, 'spellResistance': {'ability': resistance_id, 'nativeFields': resistance_row, 'resistanceBasisPoints': integer(resistance_row['DataB1'], 10000), 'flatFieldPresent': 'DataA1' in resistance_row}, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1], 'secondCastDelayMs': integer(require_match(bodies['V95'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'secondCastReadsCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['V85'], 'secondCastHeroOnly': 'IsUnitType(GetTriggerUnit(),UNIT_TYPE_HERO)==true' in bodies['VA5'], 'proxy': combat.unit(rawcode(require_match(bodies['V85'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))}, 'simulationProfile': {'impact': 'native-DataC-one-second-deadline-with-original-absent-DataA-zero-profile-pending-native-default', 'summons': 'real-controlled-original-units-sixty-second-individual-lifetimes-and-source-owned-immolation', 'scepter': 'one300ms-delayed-native-proxy-offer-current-upgraded-rank-with-captured-point-and-origin', 'nativeObserved': False}, 'scriptFunctions': ['V45', 'V55', 'V65', 'V75', 'V85', 'V95', 'VA5', 'CA1', 'CI1', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': rain_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E01C' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Warlock original tavern changed')
    profile = combat.func['E01C']
    graphics = combat.tables['UnitUI']['E01C']
    return {'heroSpec': {'key': 'warlock', 'id': 'E01C', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': units, 'appearance': {'properNames': [clean(value) for value in combat.strings['E01C']['Propernames'].split(',')], 'vertexColor': [integer(graphics[channel]) for channel in ['red', 'green', 'blue']], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': profile, 'nativeGraphics': graphics}, 'sourceObjects': source_objects, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': bond_checks + word_checks + upheaval_checks + rain_checks}
