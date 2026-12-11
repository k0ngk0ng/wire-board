import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Dazzle original source changed: ' + pattern)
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
                raise ValueError('Dazzle original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Dazzle original model has no sequence')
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


def build_dazzle(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['FQ5', 'G15', 'GI5', 'G05', 'FU5', 'IJ1', 'ID1', 'NNI', 'GZ5', 'GF5', 'GE5', 'GB5', 'GA5', 'G95', 'G85', 'GV5', 'FG5', 'FM5', 'FV5', 'FH5', 'FZ5', 'FW5', 'FX5', 'G75', 'G65', 'G55', 'G35', 'G25', 'GO5', 'D51', 'OC1', 'OB1', 'CI1', 'DD1', 'DB1', 'P6I', 'U5I', 'UGI', 'U71', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['N01W']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['animation'] = combat.ability_func[ident].get('Animnames', 'spell')
        ability['nativeRuntimeObserved'] = False
    damage_profile = {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    marker = rawcode(require_match(bodies['FH5'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    poison = abilities['A2X6']
    poison_damage = require_match(bodies['G05'], r'local real PAI=([\d.]+)\+([\d.]+)\*SUI')
    for level in poison['levels']:
        level['damagePerTickHundredths'] = integer(poison_damage[1], 100) + integer(poison_damage[2], 100) * level['rank']
    flight = require_match(bodies['G15'], r'IJ1\(GetTriggerUnit\(\),GetSpellTargetUnit\(\),(\d+),"(\w+)",(\d+),true\)')
    period_us = integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    projectile_unit = combat.unit(rawcode(flight[1]))
    slow_id = rawcode(require_match(bodies['FU5'], r'IA1\(I01,\((\d+)\)\)')[1])
    slow_row = combat.tables['AbilityData'][slow_id]
    slow_levels = [{'rank': rank, 'moveSlowBasisPoints': integer(slow_row['DataA' + str(rank)], 10000), 'attackSlowBasisPoints': integer(slow_row.get('DataB' + str(rank), 0), 10000), 'durationMs': integer(slow_row['HeroDur' + str(rank)], 1000)} for rank in range(1, integer(slow_row['levels']) + 1)]
    hidden_id = rawcode(require_match(bodies['G05'], r'IA1\(P8I,\((\d+)\)\)')[1])
    hidden_row = combat.tables['AbilityData'][hidden_id]
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    poison_checks = ['Native ANcl organic/air/immunity target admission, FQ5 effect-time NNI versus native cast/order timing and object9second versus stale tooltip7second rank4cooldown', 'Native first1second timer scheduling, execution3..8six damage attempts versus7second tooltip, and G05current-rank changes including rank0', 'Native IJ1 f32 homing1300speed30ms movement-before-arrival39distance,4422disjoint/dead targets, removed/caster handles and GargoyleMissile native death sequence', 'Native A0NJ Aslo33/66/100percent movement-only slow, DD1A0X6one-second stun admission/refresh/purge/death versus A0OW/B07Idisplay', 'Native e00E proxy ownership/creation/removal, P6I2physical damage rounding/armor/credit and poison overlapping casts/shared ability removal']
    poison.update({'target': 'unit', 'kind': 'active', 'periodMs': integer(require_match(bodies['GI5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'damageAfterExecution': integer(require_match(bodies['G05'], r'if KO2>(\d+) then')[1]), 'cleanupExecution': integer(require_match(bodies['G05'], r'if KO2==(8) then')[1]), 'initialSlowRank': integer(require_match(bodies['GI5'], r'FU5\(P7I,P8I,(\d+)\)')[1]), 'readsCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['G05'], 'immediateExecution': 'TriggerExecute' in bodies['GI5'] or 'call G05(' in bodies['GI5'], 'damageBaseHundredths': integer(poison_damage[1], 100), 'damagePerRankHundredths': integer(poison_damage[2], 100), 'slowSchedule': [[1, 1], [1, 2], [2, 3], [2, 0]], 'slow': {'ability': slow_id, 'nativeFields': slow_row, 'levels': slow_levels, 'buff': buff_data(combat, slow_row['BuffID1'])}, 'stun': {'ability': stun_id, 'durationMs': integer(require_match(bodies['G05'], r'DD1\(P7I,P8I,([\d.]+)\)')[1], 1000), 'nativeFields': stun_row, 'buff': buff_data(combat, stun_row['BuffID1'])}, 'hidden': {'ability': hidden_id, 'nativeFields': hidden_row, 'buff': buff_data(combat, hidden_row['BuffID1'])}, 'projectile': {'unit': projectile_unit, 'effect': original_effect(combat, projectile_unit['model']), 'speed': integer(flight[3]), 'periodUs': period_us, 'stepFixed': integer(flight[3]) * period_us * 256 // 1000000, 'moveBeforeArrivalCheck': bodies['ID1'].index('call SetUnitX') < bodies['ID1'].index('elseif UTI'), 'arrivalWithinOneStep': 'UTI(QJI,QKI,IV1,IW1)<=IH1' in bodies['ID1'], 'disjointKey': integer(require_match(bodies['ID1'], r'\(\((4422)\)\)')[1])}, 'damageProxy': combat.unit(rawcode(require_match(bodies['GI5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])), 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'nativeDamageProfile': damage_profile, 'executionCounterProfile': {'initial': 0, 'incrementBeforeAction': True, 'observed': False, 'staticVerified': True, 'phasePending': False, 'counterOffset': 92, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'evidenceIds': ['ev_138590a1b647a3549629d12aabeb82e312619d390c8016c2c94b08b68f052de1', 'ev_4bf245ced26387be610c85c19deb1c935bc246f82e76b12cb5e06034709db964', 'ev_abafc4cfc5a97a794e6268aa042f30fa7488e08409fa38bd581d17a15dbdf4d9']}, 'simulationProfile': {'timing': 'integer-microsecond-homing-deadlines-retain-logical-impact-and-one-second-cadence-on50ms-frames', 'damageExecutions': [3, 4, 5, 6, 7, 8], 'nativeObserved': False}, 'scriptFunctions': ['FQ5', 'G15', 'GI5', 'G05', 'FU5', 'IJ1', 'ID1', 'NNI', 'DD1', 'DB1', 'P6I', 'U71'], 'pendingNativeChecks': poison_checks})
    grave = abilities['A10L']
    marker_id = rawcode(require_match(bodies['GZ5'], r'IA1\(P8I,(\d+)\)')[1])
    grave_row = combat.tables['AbilityData'][marker_id]
    text = {'periodMs': integer(require_match(bodies['GZ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'firstTimerMs': integer(require_match(bodies['GZ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)\ncall TriggerAddCondition\(t,Condition\(function GA5')[1], 1000), 'cleanupAfterEvaluation': integer(require_match(bodies['GA5'], r'if NPI>(\d+) then')[1]), 'colorRgba': [integer(value) for value in require_match(bodies['G85'], r'SetTextTagColor\(tt,(\d+),(\d+),(\d+),(\d+)\)').groups()], 'height': integer(require_match(bodies['G85'], r'SetTextTagPosUnit\(tt,P8I,(\d+)\)')[1]), 'fontSizeBasisPoints': integer(require_match(bodies['G85'], r'SetTextTagText\(tt,UWI,([\d.]+)\)')[1], 10000), 'lifetimeMs': integer(require_match(bodies['G85'], r'SetTextTagLifespan\(tt,([\d.]+)\)')[1], 1000), 'fadeMs': integer(require_match(bodies['G85'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'velocityHundredThousandths': integer(require_match(bodies['G85'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 100000), 'alliesAndObserversOnly': 'IsUnitAlly(SFI,GetLocalPlayer())or P0I(GetLocalPlayer())' in bodies['G85'], 'evaluationCounterProfile': evaluation_counter_profile()}
    text.update({'fontSizeMillionths': text['fontSizeBasisPoints'] * 100, 'velocityMillionths': [0, text['velocityHundredThousandths'] * 10]})
    grave_checks = ['Native ANcl universal option9ally/self hero admission, magic immunity, spell-effect/order/cost and original5second cleanup versus countdown timer phase', 'Native GF5 EVENT_UNIT_DAMAGED before-life state, GetEventDamage full normalized amount, event-driven same-time389/390accumulator and pre-padding interaction with the statically proven maximum-life cap', 'Native GE5/GB5zero-delay timer ordering, shared243pending overlapping casts, deferred subtract/max1HP versus healing, death/removed handles and enormous physical execute damage', 'Native A21I/B07Dno-buff/death-guard lifecycle,2485independent expiry, DarkHands birth/stand/death timing and purple allied/observer text rendering']
    grave.update({'target': 'unit', 'kind': 'active', 'durationMs': integer(require_match(bodies['GZ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'markerAbility': marker_id, 'markerNativeFields': grave_row, 'buff': buff_data(combat, grave_row['BuffID1']), 'nativeIntegerKey': integer(require_match(bodies['GZ5'], r'\(\((\d+)\)\),\(1\)\)')[1]), 'pendingDamageKey': integer(require_match(bodies['GE5'], r'\(GetHandleId\(P8I\)\),\((\d+)\)')[1]), 'sameTimeKeys': [integer(value) for value in re.findall(r'SaveReal\(LY,\(S5I\),\((\d+)\)', bodies['GZ5'])], 'minimumLifeHundredths': integer(require_match(bodies['GB5'], r'QDI\(GetUnitState\(P8I,UNIT_STATE_LIFE\)-PAI,(\d+)\)')[1], 100), 'effect': original_effect(combat, require_match(bodies['GZ5'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)').group(1), 'overhead'), 'countdown': text, 'lifeFlow': {'stage': 'before-life-subtraction', 'preservesFullDamageEvent': True, 'deferredMinimumLifeHundredths': 100, 'prePaddingLifeCap': 'maximum-life', 'prePaddingLifeCapStaticVerified': True, 'prePaddingLifeCapEvidence': 'ev_60990e2eda3b4301505a9d149b0476a5c1f2bd2a4dee03b60ec2dba87956781f', 'zeroTimer': 'next50ms-frame', 'zeroTimerNativeOrderObserved': False, 'deadUnitDeferredLife': 'no-revival-profile-pending-native-state', 'sameTime': 'one-frame-integer-timestamp-profile-pending-native-clock-granularity', 'nativeObserved': False}, 'simulationProfile': {'timing': 'independent-five-second-protection-and-zero-plus500ms-countdown-deadlines', 'nativeObserved': False}, 'scriptFunctions': ['GZ5', 'GF5', 'GE5', 'GB5', 'GA5', 'G95', 'G85', 'GV5'], 'pendingNativeChecks': grave_checks})
    wave = abilities['A0OR']
    amount = require_match(bodies['FM5'], r'local real PAI=([\d.]+)\+SUI\*([\d.]+)')
    counts = [integer(value) for value in re.findall(r'set FR5=(\d+)', bodies['FM5'])]
    for level, count in zip(wave['levels'], counts):
        level.update({'healHundredths': integer(amount[1], 100) + level['rank'] * integer(amount[2], 100), 'additionalTargets': count})
    heal_call = require_match(bodies['FM5'], r'local string FN5="([^"]+)"\nlocal string FS5="([^"]+)"')
    line_call = require_match(bodies['FM5'], r'UGI\("(\w+)",GetUnitX\(SFI\),GetUnitY\(SFI\),GetUnitX\(FT5\[i\]\),GetUnitY\(FT5\[i\]\),([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    line = lightning_data(combat, line_call[1])
    line.update({'scriptColorBasisPoints': [integer(line_call[index], 10000) for index in range(2, 6)], 'scriptDurationMs': integer(line_call[6], 1000)})
    wave_checks = ['Native ANcl ally/self target admission and full-life SetUnitState LIFE cap, explicit first target versus FX5automatic candidates and caster-always-first count beyond tooltip', 'Native GroupEnumUnitsInRange/FirstOfGroup order,500center/collision boundaries, FW5visibility and injured-hero absolute-life priority including full-HP first candidates', 'Native FV5/FH5210range physical P6I2stacked recipient bursts, dead/air/ancient/immunity/hidden admission and damage/healing event order', 'Native ReplenishManaCaster origin2second effect lifecycle, SPLK0.3/0.5/0.9/1color700mslightning, source model sequences, sound and attachments']
    radius = require_match(bodies['FV5'], r'GetUnitY\(P8I\),(\d+)\+(\d+),QL1')
    wave.update({'target': 'unit', 'kind': 'active', 'casterFirst': bodies['FM5'].index('SetUnitState(SFI') < bodies['FM5'].index('if P8I==SFI'), 'allowsFullHpCandidates': 'UNIT_STATE_MAX_LIFE' not in bodies['FW5'], 'bounceRadius': integer(require_match(bodies['FX5'], r'GetUnitY\(FJ5\),(\d+),QL1')[1]), 'burstRadius': integer(radius[1]) + integer(radius[2]), 'selection': 'first-candidate-injured-hero-priority-absolute-current-life', 'excludedMarker': marker, 'healEffect': original_effect(combat, heal_call[1], heal_call[2]), 'healEffectDurationMs': integer(require_match(bodies['FM5'], r'U5I\(FN5,SFI,FS5,([\d.]+)\)')[1], 1000), 'lightning': line, 'nativeDamageProfile': damage_profile, 'simulationProfile': {'selection': 'original-source-priority-over-stable-unit-id-enumeration-profile', 'geometry': 'fixed256-center-radius-inclusive-boundaries', 'nativeObserved': False}, 'scriptFunctions': ['FG5', 'FM5', 'FV5', 'FH5', 'FZ5', 'FW5', 'FX5', 'P6I', 'U5I', 'UGI'], 'pendingNativeChecks': wave_checks})
    weave = abilities['A10Q']
    upgraded_id = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['G75'])[1])
    upgraded = combat.ability(upgraded_id)
    rate = require_match(bodies['G65'], r'local real G45=([\d.]+)\+([\d.]+)\*SUI')
    upgraded_rate = require_match(bodies['G65'], r'set G45=([\d.]+)\+([\d.]+)\*SUI')
    for levels, source in [(weave['levels'], rate), (upgraded['levels'], upgraded_rate)]:
        for level in levels:
            level['armorRateHundredths'] = integer(source[1], 100) + integer(source[2], 100) * level['rank']
    armor_ids = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', bodies['G25'])]
    armor_abilities = {key: {'id': ident, 'nativeFields': combat.tables['AbilityData'][ident], 'values': [integer(combat.tables['AbilityData'][ident]['DataA' + str(rank)]) for rank in range(1, integer(combat.tables['AbilityData'][ident]['levels']) + 1)]} for key, ident in zip(['negative', 'positive'], armor_ids)}
    hero_number = str(int.from_bytes(b'N01W', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A10Q,' + upgraded_id:
        raise ValueError('Dazzle original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    radii = [integer(value) for value in re.findall(r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition', bodies['G65'])]
    weave_checks = ['Native AHbz point-cast admission/effect timing, object575/775versus scripted600/800D51hero center/collision capture, no visibility/air/immunity filter and H0ESexclusion', 'Native G65explicit-evaluation0IA1default-rank1, timer1..23R2Iarmor-rate-times-counter-plus-one, native40level SetUnitAbilityLevel cap and24second cleanup order', 'Native fixed captured group, dead/revived/removed units, per-tick ally relation, shared A0NU/A0NWoverlap cleanup and dead5100msOC1/OB1removal', 'Native h007timed-life5second800flying sight50height3scaleUnholyStrikeX2c birth/death and four3second AvengerMissile attachments including duplicate chest', 'Native A1D4/A1DFScepter replacement acquisition/loss/rank/cooldown timing and rate/capture snapshot at original effect']
    weave.update({'target': 'point', 'kind': 'active', 'durationMs': integer(require_match(bodies['G65'], r'local integer DC1=(\d+)')[1], 1000), 'periodMs': integer(require_match(bodies['G65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'captureRadius': radii[1], 'immediateEvaluate': 'call TriggerEvaluate(t)' in bodies['G65'], 'evaluationCounterProfile': evaluation_counter_profile(), 'excludedMarker': marker, 'excludedUnitType': rawcode(require_match(bodies['D51'], r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'armorAbilities': armor_abilities, 'deadCleanupDelayMs': integer(require_match(bodies['GO5'], r'OC1\(P8I,\d+,([\d.]+)\)')[1], 1000), 'effect': original_effect(combat, require_match(bodies['G65'], r'set LK="(Abilities[^"]+)"')[1]), 'attachments': re.findall(r'U5I\(LK,GetEnumUnit\(\),"([^"]+)"', bodies['G55']), 'effectDurationMs': integer(require_match(bodies['G55'], r'U5I\(LK,GetEnumUnit\(\),"chest",([\d.]+)\)')[1], 1000), 'proxy': combat.unit(rawcode(require_match(bodies['G65'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])), 'proxyDurationMs': integer(require_match(bodies['G65'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000), 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'captureRadius': radii[0], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'counter': 'static-verified-explicit0-and-event-before-condition', 'armor': 'shared-native40level-abilities-integer-truncation-before-comparison', 'timing': 'one-second-deadlines-and-independent-dead-hero5100ms-removal', 'nativeObserved': False}, 'scriptFunctions': ['G75', 'G65', 'G55', 'G35', 'G25', 'GO5', 'D51', 'OC1', 'OB1', 'CI1', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': weave_checks})
    weave['proxyEffect'] = original_effect(combat, weave['proxy']['model'])
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N01W' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Dazzle original tavern changed')
    profile = combat.func['N01W']
    graphics = combat.tables['UnitUI']['N01W']
    return {'heroSpec': {'key': 'dazzle', 'id': 'N01W', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['N01W']['Propernames'].split(',')], 'vertexColor': [integer(graphics[channel]) for channel in ['red', 'green', 'blue']], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': profile, 'nativeGraphics': graphics}, 'sourceObjects': source_objects, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': poison_checks + grave_checks + wave_checks + weave_checks}
