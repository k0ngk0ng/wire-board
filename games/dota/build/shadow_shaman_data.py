import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Shadow Shaman original script changed: ' + pattern)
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
                raise ValueError('Shadow Shaman original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Shadow Shaman original model has no sequence')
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


def lightning_data(combat, ident):
    row = slk(combat.read(r'Splats\LightningData.slk'))[ident]
    result = {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}
    if 'TexCoordScale' in row:
        result['uvScaleBasisPoints'] = integer(row['TexCoordScale'], 10000)
    return result


def label_sound(combat, label):
    row = slk(combat.read(r'UI\SoundInfo\AbilitySounds.slk'))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')]
    for path in paths:
        combat.read(path)
    return {'paths': paths, 'source': {'label': label, 'buff': 'B090', 'source': r'UI\SoundInfo\AbilitySounds.slk', 'looping': True, 'is3d': 'WANT3D' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row}}


def build_shadow_shaman(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['YV5', 'YW5', 'YX5', 'YY5', 'YJ5', 'RA1', 'RB1', 'PJI', 'EF1', 'ED1', 'EH1', 'F9O', 'NNI', 'RKI', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Orkn']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    shock = abilities['A010']
    row = combat.tables['AbilityData']['A010']
    for level in shock['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'maximumTargets': integer(row['DataB' + suffix]), 'length': integer(row['DataC' + suffix]), 'endRadius': integer(row['DataD' + suffix])})
    shock_checks = ['Native ANfl200initial-area700distance300final-area geometry versus collision, rear/end caps, direction and candidate ordering', 'Native Forked Lightning primary versus collateral spellblock, organic/air/ground/mechanical/ancient/invisible/immunity target admission', 'Native700ms ability duration versus ETHE2second lightning settings and ForkedLightningOrange original impact/audio timing']
    shock.update({'target': 'unit', 'kind': 'active', 'coneMetadata': {ident: combat.tables['AbilityMetaData'][ident] for ident in ['Ucs3', 'Ucs4', 'Ocl1', 'Ocl2']}, 'lightning': lightning_data(combat, combat.ability_func['A010']['LightningEffect']), 'effect': original_effect(combat, combat.ability_func['A010']['Specialart']), 'spellBlockBuffs': shields, 'simulationProfile': {'shape': 'caster-forward-tapered-cone-unit-centers-fixed256', 'selection': 'primary-first-nearest-primary-distance-id-tiebreak', 'spellblock': 'primary-block-cancels-native-cast-effect-profile', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': shock_checks})
    hex_spell = abilities['A0RX']
    row = combat.tables['AbilityData']['A0RX']
    forms = {}
    for kind, field in [('ground', 'DataB1'), ('air', 'DataC1'), ('amphibious', 'DataD1'), ('water', 'DataE1')]:
        forms[kind] = [combat.unit(ident) for ident in row[field].split(',')]
    for level in hex_spell['levels']:
        level['unitDurationMs'] = integer(row['Dur' + str(level['rank'])], 1000)
    hex_checks = ['Native AOhx critter selection by movement category, original nech100speed versus positive modifiers, passive suppression and illusion behavior', 'Native maximum creep level99, spellblock/immunity/purge/death/refresh admission and preservation of original target life/mana/armor/identity', 'Native B00H/PolyMorphDoneGround transformation/reversion timing and critter scale/color/shadow/height/animation']
    hex_spell.update({'target': 'unit', 'kind': 'active', 'maximumCreepLevel': integer(row['DataA1']), 'forms': forms, 'formMetadata': {ident: combat.tables['AbilityMetaData'][ident] for ident in ['Ply1', 'Ply2', 'Ply3', 'Ply4', 'Ply5']}, 'buff': buff_data(combat, row['BuffID1']), 'effect': original_effect(combat, combat.ability_func['A0RX']['Specialart']), 'spellBlockBuffs': shields, 'simulationProfile': {'transform': 'source-movement-category-critter-with-original-target-identity-retained', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': hex_checks})
    shackles = abilities['A00P']
    row = combat.tables['AbilityData']['A00P']
    guard = require_match(bodies['YW5'], r'TriggerRegisterTimerEvent\(t,(\d+)\+([\d.]+)\+([\d.]+)\*SUI,false\)')
    deadlines = []
    for level in shackles['levels']:
        suffix = str(level['rank'])
        level.update({'damagePerSecondHundredths': integer(row['DataA' + suffix], 100), 'unitDurationMs': integer(row['Dur' + suffix], 1000)})
        deadlines.append(integer(guard[1], 1000) + integer(guard[2], 1000) + integer(guard[3], 1000) * level['rank'])
    margins = {deadline - level['durationMs'] for deadline, level in zip(deadlines, shackles['levels'])}
    if len(margins) != 1:
        raise ValueError('Shadow Shaman original watchdog margin changed')
    buff_ids = row['BuffID1'].split(',')
    shackles_checks = ['Native Amls tick phase,40damage-per-second integration, last tick versus ENDCAST and native channel duration', 'Native full-target control, existing action/channel interruption, spellblock/mechanical/structure/purge/immunity/visibility admission and break distance', 'Native YW5 rank-captured3.5/4.25/5/5.75second guard versus Amls durations and any owner ENDCAST cancellation', 'Native B008 chest,mount/size variants, B090 loop, LEAS missing TexCoordScale default, beam endpoints and audio lifecycle']
    shackles.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A00P']['Animnames'], 'targetBuff': buff_data(combat, buff_ids[1]), 'soundBuff': buff_data(combat, buff_ids[0]), 'lightning': lightning_data(combat, combat.ability_func['A00P']['LightningEffect']), 'watcher': {'deadlinesMs': deadlines, 'marginMs': next(iter(margins)), 'onAnyCasterEndcast': 'GetSpellAbilityId' not in bodies['YV5'], 'casterSpecific': 'TriggerRegisterUnitEvent(t,P7I,EVENT_UNIT_SPELL_ENDCAST)' in bodies['YW5'], 'stopFunction': 'PJI', 'timerOnlyStopsCaster': 'else' in bodies['YV5'] and 'call PJI(P7I)' in bodies['YV5']}, 'spellBlockBuffs': shields, 'soundKey': 'shadowShamanShackles', 'simulationProfile': {'damage': 'integer-hundredths50ms-DPS-integration-completed-endcast-flushes-final-duration-step', 'targetControl': 'interrupt-old-action-then-independent-pause-token-until-native-buff-duration-or-channel-end', 'watcher': 'separate-caster-only-guard750ms-later-than-native-duration-any-owner-endcast-removes-it', 'nativeObserved': False}, 'scriptFunctions': ['YV5', 'YW5', 'YX5', 'RA1', 'PJI'], 'pendingNativeChecks': shackles_checks})
    wards = abilities['A00H']
    upgraded_id = rawcode(require_match(bodies['YJ5'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    raw_ward_ids = [rawcode(value) for value in re.findall(r'set RII=(\d+)', bodies['YY5'])]
    if len(raw_ward_ids) != 6:
        raise ValueError('Shadow Shaman original ward unit ranks changed')
    base_lifetime = integer(require_match(bodies['YY5'], r'local real M5I=([\d.]+)')[1], 1000)
    upgraded_lifetime = integer(require_match(bodies['YY5'], r'(?m)^set M5I=([\d.]+)$')[1], 1000)
    for definition, ids, lifetime in [(wards, raw_ward_ids[3:], base_lifetime), (upgraded, raw_ward_ids[:3], upgraded_lifetime)]:
        for level, ident in zip(definition['levels'], ids):
            if definition['nativeFields']['UnitID' + str(level['rank'])] != ident:
                raise ValueError('Shadow Shaman native versus script ward type changed')
            if level['durationMs'] != lifetime:
                raise ValueError('Shadow Shaman native versus script timed life changed')
            level['unitId'] = ident
            level['scriptDurationMs'] = lifetime
    spacing_x = integer(require_match(bodies['YY5'], r'set d=(\d+)')[1])
    spacing_y = integer(require_match(bodies['YY5'], r'set h=(\d+)')[1])
    coordinates = re.findall(r'set x=QJI([+-])(\d+)\*d\nset y=QKI([+-])(\d+)\*h', bodies['YY5'])
    offsets = [[(1 if xsign == '+' else -1) * integer(x) * spacing_x, (1 if ysign == '+' else -1) * integer(y) * spacing_y] for xsign, x, ysign, y in coordinates]
    count = len(re.findall(r'set u=CreateUnit\(GetOwningPlayer\(P7I\),RII,x,y,0\)', bodies['YY5']))
    if len(offsets) != count:
        raise ValueError('Shadow Shaman original ward positions changed')
    timed_buff = rawcode(require_match(bodies['YY5'], r'UnitApplyTimedLife\(u,(\d+),M5I\)')[1])
    unit_definitions = {}
    for ident in raw_ward_ids:
        unit = combat.unit(ident)
        native = {name: combat.tables[name][ident] for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
        weapon = native['UnitWeapons']
        unit.update({'nativeFields': native, 'deathMs': integer(native['UnitData']['death'], 1000), 'soundSet': clean(native['UnitUI'].get('unitSound', '')), 'splash': {'radii': [integer(weapon['Farea1']), integer(weapon['Harea1']), integer(weapon['Qarea1'])], 'factorsBasisPoints': [10000, integer(weapon['Hfact1'], 10000), integer(weapon['Qfact1'], 10000)], 'targetTypes': weapon['splashTargs1'].split(',')}, 'nativeSequences': original_effect(combat, unit['model'])['nativeSequences'], 'nativeRuntimeObserved': False})
        unit_definitions[ident] = unit
    hero_number = str(int.from_bytes(b'Orkn', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A00H,' + upgraded_id:
        raise ValueError('Shadow Shaman original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    ward_checks = ['Native AOwd absent/zero DataA1..3 default summon behavior versus YY5 ten explicit CreateUnit calls and unused native level4count1', 'Native CreateUnit exact placement/pathing/body collision, default birth/order/auto-acquisition, captured ward type and no old-group cleanup', 'Native BTLF40/45second timed life, death940ms versus MDX Death2000ms, source attribution and projectile survival after caster/ward death', 'Native msplash full/40percent/20percent radii, physical armor/attack factors/miss/selection geometry and source target flags', 'Native ward commands/owner-player permissions, HP regeneration, sight/ground LOS, immunity/ward class, bounty6d3 distribution and experience admission', 'Native A0TZ/A0TY Scepter replacement,600range/45second lifetime and existing-unit independence on item/rank/caster changes']
    wards.update({'target': 'point', 'kind': 'active', 'animation': combat.ability_func['A00H']['Animnames'], 'scriptCount': count, 'nativeSummonCounts': [integer(wards['nativeFields'].get('DataA' + str(rank), 0)) for rank in range(1, len(wards['levels']) + 1)], 'nativeSummonMetadata': combat.tables['AbilityMetaData']['Hwe2'], 'unusedNativeLevel4Count': integer(wards['nativeFields'].get('DataA4', 0)), 'layoutOffsets': offsets, 'facingMilliRadians': 0, 'timedLifeBuff': timed_buff, 'nativeAbilityBuff': wards['nativeFields']['BuffID1'], 'removesPreviousWards': False, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'spawn': 'ten-original-definitions-at-source-world-offsets-native-zero-count-profile', 'lifetime': 'independent-global-unit-timed-life-and-no-recast-or-owner-death-refresh', 'combat': 'common-original-unit-physical-msplash-and-ownerActor-commands', 'nativeObserved': False}, 'scriptFunctions': ['YY5', 'YJ5', 'RB1', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': ward_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Orkn' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Shadow Shaman original tavern changed')
    profile = combat.func['Orkn']
    return {'heroSpec': {'key': 'shadowShaman', 'id': 'Orkn', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'summonedUnits': unit_definitions, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'attachmentAnimationProperties': profile.get('Attachmentanimprops', '').split(), 'properNames': [clean(value) for value in combat.strings['Orkn']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': profile}, 'sourceObjects': source_objects, 'explicitSounds': {'shadowShamanShackles': label_sound(combat, combat.ability_func[buff_ids[0]]['Effectsoundlooped'])}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': shock_checks + hex_checks + shackles_checks + ward_checks}
