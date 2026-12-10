import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Bounty Hunter original script changed: ' + pattern)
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
                raise ValueError('Bounty Hunter original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Bounty Hunter original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def proxy_data(combat, ident):
    balance = combat.tables['UnitBalance'][ident]
    return {'id': ident, 'hp': integer(balance['HP']), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'unitTypes': [], 'targetTypes': combat.tables['UnitData'][ident]['targType'].split(','), 'movementType': combat.tables['UnitData'][ident]['movetp'], 'nativeData': combat.tables['UnitData'][ident], 'nativeBalance': balance, 'nativeModel': combat.tables['UnitUI'][ident]['file']}


def build_bounty_hunter(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['I83', 'I93', 'IA3', 'IB3', 'IC3', 'ID3', 'IE3', 'IF3', 'IG3', 'IH3', 'IV3', 'IW3', 'IX3', 'IY3', 'IJ3', 'IK3', 'IL3', 'IM3', 'IR3', 'IP3', 'IQ3', 'O03', 'WT1', 'WR1', 'WQ1', 'WP1', 'EF1', 'P6I', 'NNI', 'QLI', 'SCI', 'IC1', 'IA1', 'SBI', 'UYI']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A004', 'A1IQ', 'A07A', 'A0B4']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    toss = abilities['A004']
    row = combat.tables['AbilityData']['A004']
    for level in toss['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'stunMs': integer(row['HeroDur' + suffix], 1000)})
    proxy = rawcode(require_match(bodies['IM3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    toss_checks = ['Native AHtb disjoint, immunity, damage/stun ordering and exact10ms stun admission', 'Native e00E A004 range650 versus script radius900, cast-point, mana and target admission for unfiltered IR3 candidates', 'Native GroupEnumUnitsInRange collision and GroupPickRandomUnit enumeration/RNG order', 'Native distance/1000 trigger versus moving-target homing arrival, zero-distance dispatch and caster/proxy death', 'Native SentinelMissile flight/death sequence, attachment heights, sound and fog rendering']
    toss.update({'target': 'unit', 'kind': 'active', 'projectileSpeed': integer(combat.ability_func['A004']['Missilespeed']), 'homing': bool(integer(combat.ability_func['A004']['MissileHoming'])), 'projectile': original_effect(combat, combat.ability_func['A004']['Missileart']), 'animation': combat.ability_func['A004']['Animnames'], 'stunBuff': buff_data(combat, row['BuffID1']), 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'bounce': {'radius': integer(require_match(bodies['IP3'], r'GetUnitY\(WNO\),(\d+),Condition')[1]), 'timerSpeed': integer(require_match(bodies['IM3'], r'return IT3/(\d+)')[1]), 'requiredBuff': rawcode(require_match(bodies['IR3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'excludedCasterMarker': rawcode(require_match(bodies['O03'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1]), 'selection': 'random-unvisited-native-group', 'filters': ['not-in-visited-group', 'B00L-present'], 'proxy': proxy_data(combat, proxy), 'simulationProfile': {'enumeration': 'ascending-unit-id', 'distance': 'rounded-fixed256-before-millisecond-timer-ceiling', 'nativeOrderAdmission': 'live-enemy-organic-nonstructure-nonimmune-selected-target-no-extra-range-limit', 'nativeObserved': False}}, 'scriptFunctions': ['IM3', 'IR3', 'IP3', 'IQ3', 'O03', 'WP1', 'QLI', 'NNI'], 'pendingNativeChecks': toss_checks})
    jinada = abilities['A1IQ']
    require_match(bodies['IH3'], r'QZI-PD2>14-SUI\*2')
    ranks = {}
    for rank, value in re.findall(r'(?:if|elseif) SUI==(\d+) then\ncall IA1\(SFI,(\d+)\)', bodies['IH3']):
        ranks[integer(rank)] = rawcode(value)
    if sorted(ranks) != [1, 2, 3, 4]:
        raise ValueError('Bounty Hunter original Jinada container graph changed')
    for level in jinada['levels']:
        rank = level['rank']
        container = ranks[rank]
        critical = combat.tables['AbilityData'][container]['DataA1']
        critical_row = combat.tables['AbilityData'][critical]
        level.update({'procCooldownMs': (14 - 2 * rank) * 1000, 'container': container, 'criticalAbility': critical, 'criticalBasisPoints': integer(critical_row['DataB1'], 10000), 'chanceBasisPoints': integer(critical_row['DataA1'], 100), 'containerFields': combat.tables['AbilityData'][container], 'criticalFields': critical_row})
    maim_container = rawcode(require_match(bodies['IE3'], r'call IA1\(P8I,(\d+)\)')[1])
    maim_ability = combat.tables['AbilityData'][maim_container]['DataA1']
    maim = combat.tables['AbilityData'][maim_ability]
    effect_id = rawcode(require_match(bodies['IH3'], r'call IA1\(SFI,(\d+)\)')[1])
    effect_row = combat.ability_func[effect_id]
    maim_effect = require_match(bodies['IE3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    jinada_checks = ['Native AOcr stacking with other critical effects, Wind Walk fade containers, misses and attack cancellation', 'Native EVENT_UNIT_DAMAGED amount relative to armor/resistance and40threshold recursion/event order', 'Native first-learn timer phase, rank changes during ready state and dead/illusion inheritance', 'Native self Aasl maim refresh, purge/immunity and three-second cleanup ordering', 'Native JinadaFX weapon attachment, maim chest effect and critical floating text']
    jinada.update({'target': 'passive', 'kind': 'passive', 'periodMs': integer(require_match(bodies['IV3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'watchMs': integer(require_match(bodies['IG3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'strictCooldown': True, 'damageThreshold': integer(require_match(bodies['IF3'], r'GetEventDamage\(\)>(\d+)')[1]), 'thresholdExceptions': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(P8I\)==(\d+)', bodies['IF3'])], 'registeredOnRealFirstLearnOnly': True, 'nativeEvasionBasisPoints': [integer(combat.tables['AbilityData']['A1IQ'].get('DataA' + str(rank), 0), 10000) for rank in range(1, 5)], 'readyEffectAbility': effect_id, 'readyEffect': original_effect(combat, effect_row['TargetArt'], effect_row['Targetattach']), 'maim': {'container': maim_container, 'ability': maim_ability, 'durationMs': integer(require_match(bodies['IE3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'moveSlowBasisPoints': -integer(maim['DataA1'], 10000), 'attackSlowBasisPoints': -integer(maim['DataB1'], 10000), 'buff': buff_data(combat, maim['BuffID1']), 'effect': original_effect(combat, maim_effect[1], maim_effect[2]), 'nativeFields': maim}, 'scriptFunctions': ['ID3', 'IE3', 'IF3', 'IG3', 'IH3', 'IV3', 'IW3', 'WR1'], 'pendingNativeChecks': jinada_checks})
    wind = abilities['A07A']
    row = combat.tables['AbilityData']['A07A']
    require_match(bodies['IK3'], r'call SCI\(P7I,2488,1\.25-0\.25\*SUI-0\.01\)')
    multiplier = integer(require_match(bodies['IX3'], r'call P6I\(P7I,P8I,2,(\d+)\*SUI\)')[1])
    for level in wind['levels']:
        suffix = str(level['rank'])
        fade_ms = integer(row['DataA' + suffix], 1000)
        level.update({'fadeMs': fade_ms, 'attackGuardMs': fade_ms - 10, 'backstabDamage': multiplier * level['rank'], 'nativeDamage': integer(row.get('DataC' + suffix, 0)), 'moveBasisPoints': integer(row.get('DataB' + suffix, 0), 10000)})
    wind_checks = ['Native AOwk fade, visibility, collision and attack-start/launch break ordering including attacks during fade', 'Native SPELL_CAST break ordering for canceled spells/items and simultaneous Wind Walk recasts', 'Native two-second first-source-damage watch,500ms reentry guard and current-rank physical P6I2 ordering', 'Native invisibility/critical spellbook interactions, purge/death and persistent buff audio/graphics']
    wind.update({'target': 'none', 'kind': 'active', 'buff': buff_data(combat, row['BuffID1']), 'watchMs': integer(require_match(bodies['IY3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'damageGuardMs': integer(require_match(bodies['IX3'], r'call SCI\(P7I,2487,([\d.]+)\)')[1], 1000), 'backstabPerRank': multiplier, 'damageProfile': {'attackType': 'hero', 'nativeAttackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'sound': combat.ability_func['A07A']['Effectsound'], 'simulationProfile': {'fade': 'first50ms-frame-at-or-after-native-fade', 'attackBreak': 'first-attack-start-at-or-after-fade-minus10ms', 'nativeObserved': False}, 'scriptFunctions': ['IX3', 'IY3', 'IJ3', 'IK3', 'IL3', 'WQ1', 'SCI', 'P6I'], 'pendingNativeChecks': wind_checks})
    wind_text = require_match(bodies['IX3'], r'call UYI\((I2S\(R2I\(30\*SUI\)\)),([\d.]+),P7I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    wind_velocity = require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,([-\d.]+),([-\d.]+)\)')
    wind['floatingText'] = {'textExpression': wind_text[1], 'anchor': 'source', 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'fontSizeMillionths': integer(wind_text[3], 1000000), 'velocityMillionths': [integer(wind_velocity[index], 1000000) for index in [1, 2]], 'fadeMs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'lifetimeMs': integer(wind_text[2], 1000), 'colorRgba': [integer(wind_text[index]) for index in [4, 5, 6, 7]], 'visibility': 'source-visible-to-local-or-observer', 'permanent': False}
    wind['scriptFunctions'].append('UYI')
    sound_path = r'UI\SoundInfo\AbilitySounds.slk'
    sound = slk(combat.read(sound_path))[wind['sound']]
    sound_files = [combat.resource(sound['DirectoryBase'].rstrip('\\') + '\\' + name) for name in sound['FileNames'].split(',')]
    for path in sound_files:
        combat.read(path)
    explicit_sounds = {'bountyHunterWindWalk': {'paths': sound_files, 'source': {'label': wind['sound'], 'source': sound_path, 'definition': sound, 'ability': 'A07A'}}}
    track = abilities['A0B4']
    row = combat.tables['AbilityData']['A0B4']
    gold = [integer(value) for value in re.findall(r'set ROI=(\d+)', bodies['I83'])]
    if len(gold) != 6:
        raise ValueError('Bounty Hunter original Track reward branches changed')
    for level in track['levels']:
        level.update({'ownerGold': gold[level['rank'] - 1], 'allyGold': gold[level['rank'] + 2]})
    aura_id = rawcode(require_match(bodies['IB3'], r'call IA1\(I01,(\d+)\)')[1])
    aura = combat.tables['AbilityData'][aura_id]
    proxy = rawcode(require_match(bodies['IB3'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])
    fx = require_match(bodies['IB3'], r'local string FX="([^"]+)"')[1]
    if re.search(r'EE1==' + str(int.from_bytes(b'Naka', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Bounty Hunter original Scepter support changed')
    track_checks = ['Native Afae direct target vision/detection, fog-cell/area sharing, immunity/spell-block and purge behavior', 'Native A115 target-owner enemy aura acquisition, stacking, refresh cadence and linger after exit', 'Native IB3 effect/proxy duplication, local-player audience and IA3 first11evaluations grace', 'Native hero illusion/reincarnation EVENT_UNIT_DEATH ordering and saved bounty independent of B00L', 'Native owner/dead-ally main-hero payout, strict950boundary, observer visibility and gold text lifecycle']
    track.update({'target': 'unit', 'kind': 'active', 'buff': buff_data(combat, row['BuffID1']), 'armorReduction': integer(row.get('DataA1', 0)), 'effect': original_effect(combat, fx, 'overhead'), 'effectAudience': 'enemies-of-target-owner-and-observers', 'periodMs': integer(require_match(bodies['IB3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'cleanupAfterEvaluations': integer(require_match(bodies['IA3'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'proxy': proxy_data(combat, proxy), 'proxyOwner': 'target-owner', 'allyRadius': integer(require_match(bodies['I83'], r'QLI\(u,P7I\)<(\d+)')[1]), 'allyRadiusStrict': True, 'rewardIndependentOfBuff': True, 'aura': {'ability': aura_id, 'radius': integer(aura['Area1']), 'moveBasisPoints': integer(aura['DataA1'], 10000), 'attackBasisPoints': integer(aura.get('DataB1', 0), 10000), 'buff': buff_data(combat, aura['BuffID1']), 'nativeFields': aura}, 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'Naka'}, 'simulationProfile': {'vision': 'target-only-direct-team-reveal-and-detection', 'aura': '100ms-refresh-no-linger', 'nativeObserved': False}, 'scriptFunctions': ['I83', 'I93', 'IA3', 'IB3', 'IC3', 'WT1', 'EF1'], 'pendingNativeChecks': track_checks})
    track_text = require_match(bodies['I83'], r'SetTextTagText\(tt,("[^"]*"\+I2S\(ROI\)),([\d.]+)\)')
    track_velocity = require_match(bodies['I83'], r'SetTextTagVelocity\(tt,([-\d.]+),([-\d.]+)\)')
    track_color = require_match(bodies['I83'], r'SetTextTagColor\(tt,(\d+),(\d+),(\d+),(\d+)\)')
    track['floatingText'] = {'textExpression': track_text[1], 'anchor': 'recipient-main-hero', 'height': integer(require_match(bodies['I83'], r'SetTextTagPosUnit\(tt,K1\[GetPlayerId\(p\)\],(\d+)\)')[1]), 'fontSizeMillionths': integer(track_text[2], 1000000), 'velocityMillionths': [integer(track_velocity[index], 1000000) for index in [1, 2]], 'fadeMs': integer(require_match(bodies['I83'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'lifetimeMs': integer(require_match(bodies['I83'], r'SetTextTagLifespan\(tt,([\d.]+)\)')[1], 1000), 'colorRgba': [integer(track_color[index]) for index in [1, 2, 3, 4]], 'visibility': 'recipient-local-player-only', 'permanent': False}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Naka' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Bounty Hunter original tavern changed')
    profile = combat.func['Naka']
    return {'heroSpec': {'key': 'bountyHunter', 'id': 'Naka', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['Naka']['Propernames'].split(',')], 'nativeProfile': profile}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': toss_checks + jinada_checks + wind_checks + track_checks}
