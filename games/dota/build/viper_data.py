import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Viper original source changed: ' + pattern)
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
                raise ValueError('Viper original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Viper original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    normalized = {key.lower(): value for key, value in row.items()}
    result = {'id': ident, 'nativeFunctions': row}
    if normalized.get('buffart'):
        result['icon'] = combat.resource(normalized['buffart'])
    if normalized.get('targetart'):
        result.update(original_effect(combat, normalized['targetart'], normalized.get('targetattach', 'origin')))
    return result


def projectile_data(combat, ident):
    row = {key.lower(): value for key, value in combat.ability_func[ident].items()}
    return {**original_effect(combat, row['missileart']), 'speed': integer(row['missilespeed']), 'arcBasisPoints': integer(row.get('missilearc', 0), 10000), 'homing': row.get('missilehoming') == '1', 'nativeFunctions': combat.ability_func[ident]}


def model_audio(combat, models):
    lookup_path = r'UI\SoundInfo\AnimLookups.slk'
    sounds_path = r'UI\SoundInfo\AnimSounds.slk'
    lookups = slk(combat.read(lookup_path))
    definitions = slk(combat.read(sounds_path))
    result = {}
    for model in sorted(models):
        for event in sorted(sound_events(combat.read(model))):
            lookup = lookups.get(event)
            definition = definitions.get(lookup.get('SoundLabel')) if lookup else None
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


def build_viper(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['H35', 'H45', 'H55', 'MC1', 'H65', 'H75', 'H85', 'H95', 'HA5', 'MD1', 'HB5', 'HC5', 'ME1', 'G21', 'G2O', 'RLI', 'RKI', 'BJ1', 'P6I', 'EF1', 'ED1', 'EH1', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = sorted([ident for ident in combat.tables['UnitAbilities']['EC77']['heroAbilList'].split(',') if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeRuntimeObserved': False, 'animation': combat.ability_func[ident].get('Animnames', 'spell')})
    poison = abilities['A09V']
    poison_row = combat.tables['AbilityData']['A09V']
    for level in poison['levels']:
        suffix = str(level['rank'])
        level.update({'damagePerSecondHundredths': integer(poison_row['DataB' + suffix], 100), 'moveSlowBasisPoints': integer(poison_row['DataC' + suffix], 10000), 'attackSlowBasisPoints': integer(poison_row['DataD' + suffix], 10000), 'periodMs': integer(poison_row['DataA' + suffix], 1000), 'nativePoisonFlags': integer(poison_row['DataE' + suffix])})
    poison_checks = ['Native AEpa manual and automatic spell-event/attack-event ordering, orb priority with other orbs/buff placers and insufficient-mana release fallback', 'Native AEpa20mana debit on attack release versus attack start/cancel/miss and primary attack armor/critical/illusion interactions', 'Native AEpa two-second poison first/last tick phase, refresh rank/source/cadence, purge/death/immunity and DataE8poison flags', 'Native ranged manual600range versus ordinary575range,1500CorrosiveBreath homing/disjoint, source330ms point scaled by attack speed and original visual SND phases']
    poison.update({'target': 'unit', 'kind': 'active', 'orderOn': combat.ability_func['A09V']['Orderon'], 'orderOff': combat.ability_func['A09V']['Orderoff'], 'projectile': projectile_data(combat, 'A09V'), 'buff': buff_data(combat, poison_row['BuffID1']), 'scriptFunctions': ['H55', 'MC1'], 'simulationProfile': {'manualWindup': 'shared-native-attack-ability-pipeline-ordinary-attack-speed-point-and-interval-on50ms-frames', 'release': 'shared-manual-attack-ability-costs-once-at-release;auto-consumes-mana-at-common-release', 'poison': 'first-tick-after-one-second;two-ticks;reapplication-restarts-cadence-and-captures-latest-rank', 'nativeObserved': False}, 'pendingNativeChecks': poison_checks})
    toxin = abilities['A1A3']
    factor = integer(require_match(bodies['H45'], r'local real EB2=([\d.]+)\*GetUnitAbilityLevel')[1], 4)
    for level in toxin['levels']:
        level['baseDamageQuarters'] = factor * level['rank']
    bits = []
    for index, number in re.findall(r'(?m)^set BS\[(\d+)\]=(\d+)$', bodies['main']):
        ident = rawcode(number)
        row = combat.tables['AbilityData'][ident]
        bits.append({'index': integer(index), 'id': ident, 'damage': integer(row['DataA1']), 'nativeFields': row})
    bits.sort(key=lambda value: value['index'])
    if [value['damage'] for value in bits] != [1 << index for index in range(9)]:
        raise ValueError('Viper original G21 damage bit values changed')
    toxin_checks = ['Native EVENT_PLAYER_UNIT_ATTACKED versus AEpa SPELL_CAST event order, cancellation, attack-speed sampling and350ms temporary-bit reset relative to release', 'Native H45 float32 life-percentage strict80/60/40/20boundaries, half nonhero R2I truncation, allied explicit poison requests, illusions and dead handles', 'Native G21 AIat bit stacking with item/percent/critical damage and overlapping H35timers/native4277guard']
    toxin.update({'target': 'passive', 'kind': 'passive', 'thresholdPercentages': [integer(value) for value in re.findall(r'(?:if|elseif) TH4>(\d+) then', bodies['H45'])], 'strictGreaterThan': True, 'temporaryMs': integer(require_match(bodies['H45'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'guardNativeKey': integer(require_match(bodies['H45'], r'\(\((\d+)\)\),\(1\)')[1]), 'nonHeroDivisor': integer(require_match(bodies['H45'], r'set EB2=EB2/(\d+)')[1]), 'nativeRounding': 'R2I-towards-zero', 'captureEvents': ['EVENT_PLAYER_UNIT_ATTACKED', 'EVENT_PLAYER_UNIT_SPELL_CAST'], 'damageBits': bits, 'scriptFunctions': ['H35', 'H45', 'H55', 'G21', 'MC1'], 'simulationProfile': {'percentage': 'integer-life-times100-compared-to-integer-max-life-times-original-threshold', 'capture': 'attack-start-or-explicit-poison-spell-start;temporary-flat-bonus-sampled-at-release', 'nativeObserved': False}, 'pendingNativeChecks': toxin_checks})
    skin = abilities['A0MM']
    container_ids = [rawcode(value) for value in re.findall(r'call IA1\(P8I,(\d+)\)', bodies['H75'])]
    skin_row = combat.tables['AbilityData']['A0MM']
    skin_damage = require_match(bodies['H65'], r'P6I\(P7I,P8I,1,([\d.]+)\+([\d.]+)\*SUI\)')
    effect_id = None
    for level, container_id in zip(skin['levels'], container_ids):
        container = combat.tables['AbilityData'][container_id]
        effect_id, aura_id = container['DataA1'].split(',')
        aura = combat.tables['AbilityData'][aura_id]
        level.update({'damageTakenBasisPoints': integer(skin_row['DataE' + str(level['rank'])], 10000), 'damagePerTickHundredths': integer(skin_damage[1], 100) + integer(skin_damage[2], 100) * level['rank'], 'moveSlowBasisPoints': -integer(aura['DataA1'], 10000), 'attackSlowBasisPoints': -integer(aura['DataB1'], 10000), 'container': container_id, 'auraAbility': aura_id, 'auraNativeFields': aura, 'containerNativeFields': container})
    effect_func = {key.lower(): value for key, value in combat.ability_func[effect_id].items()}
    skin_checks = ['Native HA5first-real-rank registration and EVENT_UNIT_DAMAGED zero/normalized amount ordering, lethal damage and dead caster persistence', 'Native H85strict QLI1400distance, A04Rowner proxy mapping, structure/allied/RKIimmunity source exclusion and BNdoon-Viper suppression', 'Native H75target-shared684expiry and first-caster/first-rank capture; exact-expiry recast duplicate timers and aura container availability', 'Native H65strict-expiry fifth-second cleanup, immune/death cleanup, four magic fire ticks and W3Iglobal recursion suppression', 'Native A23W/U/V/X Aasl negative self-aura update/purge/lingering phases, BJ1excluded buildings and A23Tchest plus B0EAdefault-origin poison effect duplication', 'Native AIddmagic resistance composition with base hero/item and G2Oinventory remove/add/rank restoration']
    skin.update({'target': 'passive', 'kind': 'passive', 'durationMs': integer(require_match(combat.jass, r'constant real W2I=([\d.]+)')[1], 1000), 'periodMs': integer(require_match(bodies['H75'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'radius': integer(require_match(bodies['H85'], r'QLI\(P7I,P8I\)<(\d+)')[1]), 'strictRadius': True, 'strictExpiration': 'LVO<(TimerGetElapsed(M))' in bodies['H65'], 'expiryNativeKey': integer(require_match(bodies['H75'], r'LoadReal\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]), 'preservesFirstSourceAndRankOnRefresh': True, 'doomExclusion': rawcode(require_match(bodies['H85'], r'GetUnitAbilityLevel\(P7I,(\d+)\)')[1]), 'proxyMarker': rawcode(require_match(bodies['RLI'], r'GetUnitAbilityLevel\(RMI,(\d+)\)')[1]), 'excludedUnitTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])], 'immunityAbilities': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])], 'buff': buff_data(combat, 'B0EA'), 'effectAbility': effect_id, 'effect': original_effect(combat, effect_func['targetart'], effect_func.get('targetattach', 'origin')), 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'scriptFunctions': ['H65', 'H75', 'H85', 'H95', 'HA5', 'MD1', 'RLI', 'RKI', 'BJ1', 'P6I', 'G2O'], 'simulationProfile': {'retaliation': 'global-suppression-only-during-skin-damage-observers', 'timer': 'one-second-period-first-source-rank-capture-target-shared-deadline-strict-expiration', 'resistance': 'multiplicative-after-standard-hero-and-item-resistance', 'nativeObserved': False}, 'pendingNativeChecks': skin_checks})
    strike = abilities['A080']
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'EC77', 'big')) + r' then\nreturn (\d+)')[1])
    upgrade = combat.tables['AbilityData'][upgrade_id]
    replacement_id = upgrade['DataA1']
    replacement = combat.tables['AbilityData'][replacement_id]
    original_id, upgraded_id = replacement['DataC1'].split(',')
    if original_id != 'A080' or replacement['DataD1'] != replacement['DataE1'] or replacement['DataE1'] != replacement['DataF1'] or replacement['DataC1'] != replacement['DataD1']:
        raise ValueError('Viper original Scepter replacement changed')
    upgraded = combat.ability(upgraded_id)
    for levels, row in [(strike['levels'], combat.tables['AbilityData']['A080']), (upgraded['levels'], combat.tables['AbilityData'][upgraded_id])]:
        for level in levels:
            suffix = str(level['rank'])
            level.update({'damagePerTickHundredths': integer(row['DataA' + suffix], 100), 'moveSlowBasisPoints': integer(row['DataB' + suffix], 10000), 'attackSlowBasisPoints': integer(row['DataC' + suffix], 10000), 'decayPower': integer(row['DataD' + suffix]), 'nativeCastFieldMs': integer(row['Cast' + suffix], 1000), 'periodMs': integer(row['Cast' + suffix], 1000), 'castTimeMs': 0, 'initialDamageHundredths': integer(row.get('DataE' + suffix, 0), 100)})
    native_alias = require_match(bodies['ED1'], r'EE1==' + str(int.from_bytes(b'EC77', 'big')) + r' then\nreturn (\w+)')[1]
    native_item_ids = set()
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if native_alias in registered and item:
            native_item_ids.add(rawcode(item[1]))
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    if len(native_item_ids) != 1:
        raise ValueError('Viper original Scepter item changed')
    native_item_id = next(iter(native_item_ids))
    native_item = {'id': native_item_id, 'alias': native_alias, 'name': clean(combat.items[native_item_id]['Name']), 'icon': combat.resource(combat.item_func[native_item_id]['Art']), 'nativeFields': combat.tables['ItemData'][native_item_id], 'nativeFunctions': combat.item_func[native_item_id]}
    strike_checks = ['Native AEsh first/last timer phase and same-frame ordering, float32 duration5.1rounding and absent customDataEzero-profile versus50/70/70base fallback resolution', 'Native AEsh confirmed reqLevel6ultimate target exception versus DoT damage resistance, immunity transitions during existing buff and organic filtering', 'Native AEsh confirmed one-second DataD1slow recovery rational factor versus final custom-float rounding, native-buff stacking/refresh/source-rank/purge and same-frame DOT order', 'Native AEsh1200homing missile disjoint/dead/hidden follow and Linken spell-block phase; HB5BEsh/B0AQremoval before application', 'Native A1V1/A1V0engineering replacement and A1UZ125mana12seconds900range every-rank acquisition/loss/cooldown/rank timing', 'Native B001overhead ShadowStrike visual lifetime and AESM missile/MCDApoison sound-event lifecycles']
    strike.update({'target': 'unit', 'kind': 'active', 'projectile': projectile_data(combat, 'A080'), 'projectileSpeed': integer(combat.ability_func['A080']['Missilespeed']), 'slowRecovery': {'periodMs': 1000, 'formula': 'abs(elapsed-duration)^DataD/duration^DataD', 'initialFactorBasisPoints': 10000, 'clock': 'total-duration-minus-remaining-equals-elapsed', 'staticVerified': True, 'nativeRuntimeObserved': False}, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'attackTypeIndex': 0, 'damageType': 'DAMAGE_TYPE_SHADOW_STRIKE', 'damageTypeIndex': 25, 'damageTypeMask': 33554432}, 'nativeEngine': {'research': 'games/dota/research/native-fidelity-findings.md', 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'staticVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0', 'ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b', 'ev_57805068ddad08cb6e1697a83d64331c8c5c656f6d78164b96e642362035d531', 'ev_1f77f838f06e06716dcbbd2a53a368a74fa2521df71b2ef57278a02b8a9ebe7c', 'ev_7051f56690a935f141a4b169f1a3bfec682bb517b0fb4821f33d1cc7bd1b8622', 'ev_e31be3a6769f3e19aa3c0ee730952e21fbd4b84ff0617957776c4414ee8efe0a', 'ev_714ada6327a7ec6635d9c907e94dd50be64f4ab46a58adfe13d140cf41d593b1', 'ev_0f489a4190a38e7e5b22209f54fb3fc952d607ea414ca2b552d5e517944d3149'], 'functions': {'abilityCast': '0x6f1f2670', 'missileInit': '0x6f1d5490', 'missileImpact': '0x6f1fb760', 'buffInit': '0x6f1d51e0', 'buffEvent': '0x6f1d53b0', 'factor': '0x6f1dd190', 'slowApplication': '0x6f11bbf0', 'elapsedClock': '0x6f4775d0', 'remainingClock': '0x6f477b80', 'durationClock': '0x6f477710'}}, 'buff': buff_data(combat, 'B001'), 'removedBuffsOnEffect': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['HB5'])], 'scepter': {'supported': True, 'bookAbility': upgrade_id, 'upgradeAbility': replacement_id, 'ability': upgraded_id, 'levels': upgraded['levels'], 'nativeFields': combat.tables['AbilityData'][upgraded_id], 'bookNativeFields': upgrade, 'upgradeNativeFields': replacement, 'itemIds': sorted(set(item_ids)), 'nativeItem': native_item, 'source': ['EF1', 'ED1', 'EH1', 'main']}, 'nativeDefaults': {'initialDamageFieldPresent': 'DataE1' in combat.tables['AbilityData']['A080'], 'initialDamageHundredths': 0, 'initialDamageResolved': False, 'profile': 'zero-custom-field-profile-pending-native-base-fallback', 'baseAbility': 'AEsh', 'baseInitialDamageHundredths': [integer(combat.tables['AbilityData']['AEsh']['DataE' + str(rank)], 100) for rank in range(1, 4)], 'nativeRuntimeObserved': False}, 'scriptFunctions': ['HB5', 'HC5', 'ME1', 'EF1', 'ED1', 'EH1'], 'simulationProfile': {'cadence': 'one-second-after-impact-five-damage-ticks-before5.1second-removal', 'slowDecay': 'independent-one-second-native-DataD1-step-recovery-integer-microseconds-floor-final-basispoints;custom-native-float-rounding-pending', 'sameFrameOrder': 'slow-recovery-before-DOT-on-same-frame-pending-native-event-order', 'immunity': 'static-confirmed-reqLevel6ultimate-target-exception;magic-tick-deals-zero-while-immune-pending-native-damage-mask', 'spellBlock': 'captured-at-effect-no-second-impact-block-pending-native', 'nativeObserved': False}, 'pendingNativeChecks': strike_checks})
    unit = combat.unit('EC77')
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    audio = model_audio(combat, models)
    taverns = {unit['type'] for unit in combat.scene['units'] if 'EC77' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Viper original tavern changed')
    profile = combat.func['EC77']
    return {'heroSpec': {'key': 'viper', 'id': 'EC77', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['EC77']['Propernames'].split(',')], 'nativeProfile': profile, 'nativeUnit': unit}, 'modelAudio': audio, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': poison_checks + toxin_checks + skin_checks + strike_checks}
