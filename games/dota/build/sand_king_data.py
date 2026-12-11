import hashlib
from decimal import Decimal, ROUND_HALF_UP
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Sand King original source changed: ' + pattern)
    return match


def milliseconds(value):
    return int((Decimal(str(value)) * 1000).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(body):
        kind, size = struct.unpack_from('<4sI', body, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Sand King original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = body[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, cursor + 80)
                flags = struct.unpack_from('<I', body, cursor + 92)[0]
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin, 'flags': flags, 'nonLooping': bool(flags & 1)}
        offset += 8 + size
    if not sequences:
        raise ValueError('Sand King original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    count = integer(row.get('Targetattachcount', 1))
    attachments = [row.get('Targetattach' + (str(index) if index else ''), 'origin') or 'origin' for index in range(count)]
    result = {'id': ident, 'nativeFields': row, 'attachments': attachments, 'models': [original_effect(combat, path) for path in row.get('Targetart', '').split(',') if path], 'allocationProfile': 'declared-one-native-model-per-original-attachment-native-allocation-pending'}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    return result


def original_unit(combat, ident, entry):
    unit = combat.unit(ident)
    unit['nativeFields'] = {name: combat.tables[name].get(ident, {}) for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
    unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
    if ident in entry['unitTypes']:
        unit['globalEntryProfile'] = entry
    return unit


def native_ability(combat, ident):
    result = combat.ability(ident)
    result.update({'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'targetTypes': [value for value in result['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    return result


def evaluation_counter_profile():
    return {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'staticVerified': True, 'observed': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}


def build_sand_king(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['BJ5', 'BK5', 'BY5', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RKI', 'RNI', 'NNI', 'IC1', 'NKI', 'NYI', 'NXI', 'A21', 'P6I', 'C25', 'C35', 'C55', 'C65', 'BU5', 'BQ5', 'BR5', 'BP5', 'BS5', 'BM5', 'BL5', 'LM1', 'LN1', 'LS1', 'OF1', 'ED1', 'EF1', 'EH1', 'F9O', 'FYO', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['U00K']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A06O', 'A0H0', 'A0FA', 'A06R']:
        raise ValueError('Sand King original four learning slots changed')
    abilities = {ident: native_ability(combat, ident) for ident in skills}
    entry = build_global_entry(combat)
    proxy_id = rawcode(require_match(bodies['C55'], r'local unit I01=CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    proxy = original_unit(combat, proxy_id, entry)
    allowed_ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    marker = rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1])
    damage_call = require_match(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(\w+),(\w+),(\w+),(\w+),(\w+)\)')
    damage_profile = {'isAttack': damage_call[1] == 'true', 'isRanged': damage_call[2] == 'true', 'nativeAttackType': damage_call[3], 'nativeDamageType': damage_call[4], 'nativeWeaponType': damage_call[5], 'sourceFunction': 'P6I', 'dispatch': 1, 'normalizedDamageType': 'magic', 'nativeObserved': False}
    burrow = abilities['A06O']
    impale_call = require_match(bodies['BJ5'], r'DS1\(SFI,DT1,PAI,DC1,([\d.]+),x,y,QJI,QKI,(\d+),null,true,(\d+)\)')
    lift_period_us = int(Decimal(require_match(bodies['DG1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)/([\d.]+)\*DZ1,true\)')[1]) / Decimal(require_match(bodies['DG1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)/([\d.]+)\*DZ1,true\)')[2]) * Decimal(impale_call[1]) * 1000000)
    requested_stun_ms = integer(require_match(bodies['BJ5'], r'local real DC1=([\d.]+)')[1], 1000)
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun = native_ability(combat, stun_id)
    stun_rank = integer(require_match(bodies['DB1'], r'DC1>=1\.65 then\nreturn (\d+)')[1])
    for rank in burrow['levels']:
        rank.update({'damageHundredths': integer(require_match(bodies['BJ5'], r'(?:if|elseif) SUI==' + str(rank['rank']) + r' then\nset PAI=(\d+)')[1], 100), 'followThroughMs': integer(burrow['nativeFields']['DataA' + str(rank['rank'])], 1000)})
    burrow_checks = ['Native ANclorganic unit-or-point direct admission versus original CA1/DV1AoE enemy/marker/ancient filters without invented air,organic,visibility exclusion', 'Native BY5SetUnitPosition pathing/collision/dead/removed admission, target-point capture and zero/minimum150DS1extension with no explicit disjoint', 'Native DS162.5mssampled circles175speed1600and nearest-half-up visual spacing from NN150 versus declared fixed256direction and integer-us deadlines', 'Native DG1PauseUnit/Amrf/RNI26timer lift heights, overlapping native pauses, removed NYIhandles and damage-unpause-stun order', 'Native AHtbA0X6level9rawf32duration rounded-nearest1650ms, target-owner e00E/AF2AG2and native order timing/protection', 'Native Morph/Morph ALTERNATE hero sequences, native Casterart lifetime and original ImpaleHit/Trail model/audio placement']
    burrow.update({'target': 'unit-or-point', 'kind': 'active', 'minimumDistance': integer(require_match(bodies['BJ5'], r'QNI\(x,y,QJI,QKI\)<(\d+) then')[1]), 'teleportSpeed': integer(require_match(bodies['BJ5'], r'QNI\(x,y,QJI,QKI\)/(\d+),false')[1]), 'radius': integer(impale_call[2]), 'speed': integer(impale_call[3]), 'periodUs': integer(require_match(bodies['DS1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'visualRoundUnit': integer(require_match(combat.jass, r'constant real NN=(\d+)')[1]), 'preExcludeOnlyRealPrimary': 'DT1!=null and IsUnitIllusion(DT1)==false' in bodies['DS1'], 'returnAnimation': require_match(bodies['BY5'], r'SetUnitAnimation\(SFI,"([^"]+)"\)')[1], 'excludedMarker': marker, 'excludedNativeIntegerKey': integer(require_match(bodies['DV1'], r'\(\((\d+)\)\)\)\)==1')[1]), 'allowedAncientTypes': allowed_ancients, 'lift': {'periodUs': lift_period_us, 'landingEvaluation': integer(require_match(bodies['DE1'], r'if NPI<(\d+) then')[1]), 'apexEvaluation': integer(require_match(bodies['DE1'], r'local real y=\(NPI-(\d+)\)')[1]), 'heightBase': integer(require_match(bodies['DE1'], r'SetUnitFlyHeight\(SFI,(\d+)-y,0\)')[1]), 'noFlyUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])], 'flightEnabler': rawcode(require_match(bodies['DG1'], r'UnitAddAbility\(SFI,(\d+)\)')[1])}, 'stun': {'ability': stun_id, 'nativeRank': stun_rank, 'durationMs': milliseconds(stun['nativeFields']['HeroDur' + str(stun_rank)]), 'requestedDurationMs': requested_stun_ms, 'nativeFields': stun['nativeFields'], 'nativeFunctions': stun['nativeFunctions'], 'buff': buff_data(combat, stun['nativeFields']['BuffID1']), 'proxy': proxy, 'proxyOwnedByVictim': True, 'order': require_match(bodies['DD1'], r'IssueTargetOrder\(I01,"([^"]+)"')[1]}, 'castEffect': original_effect(combat, burrow['nativeFunctions']['Casterart']), 'trailEffect': original_effect(combat, require_match(bodies['DW1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'hitEffect': original_effect(combat, require_match(bodies['DG1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'nativeDamageProfile': damage_profile, 'simulationProfile': {'position': 'captured-target-original-distance-over2000SetUnitPosition-independent-minimum150wave-no-invented-disjoint', 'geometry': 'declared-fixed256-millionth-direction-62500us-sampled175circles-not-swept-nearest-half-up-nativeNN150spacing', 'lift': 'source26logical20000us-callbacks-height375minus-square-unpause-damage-then-friendly-owned-stun-at-landing', 'timing': 'integer-us-deadlines-evaluated-on50ms-frames-native-scheduling-pending', 'nativeObserved': False}, 'scriptFunctions': ['LM1', 'BJ5', 'BK5', 'BY5', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RKI', 'RNI', 'NNI', 'P6I'], 'pendingNativeChecks': burrow_checks})
    storm = abilities['A0H0']
    for rank in storm['levels']:
        rank.update({'durationMs': integer(storm['nativeFields']['DataA' + str(rank['rank'])], 1000), 'damagePerTickHundredths': rank['rank'] * integer(require_match(bodies['C35'], r'set VEI=SUI\*(\d+)\*')[1], 100) * integer(require_match(bodies['C35'], r'set VEI=SUI\*\d+\*([\d.]+)')[1], 1000000) // 1000000})
    cloud_id = rawcode(require_match(bodies['C55'], r'local unit C05=CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    cloud = original_unit(combat, cloud_id, entry)
    cloud['timeScaleMilli'] = integer(require_match(bodies['C55'], r'SetUnitTimeScale\(C05,([\d.]+)\)')[1], 1000)
    cloud_offsets = [[integer(x) * (1 if sx == '+' else -1), integer(y) * (1 if sy == '+' else -1)] for sx, x, sy, y in re.findall(r'CreateUnit\(GetOwningPlayer\(SFI\),\d+,GetUnitX\(SFI\)([+-])(\d+),GetUnitY\(SFI\)([+-])(\d+),', bodies['C55'])]
    invis_id = rawcode(require_match(bodies['C55'], r'IA1\(I01,(\d+)\)')[1])
    invis = native_ability(combat, invis_id)
    storm_checks = ['Native ANcl20through80second follow-through versus timer/ENDCAST equal-deadline ordering and live rank changes; declared final equal pulse first only for normal completion', 'Native C25CA1target enumeration550not tooltip525with hidden/air/mechanical/immune/ancient targets and normal P6Idamage protection', 'Native e00Qfour-corner300percentBirth-only dust with SetUnitTimeScale0without PauseUnit and real day1000night750shared vision', 'Native A0HOAivsB04Rmissing fade/cost/unitduration fields, native order admission/timing, attack/spell/item break and hero20through80duration versus declared initial same-effect-frame buff', 'Native4299flag1/2BU5BQ51500msgrace, overlapping Refresher cleanup, original captured cloud handles and RemoveUnit without death', 'Native source/caster death during current damage enumeration, external displacement preserving old clouds, purge without reapplication and original particle/audio release']
    storm.update({'target': 'none', 'kind': 'active', 'periodUs': integer(require_match(bodies['C55'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'radius': integer(require_match(bodies['C35'], r'local integer C45=(\d+)')[1]), 'cloud': cloud, 'cloudOffsets': cloud_offsets, 'cleanupDelayUs': integer(require_match(bodies['BU5'], r'set DC1=([\d.]+)')[1], 1000000), 'nativeIntegerKey': integer(require_match(bodies['C55'], r'\(\((\d+)\)\)')[1]), 'invisibility': {'ability': invis_id, 'nativeFields': invis['nativeFields'], 'nativeFunctions': invis['nativeFunctions'], 'buff': buff_data(combat, invis['nativeFields']['BuffID1']), 'heroDurationMs': [integer(invis['nativeFields']['HeroDur' + str(rank)], 1000) for rank in range(1, 5)], 'proxy': proxy, 'nativeDefaultsObserved': False}, 'excludedMarker': marker, 'allowedAncientTypes': allowed_ancients, 'nativeDamageProfile': damage_profile, 'simulationProfile': {'channel': 'captured-native-follow-through-and-current-rank-at-each500000us-damage-pulse-no-immediate-damage', 'end': 'declared-normal-final-equal-pulse-before-cleanup-player-or-control-interruption-before-pending-same-frame-pulse', 'clouds': 'four-real-source-owned-e00Qfixed-original-corners-timeScaleMilli0-day-night-vision-RemoveUnit1500000usafter-end', 'invisibility': 'declared-initial-native-buff-order-same-effect-frame-no-fade-native-defaults-pending-min-native-hero-duration-and-native4299cleanup', 'nativeObserved': False}, 'scriptFunctions': ['LS1', 'C65', 'C55', 'C35', 'C25', 'BU5', 'BQ5', 'P6I'], 'pendingNativeChecks': storm_checks})
    caustic = abilities['A0FA']
    for rank in caustic['levels']:
        rank.update({'explosionDamageHundredths': integer(caustic['nativeFields']['DataB' + str(rank['rank'])], 100), 'durationMs': integer(caustic['nativeFields']['HeroDur' + str(rank['rank'])], 1000)})
    caustic_buff = buff_data(combat, caustic['nativeFields']['BuffID1'])
    caustic_checks = ['Native ANicmissing DataA/D/Efield loader defaults versus base ANicrow and no invented inherited bonus/half-area damage', 'Native Incinerate hero/illusion/organic/ward/mechanical/immunity and buff-placer/orb priority, first lethal attack placement and true-hit versus arbitrary damage', 'Native B03Fsame/cross-source refresh/overwrite/rank capture, purge/eight-second expiry and death listener order', 'Native Nic6death200msdelay, damage type/target class/corpse position/removed source and nested death explosions versus declared last-hit-source-captured-rank-point-rule-frame deadlines', 'Native B03FBottleImpactchest and SpecialArtPlagueCloudCaster allocation/sequence/lifetime and actual Warcraft pixels']
    caustic.update({'target': 'passive', 'kind': 'passive', 'radius': integer(caustic['nativeFields']['DataC1']), 'explosionDelayUs': integer(caustic['nativeFields']['DataF1'], 1000000), 'buff': caustic_buff, 'deathEffect': original_effect(combat, caustic_buff['nativeFields']['SpecialArt']), 'nativeDefaultsObserved': False, 'simulationProfile': {'orb': 'declared-real-primary-physical-attack-before-life-damage-mark-with-no-unspecified-native-bonus', 'mark': 'declared-latest-valid-hit-captures-source-rank-and-eight-second-deadline-purge-or-expiry-no-explosion', 'death': 'captured-death-point-rule-frame-plus200000us-one400radius-magic-explosion-original-caster-credit-normal-protection', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': caustic_checks})
    upgraded_id = rawcode(require_match(bodies['BP5'], r'GetSpellAbilityId\(\)==\d+ or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = native_ability(combat, upgraded_id)
    hero_number = str(int.from_bytes(b'U00K', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    upgrade_row = combat.tables['AbilityData'][upgrade_id]
    child_id = upgrade_row['DataA1']
    replacement = combat.tables['AbilityData'][child_id]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    epic = abilities['A06R']
    pulse_damage_hundredths = integer(require_match(bodies['BL5'], r'P6I\(VCI,GetEnumUnit\(\),1,([\d.]+)\)')[1], 100)
    for definition, extra in [(epic, 0), (upgraded, 2)]:
        for rank in definition['levels']:
            rank.update({'durationMs': integer(definition['nativeFields']['DataA' + str(rank['rank'])], 1000), 'pulseCount': integer(require_match(bodies['BS5'], r'local integer BT5=(\d+)\+SUI\*')[1]) + rank['rank'] * integer(require_match(bodies['BS5'], r'local integer BT5=\d+\+SUI\*(\d+)')[1]) + extra, 'damageHundredths': pulse_damage_hundredths})
    slow_id = rawcode(require_match(bodies['BR5'], r'IA1\(VBI\[GetPlayerId\(p\)\],(\d+)\)')[1])
    slow = native_ability(combat, slow_id)
    radii = [integer(require_match(bodies['BM5'], r'set r=(\d+)\+')[1]) + integer(require_match(bodies['BM5'], r'set r=\d+\+(\d+)\*BN5')[1]) * pulse for pulse in range(1, 13)]
    for pulse, radius in re.findall(r'(?:if|elseif) BN5==(\d+) then\nset r=(\d+)', bodies['BM5']):
        radii[integer(pulse) - 1] = integer(radius)
    pulse_effects = [original_effect(combat, path) for path in re.findall(r'set fx="([^"]+)"', bodies['BM5'])]
    if len(pulse_effects) != 3 or any(replacement.get('Data' + field + '1') != 'A06R,' + upgraded_id for field in ['C', 'D', 'E', 'F']):
        raise ValueError('Sand King original Epicenter upgrade or model groups changed')
    ripple_call = require_match(bodies['BM5'], r'OF1\(([\d.]+),(\w+),x,y,(\d+)\+(\d+)\*BN5,\d+\+\d+\*BN5,(\d+),([\d.]+),(\d+)\)')
    epic_checks = ['Native ANcltwo-second-followthrough SPELL_FINISHversusENDCAST ordering, channel interruptions and native EffectartEarthQuakeTarget spell-looping body lifecycle', 'Native BR5current native base/upgrade level at finish versus captured accepted cost/CD, ANegpreserve/cancel behavior on learn/Scepter swaps and source item aliases', 'Native original first immediate BM5then350mstimer counters, cleanup callback and source irregular radii/modelpredicate boundaries3/4and7/8', 'Native CA1/P6I110damage-enumeration versus independent A17BAsloorder ground/air/mechanical/immune/invulnerability admission and hero3/unit5second B02Vrefresh/purge', 'Native latest per-player VBI faction-computer ownership/real player color and overlapping Refresher proxy redirection; original hidden20second e00Elifecycle', 'Native living caster follows current position but death/removed handle keeps last alive point and remaining pulses; source damage attribution after death', 'Native MFRBDeath-only650ms imported pulse models, AEQKchannel effect and raw OF130msTerrainDeformRipple equation/pixels without gameplay terrain mutation']
    epic.update({'target': 'none', 'kind': 'active', 'startsAt': 'SPELL_FINISH', 'periodUs': integer(require_match(bodies['BR5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'radii': radii, 'pulseEffects': pulse_effects, 'modelGroupMaxExclusive': [integer(value) for value in re.findall(r'(?:if|elseif) BN5<(\d+) then', bodies['BM5'])], 'channelEffect': original_effect(combat, epic['nativeFunctions']['Effectart']), 'proxy': proxy, 'proxyOwnership': 'faction-computer', 'latestProxyPerCaster': True, 'slow': {'ability': slow_id, 'nativeFields': slow['nativeFields'], 'nativeFunctions': slow['nativeFunctions'], 'targetTypes': slow['targetTypes'], 'buff': buff_data(combat, slow['nativeFields']['BuffID1']), 'moveSlowBasisPoints': integer(slow['nativeFields']['DataA1'], 10000), 'attackSlowBasisPoints': integer(slow['nativeFields']['DataB1'], 10000), 'heroDurationMs': integer(slow['nativeFields']['HeroDur1'], 1000), 'unitDurationMs': integer(slow['nativeFields']['Dur1'], 1000)}, 'terrainRipple': {'durationMs': integer(ripple_call[1], 1000), 'limitNegative': ripple_call[2] == 'true', 'radiusBase': integer(ripple_call[3]), 'radiusPerPulse': integer(ripple_call[4]), 'depth': integer(ripple_call[5]), 'wavePeriodUs': integer(ripple_call[6], 1000000), 'waveWidth': integer(ripple_call[7]), 'sourceFunction': 'OF1', 'nativeObserved': False}, 'excludedMarker': marker, 'allowedAncientTypes': allowed_ancients, 'nativeDamageProfile': damage_profile, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'bookChildAbility': child_id, 'nativeFields': upgrade_row, 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1], 'itemIds': sorted(set(items)), 'levels': upgraded['levels']}, 'simulationProfile': {'channel': 'captured-accepted-native-rank2second-followthrough-no-pulse-until-completed-finish', 'pulseCapture': 'source-current-base-or-upgrade-level-and-plus2mode-at-finish-independent350000us-then-cleanup', 'position': 'current-caster-only-while-alive-last-live-point-after-death', 'models': 'literal-less-than4-less-than8-three-original650msDeath-only-models-no-extra-death-replay', 'slow': 'normal-damage-then-independent-latest-faction-computer-proxy-native-order-30percent-hero3seconds-unit5seconds', 'terrain': 'raw-original-OF1ripple-parameters-static-normalized-rendering-native-equation-pixels-pending', 'nativeObserved': False}, 'evaluationCounterProfile': evaluation_counter_profile(), 'scriptFunctions': ['LN1', 'BP5', 'BR5', 'BS5', 'BM5', 'BL5', 'CA1', 'CI1', 'IC1', 'P6I', 'OF1', 'EF1', 'ED1', 'EH1', 'F9O', 'FYO'], 'pendingNativeChecks': epic_checks})
    upgraded.update({'target': 'none', 'kind': 'active', 'simulationProfile': epic['simulationProfile'], 'pendingNativeChecks': epic_checks})
    abilities[upgraded_id] = upgraded
    from combat_data import sound_events
    model_paths = {combat.unit('U00K')['model'], proxy['model'], cloud['model'], burrow['castEffect']['model'], burrow['hitEffect']['model'], burrow['trailEffect']['model'], caustic['deathEffect']['model'], epic['channelEffect']['model']}
    for buff in [burrow['stun']['buff'], caustic['buff'], epic['slow']['buff']]:
        model_paths.update(art['model'] for art in buff['models'])
    model_paths.update(art['model'] for art in pulse_effects)
    model_sounds = {path: sorted(sound_events(combat.read(path))) for path in sorted(model_paths)}
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'U00K' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Sand King original tavern changed')
    return {'heroSpec': {'key': 'sandKing', 'id': 'U00K', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['U00K']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {unit['id']: unit for unit in [proxy, cloud]}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'properNames': [clean(value) for value in combat.strings['U00K']['Propernames'].split(',')], 'nativeProfile': combat.func['U00K'], 'nativeGraphics': combat.tables['UnitUI']['U00K'], 'sequences': original_effect(combat, combat.unit('U00K')['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'globalEntry': entry, 'modelSoundEvents': model_sounds, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': burrow_checks + storm_checks + caustic_checks + epic_checks}
