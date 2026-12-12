import re
import struct

from economy_data import integer, rawcode


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Missing Impale source field ' + pattern)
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
                raise ValueError('Impale original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Impale original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    if row.get('Effectart'):
        result['effect'] = original_effect(combat, row['Effectart'])
    return result


def stun_rank(bodies, row, duration):
    thresholds = re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])
    rank = next((integer(level) for threshold, level in thresholds if duration >= integer(threshold, 1000)), 1)
    return rank, integer(row['HeroDur' + str(rank)], 1000)


def build_impale(combat, bodies, ability, trigger, handler):
    source = bodies[trigger]
    target = {'2': 'point', '3': 'unit-or-point'}[ability['nativeFields']['DataB1']]
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    damages = [integer(value) for value in re.findall(r'(?m)^set PAI=(\d+)$', source)]
    stuns = [integer(value, 1000) for value in re.findall(r'(?m)^set DC1=([\d.]+)$', source)]
    call = require_match(source, r'DS1\(SFI,DT1,PAI,DC1,([\d.]+),x1,y1,x2,y2,(\d+),null,true,(\d+)\)')
    period_us = integer(require_match(bodies['DS1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    length = integer(require_match(source, r'set x2=x1\+(\d+)\*Cos\(a\)')[1])
    round_unit = integer(require_match(combat.jass, r'(?m)^constant real NN=([\d.]+)$')[1])
    rounded_count = (length * 2 + round_unit) // (round_unit * 2)
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    stun_levels = []
    for level, damage, duration in zip(ability['levels'], damages, stuns, strict=True):
        native_rank, native_ms = stun_rank(bodies, stun_row, duration)
        if native_ms != duration:
            raise ValueError('Impale original stun rank changed')
        level.update({'damage': damage, 'stunMs': duration})
        stun_levels.append({'rank': level['rank'], 'nativeRank': native_rank, 'durationMs': native_ms, 'nativeDamage': integer(stun_row.get('DataA' + str(native_rank), 0))})
    lift = require_match(bodies['DG1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)/([\d.]+)\*DZ1,true\)')
    lift_period_us = integer(lift[1], 1000000) * integer(call[1], 1000000) // integer(lift[2], 1000000)
    impale_checks = [f'Native ANcl {target} admission, real-primary NNI pre-exclusion versus illusion and collateral behavior', 'Native JASS62.5ms wave event ordering, f32 direction/endpoint,150unit center/collision geometry and sampled rather than swept hits', 'Native DG1 PauseUnit versus stored orders/windup/channel/animation, overlapping pause calls, death and removed handles', 'Native DE120ms fly-height curve/default restoration, RNI exceptions, Amrf enablement and damage-after-unpause ordering', 'Native DD1 A0X6 friendly-owned zero-damage AHtb admission, immunity/organic targets, BPSE lifetime and landing bolt scheduling', 'Native ImpaleHitTarget/ImpaleMissTarget particle/audio lifetimes, ground placement and suspended-model height']
    ability.update({
        'target': target, 'kind': 'active', 'length': length, 'radius': integer(call[2]), 'speed': integer(call[3]),
        'periodUs': period_us, 'stepFixed': integer(call[3]) * period_us * 256 // 1000000,
        'visualRoundUnit': round_unit, 'visualSpacing': length // rounded_count, 'firstSampleAtOrigin': False,
        'preExcludeOnlyRealPrimary': 'DT1!=null and IsUnitIllusion(DT1)==false' in bodies['DS1'],
        'spellBlockBuffs': shields,
        'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'excludedNativeIntegerKey': integer(require_match(bodies['DV1'], r'\(\((\d+)\)\)\)\)==1')[1]),
        'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'lift': {
            'durationMs': integer(call[1], 1000), 'periodUs': lift_period_us,
            'landingEvaluation': integer(require_match(bodies['DE1'], r'if NPI<(\d+) then')[1]),
            'heightBase': integer(require_match(bodies['DE1'], r'SetUnitFlyHeight\(SFI,(\d+)-y,0\)')[1]),
            'apexEvaluation': integer(require_match(bodies['DE1'], r'local real y=\(NPI-(\d+)\)')[1]),
            'noFlyUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])],
            'flightEnabler': rawcode(require_match(bodies['DG1'], r'UnitAddAbility\(SFI,(\d+)\)')[1]),
        },
        'stun': {
            'ability': stun_id, 'levels': stun_levels, 'buff': buff_data(combat, stun_row['BuffID1']), 'nativeFields': stun_row,
            'proxy': combat.unit(rawcode(require_match(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])),
            'proxyOwnedByVictim': True, 'order': require_match(bodies['DD1'], r'IssueTargetOrder\(I01,"([^"]+)"')[1],
        },
        'trailEffect': original_effect(combat, require_match(bodies['DW1'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'hitEffect': original_effect(combat, require_match(bodies['DG1'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True},
        'simulationProfile': {'timers': 'integer-microsecond-deadlines-evaluated-on50ms-frames-logical-start-retained', 'geometry': 'sampled-front-fixed256-quantized-direction-and-exact700endpoint', 'pause': 'preserve-orders-windup-channel-while-unit-actions-stop-global-timers-continue', 'nativeObserved': False},
        'scriptFunctions': [trigger, handler, 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RKI', 'RNI', 'NNI', 'NKI', 'NYI', 'NXI', 'A21', 'QNI', 'TI1', 'P6I'],
        'pendingNativeChecks': impale_checks,
    })
