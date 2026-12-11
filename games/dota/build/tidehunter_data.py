from decimal import Decimal, ROUND_HALF_UP
import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Tidehunter original source changed: ' + pattern)
    return found


def rounded_integer(value, scale=1):
    return int((Decimal(str(value)) * scale).to_integral_value(rounding=ROUND_HALF_UP))


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(data):
        kind, size = struct.unpack_from('<4sI', data, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Tidehunter original model sequence size changed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = data[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        cursor += 8 + size
    if not sequences:
        raise ValueError('Tidehunter original effect sequence is absent')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    fields = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': fields}
    if fields.get('Buffart'):
        result['icon'] = combat.resource(fields['Buffart'])
    if fields.get('Targetart'):
        result.update(original_effect(combat, fields['Targetart'], fields.get('Targetattach', 'origin')))
    return result


def kraken_minimum_damage_evidence():
    return {
        'status': 'closed-static-initial-data-default',
        'abilityAlias': 'A04E', 'classCode': 'Assk',
        'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c',
        'mapSha256': '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495',
        'mapAbilityDataSha256': '78177bba2a5d9ec8cce9a626287ba14d79daf99af0a5af312de1fa6c093cf1ef',
        'w3aSha256': '7795e7e64ea51a1bac05fceeff61a1584dedc089ab309194f7795b99ddf75a1e',
        'slkRow': 672, 'slkColumns': [24, 44, 64, 84], 'rankDataB': [0, 0, 0, 0],
        'w3aRecordPresent': False, 'inheritsBaseAsskRow': False, 'baseAsskDataB1': 3,
        'emptyCellType': 'B', 'emptyCellPayload': 0, 'realGetterAcceptedTypes': ['F', 'I'],
        'instanceAliasOffset': 52, 'rankRecordDataBOffset': 36, 'rankRecordStride': 104,
        'applicableBlockFormula': 'max(0,inputDamage-DataC)',
        'nativeChain': ['0x6f054860', '0x6f052b10', '0x6f262a70', '0x6f2657a0', '0x6f265b7b', '0x6f262760', '0x6f4cb210', '0x6f954a08', '0x6f4cb3f0', '0x6f4cb320', '0x6f4cb33b', '0x6f4cb345', '0x6f4c9060', '0x6f4c8ff0', '0x6f4c903e', '0x6f4c9049', '0x6faae470', '0x6f02ea50', '0x6f1ea080', '0x6f255790'],
        'artifacts': {
            'games/dota/research/stone-skin-defaults.md': 'd899b90f629e87edb35090197dc0de81713c4d40658664ca89b843399407ed3a',
            '.local/dota/validation/stone-skin-defaults/result.json': 'c184f9d7a48f993566f8672eef21155795fb82ef74d1d6eed4b4e79e48bdac56',
            '.local/dota/validation/stone-skin-defaults/source.json': '714d5c1433b43a01580d95458cc5ae22de344af5e6c9df43d28e43f8205f1e4f',
        },
        'evidenceIds': [
            'ev_984848559a42ee092ff22d02e375c30b7707df3d50491b666df9367b9b0a2404',
            'ev_29c2b896b38061495c0cb6a512aa00e1ece8075087610b73cf107dc1a8697294',
            'ev_aa4d10a2a5872048182f2f054fb35cb09b12e14124b42bd6f73028b8c68c9799',
            'ev_e26203873db19ec28be2bd6ea02ec798ae0979482dac383075d00f3dcd7094fc',
            'ev_cad6a70d760a4ec8cdc1b2e638d512d774b70bc2c8d73ad6bbc167ac1a005e51',
            'ev_f281395dc267493b04d2cdb69a80d6983c1814feb4864d472533398f5e20eece',
            'ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0',
            'ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b',
            'ev_8db04424f31670bd65b59fd7549a8d33802c24fb37b042262415ab19ab654166',
            'ev_dfd8f86209effb182f5f6d5d82b67e15c57d5494e006c9b35b76bc047ed1e30d',
            'ev_0f489a4190a38e7e5b22209f54fb3fc952d607ea414ca2b552d5e517944d3149',
            'ev_55301fd5661a0d21316610335536a89baac1acbcd0b91e03b275a94b399f9fc7',
            'ev_8e1b6abeef957e14ebc564c2c89e91fdfc1b2f04ddfbb33b481241e50054b033',
            'ev_db41844d6f1aaea46463272ad37e3889b15e2e59ab2c3db94f685b865d400b2f',
        ],
        'nativeRuntimeObserved': False,
    }


def build_tidehunter(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['F05', 'FI5', 'M61', 'FO5', 'F35', 'F45', 'M51', 'F55', 'F65', 'F75', 'F85', 'M71', 'F95', 'FA5', 'FB5', 'FC5', 'FD5', 'FE5', 'FF5', 'M81', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'EO1', 'EI1', 'DU1', 'TM1', 'WF1', 'ZE1', 'T2I', 'BJ1', 'CA1', 'CH1', 'RNI', 'RKI', 'CI1', 'IC1', 'NNI', 'A21', 'QNI', 'P6I', 'EF1', 'NKI', 'NYI', 'NXI', 'IA1', 'UMI', 'Q1I', 'NTI', 'NSI', 'S0I', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Ofar']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A046', 'A04E', 'A226', 'A29I']:
        raise ValueError('Tidehunter original skill slot order changed')
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    naga = require_match(bodies['FI5'], r'AddSpecialEffectTarget\("([^"]+)",t,"([^"]+)"')
    gush = abilities['A046']
    damage = require_match(bodies['FI5'], r'F15=\(([\d.]+)\+\(([\d.]+)\*I2R')
    for level in gush['levels']:
        suffix = str(level['rank'])
        level.update({'damageHundredths': integer(damage[1], 100) + integer(damage[2], 100) * level['rank'], 'armorReductionHundredths': integer(gush['nativeFields']['DataC' + suffix], 100), 'moveSlowBasisPoints': -integer(gush['nativeFields']['DataA' + suffix], 10000)})
    native_jass = re.sub(r'\r\n?', '\n', combat.read(r'Scripts\Blizzard.j').decode('latin1'))
    wrapper = require_match(native_jass, r'(?m)^function UnitDamageTargetBJ[\s\S]*?^endfunction')[0]
    if 'UnitDamageTarget(whichUnit, target, amount, true, false, whichAttack, whichDamage, WEAPON_TYPE_WHOKNOWS)' not in wrapper:
        raise ValueError('Tidehunter original UnitDamageTargetBJ flags changed')
    projectile = original_effect(combat, gush['nativeFunctions']['Missileart'])
    projectile.update({'speed': integer(gush['nativeFunctions']['Missilespeed']), 'arcBasisPoints': integer(gush['nativeFunctions']['Missilearc'], 10000), 'homing': bool(integer(gush['nativeFunctions']['MissileHoming']))})
    gush.update({'target': 'unit', 'projectile': projectile, 'buff': original_buff(combat, gush['nativeFields']['BuffID1']), 'effect': original_effect(combat, naga[1], naga[2]), 'damageTiming': 'spell-effect-immediate', 'damageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_COLD', 'attack': True, 'ranged': False}, 'nativeDotFieldsPresent': [any('Data' + key + str(rank) in gush['nativeFields'] for rank in range(1, 5)) for key in ['D', 'E']], 'nativeWrapper': {'source': r'Scripts\Blizzard.j', 'function': 'UnitDamageTargetBJ', 'sha256': hashlib.sha256(wrapper.encode('latin1')).hexdigest()}, 'simulationProfile': {'nativeObserved': False, 'nativeBuffTiming': 'declared-native-homing-impact-then-four-second-BNab', 'nativeBlockedVisual': 'retain-declared-flight-suppress-immediate-script-damage-and-impact-buff', 'refresh': 'strongest-native-BNab-latest-deadline-single-buff-profile', 'nativeMissingDotDefaultsObserved': False}, 'scriptFunctions': ['F05', 'FI5', 'M61', 'NNI']})
    kraken = abilities['A04E']
    if kraken['nativeFields']['alias'] != 'A04E' or kraken['nativeFields']['code'] != 'Assk' or any('DataB' + str(rank) in kraken['nativeFields'] for rank in range(1, 5)):
        raise ValueError('Tidehunter pinned native empty-cell DataB proof no longer applies')
    threshold = require_match(bodies['FO5'], r'F25=(\d+)-(\d+)\*SUI')
    for level in kraken['levels']:
        suffix = str(level['rank'])
        level.update({'blockHundredths': integer(kraken['nativeFields']['DataC' + suffix], 100), 'blockChanceBasisPoints': integer(kraken['nativeFields']['DataA' + suffix], 100), 'blockRanged': bool(integer(kraken['nativeFields']['DataD' + suffix])), 'blockMelee': bool(integer(kraken['nativeFields']['DataE' + suffix])), 'minimumDamageFieldPresent': 'DataB' + suffix in kraken['nativeFields'], 'minimumDamageHundredths': 0, 'minimumDamageStaticVerified': True, 'thresholdHundredths': integer(threshold[1], 100) - integer(threshold[2], 100) * level['rank']})
    labels = dict(re.findall(r'(?m)^([A-Z0-9_]+)=([^\r\n]*)', combat.read(r'UI\WorldEditStrings.txt').decode('utf-8-sig')))
    definitions = {ident: {'metadata': combat.tables['AbilityMetaData'][ident], 'label': labels[combat.tables['AbilityMetaData'][ident]['displayName']]} for ident in ['Ssk1', 'Ssk2', 'Ssk3', 'Ssk4', 'Ssk5']}
    purge = [rawcode(value) for value in re.findall(r'call EI1\((\d+)\)', bodies['main'])]
    dynamic = [rawcode(value) for value in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', bodies['TM1'])]
    initializer_index = integer(require_match(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')[1])
    initializer_hero = rawcode(require_match(bodies['ZE1'], r'set DC0\[' + str(initializer_index) + r'\]=(\d+)')[1])
    if len(dynamic) != 40 or 'call ExecuteFunc("M51")' not in bodies['WF1']:
        raise ValueError('Tidehunter original purge initializer changed')
    kraken.update({'target': 'passive', 'kind': 'passive', 'resetGapUs': integer(require_match(combat.jass, r'(?m)^constant real VSI=([\d.]+)$')[1], 1000000), 'thresholdComparison': 'strict-greater-than', 'gapComparison': 'strict-greater-than', 'preventPurgeBuff': rawcode(require_match(bodies['FO5'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1]), 'registerOnlyFirstRealLearn': 'IsUnitIllusion(GetTriggerUnit())==false' in bodies['F45'], 'sourceOwnership': 'original-ten-player-owner-not-faction', 'registeredPurgeAbilities': purge, 'purgeAbilities': list(dict.fromkeys(purge)), 'dynamicSlowAbilities': dynamic, 'dynamicSlowInitializer': {'function': 'TM1', 'heroIndex': initializer_index, 'heroId': initializer_hero}, 'dynamicSlowBuff': rawcode(require_match(bodies['DU1'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1]), 'fieldDefinitions': definitions, 'minimumDamageEvidence': kraken_minimum_damage_evidence(), 'effect': original_effect(combat, require_match(bodies['FO5'], r'AddSpecialEffectTarget\("([^"]+)"')[1], 'origin'), 'simulationProfile': {'nativeObserved': False, 'nativeMinimumDamageFieldAbsent': True, 'nativeMinimumDamageStaticVerified': True, 'nativeMinimumDamageRuntimeObserved': False, 'nativeBlock': 'source-A04E-exact-Normal4-mask16-before-armor-consumer', 'nativeBlockPendingGates': ['ability+0x3c<=0', 'virtual+0x268', 'owner+0x5c&0x40000000', 'source0x6f02e000==0', 'native-random-channel29-and-mixed-block-order'], 'counterPhase': 'pre-life-GetEventDamage-source-owner-player-filter', 'purge': 'literal-EO1-registered-SN-plus-DU1-native-ability-whitelists'}, 'scriptFunctions': ['FO5', 'F35', 'F45', 'M51', 'EO1', 'EI1', 'DU1', 'TM1', 'WF1', 'ZE1', 'T2I', 'main']})
    anchor = abilities['A226']
    books = [rawcode(value) for value in re.findall(r'call IA1\(P8I,(\d+)\)', bodies['FA5'])]
    anchor_damage = require_match(bodies['FB5'], r'P6I\(VTI,GetEnumUnit\(\),2,(\d+)\+(\d+)\*VRI\)')
    for level, book in zip(anchor['levels'], books):
        aura = combat.tables['AbilityData'][book]['DataA1']
        row = combat.tables['AbilityData'][aura]
        level.update({'damageHundredths': integer(anchor_damage[1], 100) + integer(anchor_damage[2], 100) * level['rank'], 'book': book, 'aura': aura, 'buff': original_buff(combat, row['BuffID1']), 'damageReductionBasisPoints': -integer(row['DataA1'], 10000), 'nativeBookFields': combat.tables['AbilityData'][book], 'nativeAuraFields': row})
    anchor['noDebuffUnitLabels'] = {rawcode(value): clean(combat.strings[rawcode(value)]['Name']) for value in re.findall(r'id==(\d+)', bodies['BJ1'])}
    radius = require_match(bodies['FC5'], r'GetUnitY\(P7I\),(\d+)\+(\d+),Condition')
    lease = require_match(bodies['FA5'], r'\((\d+)\),\(\(([\d.]+)\+\(TimerGetElapsed\(M\)\)')
    damage_art = require_match(bodies['FB5'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"')
    anchor.update({'target': 'none', 'radius': integer(radius[1]) + integer(radius[2]), 'durationUs': integer(require_match(bodies['FA5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'sharedLeaseUs': integer(lease[2], 1000000), 'sharedLeaseKey': integer(lease[1]), 'excludedType': rawcode(require_match(bodies['FB5'], r'GetUnitTypeId\(GetEnumUnit\(\)\)==(\d+)')[1]), 'noDebuffUnitTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])], 'excludedMarker': rawcode(require_match(bodies['CH1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'animationTimeScaleMilli': integer(require_match(bodies['FE5'], r'SetUnitTimeScale\(P7I,([\d.]+)\)')[1], 1000), 'animationDurationUs': integer(require_match(bodies['FE5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'cleanupAbilities': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['F95'])], 'effect': original_effect(combat, damage_art[1], damage_art[2]), 'casterEffect': original_effect(combat, anchor['nativeFunctions']['Casterart']), 'damageProfile': {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'simulationProfile': {'nativeObserved': False, 'auraStacking': 'declared-strongest-negative-AOac-base-damage-group-different-original-buff-ids-retained', 'cleanup': 'literal-independent-six-second-death-callbacks-shared715-latest5900ms-lease-strict-less', 'nativeAuraLingerObserved': False, 'animation': 'spell-cast-start-2x-until300ms-or-death-no-order-cancel-reset'}, 'scriptFunctions': ['F95', 'FA5', 'FB5', 'FC5', 'FD5', 'FE5', 'FF5', 'M81', 'CH1', 'BJ1', 'P6I']})
    ravage = abilities['A29I']
    damages = [integer(value, 100) for value in re.findall(r'(?m)^set PAI=(\d+)$', bodies['F75'])]
    durations = [integer(value, 1000) for value in re.findall(r'(?m)^set DC1=([\d.]+)$', bodies['F75'])]
    call = require_match(bodies['F75'], r'DS1\(SFI,null,PAI,DC1,([\d.]+),x1,y1,x2,y2,(\d+),g,false,(\d+)\)')
    length = integer(require_match(bodies['F75'], r'set x2=x1\+\((\d+)\)\*Cos')[1])
    period = integer(require_match(bodies['DS1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    round_unit = integer(require_match(combat.jass, r'(?m)^constant real NN=([\d.]+)$')[1])
    visual_count = (length * 2 + round_unit) // (round_unit * 2)
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    thresholds = [(integer(value, 1000), integer(rank)) for value, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    stun_levels = []
    for level, damage, duration in zip(ravage['levels'], damages, durations):
        native_rank = next(rank for threshold, rank in thresholds if duration >= threshold)
        native_ms = rounded_integer(stun_row['HeroDur' + str(native_rank)], 1000)
        if native_ms != duration:
            raise ValueError('Tidehunter original Ravage generic stun rank changed')
        level.update({'damageHundredths': damage, 'stunMs': duration})
        stun_levels.append({'rank': level['rank'], 'nativeRank': native_rank, 'durationMs': native_ms, 'nativeDurationSeconds': stun_row['HeroDur' + str(native_rank)]})
    lift = require_match(bodies['DG1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)/([\d.]+)\*DZ1,true\)')
    lift_period = integer(lift[1], 1000000) * integer(call[1], 1000000) // integer(lift[2], 1000000)
    ravage.update({'target': 'none', 'rayCount': integer(require_match(bodies['F75'], r'exitwhen i>(\d+)')[1]), 'rayAngleMilliDegrees': integer(require_match(bodies['F75'], r'Cos\(([\d.]+)\*i\*bj_DEGTORAD\)')[1], 1000), 'length': length, 'radius': integer(call[2]), 'speed': integer(call[3]), 'periodUs': period, 'stepFixed': integer(call[3]) * period * 256 // 1000000, 'visualSpacing': length // visual_count, 'sharedGroupLifetimeUs': integer(require_match(bodies['F65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'excludedNativeIntegerKey': integer(require_match(bodies['DV1'], r'\(\((\d+)\)\)\)\)==1')[1]), 'lift': {'durationMs': integer(call[1], 1000), 'periodUs': lift_period, 'landingEvaluation': integer(require_match(bodies['DE1'], r'if NPI<(\d+) then')[1]), 'heightBase': integer(require_match(bodies['DE1'], r'SetUnitFlyHeight\(SFI,(\d+)-y,0\)')[1]), 'apexEvaluation': integer(require_match(bodies['DE1'], r'local real y=\(NPI-(\d+)\)')[1]), 'noFlyUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])], 'flightEnabler': rawcode(require_match(bodies['DG1'], r'UnitAddAbility\(SFI,(\d+)\)')[1])}, 'stun': {'ability': stun_id, 'levels': stun_levels, 'nativeFields': stun_row, 'buff': original_buff(combat, stun_row['BuffID1']), 'proxyOwnedByVictim': True, 'proxy': combat.unit(rawcode(require_match(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1]))}, 'trailEffect': original_effect(combat, require_match(bodies['DW1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'hitEffect': original_effect(combat, require_match(bodies['DG1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'casterEffect': original_effect(combat, ravage['nativeFunctions']['Casterart']), 'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'nativeObserved': False, 'clock': 'integer-us-source-subtimers-dispatched-on50ms-rule-frames', 'geometry': 'sixteen-source-rays-quantized-millionth-direction-sampled-front-fixed256-no-swept-circle', 'ordering': 'ascending-source-ray-then-stable-unit-id-shared-hit-group', 'pause': 'independent-checkpoint-tokens-retain-unit-orders-and-global-timers', 'stun': 'same-landing-frame-victim-owned-native-organic-AHtb-profile-rounded-ms', 'nativeFloatTimerOrderObserved': False}, 'scriptFunctions': ['F55', 'F65', 'F75', 'F85', 'M71', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RNI', 'RKI', 'P6I', 'A21']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Ofar' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or len(books) != 4 or len(damages) != 3:
        raise ValueError('Tidehunter original tavern or rank matrix changed')
    has_scepter = re.search(r'EE1==' + str(int.from_bytes(b'Ofar', 'big')) + r' then', bodies['EF1']) is not None
    pending = ['Native ANab impact, disjoint, spell-block visual admission and absent primary/secondary damage defaults versus immediate FI5 Cold damage', 'Native original WaterElemental model flight sequence,0.1arc,height and BNab FrostArmorDamage lifecycle', 'Native Assk mixed block item ability-order/nonstacking and random-sequence runtime semantics; pinned A04E DataB0 is statically closed', 'Native Assk unmapped ability+0x3c/+0x268 host gates, raw owner flag0x40000000 and source0x6f02e000 filter; source A04E four-rank mask16 before-armor consumer is integrated', 'Native FO5 GetEventDamage zero/lethal/nested ordering and T2I dynamic owner versus player/faction mappings', 'Native EO1/DU1 per-buff dispel, aura reapplication, script control cleanup and Doom ordering', 'Native Anchor negative AOac different-buff strongest/additive/positive-aura interactions and source-independent linger', 'Native FA5 shared715 float32 lease comparison and independent timer/death registration ordering', 'Native SPELL_CAST2x Anchor animation clock and300ms cancellation/death restoration', 'Native DS1 sixteen62.5ms timer ordering, original float32 angles/endpoints and group center/collision boundaries', 'Native DG1/DE1 PauseUnit,26lift evaluations,dead/removed handles and overlapping pause ownership', 'Native Ravage DD1 victim-owned AHtb organic target admission, magic-immunity transitions and float32 stun lifetime', 'Native WarStomp/CrushingWave/Impale/Naga/FrostArmor particles, target attachments, large attachment animation property and original SND playback']
    return {'heroSpec': {'key': 'tidehunter', 'id': 'Ofar', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Ofar']['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Ofar']['Propernames'].split(',')], 'definition': combat.unit('Ofar'), 'nativeProfile': combat.func['Ofar'], 'rawHeroAbilityOrder': raw_skills, 'attachmentAnimationProperties': combat.func['Ofar'].get('Attachmentanimprops', '').split(',')}, 'hasScepterUpgrade': has_scepter, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
