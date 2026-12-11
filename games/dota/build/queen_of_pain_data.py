import hashlib
import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Queen of Pain original source changed: ' + pattern)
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
                raise ValueError('Queen of Pain original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Queen of Pain original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    return {'id': ident, 'icon': combat.resource(row['Buffart']), 'nativeFields': row, **original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin'))}


def projectile_data(combat, ident):
    row = combat.ability_func[ident]
    return {**original_effect(combat, row['Missileart']), 'speed': integer(row['Missilespeed']), 'homing': bool(integer(row.get('MissileHoming', 0))), 'arcBasisPoints': integer(row.get('MissileArc', 0), 10000)}


def proxy_data(combat, ident):
    proxy = combat.unit(ident)
    proxy['visual'] = original_effect(combat, proxy['model'])
    return proxy


def label_sound(combat, label):
    path = r'UI\SoundInfo\UnitAckSounds.slk'
    table = slk(combat.read(path))
    row = next(value for key, value in table.items() if key.lower() == label.lower())
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')]
    for resource in paths:
        combat.read(resource)
    return {'paths': paths, 'source': {'label': label, 'source': path, 'looping': 'LOOPING' in row['Flags'].split(','), 'is3d': 'WANT3D' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row}}


def build_queen_of_pain(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['YB5', 'YC5', 'YD5', 'YE5', 'R81', 'YF5', 'YG5', 'YH5', 'YZ5', 'R91', 'IJ1', 'ID1', 'C51', 'CA1', 'CI1', 'IC1', 'P6I', 'B11', 'SCI', 'SBI', 'UEI', 'UTI', 'QLI', 'NKI', 'NYI', 'NXI', 'NNI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A0Q7', 'A0ME', 'A04A', 'A306']
    upgraded_id = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['YZ5'])[1])
    abilities = {ident: combat.ability(ident) for ident in [*skills, upgraded_id]}
    for ident, definition in abilities.items():
        definition.update({'target': 'unit' if ident == skills[0] else 'none' if ident == skills[2] else 'point', 'nativeFunctions': combat.ability_func[ident], 'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeRuntimeObserved': False})
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    shadow = abilities['A0Q7']
    for rank in shadow['levels']:
        suffix = str(rank['rank'])
        row = shadow['nativeFields']
        rank.update({'initialDamageHundredths': integer(row['DataE' + suffix], 100), 'damagePerTickHundredths': integer(row['DataA' + suffix], 100), 'moveSlowBasisPoints': integer(row['DataB' + suffix], 10000), 'attackSlowBasisPoints': integer(row.get('DataC' + suffix, 0), 10000), 'decayPower': integer(row['DataD' + suffix]), 'periodUs': integer(row['Cast' + suffix], 1000000), 'nativeCastFieldMs': integer(row['Cast' + suffix], 1000), 'castTimeMs': 0, 'unitDurationMs': integer(row['Dur' + suffix], 1000)})
    shadow_checks = ['Native AEsh explicit DataE initial-damage tuple and observer ordering versus SPELL_EFFECT/missile hit; no absent-DataE fallback assumption applies to A0Q7', 'Native confirmed Cast3s damage cadence and independent1s cubic DataD3 recovery versus binary32 arithmetic, buff clock and final same-frame event order', 'Native AEsh reqLevel1magic-immune admission, initial/DoT immunity transitions, visibility/disjoint/spell-block phases and organic/ward/illusion filters', 'Native BEsh refresh/stacking/purge/death and absent DataC zero-profile versus base-record fallback', 'Native ShadowStrikeMissile1200homing and BEsh overhead original MDX/audio event lifetime']
    shadow.update({'projectile': projectile_data(combat, 'A0Q7'), 'buff': buff_data(combat, shadow['nativeFields']['BuffID1']), 'spellBlockBuffs': shields, 'slowRecovery': {'periodUs': 1000000, 'formula': 'abs(elapsed-duration)^DataD/duration^DataD', 'initialFactorBasisPoints': 10000, 'quantization': 'integer-us-exact-BigInt-power-floor-final-basispoints', 'nativeRuntimeObserved': False}, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'attackTypeIndex': 0, 'damageType': 'DAMAGE_TYPE_SHADOW_STRIKE', 'damageTypeIndex': 25, 'damageTypeMask': 33554432}, 'nativeEngine': {'research': 'games/dota/research/native-fidelity-findings.md', 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'staticVerified': True, 'nativeRuntimeObserved': False, 'functions': {'abilityCast': '0x6f1f2670', 'missileImpact': '0x6f1fb760', 'buffInit': '0x6f1d51e0', 'factor': '0x6f1dd190', 'slowApplication': '0x6f11bbf0', 'elapsedClock': '0x6f4775d0'}, 'evidenceIds': ['ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b', 'ev_57805068ddad08cb6e1697a83d64331c8c5c656f6d78164b96e642362035d531', 'ev_1f77f838f06e06716dcbbd2a53a368a74fa2521df71b2ef57278a02b8a9ebe7c']}, 'nativeDefaults': {'initialDamageFieldsPresent': ['DataE' + str(rank) in shadow['nativeFields'] for rank in range(1, 5)], 'attackSlowFieldsPresent': ['DataC' + str(rank) in shadow['nativeFields'] for rank in range(1, 5)], 'attackSlowResolved': False}, 'simulationProfile': {'timing': 'captured-native-missile-and-impact-rank-three-second-dot-five-ticks-before15.1second-expiry', 'slow': 'independent-one-second-cubic-recovery-exact-integer-powers-floor-final-basispoints', 'sameFrame': 'slow-before-dot-on50ms-evaluation-pending-native-event-order', 'damage': 'shared-magical-profile-native-initial-and-resistance-matrix-unobserved', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': shadow_checks})
    blink = abilities['A0ME']
    for rank in blink['levels']:
        suffix = str(rank['rank'])
        rank.update({'minRange': integer(blink['nativeFields']['DataB' + suffix]), 'maxRange': integer(blink['nativeFields']['DataA' + suffix])})
    marker = require_match(bodies['B11'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    if str(int.from_bytes(b'A0ME', 'big')) not in bodies['B11']:
        raise ValueError('Queen of Pain Blink lost source disjoint-marker registration')
    blink_checks = ['Native AEbl minimum200maximum1300clamping, zero/short casts,330msduration versus accepted effect/relocation and blocked terrain/collision', 'Native A0ME CarrionSwarmDamage Specialart/Areaeffectart exact source/destination attachment/audio phases', 'Native Blink missile disjoint versus script-owned IJ1 false818 flights and B11/SCI200ms4422marker/SBI2reset ordering']
    blink.update({'animation': combat.ability_func['A0ME']['Animnames'], 'sourceEffect': original_effect(combat, combat.ability_func['A0ME']['Specialart']), 'targetEffect': original_effect(combat, combat.ability_func['A0ME']['Areaeffectart']), 'disjointMarker': {'key': integer(marker[1]), 'durationUs': integer(marker[2], 1000000), 'activeValue': integer(require_match(bodies['SCI'], r'SaveInteger[^\n]+,\((\d+)\)\)')[1]), 'expiredValue': integer(require_match(bodies['SBI'], r'SaveInteger[^\n]+,\((\d+)\)\)')[1])}, 'simulationProfile': {'relocation': 'accepted-effect-minimum-maximum-clamped-fixed256-then-shared-original-grid-landing', 'nativeObserved': False}, 'scriptFunctions': ['B11', 'SCI', 'SBI'], 'pendingNativeChecks': blink_checks})
    allowed_ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    excluded_marker = rawcode(require_match(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    scream = abilities['A04A']
    damages = [integer(value, 100) for value in re.findall(r'(?m)^set PAI=(\d+)$', bodies['YC5'])]
    for rank, damage in zip(scream['levels'], damages):
        rank['damageHundredths'] = damage
    shot = require_match(bodies['YC5'], r'IJ1\(P7I,P8I,(\d+),"([^"]+)",(\d+),(true|false)\)')
    period_us = integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    scream_checks = ['Native AEfk absent DataA/DataC final default/base fallback and native effect behavior versus exact YD5/YC5 scripted damage', 'Native C51 enumeration ordering/center boundaries, A04R and CI1 exceptions with no added visibility/organic/immunity restrictions', 'Native IJ1/ID130ms first/final timer, move-before-near-hit test, captured owner/target/rank and caster death/removed handles', 'Native IJ1false818tracked flights survive native4422/disjoint markers, target death and invisible/blinking target movement', 'Native h0BP65height Birth/Stand/Death and AHSL/AOSH audio tracks, native BansheeWarcry versus explicit OF BansheeDeath channel preemption']
    scream.update({'scriptRadius': integer(require_match(bodies['YD5'], r'GetUnitY\(P7I\),(\d+),Condition\(function C51\)')[1]), 'periodUs': period_us, 'speed': integer(shot[3]), 'stepFixed': integer(shot[3]) * period_us * 256 // 1000000, 'disjointable': shot[4] == 'true', 'projectile': proxy_data(combat, rawcode(shot[1])), 'effect': original_effect(combat, combat.ability_func['A04A']['Effectart']), 'excludedMarker': excluded_marker, 'allowedAncientTypes': allowed_ancients, 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'nativeDefaults': {'damageFieldsPresent': ['DataA' + str(rank) in scream['nativeFields'] for rank in range(1, 5)], 'baseNativeDamageHundredths': [integer(combat.tables['AbilityData']['AEfk']['DataA' + str(rank)], 100) for rank in range(1, 5)], 'damageResolved': False, 'simulationProfile': 'script-only-damage-with-zero-native-omitted-field-profile-pending-base-fallback'}, 'soundKey': 'queenOfPainScream', 'nativeSoundKey': 'queenOfPainScreamNative', 'simulationProfile': {'flight': 'integer-us30ms21unit-move-before-near-hit-script-tracking-no-disjoint', 'enumeration': 'source-C51-fixed256-inclusive500centers-stable-unit-id-order-pending-native-group-order', 'model': 'original65height-h0BP-Birth-then-Stand-and-native-Death-track-after-KillUnit', 'nativeObserved': False}, 'scriptFunctions': ['YB5', 'YC5', 'YD5', 'YE5', 'R81', 'IJ1', 'ID1', 'C51', 'CI1', 'IC1', 'NKI', 'NYI', 'NXI', 'P6I'], 'pendingNativeChecks': scream_checks})
    wave = abilities['A306']
    upgraded = abilities[upgraded_id]
    formula = require_match(bodies['YG5'], r'set PAI=(\d+)\+(\d+)\*SUI')
    formulas = re.findall(r'set PAI=(\d+)\+(\d+)\*SUI', bodies['YG5'])
    for definition, coefficients in [(wave, formulas[0]), (upgraded, formulas[1])]:
        for rank in definition['levels']:
            rank['damageHundredths'] = (integer(coefficients[0]) + integer(coefficients[1]) * rank['rank']) * 100
    hero_number = str(int.from_bytes(b'UC01', 'big'))
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    book = combat.tables['AbilityData'][book_id]
    upgrade_id = book['DataA1']
    replacement = combat.tables['AbilityData'][upgrade_id]
    if replacement['DataC1'] != 'A306,' + upgraded_id:
        raise ValueError('Queen of Pain original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    wave_period = integer(require_match(bodies['YH5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    speed = integer(require_match(combat.jass, r'constant real WWI=([\d.]+)')[1])
    radius = require_match(bodies['YG5'], r'local real r=(\d+)\+(\d+)\*IT3/(\d+)')
    wave_checks = ['Native YG5f32 direction/QLI sqrt/radius and20ms scheduling, move-before-center enumeration and strict pre-distance900stop permitting902sample', 'Native current-caster motion/death/removed handle and live A306/A307 rank/upgrade replacement during an existing wave', 'Native CA1stable-group order, no extra organic/visibility/immunity filters and once-only hit set including invulnerable targets', 'Native P6I7 HERO/UNIVERSAL versus Aetl/B01N HERO/MAGIC exceptions, immunity/ethereal/armor-type/observer matrix', 'Native h0EW65height original Attack-only model, seven DBAN event keys, KillUnit missing Death sequence and native animation/audio lifetime']
    wave.update({'periodUs': wave_period, 'speed': speed, 'stepFixed': speed * wave_period * 256 // 1000000, 'maximumRelativeDistance': integer(require_match(bodies['YG5'], r'if IT3>(\d+) then')[1]), 'startRadius': integer(radius[1]), 'radiusGrowth': integer(radius[2]), 'radiusDistanceDivisor': integer(radius[3]), 'strictStop': True, 'usesCurrentCasterPosition': 'QLI(P7I,IG1)' in bodies['YG5'], 'usesCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['YG5'], 'projectile': proxy_data(combat, rawcode(require_match(bodies['YH5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])), 'excludedMarker': excluded_marker, 'allowedAncientTypes': allowed_ancients, 'damageExceptions': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)', bodies['P6I'].split('elseif P9I==7 then')[1].split('elseif P9I==8')[0])], 'nativeDamageProfile': {'p6iMode': 7, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_UNIVERSAL', 'attack': True, 'ranged': True}, 'exceptionDamageProfile': {'p6iMode': 7, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'normalDamageBaseHundredths': integer(formulas[0][0], 100), 'normalDamagePerRankHundredths': integer(formulas[0][1], 100), 'upgradedDamageBaseHundredths': integer(formulas[1][0], 100), 'upgradedDamagePerRankHundredths': integer(formulas[1][1], 100), 'noAbilityDamageHundredths': integer(formulas[1][0], 100), 'scepter': {'ability': upgraded_id, 'bookAbility': book_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'bookFields': book, 'replacementFields': replacement, 'itemIds': sorted(set(item_ids)), 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'movement': 'integer-us20ms22unit-fixed256-vector-current-caster-relative-distance-rounded-to-fixed256-floor-radius', 'rank': 'live-original-ability-level-on-every-sample-including-zero-upgraded-rank200fallback', 'model': 'original-only-Attack-to-native-sequence-end-after-KillUnit-no-invented-Death-or-loop', 'damage': 'P6I7-normalized-pure-with-original-tuple-retained-pending-native-matrix', 'nativeObserved': False}, 'scriptFunctions': ['YF5', 'YG5', 'YH5', 'YZ5', 'R91', 'CA1', 'CI1', 'IC1', 'QLI', 'UEI', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': wave_checks})
    upgraded.update({'pendingNativeChecks': wave_checks, 'nativeDamageProfile': wave['nativeDamageProfile']})
    sound = require_match(bodies['main'], r'set OF=CreateSound\("([^"]+)",(true|false),(true|false),(true|false),(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    combat.read(sound_path)
    explicit_sounds = {'queenOfPainScream': {'paths': [sound_path], 'source': {'function': 'main/YD5', 'looping': sound[2] == 'true', 'is3d': sound[3] == 'true', 'stopWhenOutOfRange': sound[4] == 'true', 'fadeInMs': integer(sound[5]), 'fadeOutMs': integer(sound[6]), 'eax': sound[7], 'volumePercent': integer(require_match(bodies['YD5'], r'PlaySoundOnUnitBJ\(OF,(\d+),P7I\)')[1])}}, 'queenOfPainScreamNative': label_sound(combat, combat.ability_func['A04A']['Effectsound'])}
    profile = combat.func['UC01']
    taverns = {unit['type'] for unit in combat.scene['units'] if 'UC01' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Queen of Pain original tavern changed')
    ability_bytes = combat.read('war3map.w3a')
    return {'heroSpec': {'key': 'queenOfPain', 'id': 'UC01', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['UC01']['Propernames'].split(',')], 'nativeProfile': profile, 'nativeGraphics': combat.tables['UnitUI']['UC01']}, 'nativeDefaults': {'heroMissileSpeedFieldPresent': any(key.lower() == 'missilespeed' for key in profile), 'heroMissileSpeedResolved': False, 'heroMissileSpeedProfile': 'existing-reader-zero-for-omitted-unitfunc-field-pending-native-default'}, 'sourceObjects': {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(ability_bytes).hexdigest()}}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': shadow_checks + blink_checks + scream_checks + wave_checks + ['Native UC01 omitted UnitFunc Missilespeed final default/base fallback and original ordinary KnifeMissile flight timing']}
