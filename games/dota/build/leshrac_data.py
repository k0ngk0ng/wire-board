import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Leshrac original source changed: ' + pattern)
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
                raise ValueError('Leshrac original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Leshrac original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin') or 'origin'))
    return result


def original_unit(combat, ident):
    result = combat.unit(ident)
    result['nativeFields'] = {name: combat.tables[name].get(ident, {}) for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
    result['weaponMaskFieldPresent'] = 'weapsOn' in result['nativeFields']['UnitWeapons']
    result['nativeSequences'] = original_effect(combat, result['model'])['nativeSequences']
    entry = build_global_entry(combat)
    if ident in entry['unitTypes']:
        result['globalEntryProfile'] = entry
    return result


def evaluation_counter_profile():
    return {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}


def first_text(value):
    values = re.findall(r'"([^"]*)"', value)
    return clean(values[0] if values else value)


def build_leshrac(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['NP4', 'NQ4', 'U7I', 'U6I', 'SI4', 'S04', 'S14', 'NU4', 'BL1', 'IC1', 'SO4', 'S24', 'S34', 'S44', 'S54', 'CF1', 'QLI', 'AX1', 'AW1', 'AZ1', 'IA1', 'NNI', 'RKI', 'CA1', 'CI1', 'S64', 'S74', 'S84', 'S94', 'KN1', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Ekee']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in ability['nativeFields']['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    split = abilities['A06W']
    split_row = split['nativeFields']
    for level in split['levels']:
        rank = str(level['rank'])
        level.update({'damageHundredths': integer(split_row['DataA' + rank], 100), 'stunMs': integer(split_row['HeroDur' + rank], 1000), 'unitStunMs': integer(split_row['Dur' + rank], 1000)})
    split_proxy = original_unit(combat, split_row['UnitID1'])
    split_proxy['timedLifeMs'] = integer(split_row['DataB1'], 1000)
    ground = require_match(bodies['NP4'], r'U7I\("([^"]+)",GetLocationX\(l\),GetLocationY\(l\),([\d.]+)\)')
    ripple_call = require_match(bodies['NP4'], r'TerrainDeformationRippleBJ\(([\d.]+),(\w+),l,([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    duration_ms = integer(ripple_call[1], 1000)
    period_us = integer(ripple_call[6], 1000000)
    radius = integer(ripple_call[4])
    width = integer(ripple_call[7])
    ripple = {'durationMs': duration_ms, 'limitNegative': ripple_call[2] == 'true', 'startRadius': integer(ripple_call[3]), 'radius': radius, 'depth': integer(ripple_call[5]), 'wavePeriodUs': period_us, 'waveWidth': width, 'spaceWaveMillionths': 2 * radius * 1000000 // width, 'timeWaveMillionths': 2 * duration_ms * 1000 * 1000000 // period_us, 'radiusRatioMillionths': integer(ripple_call[3], 1000000) // radius, 'nativeCount': 1, 'nativeRuntimeObserved': False}
    library_path = r'scripts\Blizzard.j'
    library = combat.read(library_path).decode('latin1').replace('\r\n', '\n')
    ripple_source = require_match(library, r'(?m)^function TerrainDeformationRippleBJ [\s\S]*?^endfunction$')[0]
    split_checks = ['Native AUin350msimpact delay after700mshero cast effect, target ground/organic/neutral/ward/structure/ancient/immunity and captured point/rank versus moving units', 'Native AUindamage/stun/summon ordering and e00Ttwo-secondinvisible summon original defaults/weapon mask/death behavior', 'Native NP4U7IEarthQuakeTargetbirth1033stand9041death967two-second-release and TerrainDeformationRippleBJ300msradius300depth100count1space30time1.5radial waveform/collision/render interaction', 'Native BPSEtwo-secondoverhead stun interruption/overlap/death lifecycle, original model sound and current geometry view pixels']
    split.update({'target': 'point', 'kind': 'active', 'impactDelayUs': integer(split_row['DataC1'], 1000000), 'proxy': split_proxy, 'effect': original_effect(combat, ground[1]), 'groundEffectDurationMs': integer(ground[2], 1000), 'stunBuff': buff_data(combat, split_row['BuffID1']), 'ripple': ripple, 'rippleSource': {'jassFunction': 'NP4', 'libraryMember': library_path, 'libraryFunction': 'TerrainDeformationRippleBJ', 'libraryFunctionSha256': hashlib.sha256(ripple_source.encode('latin1')).hexdigest(), 'native': 'TerrainDeformRipple'}, 'nativeMetadata': {key: combat.tables['AbilityMetaData'][key] for key in ['Uin1', 'Uin2', 'Uin3', 'Uin4']}, 'simulationProfile': {'impact': 'declared-350000us-after-normal-cast-effect-reenumerate-native-ground-organic-targets', 'visuals': 'original-quake-two-second-sustained-then-death-sequence-plus-pure-terrain-ripple-description', 'terrain': 'native-BJ-arguments-and-static-translation-only-wave-equation-runtime-pixels-pending-no-navigation-mutation', 'nativeObserved': False}, 'scriptFunctions': ['NP4', 'NQ4', 'U7I', 'U6I'], 'pendingNativeChecks': split_checks})
    edict = abilities['A20T']
    edict_proxy = original_unit(combat, rawcode(require_match(bodies['SI4'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]))
    for level in edict['levels']:
        level['damageHundredths'] = integer(require_match(bodies['S04'], r'set PAI=(\d+)\*SUI')[1], 100) * level['rank']
    edict_radius = integer(require_match(bodies['S04'], r'GroupEnumUnitsInRange\(g,GetUnitX\(SFI\),GetUnitY\(SFI\),(\d+),')[1])
    marker = require_match(bodies['NU4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==(\d+)')
    maximum_pulses = integer(require_match(bodies['S04'], r'GetTriggerEvalCount\(t\)>(\d+)')[1])
    distance = require_match(bodies['S04'], r'set d=GetRandomReal\(([\d.]+),([\d.]+)\)')
    angle = require_match(bodies['S04'], r'set a=GetRandomReal\(([\d.]+),([\d.]+)\)')
    cast_art = require_match(bodies['SI4'], r'DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)\)')
    edict_checks = ['Native AEfk500msCastfield plus700mshero cast timing, absent native DataA1damage/Area defaults and original none-target Fan of Knives projectile behavior', 'Native quarter-secondevent counter1through40then41cleanup with captured rank and current caster coordinates after death/respawn', 'Native NU4marker==0IC1aliveBL1509orAvul500center/collision all-target group versus magic immunity/visibility/air/mechanical/structure and original protected-building state', 'Native GroupPickRandomUnit enumeration/RNG draws and no-target GetRandomReal175through400distance/0through6radiansf32cartesian quantization', 'Native P6I2HEROphysical9per-rank and structure1.4multiplier before armor type/armor, e00Eowner damage credit and global AF2/AG2 hidden unpathable invulnerable BTLF20second native-rect entry, absent script cleanup and missing native weapon mask', 'Native SteamTankImpact1600msbirth immediate destroy and caster hand-right RocketMissiledeath6267original visual/audio attachment lifecycle']
    edict.update({'target': 'none', 'kind': 'active', 'periodUs': integer(require_match(bodies['SI4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'maximumPulses': maximum_pulses, 'cleanupEvaluation': maximum_pulses + 1, 'immediateEvaluate': 'TriggerEvaluate' in bodies['SI4'], 'capturesRank': 'SaveInteger(LY,(S5I),(5),(GetUnitAbilityLevel' in bodies['SI4'], 'scriptRadius': edict_radius, 'structureDamageBasisPoints': integer(require_match(bodies['S04'], r'set PAI=PAI\*([\d.]+)')[1], 10000), 'excludedMarker': rawcode(marker[1]), 'requiredMarkerLevel': integer(marker[2]), 'invulnerabilityBooleanKey': integer(require_match(bodies['BL1'], r'\((\d+)\)\)\)or')[1]), 'invulnerabilityAbility': rawcode(require_match(bodies['BL1'], r'GetUnitAbilityLevel\(u,(\d+)\)')[1]), 'requiresVisibility': 'IsUnitVisible' in bodies['NU4'], 'nativeDamageProfile': {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'normalizedDamageOptions': {'attackType': 'hero', 'attack': True, 'ranged': True}, 'proxy': edict_proxy, 'proxyLifetimeMs': 20000, 'proxyLifetimeScope': 'post-registration-native-playable-rect-entry', 'scriptProxyLifetimeMs': None, 'proxyRemovedOnCleanup': 'KillUnit(I01)' in bodies['S04'] or 'RemoveUnit(I01)' in bodies['S04'], 'keepsRunningAfterCasterDeath': 'EVENT_UNIT_DEATH' not in bodies['SI4'] and 'IC1(SFI)' not in bodies['S04'], 'emptyRandom': {'distanceMinFixed': integer(distance[1], 256), 'distanceMaxFixed': integer(distance[2], 256), 'angleMinMillionths': integer(angle[1], 1000000), 'angleMaxMillionths': integer(angle[2], 1000000), 'angleUnit': 'radians'}, 'effect': original_effect(combat, require_match(bodies['S04'], r'AddSpecialEffect\("([^"]+)",UJ2,UK2\)')[1]), 'castEffect': original_effect(combat, cast_art[1], cast_art[2]), 'evaluationCounterProfile': evaluation_counter_profile(), 'simulationProfile': {'timing': 'logical250000us-events1through40-no-initial-evaluation41cleanup-on50ms-frames', 'selection': 'declared-uniform-stable-id-candidate-array-one-integer-draw-or-two-empty-fixed256-and-millionth-radian-draws-native-enumeration-pending', 'damage': 'captured-rank-physical-normalized-hero-attack-type-structure14000basispoints-before-common-armor', 'proxy': 'original-e00E-global-AF2-AG2-hidden-unpathable-invulnerable-BTLF20s-native-rect-entry-no-script-cleanup-or-autonomous-orders', 'invulnerability': 'common-unit-invulnerability-flag-or-native-Avul-or-explicit-native509boolean', 'nativeObserved': False}, 'scriptFunctions': ['SI4', 'S04', 'S14', 'NU4', 'BL1', 'IC1', 'P6I'], 'pendingNativeChecks': edict_checks})
    storm = abilities['A06V']
    slow_call = require_match(bodies['SO4'], r'AX1\(P8I,(\d+),(\d+),([\d.]+),(\d+)\)')
    slow_id = rawcode(slow_call[1])
    slow_row = combat.tables['AbilityData'][slow_id]
    slow_radius = require_match(bodies['S34'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),')
    for level in storm['levels']:
        rank = str(level['rank'])
        level.update({'damageHundredths': integer(storm['nativeFields']['DataA' + rank], 100), 'maximumDamageTargets': integer(storm['nativeFields']['DataB' + rank]), 'maximumSlowEvents': 4 + level['rank']})
    ancient_types = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    storm_checks = ['Native AOcl800primary organic/air/ground/neutral/ward/immunity target and NNIprimary spell-block versus native damage and independent S54script gate', 'Native damage4through7target count, missing DataC1through4default loss,1500speed field timing/hops650range-nearest-unvisited visibility/collision/chain termination versus declared distance-speed profile', 'Native S34250mscurrent-rank-counter1through4plusrankslow calls-before-stop,675nearest-unvisitedCF1organic-independent selection, tie enumeration and primary late death/immunity', 'Native AX1A2WZself Aasland B0H675percent move-only admission on immune/invulnerable/air/mechanical/dead units and750msunit-death-timer ordering', 'Native each AX1independentAW1removal clears later additions, removal-false1000msAZ1repeat and duplicated key59load versus runtime ability-removal failures/purge', 'Native MonsoonBoltTarget4000msstand-only effects/ANMOaudio with empty Missileart and LightningEffect, no invented line graphic']
    storm.update({'target': 'unit', 'kind': 'active', 'nativeSpeed': integer(combat.ability_func['A06V']['Missilespeed']), 'nativeDamageLossFieldPresent': 'DataC1' in storm['nativeFields'], 'retainedDamageBasisPoints': 10000 - integer(storm['nativeFields'].get('DataC1', 0), 10000), 'slowPeriodUs': integer(require_match(bodies['S44'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'slowSearchRadius': integer(slow_radius[1]) + integer(slow_radius[2]), 'readsCurrentRankForSlow': 'GetUnitAbilityLevel(P7I,1093678678)' in bodies['S34'], 'slowBeforeTerminationCheck': bodies['S34'].index('call SO4') < bodies['S34'].index('GetTriggerEvalCount'), 'excludedMarker': rawcode(marker[1]), 'requiredMarkerLevel': integer(marker[2]), 'slowRequiresVisibility': 'IsUnitVisible' in bodies['CF1'], 'allowedAncientTypes': ancient_types, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'impactEffect': original_effect(combat, combat.ability_func['A06V']['Targetart']), 'slow': {'ability': slow_id, 'nativeFields': slow_row, 'rank': integer(slow_call[2]), 'moveSlowBasisPoints': -integer(slow_row['DataA1'], 10000), 'durationUs': integer(slow_call[3], 1000000), 'failedRemovalRetryUs': integer(require_match(bodies['AW1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'buff': buff_data(combat, rawcode(slow_call[4])), 'independentRemovalTimers': True, 'latestApplicationProtectsEarlierTimer': False, 'retryLoadsBuffIdFromAbilityKey': 'local integer AV1=(LoadInteger(LY,(S5I),(59)))' in bodies['AZ1']}, 'evaluationCounterProfile': evaluation_counter_profile(), 'simulationProfile': {'nativeChain': 'declared-captured-rank-nearest-organic-visible650center-distance-over1500speed-minimum50ms-logical-deadline', 'scriptChain': 'separate-logical250000us-current-rank5through8slow-attempts675nearest-unvisited-marker0-no-organic-or-invulnerability-veto', 'removal': 'independent750000us-AW1timers-no-latest-token-protection-missing-ability-schedules-one-declared-first1000000us-AZ1retry', 'nativeObserved': False}, 'scriptFunctions': ['SO4', 'S24', 'S34', 'S44', 'S54', 'CF1', 'AX1', 'AW1', 'AZ1', 'IA1', 'NNI', 'RKI', 'QLI'], 'pendingNativeChecks': storm_checks})
    nova = abilities['A21F']
    nova_ids = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P7I,(\d+)\)', bodies['S74'])]
    upgraded_id = nova_ids[1]
    upgraded = combat.ability(upgraded_id)
    damages = [integer(value, 100) for value in re.findall(r'set Z4I=(\d+)', bodies['S74'])]
    upkeep_per_rank = integer(require_match(bodies['S74'], r'UNIT_STATE_MANA\)<(\d+)\*SUI')[1], 100)
    for spell, values in [(nova, damages[:3]), (upgraded, damages[3:])]:
        for level, damage in zip(spell['levels'], values):
            level.update({'damageHundredths': damage, 'upkeepHundredths': upkeep_per_rank * level['rank']})
    off_id = rawcode(require_match(bodies['S84'], r'UnitAddAbility\(P7I,(\d+)\)')[1])
    off = combat.ability(off_id)
    off_strings = combat.ability_strings[off_id]
    hero_number = str(int.from_bytes(b'Ekee', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    upgrade_row = combat.tables['AbilityData'][upgrade_id]
    replacement = combat.tables['AbilityData'][upgrade_row['DataA1']]
    if any(replacement[key + '1'] != 'A21F,' + upgraded_id for key in ['DataC', 'DataD', 'DataE', 'DataF']):
        raise ValueError('Leshrac original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    common = combat.read(r'scripts\common.j').decode('latin1')
    event_constants = {'playerUnitSpellEffect': integer(require_match(common, r'EVENT_PLAYER_UNIT_SPELL_EFFECT\s*=\s*ConvertPlayerUnitEvent\((\d+)\)')[1]), 'unitSpellEffect': integer(require_match(common, r'EVENT_UNIT_SPELL_EFFECT\s*=\s*ConvertUnitEvent\((\d+)\)')[1])}
    nova_checks = ['Native Abskinstant activation/deactivation versus declared700msnormal cast pipeline, native70/90/110cost and absent DataA/B/C/default10msB024BEiacarrier bonuses/visuals', 'Native S84explicitTriggerEvaluate inherits outer274player-unit spell context versus291unit spell effect and new trigger registration/event ordering, declared initial pulse remains unobserved', 'Native S74current A21Flevel-or-A21Gfallback100-130-160or160-190-220and rank0else220/upkeep0, strict20per-rank predrain gate and continuous regeneration quantization', 'Native CA1475center/collision group marker0aliveancient exceptions without added visibility/air/organic/immunity filter, P6I1damage and unconditional DoomDeath art', 'Native own-unit hero/item SPELL_EFFECTmana/off-A21HorA27Hgate versus widget death/704minus1and hide/showF/GHavailability, native Rubick ownership/ability-removal ordering', 'Native distinct F/Gand Hcooldown instances and retained added-Hcooldown, normalized visible-command3projection/captured off intent versus Abskinstant execution and Scepter cooldown migration', 'Native A0U7AspbA0U6ANegA21F,A21Greplacement/live current rank on pulse, item removal and native player-wide availability', 'Native DoomDeathbirth4534immediate-destroy per-target/caster lifecycle and AFDEmodel sound event, Cancel tooltip/HUD queries remain pure']
    nova.update({'target': 'none', 'kind': 'active', 'periodUs': integer(require_match(bodies['S84'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'scriptRadius': integer(require_match(bodies['S74'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'immediateEvaluate': 'call TriggerEvaluate(t)' in bodies['S84'], 'availabilityIntegerKey': integer(require_match(bodies['S74'], r'\((\d+)\)\)\)==-1')[1]), 'availabilityStopValue': -1, 'eventConstants': event_constants, 'off': {'ability': off_id, 'nativeFields': off['nativeFields'], 'nativeFunctions': combat.ability_func[off_id], 'mana': off['levels'][0]['mana'], 'cooldownMs': off['levels'][0]['cooldownMs'], 'icon': off['icon'], 'name': first_text(off_strings['Tip']), 'description': first_text(off_strings['Ubertip'])}, 'legacyOffAbility': rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['S74'])[-1]), 'independentToggleCooldowns': True, 'zeroRankFallbackDamageHundredths': damages[-1], 'effect': original_effect(combat, require_match(bodies['S64'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')[1]), 'nativeBuffs': [buff_data(combat, ident) for ident in nova['nativeFields']['BuffID1'].split(',')], 'excludedMarker': rawcode(marker[1]), 'requiredMarkerLevel': integer(marker[2]), 'allowedAncientTypes': ancient_types, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'upgradeFields': upgrade_row, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1], 'itemIds': sorted(set(items))}, 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'initialContext': 'declared-explicit-evaluation-inherits-outer274player-effect-not291unit-effect-immediate-pulse', 'initialContextObserved': False, 'timing': 'initial-logical-evaluation-then1000000usdeadlines-on50ms-frames-current-rank-mode-before-each-pulse', 'off': 'captured-deactivate-intent-zero-native-Hcost-through-normalized-windup-autooff-and-interruption', 'cooldowns': 'native-F-Gfamily-and-added-Hinteger-deadlines-projected-to-current-visible-command3', 'nativeObserved': False}, 'scriptFunctions': ['S64', 'S74', 'S84', 'S94', 'CA1', 'CI1', 'EF1', 'ED1', 'EH1', 'F9O', 'P6I'], 'pendingNativeChecks': nova_checks})
    from combat_data import sound_events
    model_sounds = {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources) if path.endswith('.mdx')}
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Ekee' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Leshrac original tavern changed')
    return {'heroSpec': {'key': 'leshrac', 'id': 'Ekee', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Ekee']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {unit['id']: unit for unit in [split_proxy, edict_proxy]}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['Ekee'], 'nativeGraphics': combat.tables['UnitUI']['Ekee'], 'properNames': [clean(value) for value in combat.strings['Ekee']['Propernames'].split(',')], 'sequences': original_effect(combat, combat.unit('Ekee')['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'modelSoundEvents': model_sounds, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': split_checks + edict_checks + storm_checks + nova_checks}
