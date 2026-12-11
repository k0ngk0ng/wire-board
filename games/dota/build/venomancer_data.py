import hashlib
import math
import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from global_entry_data import build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Venomancer original source changed: ' + pattern)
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
                raise ValueError('Venomancer original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Venomancer original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    functions = combat.ability_func.get(ident, {})
    row = {key.lower(): value for key, value in functions.items()}
    result = {'id': ident, 'nativeFunctions': functions}
    if row.get('buffart'):
        result['icon'] = combat.resource(row['buffart'])
    if row.get('targetart'):
        result.update(original_effect(combat, row['targetart'], row.get('targetattach', 'origin')))
    return result


def unit_data(combat, ident):
    result = combat.unit(ident)
    result['nativeSequences'] = original_effect(combat, result['model'])['nativeSequences']
    result['nativeFunctions'] = combat.func.get(ident, {})
    result['nativeFields'] = {table: combat.tables[table].get(ident, {}) for table in ['UnitUI', 'UnitBalance', 'UnitData', 'UnitWeapons', 'UnitAbilities']}
    entry = build_global_entry(combat)
    if ident in entry['unitTypes']:
        result['globalEntryProfile'] = entry
    return result


def model_free_unit(combat, ident):
    balance = combat.tables['UnitBalance'][ident]
    unit = combat.tables['UnitData'][ident]
    return {'id': ident, 'model': None, 'modelFree': True, 'hp': integer(balance['HP']), 'mana': integer(balance.get('mana0', 0)), 'maxMana': integer(balance.get('manaN', 0)), 'deathMs': integer(unit.get('death', 0), 1000), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'movementType': unit['movetp'], 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'nativeFields': {table: combat.tables[table].get(ident, {}) for table in ['UnitUI', 'UnitBalance', 'UnitData', 'UnitWeapons', 'UnitAbilities']}}


def model_audio(combat, models):
    lookup_path = r'UI\SoundInfo\AnimLookups.slk'
    sounds_path = r'UI\SoundInfo\AnimSounds.slk'
    lookups = slk(combat.read(lookup_path))
    sounds = slk(combat.read(sounds_path))
    result = {}
    for model in sorted(models):
        for event in sorted(sound_events(combat.read(model))):
            lookup = lookups.get(event)
            definition = sounds.get(lookup.get('SoundLabel')) if lookup else None
            paths = []
            missing = []
            if definition:
                for name in definition['FileNames'].split(','):
                    if not name or name == '_':
                        continue
                    path = definition['DirectoryBase'].rstrip('\\') + '\\' + name
                    if combat.store.contains(path):
                        paths.append(combat.resource(path))
                    else:
                        missing.append(path)
            result.setdefault(event, {'models': [], 'lookup': lookup, 'definition': definition, 'paths': paths, 'missingFiles': missing, 'source': [lookup_path, sounds_path], 'nativeRuntimeObserved': False})['models'].append(model)
    return result


def build_venomancer(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['GN5', 'GJ5', 'GY5', 'GX5', 'GW5', 'GS5', 'M91', 'H05', 'H15', 'GU5', 'GQ5', 'GP5', 'GR5', 'GT5', 'MA1', 'HO5', 'H25', 'MB1', 'CH1', 'CA1', 'CI1', 'IC1', 'P6I', 'UYI', 'IO1', 'PTI', 'PUI', 'EF1', 'ED1', 'EH1', 'IA1', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = sorted([ident for ident in combat.tables['UnitAbilities']['EC57']['heroAbilList'].split(',') if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeRuntimeObserved': False, 'animation': combat.ability_func[ident].get('Animnames', 'spell')})
    damage_profile = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    gale = abilities['A173']
    initial = integer(require_match(bodies['GX5'], r'P6I\(P7I,P8I,1,([\d.]+)\*SUI\)')[1], 100)
    dot = require_match(bodies['GW5'], r'P6I\(P7I,P8I,1,([\d.]+)\*SUI-([\d.]+)\)')
    for level in gale['levels']:
        level.update({'initialDamageHundredths': initial * level['rank'], 'dotDamageHundredths': integer(dot[1], 100) * level['rank'] - integer(dot[2], 100)})
    gale_proxy = unit_data(combat, rawcode(require_match(bodies['GN5'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]))
    trail = model_free_unit(combat, rawcode(require_match(bodies['GJ5'], r'CreateUnit\(GetOwningPlayer\(I01\),(\d+),')[1]))
    slow_id = rawcode(require_match(bodies['GX5'], r'IA1\(I01,(\d+)\)')[1])
    slow_row = combat.tables['AbilityData'][slow_id]
    slow_functions = combat.ability_func[slow_id]
    bounds = require_match(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    library_path = r'Scripts\Blizzard.j'
    library = combat.read(library_path)
    rect_body = require_match(library.decode('latin1').replace('\r\n', '\n'), r'(?m)^function InitMapRects [\s\S]*?^endfunction$')[0]
    if 'GetCameraBoundMinX()-GetCameraMargin(CAMERA_MARGIN_LEFT)' not in rect_body:
        raise ValueError('Venomancer original playable bounds initialization changed')
    text_call = require_match(bodies['GX5'], r'UYI\(I2S\(25\*SUI\)\+"!",(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    floating_text = {'lifetimeMs': integer(text_call[1], 1000), 'fontSizeMillionths': integer(text_call[2], 1000000), 'colorRgba': [integer(text_call[index]) for index in range(3, 7)], 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'velocityMillionths': [0, integer(require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)], 'fadeMs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'visibility': 'source-visible-to-local-or-observer', 'nativeRuntimeObserved': False}
    max_moves = integer(require_match(bodies['GJ5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1])
    slow = {'ability': slow_id, 'nativeFields': slow_row, 'nativeFunctions': slow_functions, 'durationMs': integer(slow_row['HeroDur1'], 1000), 'moveSlowBasisPoints': integer(slow_row['DataB1'], 10000), 'attackSlowBasisPoints': integer(slow_row.get('DataC1', 0), 10000), 'decayPower': integer(slow_row['DataD1']), 'recoveryPeriodMs': 1000, 'recoveryQuantumUs': 100000, 'nearZeroFactorMillionths': 1000, 'buff': buff_data(combat, slow_row['BuffID1']), 'initialDefaults': {'dataAFieldPresent': 'DataA1' in slow_row, 'dataCFieldPresent': 'DataC1' in slow_row, 'dataEFieldPresent': 'DataE1' in slow_row, 'zeroProfile': True, 'nativeFallbackResolved': False}, 'nativeEngine': {'research': 'games/dota/research/native-fidelity-findings.md', 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'staticVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_7051f56690a935f141a4b169f1a3bfec682bb517b0fb4821f33d1cc7bd1b8622', 'ev_57805068ddad08cb6e1697a83d64331c8c5c656f6d78164b96e642362035d531', 'ev_1f77f838f06e06716dcbbd2a53a368a74fa2521df71b2ef57278a02b8a9ebe7c', 'ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0', 'ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b']}}
    gale_checks = ['Native GN5 SPELL_EFFECT25ms first callback and GetTriggerEvalCount1..29scheduling versus50ms simulation frames', 'Native h07K CreateUnit animation/sound/400flying vision, PTI/PUI bounds/f32 position and o01Wdead100msvision retention', 'Native GX5target-owned e00E A17Nfriend-organic order admission/castpoint/5000missile, missing DataA/C/E base fallback and no extra hidden native damage zero profile', 'Native AEsh15.1second DataD3cube slow with one-second updates/near-zero normalization versus final fixed basispoint rounding; same-frame damage/recovery order', 'Native overlapping A17Nbuff refresh, all independent GW5timers, B0AQpurge/death and green floating-text visibility/lifecycle', 'Native VEshared sound-handle overlaps, exact1.2pitch and spatial audio; source fields retained pending common playback-rate support']
    gale.update({'target': 'point', 'kind': 'active', 'periodUs': integer(require_match(bodies['GN5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'stepFixed': integer(require_match(bodies['GJ5'], r'local real RS2=([\d.]+)')[1], 256), 'maximumMoves': max_moves, 'cleanupEvaluation': max_moves + 1, 'enumRadius': integer(require_match(bodies['GJ5'], r'GroupEnumUnitsInRange\(H03,x,y,(\d+),')[1]), 'enumeratesBeforeMovement': bodies['GJ5'].index('call GroupEnumUnitsInRange') < bodies['GJ5'].index('call SetUnitX'), 'proxy': gale_proxy, 'trail': trail, 'trailEveryEvaluations': integer(require_match(bodies['GJ5'], r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)')[1]), 'slow': slow, 'slowProxy': unit_data(combat, rawcode(require_match(bodies['GX5'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])), 'mapBounds': [integer(bounds[1]) + margin, integer(bounds[2]) + margin, integer(bounds[3]) - margin, integer(bounds[4]) - margin], 'nativeLibrary': {'member': library_path, 'function': 'InitMapRects', 'sha256': hashlib.sha256(rect_body.encode('latin1')).hexdigest()}, 'excludedMarker': rawcode(require_match(bodies['CH1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'dotPeriodUs': integer(require_match(bodies['GX5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'dotExecutions': integer(require_match(bodies['GW5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'dotCleanupEvaluation': integer(require_match(bodies['GW5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1, 'floatingText': floating_text, 'nativeDamageProfile': damage_profile, 'scriptFunctions': ['GN5', 'GJ5', 'GY5', 'GX5', 'GW5', 'GS5', 'M91', 'CH1', 'IC1', 'P6I', 'UYI', 'IO1', 'PTI', 'PUI'], 'evaluationCounterProfile': {'initial': 0, 'incrementBeforeCondition': True, 'staticVerified': True, 'nativeRuntimeObserved': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'}, 'simulationProfile': {'motion': 'integer-fixed256-twentyfive-ms-before-movement-source-polls', 'enumeration': 'center-inclusive-original-source-filters-stable-unit-id-order', 'nativeOrder': 'target-owner-e00e-instant-legal-a17n-application-pending-native-castpoint', 'nativeObserved': False}, 'pendingNativeChecks': gale_checks})
    sting = abilities['A0MY']
    sting_row = combat.tables['AbilityData']['A0MY']
    for level in sting['levels']:
        suffix = str(level['rank'])
        level.update({'damagePerSecondHundredths': integer(sting_row['DataA' + suffix], 100), 'moveSlowBasisPoints': integer(sting_row['DataB' + suffix], 10000), 'attackSlowBasisPoints': integer(sting_row.get('DataC' + suffix, 0), 10000), 'nativePoisonFlags': integer(sting_row['DataD' + suffix])})
    ward_half = integer(require_match(combat.ability_strings['A0MS']['Ubertip'], r'Deals (\d+)% of the DPS of your Poison Sting')[1], 100)
    native_common_path = r'Scripts\common.j'
    native_common = combat.read(native_common_path)
    require_match(native_common.decode('latin1'), r'DAMAGE_TYPE_POISON\s*=\s*ConvertDamageType\(\s*11\s*\)')
    require_match(native_common.decode('latin1'), r'ATTACK_TYPE_NORMAL\s*=\s*ConvertAttackType\(\s*0\s*\)')
    sting_checks = ['Native final POISON11damage matrix/resistance/immunity/minimum-life and raw DataA3/7/12/15versus original tooltip5/10/15/20', 'Native final Ward source damage modifiers and buff flag0x100consumers versus original A0MSstrings50percent statement; closed ability/buff amount path emits the same DataA without source-class division', 'Native10msfirst/1second event dispatch quantization, declared-duration candidate counts versus refresh/removal/expiry and same-frame callbacks', 'Native Bpoi/Bpsdactive roles, complete poison refresh/cadence/slow source selection beyond the observed amount-duration guard, missile release-versus-impact data-row capture, orb precedence, critical/lifesteal and illusion inheritance', 'Native damage-source retention after ward death/removal, purge/immunity transitions and original PoisonStingTarget lifecycle']
    sting.update({'target': 'passive', 'kind': 'passive', 'buffs': [buff_data(combat, ident) for ident in sting_row['BuffID1'].split(',')], 'nativeTooltipDamagePerSecond': [integer(value) for value in re.findall(r'Deals (\d+) poison damage per second', combat.ability_strings['A0MY']['Ubertip'])], 'firstDelayUs': 10000, 'periodUs': 1000000, 'nativeBuffFlags': 256, 'nativeTooltipWardDamageBasisPoints': ward_half, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'attackTypeIndex': 0, 'damageType': 'DAMAGE_TYPE_POISON', 'damageTypeIndex': 11, 'damageTypeMask': 2048}, 'nativeEngine': {'research': 'games/dota/research/native-poison-sting.md', 'researchSha256': '02ab05cb9b55433661c1411e0d8997b17734f9ea195727c5e9a7e2cb053c9342', 'staticVerified': True, 'nativeRuntimeObserved': False, 'finalDamageMatrixResolved': False, 'hostRawZeroFlag': {'offset': 92, 'mask': 1073741824, 'classificationResolved': False}, 'impactVtableOffset': 844, 'impactFunction': '0x6f13f2f0', 'refresh': {'comparisonObserved': True, 'handler': '0x6f113ba0->0x6f0d53c0', 'comparison': 'old-amount-times-remaining-duration-versus-new-amount-times-new-duration', 'unconditionalLatestSourceRankRestartVerified': False, 'cadenceAndCompleteSlowUpdateResolved': False}, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'abilityClass': 'CAbilityVenomSpear', 'abilityVtable': '0x6f8da24c', 'buffClass': 'CBuffPoisonAttack', 'buffVtable': '0x6f8bdc04', 'stackingSelectorMask': 7, 'stackingSelectorValue': 0, 'firstDamageFlags': 0, 'periodicDamageFlags': 2, 'evidenceDirectory': '.local/dota/validation/native-poison-sting', 'nativeEnums': {'member': native_common_path, 'sha256': hashlib.sha256(native_common).hexdigest()}, 'evidenceIds': ['ev_0b4fa63f77b6808a7834611063863eb33ce49fd2cb74fb033127ecafd6cf7bca', 'ev_4d7d90a4382507abe0ac694344f0f060e1e5f67b53d49c2bafec209f2290a688', 'ev_fc36ab611a68343c38d306437e7c5e47d455c59971a0bc63af1636d14665ae00', 'ev_56633f0ccf1619e963819a8b79aa5b7a665bc779eb1583856c5935b1d8ac3b70', 'ev_0f9189e85702e854f763637ef3b162c651bda42e44e4a5d6512e5b5676366263', 'ev_16e7dc235cf76371f2a8120975f8cc668eb83739b048b14125840f274a283bfe']}, 'simulationProfile': {'damage': 'native-raw-DataA-POISON11-tuple-through-current-magic-resistance-profile-pending-final-native-matrix', 'period': 'native-static10ms-first-then-one-second-candidate-deadlines-unrefreshed-unfiltered-uninterrupted-expiration-callbacks-pending', 'wardDamageBasisPoints': 10000, 'wardDamageSource': 'closed-native-ability-buff-amount-path-emits-same-DataA-no-source-class-division-final-matrix-pending', 'selection': 'observed-local-amount-duration-guard-rejects-lower-potential;accepted-new-buff-restart-and-slow-update-remain-explicit-profile-pending-complete-refresh-path', 'rankCapture': 'attack-release-profile-pending-native-missile-data-row-lifetime', 'buffArt': 'one-original-poisonsting-model-with-both-native-buff-markers-profile', 'sourceRetention': 'captured-native-source-proxy-after-ward-body-removal', 'nativeObserved': False}, 'scriptFunctions': ['HO5', 'H25', 'MB1'], 'pendingNativeChecks': sting_checks})
    ward = abilities['A0MS']
    units = {}
    for level in ward['levels']:
        ident = combat.tables['AbilityData']['A0MS']['UnitID' + str(level['rank'])]
        level['unitId'] = ident
        units[ident] = unit_data(combat, ident)
        units[ident]['acquireRadius'] = integer(combat.tables['UnitWeapons'][ident]['acquire'])
        units[ident]['timedLifeBuff'] = combat.tables['AbilityData']['A0MS']['BuffID1']
    ward_checks = ['Native AOwd point placement, pathing/collision/ward control/attack targeting and BOwd40second timed-life versus global unit-entry helpers', 'Native HO5summon-event copy only current A0MYrank, no retroactive upgrades, raw bounty14..17and physical attack/credit after caster death', 'Native o00T/U/V/W birth/stand/attack/death, snapMissile1900/225launch/0.15arc, native shadow1200/800vision and ACmiimmunity']
    ward.update({'target': 'point', 'kind': 'active', 'stingAbility': rawcode(require_match(bodies['HO5'], r'GetUnitAbilityLevel\(P7I,(\d+)\)')[1]), 'stingCopiedOnlyOnSummon': True, 'timedLifeBuff': combat.tables['AbilityData']['A0MS']['BuffID1'], 'scriptFunctions': ['HO5', 'H25', 'MB1'], 'simulationProfile': {'spawn': 'one-original-point-ward-common-controllable-summoned-unit-pipeline', 'nativeObserved': False}, 'pendingNativeChecks': ward_checks})
    nova = abilities['A013']
    upgraded_id = rawcode(require_match(bodies['H15'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    durations = [integer(require_match(bodies['GU5'], r'local real DC1=([\d.]+)')[1])] + [integer(value) for value in re.findall(r'set DC1=([\d.]+)', bodies['GU5'])]
    damages = [integer(require_match(bodies['GU5'], r'local real PAI=([\d.]+)')[1], 100)] + [integer(value, 100) for value in re.findall(r'set PAI=([\d.]+)', bodies['GU5'])]
    for definition, offset in [(nova, 0), (upgraded, 1)]:
        for level in definition['levels']:
            effective = level['rank'] + offset
            level.update({'effectiveRank': effective, 'damagePerTickHundredths': damages[effective - 1], 'damageExecutions': durations[effective - 1], 'damagePeriodUs': 1000000})
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'EC57', 'big')) + r' then\nreturn (\d+)')[1])
    book = combat.tables['AbilityData'][book_id]
    replacement_id = book['DataA1']
    replacement = combat.tables['AbilityData'][replacement_id]
    if any(replacement[field + '1'] != 'A013,' + upgraded_id for field in ['DataC', 'DataD', 'DataE', 'DataF']):
        raise ValueError('Venomancer original Scepter engineering replacement changed')
    alias = require_match(bodies['ED1'], r'EE1==' + str(int.from_bytes(b'EC57', 'big')) + r' then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    native_items = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if not item:
            continue
        ident = rawcode(item[1])
        if alias in registered:
            native_items.add(ident)
        if aliases & registered and combat.tables['ItemData'][ident]['class'] == 'Permanent':
            item_ids.append(ident)
    if len(native_items) != 1:
        raise ValueError('Venomancer original Scepter item changed')
    item_id = next(iter(native_items))
    native_item = {'id': item_id, 'alias': alias, 'name': clean(combat.items[item_id]['Name']), 'icon': combat.resource(combat.item_func[item_id]['Art']), 'nativeFields': combat.tables['ItemData'][item_id], 'nativeFunctions': combat.item_func[item_id]}
    count = integer(require_match(bodies['H05'], r'exitwhen i>(\d+)')[1])
    angle = integer(require_match(bodies['H05'], r'Cos\(i\*(\d+)\*bj_DEGTORAD\)')[1])
    native_summon_row = combat.tables['AbilityData']['A013']
    nova_checks = ['Native e017500speed fly IssuePointOrder acceleration/turn/pathing/bounds and18ray20degree geometry; current fixed256linear motion evaluates each30msoriginal poll', 'Native CA1/CI1GroupEnum center281inclusive/collision/hidden/mechanical/immunity capture order and A1W5shared marker admission', 'Native GR5immediate TriggerEvaluate plus GT5one-second full-damage counts, caster/target death and A1W5/B028self-aura refresh/purge/lifecycle', 'Native GT5hero/illusion0.75versus other1.0inclusive raw cap minus2HP; exact f32 rounding, magic resistance/amplification and custom immunity damage matrix', 'Native ANsgimplicit e00Ecount1summon duration/base fallback and unit-entry lifecycle; preview creates one original e00E through common global-entry20second profile, native spell duration fallback remains unresolved', 'Native A0UB/A0UA/A0A6Scepter acquisition/loss/ability-ID/rank/cooldown event timing and original I016conversion', 'Native e017ChimaeraAcid unit birth/death/SpecialartWispExplode applicability and PoisonHands head buff/ability-art phase']
    nova.update({'target': 'none', 'kind': 'active', 'rayCount': count, 'angleStepDegrees': angle, 'rayDirectionsMillionths': [[round(math.cos(index * angle * math.pi / 180) * 1000000), round(math.sin(index * angle * math.pi / 180) * 1000000)] for index in range(1, count + 1)], 'destinationDistance': integer(require_match(bodies['H05'], r'"move",x\+(\d+)\*Cos')[1]), 'waveLifetimeUs': integer(require_match(bodies['H05'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000000), 'timedLifeBuff': rawcode(require_match(bodies['H05'], r'UnitApplyTimedLife\(I01,(\d+),')[1]), 'proxy': unit_data(combat, rawcode(require_match(bodies['H05'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])), 'capturePeriodUs': integer(require_match(bodies['GU5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'captureRadius': sum(integer(value) for value in require_match(bodies['GQ5'], r'GetUnitY\(IG1\),(\d+)\+(\d+),Condition').groups()), 'damagePeriodUs': integer(require_match(bodies['GR5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'immediateEvaluate': 'call TriggerEvaluate(t)' in bodies['GR5'], 'markerAbility': rawcode(require_match(bodies['GR5'], r'IA1\(P8I,(\d+)\)')[1]), 'markerNativeFields': combat.tables['AbilityData']['A1W5'], 'markerNativeFunctions': combat.ability_func['A1W5'], 'buff': buff_data(combat, 'B028'), 'heroLifeFactorBasisPoints': integer(require_match(bodies['GT5'], r'local real IS5=([\d.]+)')[1], 10000), 'otherLifeFactorBasisPoints': integer(require_match(bodies['GT5'], r'set IS5=([\d.]+)')[1], 10000), 'rawLifePaddingHundredths': integer(require_match(bodies['GT5'], r'UNIT_STATE_LIFE\)/IS5-(\d+)')[1], 100), 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'nativeDamageProfile': damage_profile, 'nativeSummon': {'unit': unit_data(combat, native_summon_row['UnitID1']), 'count': integer(native_summon_row['DataA1']), 'durationFieldPresent': 'Dur1' in native_summon_row, 'durationResolved': False, 'simulationProfile': 'one-common-native-e00e-summon-global-AG2-hidden-invulnerable-pathless20seconds-until-native-ANsg-duration-fallback-is-closed'}, 'scepter': {'supported': True, 'bookAbility': book_id, 'upgradeAbility': replacement_id, 'ability': upgraded_id, 'levels': upgraded['levels'], 'nativeFields': combat.tables['AbilityData'][upgraded_id], 'bookNativeFields': book, 'upgradeNativeFields': replacement, 'nativeItem': native_item, 'itemIds': sorted(set(item_ids)), 'source': ['EF1', 'ED1', 'EH1', 'main']}, 'scriptFunctions': ['H05', 'H15', 'GU5', 'GQ5', 'GP5', 'GR5', 'GT5', 'MA1', 'CA1', 'CI1', 'IC1', 'P6I', 'EF1', 'ED1', 'EH1'], 'simulationProfile': {'time': 'integer-microsecond-source30ms-capture-and-one-second-DOT-deadlines-on50ms-frames', 'enumeration': 'original-CA1-over-stable-unit-id-order-fixed256-center-inclusive-radius', 'lifeCap': 'original-integer-rational-raw-cap-before-standard-damage-no-invented-final-life-clamp', 'nativeObserved': False}, 'pendingNativeChecks': nova_checks})
    sound = require_match(bodies['main'], r'set VE=CreateSound\("([^"]+)",(true|false),(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    combat.read(sound_path)
    explicit_sounds = {'venomancerGale': {'paths': [sound_path], 'source': {'function': 'main/GN5/IO1', 'handle': 'VE', 'label': require_match(bodies['main'], r'SetSoundParamsFromLabel\(VE,"([^"]+)"\)')[1], 'durationMs': integer(require_match(bodies['main'], r'SetSoundDuration\(VE,(\d+)\)')[1]), 'pitchMilli': integer(require_match(bodies['main'], r'SetSoundPitch\(VE,([\d.]+)\)')[1], 1000), 'volume': integer(require_match(bodies['IO1'], r'SetSoundVolume\(I11,(\d+)\)')[1]), 'looping': sound[2] == 'true', 'is3d': sound[3] == 'true', 'stopWhenOutOfRange': sound[4] == 'true', 'fadeInMs': integer(sound[5]), 'fadeOutMs': integer(sound[6]), 'eax': sound[7]}}}
    native_unit = unit_data(combat, 'EC57')
    audio = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'EC57' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Venomancer original tavern changed')
    return {'heroSpec': {'key': 'venomancer', 'id': 'EC57', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['EC57']['Buttonpos'].split(',')))}, 'abilities': abilities, 'summonedUnits': units, 'appearance': {'properNames': [clean(value) for value in combat.strings['EC57']['Propernames'].split(',')], 'nativeUnit': native_unit, 'nativeProfile': combat.func['EC57']}, 'explicitSounds': explicit_sounds, 'modelAudio': audio, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': gale_checks + sting_checks + ward_checks + nova_checks}
