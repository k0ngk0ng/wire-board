import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Bane original source changed: ' + pattern)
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
                raise ValueError('Bane original effect has malformed sequences')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Bane original effect has no sequence')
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


def original_sound(combat, label):
    source = r'UI\SoundInfo\AmbienceSounds.slk'
    row = slk(combat.read(source))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + filename) for filename in row['FileNames'].split(',')]
    for path in paths:
        combat.read(path)
    return {'paths': paths, 'source': {'label': label, 'source': source, 'looping': 'LOOPING' in row['Flags'].split(','), 'is3d': 'WANT3D' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row}}


def build_bane(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['E44', 'E54', 'E64', 'E74', 'E84', 'E94', 'EA4', 'EB4', 'K61', 'EC4', 'ED4', 'EE4', 'K71', 'EF4', 'EG4', 'EH4', 'K81', 'RYI', 'RWI', 'RXI', 'NNI', 'P6I', 'NKI', 'NYI', 'IA1', 'PJI', 'PZI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A2OI', 'A0GK', 'A04Y', 'A02Q']
    end_id = rawcode(require_match(bodies['EB4'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1])
    abilities = {ident: combat.ability(ident) for ident in [*skills, end_id]}
    for ident, definition in abilities.items():
        definition.update({'target': 'none' if ident == end_id else 'unit', 'nativeFunctions': combat.ability_func[ident], 'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeRuntimeObserved': False})
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    enfeeble = abilities['A2OI']
    containers = [rawcode(value) for value in re.findall(r'call IA1\(P8I,(\d+)\)', bodies['EG4'])]
    reductions = [rawcode(value) for value in re.findall(r'UnitMakeAbilityPermanent\(P8I,true,(\d+)\)', bodies['EG4'])]
    if len(containers) != 4 or len(reductions) != 4:
        raise ValueError('Bane original Enfeeble rank branches changed')
    container_fields = {ident: combat.tables['AbilityData'][ident] for ident in containers}
    reduction_fields = {ident: combat.tables['AbilityData'][ident] for ident in reductions}
    effect_id = container_fields[containers[0]]['DataA1'].split(',')[1]
    timer_us = integer(require_match(bodies['EG4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000)
    stored_us = integer(require_match(bodies['EG4'], r'\(\(([\d.]+)\+\(TimerGetElapsed\(M\)\)\)\*1.0\)')[1], 1000000)
    for level, container, reduction in zip(enfeeble['levels'], containers, reductions):
        level.update({'durationMs': timer_us // 1000, 'damageReductionHundredths': -integer(reduction_fields[reduction]['DataA1'], 100), 'container': container, 'reductionAbility': reduction})
        if container_fields[container]['DataA1'] != reduction + ',' + effect_id:
            raise ValueError('Bane original Enfeeble container changed')
    enfeeble_checks = ['Native AOac DataB1 flat-damage semantics, negative attack floor, self-only aura phase/stacking, hidden spellbook reacquisition and purge behavior', 'Native ANcl air/ground/organic/nonancient/neutral admission, NNI SPELL_EFFECT ordering and shield consumption', 'Native EF4 timer/death exact strict19.9second timestamp, f32 time equality and source refresh/death overlap', 'Native A2OJ/B0GE duplicate CurseTarget ownership, MDX loop/release and original target attachments']
    enfeeble.update({'containers': containers, 'containerFields': container_fields, 'reductionFields': reduction_fields, 'effectAbility': effect_id, 'effect': original_effect(combat, combat.ability_func[effect_id]['TargetArt'], combat.ability_func[effect_id]['Targetattach']), 'buff': buff_data(combat, reduction_fields[reductions[0]]['BuffID1']), 'expiryTimerUs': timer_us, 'storedExpiryOffsetUs': stored_us, 'expiryIntegerKey': integer(require_match(bodies['EG4'], r'SaveReal\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]), 'expiryComparison': 'strict-less-than', 'spellBlockBuffs': shields, 'simulationProfile': {'reduction': 'source-self-aura-flat-hundredths-strongest-native-group-no-invented-purge-cleanse', 'expiry': 'checkpointed20second-callbacks-and-target19.9second-microsecond-timestamp-strict-less-than', 'nativeObserved': False}, 'scriptFunctions': ['EF4', 'EG4', 'EH4', 'K81', 'NNI', 'IA1'], 'pendingNativeChecks': enfeeble_checks})
    sap = abilities['A0GK']
    damage = require_match(bodies['E54'], r'UnitDamageTargetBJ\(GetTriggerUnit\(\),GetSpellTargetUnit\(\),(\d+)\+(\d+)\*GetUnitAbilityLevel\(GetTriggerUnit\(\),1093683019\),(\w+),(\w+)\)')
    for level in sap['levels']:
        level['damageHundredths'] = (integer(damage[1]) + integer(damage[2]) * level['rank']) * 100
    blizzard = re.sub(r'\r\n?', '\n', combat.read(r'scripts\Blizzard.j').decode('latin1'))
    bj = require_match(blizzard, r'(?m)^function UnitDamageTargetBJ[\s\S]*?^endfunction')[0]
    damage_flags = require_match(bj, r'UnitDamageTarget\(whichUnit, target, amount, (true|false), (true|false),')
    sap_checks = ['Native AOcl absent DataA1..4 default damage and missile timing versus exact E54 effect-frame script damage/heal', 'Native ATTACK_TYPE_HERO/DAMAGE_TYPE_MAGIC damage matrix versus spell immunity, resistance, armor, illusion and damage observers', 'Native BJ true/false attack/ranged flags, NNI shield ordering, caster death/reaction versus life>1 heal and overkill-independent full amount', 'Native AIilTarget origin lifetime and AbsorbManaBirthMissile1500homing original appearance/audio events']
    projectile = original_effect(combat, combat.ability_func['A0GK']['Missileart'])
    projectile.update({'speed': integer(combat.ability_func['A0GK']['Missilespeed']), 'homing': bool(integer(combat.ability_func['A0GK']['MissileHoming']))})
    sap.update({'healingLifeThresholdHundredths': integer(require_match(bodies['E54'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100), 'nativeDamageProfile': {'attackType': damage[3], 'damageType': damage[4], 'attack': damage_flags[1] == 'true', 'ranged': damage_flags[2] == 'true'}, 'effect': original_effect(combat, require_match(bodies['E54'], r'AddSpecialEffectTarget\("([^"]+)"')[1]), 'projectile': projectile, 'spellBlockBuffs': shields, 'nativeDamageFieldsPresent': ['DataA' + str(rank) in sap['nativeFields'] for rank in range(1, 5)], 'simulationProfile': {'damage': 'immediate-script-hero-magic-pure-classification-profile-full-separate-heal', 'projectile': 'original-native-missile-visual-only-no-invented-default-damage', 'nativeObserved': False}, 'scriptFunctions': ['E44', 'E54', 'NNI'], 'pendingNativeChecks': sap_checks})
    nightmare = abilities['A04Y']
    row = nightmare['nativeFields']
    for level in nightmare['levels']:
        suffix = str(level['rank'])
        level.update({'unitDurationMs': integer(row['Dur' + suffix], 1000), 'invulnerabilityUs': integer(row['DataA' + suffix], 1000000)})
    buff_ids = row['BuffID1'].split(',')
    proxy = combat.unit(rawcode(require_match(bodies['E64'], r'CreateUnit\(p,(\d+)')[1]))
    excluded = [rawcode(value) for name in ['RWI', 'RXI'] for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies[name])]
    nightmare_checks = ['Native AUsl initial1second invulnerability/control and B02F/BUsp/Bust phases, attack-target admission during protection and spell immunity', 'Native positive/zero damage wake, original NY0 guarded zero physical event, direct SetUnitState bypass and dispel/removed/dead handles', 'Native EVENT_PLAYER_UNIT_ATTACKED ordering, full-rank e00E proxy recast, original owner/rank, projectile attacks and rejected transfers', 'Native E64 one-second timer versus buff expiry equality,21HP threshold P6I magic50 and immunity/illusion/caster death behavior', 'Native E94 cross-owner allied disablehelp flag139 and owner-only error versus shared-team platform ownership', 'Native B02F SleepTarget/BUsp SleepSpecialArt lifetimes and CreepSleepSnoreLoop native positional attenuation']
    nightmare.update({'periodUs': integer(require_match(bodies['E74'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'lifeThresholdHundredths': integer(require_match(bodies['E64'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100), 'lifeLossHundredths': integer(require_match(bodies['E64'], r'UNIT_STATE_LIFE\)-(\d+)')[1], 100), 'lethalDamageHundredths': integer(require_match(bodies['E64'], r'P6I\(P7I,P8I,1,(\d+)\)')[1], 100), 'zeroDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'lethalDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'buff': buff_data(combat, buff_ids[0]), 'pauseBuff': buff_data(combat, buff_ids[1]), 'nativeBuffs': [buff_data(combat, ident) for ident in buff_ids], 'proxy': proxy, 'excludedScriptUnitTypes': excluded, 'endAbility': end_id, 'spellBlockBuffs': shields, 'soundKey': 'baneNightmare', 'simulationProfile': {'sleep': 'native-buff-bound-full-control-with-exact-integer-one-second-protection', 'lifeLoss': 'source-direct-life-subtraction-no-damage-event-then-explicit-native-magic-lethal-branch', 'transfer': 'attack-start-removes-old-sleep-original-owner-e00E-full-captured-rank', 'timer': 'native-buff-expiry-before-equal-script-timer-on50ms-frames', 'nativeObserved': False}, 'scriptFunctions': ['E64', 'E74', 'E84', 'E94', 'K61', 'RYI', 'RWI', 'RXI', 'P6I', 'NKI', 'NYI', 'IA1'], 'pendingNativeChecks': nightmare_checks})
    end = abilities[end_id]
    end_checks = ['Native ANms manashieldon order while asleep, zero-timer EA4 ordering and no spell-effect/mana-shield side effect', 'Native target-owned A04Y availability/player scoping, end command self-only lifetime and preserved original skill cooldown']
    end.update({'nativeOrder': require_match(bodies['EB4'], r'String2OrderIdBJ\("([^"]+)"\)')[1], 'zeroTimerUs': integer(require_match(bodies['EB4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'simulationProfile': {'order': 'immediate-order-while-sleeping-next-frame-zero-timer-self-buff-removal', 'nativeObserved': False}, 'scriptFunctions': ['EA4', 'EB4', 'K61'], 'pendingNativeChecks': end_checks})
    grip = abilities['A02Q']
    upgraded_id = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['EE4'])[1])
    upgraded = combat.ability(upgraded_id)
    for definition in [grip, upgraded]:
        for level in definition['levels']:
            level['damagePerSecondHundredths'] = integer(definition['nativeFields']['DataA' + str(level['rank'])], 100)
    hero_number = str(int.from_bytes(b'Oshd', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A02Q,' + upgraded_id:
        raise ValueError('Bane original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    percentages = [integer(value, 10000) for value in re.findall(r'RMinBJ\(([\d.]+)\*GetUnitState\(P8I,UNIT_STATE_MAX_MANA\)', bodies['EC4'])]
    watchdogs = [integer(value) for value in re.findall(r'(?:local integer MKO|set MKO)=(\d+)', bodies['EC4'])]
    grip_checks = ['Native Amls damage-type matrix, tick frequency/phase, full duration last tick versus ENDCAST and invulnerable/magic-immune target control', 'Native625range organic enemy admission, spell-block, break distance/visibility, purge/removal/death and current target immunity', 'Native EC4 one-second mana timer final tick before/after ENDCAST, partial/full caster mana overflow and live A1D9 ownership changes', 'Native stationary350radius fog modifier flags true/true, exact viewer terrain/high-ground behavior and any owner ENDCAST cleanup', 'Native boolean4344 attack-start retaliation with current A04Y rank/e00E ownership and6/8tick watchdog stop ordering', 'Native B04B PossessionTarget overhead caster/target duplicate model handling, loop/release and original Amls animation']
    grip.update({'animation': combat.ability_func['A02Q']['Animnames'], 'periodUs': integer(require_match(bodies['ED4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'manaDrainBasisPoints': percentages[0], 'watchdogMaximumTicks': watchdogs[0], 'fogRadius': integer(require_match(bodies['ED4'], r'GetUnitY\(P8I\),(\d+),true,true\)')[1]), 'removedBuffs': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['ED4'])], 'channelBooleanKey': integer(require_match(bodies['ED4'], r'SaveBoolean\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]), 'targetBuff': buff_data(combat, grip['nativeFields']['BuffID1'].split(',')[0]), 'spellBlockBuffs': shields, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'manaDrainBasisPoints': percentages[1], 'watchdogMaximumTicks': watchdogs[1], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'damage': 'unobserved-native-Amls-shared-magical50ms-DPS-integration-completed-endcast-final-flush', 'mana': 'script-one-second-integer-maxmana-percent-full-target-loss-normal-caster-cap4or6ticks-under-endcast-first-profile', 'control': 'native-buff-bound-independent-pause-after-old-action-interruption', 'fog': 'stationary350radius-source-team-reveal-from-target-cast-position', 'retaliation': 'source-boolean4344-current-scepter-and-current-nightmare-rank-proxy-native-sleep', 'nativeObserved': False}, 'scriptFunctions': ['EC4', 'ED4', 'EE4', 'K71', 'EF1', 'ED1', 'EH1', 'F9O', 'PJI', 'main'], 'pendingNativeChecks': grip_checks})
    grip['nativeDamageProfile'] = {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC'}
    grip['nativeFirstDamageUs'] = 10000
    grip['nativeDamagePeriodUs'] = 1000000
    grip['staticNativeDamageEvidence'] = {'gameDllSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'targetVtable': '0x6f8d32f4', 'tick': '0x6f0d54b0', 'damageTypeGetter': '0x6f131590', 'damageConstructor': '0x6f2556e0', 'damageTypeMask': 16384, 'attackType': 0, 'firstDelayGetter': '0x6f0adbd0', 'periodGetter': '0x6f0adbe0', 'firstDelayBinary32': 1008981770, 'periodBinary32': 1065353216, 'firstInitializer': '0x6f84dcb0', 'periodInitializer': '0x6f84de80', 'nativeRuntimeObserved': False}
    native_target_rules = string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
    native_target_rules.update(combat.misc)
    grip['nativeTargetRules'] = {key: native_target_rules[key] for key in ['MagicImmunesResistUltimates', 'MagicImmunesResistDamage', 'MagicImmunesResistLeech']}
    grip['magicImmuneTargetsAllowed'] = grip['minHeroLevel'] > 1 and integer(native_target_rules['MagicImmunesResistUltimates']) == 0
    grip['simulationProfile']['damage'] = 'static-native10ms-first-one-second-full-DataA-integer-us-deadlines-sampled-on50ms-frames-normalized-magical-matrix-pending'
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Oshd' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Bane original tavern changed')
    ability_bytes = combat.read('war3map.w3a')
    profile = combat.func['Oshd']
    graphics = combat.tables['UnitUI']['Oshd']
    return {'heroSpec': {'key': 'bane', 'id': 'Oshd', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(','))), 'auxiliaryAbilities': [{'command': 5, 'abilityId': end_id, 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1, 'immediateOrder': True, 'usableWhileSleeping': True}]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Oshd']['Propernames'].split(',')], 'nativeProfile': profile, 'nativeGraphics': graphics}, 'sourceObjects': {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}}, 'explicitSounds': {'baneNightmare': original_sound(combat, nightmare['buff']['nativeFields']['Effectsoundlooped'])}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': enfeeble_checks + sap_checks + nightmare_checks + end_checks + grip_checks}
