import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Crystal Maiden original script changed: ' + pattern)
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
                raise ValueError('Crystal Maiden original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Crystal Maiden original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def build_crystal_maiden(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['D13', 'D23', 'D33', 'D53', 'D63', 'D73', 'D83', 'D93', 'DA3', 'DB3', 'DC3', 'DD3', 'DE3', 'DO3', 'CA1', 'CI1', 'IC1', 'IO1', 'P6I', 'XB1', 'X91', 'XA1', 'X81', 'EF1', 'ED1', 'EH1', 'F9O', 'IA1', 'Q1I', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A1E9', 'A04C', 'AHab', 'A03R']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    damage_profile = {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    nova = abilities['A1E9']
    damage_id = rawcode(require_match(bodies['D73'], r'call IA1\(I01,(\d+)\)')[1])
    damage_row = combat.tables['AbilityData'][damage_id]
    proxy_id = rawcode(require_match(bodies['D73'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\)')[1])
    proxy = combat.unit(proxy_id)
    proxy.update({'addedAbilities': [damage_id, rawcode(require_match(bodies['D73'], r'call IA1\(I01,(\d+)\)\ncall UnitApplyTimedLife')[1])], 'timedLifeMs': integer(require_match(bodies['D73'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000), 'deathMs': integer(combat.tables['UnitData'][proxy_id]['death'], 1000), 'order': require_match(bodies['D73'], r'IssueTargetOrder\(I01,"([^"]+)",I01\)')[1], 'orderTargetsSelf': True, 'nativeUnitFields': {name: combat.tables[name][proxy_id] for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}})
    cold_move = integer(combat.misc['FrostMoveSpeedDecrease'], 10000)
    cold_attack = integer(combat.misc['FrostAttackSpeedDecrease'], 10000)
    for level in nova['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(damage_row['DataA' + suffix]), 'primaryDamage': integer(damage_row.get('DataB' + suffix, 0)), 'durationMs': integer(damage_row['HeroDur' + suffix], 1000), 'unitDurationMs': integer(damage_row['Dur' + suffix], 1000), 'aoe': integer(damage_row['Area' + suffix]), 'moveSlowBasisPoints': cold_move, 'attackSlowBasisPoints': cold_attack})
    nova_checks = ['Native AHbz SPELL_EFFECT versus e038 AUfn self-order scheduling, target admission and damage attribution', 'Native AUfn400area collision/selection geometry, ground/organic/friend/immune admission and cold stacking/purge', 'Native e0382second timed-life and3second death sight, day/night transition, LOS/pathing and minimap lifecycle', 'Native original IceNova/FrostDamage sequence lifetime, scale, placement and audio']
    nova.update({'target': 'point', 'kind': 'active', 'damageAbility': damage_id, 'damageFields': damage_row, 'damageTargetTypes': damage_row['targs1'].split(','), 'proxy': proxy, 'buff': buff_data(combat, damage_row['BuffID1']), 'effect': original_effect(combat, combat.ability_func[damage_id]['Effectart']), 'simulationProfile': {'area': 'unit-center-inclusive-fixed256-radius', 'damageTiming': 'immediate-proxy-order-at-outer-spell-effect', 'dummySight': 'ground-sight-during-two-second-timed-life-no-death-sight', 'nativeObserved': False}, 'scriptFunctions': ['D73', 'D83', 'X91', 'IA1'], 'pendingNativeChecks': nova_checks})
    bite = abilities['A04C']
    period = integer(require_match(bodies['DD3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    tick_limits = require_match(bodies['DC3'], r'NPI>(\d+)\+SUI\)or NPI>(\d+)')
    row = combat.tables['AbilityData']['A04C']
    for level in bite['levels']:
        suffix = str(level['rank'])
        level.update({'unitDurationMs': integer(row['Dur' + suffix], 1000), 'heroTicks': integer(tick_limits[1]) + level['rank'], 'nativeDamage': integer(row.get('DataA' + suffix, 0))})
    if 'NNI' in bodies['DD3'] + bodies['DE3'] or 'GetUnitAbilityLevel(P8I' in bodies['DC3'] or 'IC1' in bodies['DC3']:
        raise ValueError('Crystal Maiden independent Frostbite script guards changed')
    bite_checks = ['Native AEer target admission, spellblock, immunity, flying/ancient/mechanical interaction and root application order', 'Native root movement/attack prohibition versus spells/items/Blink/teleport/existing channel and purge', 'Native DD3 trigger counter, current-rank read, dying/removed handles and unconditional half-second damage attempts', 'Native B017 FreezingBreathTargetArt size-specific sequences, expiration and death-release rendering']
    bite.update({'target': 'unit', 'kind': 'active', 'periodMs': period, 'damagePerTick': integer(require_match(bodies['DC3'], r'P6I\(P7I,P8I,1,(\d+)\)')[1]), 'heroTickBase': integer(tick_limits[1]), 'maximumTicks': integer(tick_limits[2]), 'currentRankAtEachTick': True, 'scriptIgnoresBuffState': True, 'scriptDoesNotCheckSpellBlock': True, 'rootDisablesAttack': True, 'rootAllowsSpellsItems': True, 'buff': buff_data(combat, row['BuffID1']), 'nativeDamageProfile': damage_profile, 'simulationProfile': {'nativeRoot': 'buff-gated-movement-and-attack-disable-with-spells-items-channel-preserved', 'script': 'independent-timers-current-rank-damage-attempts-until-next-out-of-range-evaluation', 'nativeObserved': False}, 'scriptFunctions': ['DC3', 'DD3', 'DE3', 'XA1', 'P6I'], 'pendingNativeChecks': bite_checks})
    aura = abilities['AHab']
    row = combat.tables['AbilityData']['AHab']
    coefficient = require_match(bodies['D93'], r'\+\(([\d.]+)\+([\d.]+)\*SUI\)\*([\d.]+)')
    for level in aura['levels']:
        level['manaRegenHundredths'] = integer(row['DataA' + str(level['rank'])], 100)
    aura_checks = ['Native AHab global aura refresh/linger, dead/illusion source bestow, strongest same-code stacking and mana-less recipients', 'Native flat-versus-percent regeneration, native mana precision/cap and self quarter-second D93 arithmetic', 'Native DB3 rank-one real learn subscriptions, death pause, removed ability rank-zero continuation and repeated acquisition', 'Native Brilliance/GeneralAuraTarget attachments, refresh, hidden-unit visibility and effect lifecycle']
    aura.update({'target': 'passive', 'kind': 'passive', 'percentageRegeneration': integer(row.get('DataB1', 0)) != 0, 'buff': buff_data(combat, row['BuffID1']), 'effect': original_effect(combat, combat.ability_func['AHab']['Targetart'], combat.ability_func['AHab']['Targetattach']), 'selfRegen': {'periodMs': integer(require_match(bodies['DA3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'baseHundredthsPerSecond': integer(coefficient[1], 100), 'perRankHundredthsPerSecond': integer(coefficient[2], 100), 'realRankOneLearnOnly': 'IsUnitIllusion(GetTriggerUnit())==false' in bodies['DB3'] and '==1 then' in bodies['DB3'], 'aliveOnly': 'IC1(P7I)==false' in bodies['D93'], 'continuesAfterAbilityRemoval': True}, 'simulationProfile': {'nativeAura': 'live-source-strongest-flat-global-continuous-frame-profile', 'selfMana': 'integer-hundredths-plus-quarter-hundredth-remainder-at250ms', 'nativeObserved': False}, 'scriptFunctions': ['D93', 'DA3', 'DB3', 'X81', 'IC1'], 'pendingNativeChecks': aura_checks})
    field = abilities['A03R']
    damages = [integer(value) for value in re.findall(r'(?m)^set BEI=(\d+)$', bodies['DO3'])]
    for level in field['levels']:
        level.update({'damage': damages[level['rank'] - 1], 'durationMs': integer(field['nativeFields']['DataA' + str(level['rank'])], 1000)})
    upgraded_id = rawcode(require_match(bodies['D63'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        level.update({'damage': damages[level['rank']], 'durationMs': integer(upgraded['nativeFields']['DataA' + str(level['rank'])], 1000)})
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'Hjai', 'big')) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A03R,' + upgraded_id:
        raise ValueError('Crystal Maiden original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    slow_ids = [rawcode(value) for value in re.findall(r'call IA1\(I01,(\d+)\)', bodies['D23'])]
    normal_slow, scepter_slow = [combat.tables['AbilityData'][ident] for ident in slow_ids]
    if integer(normal_slow['DataA1'], 10000) != integer(normal_slow['DataB1'], 10000) or integer(scepter_slow['DataA1'], 10000) != integer(scepter_slow['DataB1'], 10000):
        raise ValueError('Crystal Maiden original symmetric Freezing Field slow changed')
    ranges = [[integer(low, 1000), integer(high, 1000)] for low, high in re.findall(r'GetRandomReal\((\d+),(\d+)\)', bodies['D33'])][:-1]
    distance = require_match(bodies['D33'], r'set d=GetRandomReal\((\d+),(\d+)\)')
    explosion_radius = require_match(bodies['DO3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),')
    sound = require_match(bodies['main'], r'set DC=CreateSound\("([^"]+)",true,true,true,(\d+),(\d+),"([^"]+)"\)\ncall SetSoundParamsFromLabel\(DC,"([^"]+)"\)\ncall SetSoundDuration\(DC,(\d+)\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    combat.read(sound_path)
    sound_data = {'paths': [sound_path], 'source': {'function': 'main/D53/D33/IO1', 'sharedHandle': 'DC', 'label': sound[5], 'looping': True, 'is3d': True, 'stopWhenOutOfRange': True, 'fadeInMs': integer(sound[2]), 'fadeOutMs': integer(sound[3]), 'eax': sound[4], 'durationMs': integer(sound[6]), 'volume': integer(require_match(bodies['IO1'], r'SetSoundVolume\(I11,(\d+)\)')[1]), 'positionCapturedAtStart': True}}
    field_checks = ['Native ANcl10second channel effect/endcast/backswing, legal-order interruption and exact100th timer versus ENDCAST ordering', 'Native GetTriggerEvalCount before condition, first quadrant2, GetRandomReal endpoints/distribution and JASS float32 trigonometry', 'Native CA1 unit-center/collision325explosion geometry, ancient exceptions, invisible/air/mechanical/immunity targets and P6I1 damage admission', 'Native e00E Aslo order scheduling, current-base-ability30/50percent slow, buff stacking/purge and one-second expiration', 'Native A0U3/A0U2 ANeg Scepter replacement, inventory loss during channel and captured damage versus current slow', 'Native caster-specific unrelated ENDCAST extra explosion, final slow/two draws before stop and global DC overlapping sound handle lifecycle', 'Native FreezingField chest and SnowyBlizzardTarget destruction/sequence lifetimes, original audio position and scale']
    field.update({'target': 'none', 'kind': 'active', 'animation': combat.ability_func['A03R']['Animnames'], 'periodMs': integer(require_match(bodies['D53'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'nativeFollowThroughMs': integer(field['nativeFields']['DataD1'], 1000), 'slowRadius': integer(require_match(bodies['D33'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'explosionRadius': integer(explosion_radius[1]) + integer(explosion_radius[2]), 'damages': damages, 'random': {'angleRangesMilliDegrees': ranges, 'firstQuadrant': 2, 'distanceMin': integer(distance[1]), 'distanceMax': integer(distance[2]), 'quadrantCount': integer(require_match(bodies['D33'], r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)\+1')[1])}, 'slow': {'normalAbility': slow_ids[0], 'scepterAbility': slow_ids[1], 'normalBasisPoints': integer(normal_slow['DataA1'], 10000), 'scepterBasisPoints': integer(scepter_slow['DataA1'], 10000), 'durationMs': integer(normal_slow['HeroDur1'], 1000), 'buff': buff_data(combat, normal_slow['BuffID1']), 'nativeFields': {ident: combat.tables['AbilityData'][ident] for ident in slow_ids}, 'proxy': combat.unit(rawcode(require_match(bodies['D23'], r'CreateUnit\(GetOwningPlayer\(GK\),(\d+),')[1]))}, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + str(int.from_bytes(b'Hjai', 'big')) + r' then\nreturn (\w+)')[1]}, 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'nativeDamageProfile': damage_profile, 'currentBaseAbilityControlsSlow': True, 'endcastSlowAndDrawsBeforeStop': bodies['D33'].index('set d=GetRandomReal') < bodies['D33'].index('GetTriggerEventId()==EVENT_UNIT_SPELL_ENDCAST'), 'endcastRandomDraws': 2, 'casterSpecificEndcast': 'TriggerRegisterUnitEvent(t,SFI,EVENT_UNIT_SPELL_ENDCAST)' in bodies['D53'], 'casterEffect': original_effect(combat, combat.ability_func['A03R']['Casterart'], combat.ability_func['A03R']['Casterattach']), 'explosionEffect': original_effect(combat, require_match(bodies['D33'], r'AddSpecialEffect\("([^"]+)",x,y\)')[1]), 'soundKey': 'crystalMaidenField', 'soundToken': 'crystalMaiden:DC', 'simulationProfile': {'randomGeometry': 'uniform-integer-millidegrees-and-fixed256-radius-quantized-cartesian-offsets', 'sameFrameCompletion': 'channel-end-before-kit-timer-99-explosions-and-final-endcast-evaluation', 'nativeObserved': False}, 'scriptFunctions': ['D13', 'D23', 'D33', 'D53', 'D63', 'DO3', 'CA1', 'CI1', 'IO1', 'P6I', 'XB1', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': field_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hjai' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Crystal Maiden original tavern changed')
    profile = combat.func['Hjai']
    return {'heroSpec': {'key': 'crystalMaiden', 'id': 'Hjai', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile.get('Buttonpos', '0,0').split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['Hjai']['Propernames'].split(',')], 'nativeButtonPositionPresent': 'Buttonpos' in profile, 'nativeProfile': profile}, 'sourceObjects': source_objects, 'explicitSounds': {'crystalMaidenField': sound_data}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': nova_checks + bite_checks + aura_checks + field_checks}
