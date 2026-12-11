import re
import struct

from economy_data import clean, integer, rawcode
from extract import model_path, object_overrides, slk, string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry
from pathing import texture_mask


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Earthshaker original source changed: ' + pattern)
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
                raise ValueError('Earthshaker original model sequence record changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += size + 8
    if not sequences:
        raise ValueError('Earthshaker original effect lacks an animation')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], clean(row.get('Targetattach', 'origin'))))
    return result


def destructible_data(combat, ident):
    rows = slk(combat.read(r'Units\DestructableData.slk'))
    metadata = slk(combat.read(r'Units\DestructableMetaData.slk'))
    data = combat.read('war3map.w3b')
    object_overrides(data, rows, metadata, False)
    bases = {}
    offset = 4
    for table in range(2):
        count = struct.unpack_from('<I', data, offset)[0]
        offset += 4
        for _ in range(count):
            base = data[offset:offset + 4].decode('ascii')
            custom = data[offset + 4:offset + 8].decode('ascii')
            mods = struct.unpack_from('<I', data, offset + 8)[0]
            offset += 12
            if table:
                bases[custom] = base
            for _ in range(mods):
                kind = struct.unpack_from('<I', data, offset + 4)[0]
                offset += 8
                if kind == 3:
                    offset = data.index(0, offset) + 1
                else:
                    offset += 4
                offset += 4
    if offset != len(data) or ident not in rows:
        raise ValueError('Earthshaker original destructible overrides changed')
    row = rows[ident]
    texture = combat.resource(row['pathTex'].replace('\\\\', '\\'))
    mask = texture_mask(combat.read(texture))
    return {'id': ident, 'baseId': bases[ident], 'model': combat.resource(model_path(row['file'].replace('\\\\', '\\'))), 'hpHundredths': integer(row['HP'], 100), 'occlusionHeight': integer(row['occH']), 'nativeFields': row, 'pathing': {'texture': texture, 'rows': mask, 'width': len(mask[0]), 'height': len(mask), 'cellWorld': 32, 'scaleAffectsPathing': False}, 'source': ['Units\\DestructableData.slk', 'Units\\DestructableMetaData.slk', 'war3map.w3b'], 'nativeRuntimeObserved': False}


def model_sounds(combat, paths):
    from combat_data import sound_events
    lookups = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk'))
    definitions = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk'))
    events = {path: sorted(sound_events(combat.read(path))) for path in sorted(paths)}
    dependencies = {}
    for codes in events.values():
        for code in codes:
            lookup = lookups.get(code, {})
            row = definitions.get(lookup.get('SoundLabel'), {})
            declared = [row['DirectoryBase'].rstrip('\\') + '\\' + name for name in row.get('FileNames', '').split(',') if name and name != '_']
            dependencies[code] = {'lookup': lookup, 'nativeFields': row, 'paths': [combat.resource(path) for path in declared if combat.store.contains(path)], 'missingFiles': [path for path in declared if not combat.store.contains(path)], 'nativeRuntimeObserved': False}
    return events, dependencies


def build_earthshaker(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['EN3', 'ES3', 'ET3', 'XE1', 'ER3', 'EP3', 'EQ3', 'XD1', 'EU3', 'F03', 'FI3', 'XG1', 'F13', 'FO3', 'F23', 'XF1', 'F33', 'F43', 'F53', 'F63', 'F73', 'XC1', 'P6I', 'PDI', 'PBI', 'IC1', 'CI1', 'C51', 'Q1I', 'PTI', 'PUI', 'UEI', 'OA1', 'O81', 'NMI', 'NJI', 'NLI', 'WF1', 'EF1', 'ED1', 'EH1', 'F9O', 'main', 'AF2', 'AG2']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Otch']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['animation'] = combat.ability_func[ident].get('Animnames', 'spell')
        ability['nativeRuntimeObserved'] = False
    global_entry = build_global_entry(combat)
    proxy_id = rawcode(require_match(bodies['ER3'], r'CreateUnit\(GetOwningPlayer\(GetEnumUnit\(\)\),(\d+)')[1])
    proxy = combat.unit(proxy_id)
    native_damage = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    marker = rawcode(require_match(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    fissure = abilities['A0SK']
    stun_id = rawcode(require_match(bodies['ER3'], r'IA1\(I01,(\d+)\)')[1])
    stun = combat.tables['AbilityData'][stun_id]
    formula = require_match(bodies['EP3'], r'set AK=UJ\*(\d+)\+(\d+)')
    for level in fissure['levels']:
        level.update({'damageHundredths': integer(formula[1], 100) * level['rank'] + integer(formula[2], 100), 'stunMs': integer(stun['HeroDur' + str(level['rank'])], 1000)})
    placement = require_match(bodies['EP3'], r'OA1\(CreateDestructable\((\d+),x,y,GetRandomReal\(0,(\d+)\),([\d.]+),GetRandomInt\(0,(\d+)\)\),(\d+)\)')
    wall = destructible_data(combat, rawcode(placement[1]))
    wall.update({'scaleBasisPoints': integer(placement[3], 10000), 'facingMaximumMilliDegrees': integer(placement[2], 1000), 'variationMaximum': integer(placement[4]), 'removal': 'RemoveDestructable', 'durationMs': integer(placement[5], 1000)})
    ground_art = require_match(bodies['EP3'], r'AddSpecialEffect\("([^"]+)",x,y\)')
    fissure.update({'target': 'point', 'kind': 'active', 'segments': integer(require_match(bodies['EP3'], r'exitwhen i>(\d+)')[1]), 'spacing': integer(require_match(bodies['EP3'], r'QXI\+i\*(\d+)\*Cos')[1]), 'damageRadius': integer(require_match(bodies['EP3'], r'GroupEnumUnitsInRange\(g2,x,y,(\d+)')[1]), 'durationMs': wall['durationMs'], 'clampMargin': integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]), 'boundsFixed256': global_entry['rect']['boundsFixed256'], 'wall': wall, 'stunAbility': {'id': stun_id, 'nativeFields': stun, 'targetTypes': stun['targs1'].split(','), 'buff': buff_data(combat, stun['BuffID1']), 'missileSpeed': integer(combat.ability_func[stun_id]['Missilespeed']), 'missileArt': combat.ability_func[stun_id]['Missileart']}, 'stunProxyOwner': 'victim-owner', 'effect': original_effect(combat, ground_art[1]), 'excludedMarker': marker, 'ancientExceptions': ancient, 'nativeDamageProfile': native_damage, 'simulationProfile': {'nativeRuntimeObserved': False, 'geometry': 'union24-original250circles-on-fixed256-centers-stable-id-pending-native-enumeration', 'timing': 'synchronous-source-segments-and-script-fire-damage-before-aftershock', 'stun': 'target-position-zero-art-AHtb-same-effect-frame-pending-native-cast-default', 'nativeAHtbOmittedDataA': 'zero-native-damage-carrier-pending-native-default', 'pathing': 'shared-original2x2-bitmap-temporary-destructibles-required-not-only-art', 'random': 'two-source-draws-per-segment-angle-millidegree-quantization-native-RNG-pending'}, 'scriptFunctions': ['ER3', 'EP3', 'EQ3', 'XD1', 'C51', 'CI1', 'IC1', 'PTI', 'PUI', 'UEI', 'OA1', 'O81', 'NMI', 'NJI', 'NLI', 'Q1I', 'P6I']})
    fissure['stunProxy'] = proxy
    totem = abilities['A0DL']
    for level in totem['levels']:
        level['damageBasisPoints'] = integer(totem['nativeFields']['DataA' + str(level['rank'])], 10000)
    rune_id = rawcode(require_match(bodies['F13'], r'GetItemTypeId\(GetManipulatedItem\(\)\)==(\d+)')[1])
    rune_ability = rawcode(require_match(bodies['FO3'], r'IA1\(I01,(\d+)\)')[1])
    removed = rawcode(require_match(bodies['F23'], r'UnitRemoveAbility\(SFI,(\d+)\)')[1])
    rune_row = combat.tables['AbilityData'][rune_ability]
    totem.update({'target': 'none', 'kind': 'active', 'buff': buff_data(combat, totem['nativeFields']['BuffID1']), 'damageWatchUs': integer(require_match(bodies['FI3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'watchSurvivesDamage': 'FlushChildHashtable' not in bodies['F03'].partition('else')[0], 'globalBuffObserver': 'GetUnitTypeId' not in bodies['EU3'], 'nativeRoar': {'required': True, 'sharedBuffClass': 'CBuffRoar', 'independentAttackPercentProducer': False, 'damageConsumer': 'shared-nativeRoarDamageBonus-snapshot-flat-cache', 'castInterface': 'castNativeRoar', 'withdrawInterface': 'removeNativeRoar-current-alias-only', 'buffArtOwner': 'shared-powerupVisuals', 'nativeRuntimeObserved': False}, 'runeRepair': {'event': require_match(bodies['XF1'], r'UMI\(t,(EVENT_\w+)\)')[1], 'proxy': combat.unit(rawcode(require_match(bodies['FO3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])), 'order': require_match(bodies['FO3'], r'IssueImmediateOrder\(I01,"([^"]+)"\)')[1], 'nativeRank': 1, 'nativePowerupConsumptionVerified': False, 'nativeFunctions': combat.ability_func[rune_ability], 'nativeStrings': combat.ability_strings[rune_ability], 'itemStrings': combat.items[rune_id], 'itemFunctions': combat.item_func[rune_id], 'itemModel': original_effect(combat, combat.tables['ItemData'][rune_id]['file']), 'itemIcon': combat.resource(combat.item_func[rune_id]['Art']), 'itemId': rune_id, 'heroId': rawcode(require_match(bodies['F13'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1]), 'removedBuff': removed, 'ability': rune_ability, 'nativeFields': rune_row, 'buff': buff_data(combat, removed), 'itemFields': combat.tables['ItemData'][rune_id], 'delayUs': integer(require_match(bodies['F23'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'nativeImplementationPending': True}, 'simulationProfile': {'nativeRuntimeObserved': False, 'baseDamage': 'shared-single-CBuffRoar-refresh-snapshot-flat-nativeRoarDamageBonus-no-independent-percent-producer', 'consumption': 'global-Broa-attack-start-opens1500ms-target-damage-source-watch-valid-zero-consumes', 'nativeRoarStacking': 'same-native-CBuffRoar-alias-refresh-not-independent-Broa-B01P-stacks-shared-service-required', 'runeListener': 'source-raw-I00K-and-Otch-only-current-alias-removeB01P-zero-timer-next-logical-frame-current-owner-XY-real-e00E-shared-AIrr-rank1-execution-duration-from-current-frame-trace-sourceUs-only', 'nativeBuffLifecycle': 'shared-native-Roar-max-existing-or-new-duration-current-alias-removal-original-buff-art-no-private14second-expiry'}, 'scriptFunctions': ['EU3', 'F03', 'FI3', 'XG1', 'F13', 'FO3', 'F23', 'XF1']})
    aftershock = abilities['A0DJ']
    after_id = rawcode(require_match(bodies['ET3'], r'UnitAddAbility\(bj_lastCreatedUnit,(\d+)\)')[1])
    after_row = combat.tables['AbilityData'][after_id]
    for level in aftershock['levels']:
        level.update({'damageHundredths': integer(after_row['DataA' + str(level['rank'])], 100), 'stunMs': integer(after_row['HeroDur' + str(level['rank'])], 1000)})
    after_func = combat.ability_func[after_id]
    aftershock.update({'target': 'passive', 'kind': 'passive', 'nativeAbility': after_id, 'nativeFieldsEffect': after_row, 'radius': integer(after_row['Area1']), 'nativeTargetTypes': after_row['targs1'].split(','), 'triggerAbilityIds': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['EN3'])], 'dispatchOrder': 'after-own-active-effect', 'effect': original_effect(combat, after_func.get('EffectArt', after_func.get('Effectart'))), 'buff': buff_data(combat, after_row['BuffID1']), 'simulationProfile': {'nativeRuntimeObserved': False, 'damage': 'native-AOws-standard-magic-profile-proxy-source-credit-main-hero', 'filters': 'native-organic-ground-enemies-ward-mechanical-magic-immunity-independent', 'timing': 'XC1-XD1-before-XE1-source-registration-native-dummy-zero-cast-default-pending', 'nativeAEevOmittedDataA': 'zero-evasion-display-carrier-pending-native-default'}, 'scriptFunctions': ['EN3', 'ES3', 'ET3', 'XE1', 'WF1']})
    echo = abilities['A0DH']
    echo_id = rawcode(require_match(bodies['F63'], r'IA1\(BJI\[id\],(\d+)\)')[1])
    half_id = rawcode(require_match(bodies['F63'], r'IA1\(BKI\[id\],(\d+)\)')[1])
    native_echo = combat.ability(echo_id)
    native_echo.update({'target': 'unit', 'kind': 'active', 'targetTypes': combat.tables['AbilityData'][echo_id]['targs1'].split(','), 'nativeFunctions': combat.ability_func[echo_id], 'nativeRuntimeObserved': False, 'simulationProfile': {'nativeRuntimeObserved': False, 'clock': 'native-AEfk-distance-over550-50ms-homing-profile-pending-native', 'source': 'original-BJI-e00E-proxy-credit-main-hero'}})
    echo_row = combat.tables['AbilityData'][echo_id]
    echo_metadata = slk(combat.read(r'Units\AbilityMetaData.slk'))
    native_echo['nativeLimitProfile'] = {'nativeRuntimeObserved': False, 'metadata': {ident: echo_metadata[ident] for ident in ['Efk1', 'Efk2', 'Efk3', 'Efk4']}, 'levels': [], 'simulationProfile': 'all-filtered-victims-without-inferred-native-DataB-DataC-caps-or-unused-rank4-fallback-DataD-speed-scheduling-pending'}
    for level in native_echo['levels']:
        suffix = str(level['rank'])
        native_echo['nativeLimitProfile']['levels'].append({'rank': level['rank'], 'maximumTotalDamageHundredths': integer(echo_row['DataB' + suffix], 100) if 'DataB' + suffix in echo_row else None, 'maximumTargetCount': integer(echo_row['DataC' + suffix]) if 'DataC' + suffix in echo_row else None, 'maximumSpeedAdjustmentHundredths': integer(echo_row['DataD' + suffix], 100) if 'DataD' + suffix in echo_row else None, 'omittedFields': [field + suffix for field in ['DataB', 'DataC', 'DataD'] if field + suffix not in echo_row]})
    for level in echo['levels']:
        level['echoDamageHundredths'] = integer(echo_row['DataA' + str(level['rank'])], 100)
    for level in native_echo['levels']:
        level['damageHundredths'] = integer(echo_row['DataA' + str(level['rank'])], 100)
    assignments = [{'conditionRank': integer(rank), 'damageHundredths': integer(damage, 100)} for rank, damage in re.findall(r'(?:if|elseif) SUI==(\d+) then\nset BLI=([\d.]+)', bodies['F63'])]
    declaration = require_match(combat.jass, r'(?m)^real BLI(?:=([^\n]+))?$')
    if declaration[1] is not None:
        raise ValueError('Earthshaker original BLI initialization changed')
    upgrade_id = rawcode(require_match(bodies['F73'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgrade_id)
    for level in upgraded['levels']:
        level['echoDamageHundredths'] = echo['levels'][level['rank'] - 1]['echoDamageHundredths']
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'Otch', 'big')) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][book_id]['DataA1']]
    if replacement['DataC1'] != 'A0DH,' + upgrade_id:
        raise ValueError('Earthshaker original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    visual_id = rawcode(require_match(bodies['F63'], r'local unit I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    visual_data = combat.tables['UnitData'][visual_id]
    visual_balance = combat.tables['UnitBalance'][visual_id]
    if combat.tables['UnitUI'][visual_id]['file'] != '_':
        raise ValueError('Earthshaker model-free Echo proxy changed')
    visual = {'id': visual_id, 'model': None, 'hp': integer(visual_balance['HP']), 'sight': {'day': integer(visual_balance['sight']), 'night': integer(visual_balance['nsight'])}, 'movementType': visual_data['movetp'], 'defaultFlyHeightFixed': integer(visual_data.get('moveHeight', 0), 256), 'nativeAbilityIds': combat.tables['UnitAbilities'][visual_id]['abilList'].split(','), 'durationMs': integer(require_match(bodies['F63'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000), 'nativeData': visual_data, 'nativeBalance': visual_balance, 'nativeGraphics': combat.tables['UnitUI'][visual_id]}
    projectile = original_effect(combat, combat.ability_func[echo_id]['Missileart'])
    projectile.update({'speed': integer(combat.ability_func[echo_id]['Missilespeed']), 'scale': '0.25', 'launchX': 0, 'launchY': 0, 'launchZ': proxy['weaponVisual']['launchZ'], 'impactZ': 60, 'arcBasisPoints': integer(combat.ability_func[echo_id].get('MissileArc', 0), 10000)})
    native_echo['projectile'] = projectile
    echo.update({'target': 'none', 'kind': 'active', 'initialAssignments': assignments, 'globalInitialVariable': 'BLI', 'initialVariableDefaultHundredths': 0, 'rankThreeRetainsSharedPreviousValue': assignments == [{'conditionRank': 1, 'damageHundredths': 16000}, {'conditionRank': 2, 'damageHundredths': 21000}, {'conditionRank': 2, 'damageHundredths': 27000}], 'reflectorRadius': sum(integer(value) for value in require_match(bodies['F63'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)').groups()), 'echoRadius': integer(echo_row['Area1']), 'nativeEchoAbility': echo_id, 'unusedHalfAbility': half_id, 'unusedHalfFields': combat.tables['AbilityData'][half_id], 'unusedHalfIssued': 'IssueImmediateOrder(BKI' in bodies['F63'] + bodies['F33'] + bodies['F43'], 'echoProxyScaleBasisPoints': integer(require_match(bodies['F63'], r'SetUnitScale\(BJI\[id\],([\d.]+),')[1], 10000), 'speed': projectile['speed'], 'projectile': projectile, 'scepter': {'ability': upgrade_id, 'upgradeAbility': book_id, 'levels': upgraded['levels'], 'replacementFields': replacement, 'itemIds': sorted(set(item_ids)), 'extraReflectors': 'hero-or-illusion', 'secondPassAfterInitialDamage': True}, 'visualProxy': visual, 'excludedMarker': marker, 'nativeDamageProfile': native_damage, 'simulationProfile': {'nativeRuntimeObserved': False, 'globalBLI': 'literal-rank1-160-rank2-210-duplicate-rank2-unreachable270-rank3-retains-shared-prior-zero-default', 'nativeAEfkOmittedDataA': 'outer-zero-damage-profile-pending-native-code-default', 'initialOrder': 'stable-unit-id-F33-fan-before-script-fire-damage-per-captured-reflector-then-F43-hero-or-illusion-extra-fan', 'echoTiming': 'distance-over550-homing50ms-first-hit-minimum-one-frame-native-AEfk-pending', 'filters': 'F53-reflector600-without-organic-ground-vision-filter-versus-A0DM-native575-organic-ground-victims', 'nativeEnumeration': 'stable-unit-id-profile-native-FirstOfGroup-order-unobserved', 'proxyVisualScale': 'source-SetUnitScale2500-forwarded-to-original-missile-native-observation-pending'}, 'scriptFunctions': ['F33', 'F43', 'F53', 'F63', 'F73', 'XC1', 'Q1I', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    upgraded.update({'target': 'none', 'targetTypes': upgraded['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[upgrade_id], 'animation': combat.ability_func[upgrade_id].get('Animnames', 'spell'), 'nativeRuntimeObserved': False, 'simulationProfile': echo['simulationProfile']})
    abilities[upgrade_id] = upgraded
    abilities[echo_id] = native_echo
    hero = combat.unit('Otch')
    model_paths = {hero['model'], proxy['model'], wall['model'], fissure['effect']['model'], totem['buff']['model'], aftershock['effect']['model'], aftershock['buff']['model'], projectile['model']}
    events, dependencies = model_sounds(combat, model_paths)
    point_value = integer(combat.tables['UnitData']['Otch']['points'])
    registration = require_match(bodies['WF1'], r'elseif\(WG1==' + str(point_value) + r'\)then\n([\s\S]*?)elseif')
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Otch' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Earthshaker original tavern changed')
    profile = combat.func['Otch']
    result = {'heroSpec': {'key': 'earthshaker', 'id': 'Otch', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'proxies': {'cast': proxy}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'properNames': [clean(value) for value in combat.strings['Otch']['Propernames'].split(',')], 'nativeProfile': profile}, 'registrationOrder': re.findall(r'ExecuteFunc\("([^"]+)"\)', registration[1]), 'modelSoundEvents': events, 'modelSoundDependencies': dependencies, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'runtimeDependencies': ['shared-dynamic-original-destructible-create-remove-pathing-checkpoint', 'original-I00K-powerup-pickup-closure-and-AIrr-native-roar-stacking'], 'pendingNativeChecks': ['Native B000 placement/orientation/pathing edges and overlap/repath/displacement versus original32-unit bitmap', 'Native zero-art A0SJ and A0DI cast/effect ordering, omitted DataA defaults and individual native buff lifetimes', 'Native Aroa base damage stacking, Broa/B01P interaction and I00K zero-timer repair requires common powerup event integration', 'Native EVENT_UNIT_DAMAGED zero/immune admission and FI3/F03 watcher micro-ordering', 'Native F63 duplicate-rank2 globalBLI literal behavior versus original runtime capture and outer AEfk omitted DataA default', 'Native AEfk per-order damage scheduling, homing/disjoint/visibility/organic/ward/mechanical/immune admission and proxy credit', 'Native same-dummy repeated fan commands, Scepter post-death captured reflectors and original BJI scale propagation', 'Native private e00E cast carriers retain original entry/timed-life metadata without claiming unified shared unit entities', 'Native original model/weapon attachment/rock/VolcanoDeath/WarStomp/Shockwave particle and SND lifecycle']}
    result['pendingNativeChecks'].append('Native A0DM omitted DataB maximum total damage and DataC target count defaults, DataD100 speed adjustment and fan cap scheduling without unused-rank4 fallback')
    return attach_global_entry_profiles(result, global_entry)
