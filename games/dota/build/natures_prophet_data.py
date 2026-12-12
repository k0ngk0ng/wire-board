import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import model_dependencies, model_path, object_overrides, slk, string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry
from pathing import texture_mask


def require_match(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Prophet original source changed: ' + pattern)
    return found


def native_integer_bits(value):
    if not isinstance(value, int) or value < 1 or value > 4096:
        raise ValueError('Prophet native damage requires an original positive integer')
    exponent = value.bit_length() - 1
    return ((exponent + 127) << 23) | ((value << (23 - exponent)) & 0x7fffff)


def native_proxy_cast_point(combat, proxy):
    ident = proxy['id']
    row = combat.tables['UnitWeapons'][ident]
    profile = {key.lower(): value for key, value in combat.func[ident].items()}
    if row['unitWeapID'] != ident:
        raise ValueError('Prophet proxy requires its original present unit weapon row')
    if 'castpt' in profile:
        value, selection = profile['castpt'], 'native-profile-field'
    elif 'castpt' in row:
        value, selection = row['castpt'], 'native-SLK-real-cell'
    else:
        value, selection = '0', 'native-missing-real-cell-zero'
    proxy['nativeCastPointMs'] = integer(value, 1000)
    proxy['nativeCastPointProfile'] = {'selection': selection, 'fieldOffset': '0x5fc', 'defaultBits': 0, 'profileFieldPresent': 'castpt' in profile, 'slkFieldPresent': 'castpt' in row, 'nativeGetter': '0x6f260880->0x6f25f7a0->0x6f4c9060->0x6f4c8ff0', 'missingCellDefault': '0x6faae470', 'nativeRuntimeObserved': False}


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(body):
        kind, size = struct.unpack_from('<4sI', body, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Prophet original model sequence size changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = body[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += size + 8
    if not sequences:
        raise ValueError('Prophet original model has no animation')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def original_tree(combat, ident, variation):
    rows = slk(combat.read(r'Units\DestructableData.slk'))
    metadata = slk(combat.read(r'Units\DestructableMetaData.slk'))
    overrides = combat.read('war3map.w3b')
    object_overrides(overrides, rows, metadata, False)
    row = rows[ident]
    suffix = str(min(variation, integer(row['numVar']) - 1)) if integer(row['numVar']) > 1 else ''
    texture = combat.resource(row['pathTex'])
    mask = texture_mask(combat.read(texture))
    art = original_effect(combat, model_path(row['file'] + suffix))
    return {'id': ident, 'baseId': row['DestructableID'], **art, 'hpHundredths': integer(row['HP'], 100), 'occlusionHeight': integer(row['occH']), 'nativeFields': row, 'pathing': {'texture': texture, 'rows': mask, 'width': len(mask[0]), 'height': len(mask), 'cellWorld': 32, 'scaleAffectsPathing': False}, 'replaceableTextures': {str(integer(row['texID'])): combat.resource(row['texFile'] + '.blp')}, 'variation': variation, 'scaleBasisPoints': 10000, 'removal': 'RemoveDestructable', 'source': ['Units\\DestructableData.slk', 'Units\\DestructableMetaData.slk', 'war3map.w3b'], 'nativeRuntimeObserved': False}


def original_lightning(combat, ident):
    row = slk(combat.read(r'Splats\LightningData.slk'))[ident]
    return {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(row['TexCoordScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}


def interface_error_sound(combat, body):
    call = require_match(body, r'CreateSoundFromLabel\("([^"]+)",false,false,false,(\d+),(\d+)\)')
    raw = combat.read(r'UI\SoundInfo\UISounds.slk').decode('latin1').replace('\r\n', '\n')
    start = require_match(raw, r'(?m)^C;X1;Y\d+;K"' + call[1] + '"$').end()
    block = raw[start:].partition('\nC;X1;Y')[0]
    values = {integer(key): value for key, value in re.findall(r'(?m)^C;X(\d+);K"([^"]*)"$', block)}
    path = combat.resource(values[3] + values[2])
    return {'paths': [path], 'source': {'label': call[1], 'source': r'UI\SoundInfo\UISounds.slk', 'looping': False, 'is3d': False, 'ownerOnly': True, 'fadeInMs': integer(call[2]), 'fadeOutMs': integer(call[3])}}


def build_natures_prophet(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['H23', 'H33', 'H43', 'H63', 'H73', 'H83', 'H93', 'HB3', 'HC3', 'HD3', 'HE3', 'HF3', 'XL1', 'XM1', 'XN1', 'XS1', 'Teleportation_AbilityCode', 'ForceOfNature_Main', 'N1I', 'RJI', 'CA1', 'IC1', 'CI1', 'NNI', 'PJI', 'PZI', 'M7I', 'O71', 'O61', 'OA1', 'O81', 'QNI', 'IA1', 'WF1', 'EF1', 'ED1', 'EH1', 'RZ5', 'main', 'EU2', 'F02', 'B11']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Emns']['heroAbilList'].split(',')
    skills = sorted((ident for ident in raw_skills if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A21E', 'A01O', 'AEfn', 'A1W8']:
        raise ValueError('Prophet original skill slots changed')
    abilities = {ident: combat.ability(ident) for ident in [*skills, 'A1W9', 'A07X', 'A0AL']}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in ability['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    allowed_ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    excluded_marker = rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    sprout = abilities['A21E']
    tree_call = require_match(bodies['H43'], r'CreateDestructableLoc\((\d+),M7I\(AM3,([\d.]+),\(I2R\(TGI\)\*([\d.]+)\)\),GetRandomReal\(0,360\),1,(\d+)\)')
    duration = require_match(bodies['H43'], r'\),([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel\(I01,1093808453\)')
    tree = original_tree(combat, rawcode(tree_call[1]), integer(tree_call[4]))
    for level in sprout['levels']:
        level['durationMs'] = integer(duration[1], 1000) + integer(duration[2], 1000) * level['rank']
    error_id = rawcode(require_match(bodies['H63'], r'GetObjectName\((\d+)\)')[1])
    if 'EVENT_PLAYER_UNIT_SPELL_EFFECT' not in bodies['XL1'] or 'EVENT_PLAYER_UNIT_SPELL_CAST' not in bodies['XL1']:
        raise ValueError('Prophet original Sprout event registration changed')
    sprout.update({'target': 'unit-or-point', 'ring': {'count': integer(require_match(bodies['H43'], r'set THI=(\d+)')[1]), 'radius': integer(tree_call[2]), 'firstOrdinal': integer(require_match(bodies['H43'], r'set TGI=(\d+)')[1]), 'angleStepMilliDegrees': integer(tree_call[3], 1000)}, 'tree': tree, 'revealRadius': integer(require_match(bodies['H43'], r'FOG_OF_WAR_VISIBLE,AM3,([\d.]+)')[1]), 'recenterRadius': integer(require_match(bodies['H43'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]), 'excludedMarker': excluded_marker, 'allowedAncientTypes': allowed_ancients, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'disableHelpBooleanKey': integer(require_match(bodies['H63'], r'\((\d+)\)\)\)')[1]), 'disableHelpError': {'object': error_id, 'text': clean(combat.strings[error_id]['Name']), 'function': 'PZI', 'soundLabel': 'InterfaceError'}, 'facingMaximumMilliDegrees': 360000, 'simulationProfile': {'nativeObserved': False, 'topology': 'eight-original-B005-bitmaps-real-pathing-and-230height-LOS-not-script-root', 'ring': 'source45degree-ordinals-quantized-fixed256-original-random-facing-millidegrees', 'recentering': 'source-CA1-enemies-before-tree-create-and-unconditional-SetUnitX-Y-afterward', 'vision': 'source1000radius-shared-team-ground-fogmodifier-until-source-duration', 'treeKill': 'requires-shared-livingTrees-and-killTree-for-static-and-temporary-destructibles'}, 'scriptFunctions': ['H23', 'H33', 'H43', 'H63', 'XL1', 'CA1', 'CI1', 'NNI', 'M7I', 'OA1', 'O81', 'O71', 'O61', 'PJI', 'PZI']})
    error_text = require_match(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I\+"([^"]+)"\)')
    sprout['disableHelpError'].update({'sound': 'prophetDisableHelp', 'nativeText': {'xBasisPoints': integer(error_text[1], 10000), 'yBasisPoints': integer(error_text[2], 10000), 'durationMs': integer(error_text[3], 1000), 'prefix': error_text[4], 'suffix': error_text[5], 'clearExisting': 'ClearTextMessages' in bodies['PZI']}})
    sprout['simulationProfile']['vision'] = 'source1000radius-shared-fogmodifier-declared-unobstructed-circle-native-paint-semantics-pending'
    teleport = abilities['A01O']
    for level in teleport['levels']:
        suffix = str(level['rank'])
        level.update({'minimumRange': integer(teleport['nativeFields']['DataB' + suffix]), 'maximumRange': integer(teleport['nativeFields']['DataA' + suffix])})
    event = require_match(bodies['XM1'], r'UMI\(t,(EVENT_PLAYER_UNIT_\w+)\)')[1]
    effect_paths = re.findall(r'AddSpecialEffect\("([^"]+)"', bodies['H83'])
    if len(effect_paths) != 2 or effect_paths[0] != effect_paths[1] or event != 'EVENT_PLAYER_UNIT_SPELL_CHANNEL':
        raise ValueError('Prophet original Teleport effects or channel event changed')
    teleport.update({'target': 'point', 'effectEvent': event, 'effect': original_effect(combat, effect_paths[0]), 'requiresExplored': 'explored' in teleport['description'].lower(), 'allyPingMs': integer(require_match(bodies['H83'], r'PingMinimapEx\(x,y,([\d.]+),255,255,255,false\)')[1], 1000), 'simulationProfile': {'wait': 'original-unit-cast-point-plus-native-Cast-before-effect-no-second-channel', 'cost': 'accepted-spell-effect-mana-and-cooldown-after-cancellable-windup', 'landing': 'native-AEbl-min200-max99999-fixed256-then-shared-original-grid-transport', 'art': 'source-channel-start-two-destroyed-original-models-retain-model-lifecycle-on-cancel', 'nativeObserved': False}, 'scriptFunctions': ['H73', 'H83', 'XM1', 'Teleportation_AbilityCode']})
    ping = require_match(bodies['H83'], r'if IsPlayerAlly\(GetLocalPlayer\(\),GetOwningPlayer\(GetTriggerUnit\(\)\)\)then\ncall PingMinimapEx\(x,y,[\d.]+,(\d+),(\d+),(\d+),(true|false)\)')
    indicator_path = string_sections(combat.read(r'UI\War3skins.txt'))['Default']['MinimapIndicator']
    indicator = original_effect(combat, indicator_path)
    indicator['textures'] = [combat.resource(path) for path in model_dependencies(combat.read(indicator['model']))]
    indicator['color'] = [integer(ping[index]) for index in [1, 2, 3]]
    indicator['extraEffects'] = ping[4] == 'true'
    teleport['minimapIndicator'] = indicator
    force = abilities['AEfn']
    tree_types = [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])]
    destructibles = slk(combat.read(r'Units\DestructableData.slk'))
    object_overrides(combat.read('war3map.w3b'), destructibles, slk(combat.read(r'Units\DestructableMetaData.slk')), False)
    force['nativeTargets'] = {
        ident: {'targetMask': 64, 'radiusFixed256': integer(destructibles[ident]['radius'], 256)}
        for ident in tree_types if 'tree' in destructibles[ident]['targType'].split(',')
    }
    if len(force['nativeTargets']) != len(tree_types):
        raise ValueError('Original Force of Nature tree target flags changed')
    for level in force['levels']:
        level['maximumTreants'] = integer(force['nativeFields']['DataA' + str(level['rank'])])
    initializer_empty = bodies['XN1'].splitlines()[1:-1] == []
    references = len(re.findall(r'\bForceOfNature_Main\b', combat.jass))
    if not initializer_empty or references != 1 or 'call ExecuteFunc("XN1")' not in bodies['WF1']:
        raise ValueError('Prophet inactive old Force of Nature source became reachable')
    treant_id = force['nativeFields']['UnitID1']
    if any(force['nativeFields']['UnitID' + str(rank)] != treant_id for rank in range(1, 5)):
        raise ValueError('Prophet native Force of Nature summon family changed')
    treant = combat.unit(treant_id)
    force.update({'target': 'point', 'treant': treant, 'timedLifeBuff': force['nativeFields']['BuffID1'], 'treeTypes': tree_types, 'unusedScript': {'registered': False, 'initializer': 'XN1', 'initializerEmpty': initializer_empty, 'referencesToMain': references, 'functions': ['ForceOfNature_Main', 'HC3', 'HB3', 'H93'], 'vertexColor': [integer(value) for value in require_match(bodies['H93'], r'SetUnitVertexColor\(HA3,(\d+),(\d+),(\d+),(\d+)\)').groups()], 'squareRadiusFormula': '125+75*rank', 'maximumTreantsFormula': 'rank+1', 'proof': {name: combat.functions[name] for name in ['XN1', 'ForceOfNature_Main', 'HC3', 'HB3', 'H93']}}, 'nativeMarker': {'id': treant['nativeAbilityIds'][0], 'nativeFields': combat.tables['AbilityData'][treant['nativeAbilityIds'][0]], 'nativeFunctions': combat.ability_func[treant['nativeAbilityIds'][0]]}, 'simulationProfile': {'nativeObserved': False, 'conversion': 'declared-living-tree-center-circle-nearest-stable-id-one-per-tree-up-to-native-DataA', 'nativeSparseTreeQuantityVerified': False, 'ownership': 'original-caster-player-controllable-summoned-ownerActor-ownerHeroId-color', 'appearance': 'original-efon-white-vertex-color-no-dead-H93-green-override', 'lifetime': 'native-BEfn-original60seconds-through-shared-nativeTimedLife'}, 'scriptFunctions': ['ForceOfNature_Main', 'HC3', 'HB3', 'H93', 'XN1', 'WF1', 'RJI', 'N1I']})
    wrath = abilities['A1W8']
    normal_native = rawcode(require_match(bodies['HE3'], r'local integer OO1=(\d+)')[1])
    enhanced_native = rawcode(require_match(bodies['HE3'], r'set OO1=(\d+)')[1])
    upgraded_id = rawcode(require_match(bodies['HE3'], r'set SUI=GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1])
    upgrade = abilities[upgraded_id]
    for carrier, native_id in [(wrath, normal_native), (upgrade, enhanced_native)]:
        native = abilities[native_id]
        for level in carrier['levels']:
            suffix = str(level['rank'])
            row = native['nativeFields']
            level.update({'damageHundredths': integer(row['DataA' + suffix], 100), 'maximumTargets': integer(row['DataB' + suffix]), 'damageGrowthBasisPoints': -integer(row['DataC' + suffix], 10000), 'jumpRadius': integer(row['Area' + suffix]), 'nativeAbility': native_id})
        native.update({'target': 'unit', 'nativeCode': native['nativeFields']['code']})
    hero_number = str(int.from_bytes(b'Emns', 'big'))
    scepter_book = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][scepter_book]['DataA1']]
    if replacement['DataC1'] != 'A1W8,A1W9':
        raise ValueError('Prophet original Scepter replacement changed')
    hero_alias = require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {hero_alias}
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    projectile = original_effect(combat, combat.ability_func[normal_native]['Missileart'])
    projectile['speed'] = integer(combat.ability_func[normal_native]['Missilespeed'])
    if 'IsUnitVisible' not in bodies['HD3'] or 'd<C5I' not in bodies['HD3'] or 'IssueTargetOrder(I01,"chainlightning",P8I)' not in bodies['HE3']:
        raise ValueError('Prophet original Wrath handoff or point selection changed')
    wrath.update({'target': 'unit-or-point', 'nativeAbility': normal_native, 'nativeCode': abilities[normal_native]['nativeFields']['code'], 'nativeAbilityFields': abilities[normal_native]['nativeFields'], 'nativeTargetTypes': abilities[normal_native]['targetTypes'], 'scriptSearchOrigin': [0, 0], 'scriptSearchRadius': integer(require_match(bodies['HE3'], r'GroupEnumUnitsInRange\(g,0,0,(\d+)')[1]), 'requiresVisibleGroundCandidate': True, 'excludedMarker': excluded_marker, 'allowedAncientTypes': allowed_ancients, 'proxy': combat.unit(rawcode(require_match(bodies['HE3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])), 'projectile': projectile, 'lightning': original_lightning(combat, combat.ability_func[normal_native]['LightningEffect']), 'scepter': {'ability': upgraded_id, 'nativeAbility': enhanced_native, 'levels': upgrade['levels'], 'nativeFields': upgrade['nativeFields'], 'nativeAbilityFields': abilities[enhanced_native]['nativeFields'], 'itemIds': sorted(set(item_ids)), 'upgradeAbility': scepter_book, 'replacementFields': replacement, 'heroItemAlias': hero_alias}, 'simulationProfile': {'nativeObserved': False, 'scriptSelection': 'HE3-origin9999-CA1-then-HD3-nearest-visible-to-ground-point-strict-distance-stable-id-ties', 'nativeSelection': 'declared-nearest-visible-organic-nonancient-unvisited-with-original-AOcl99999radius', 'damage': 'native-DataA-raw-hundredths-compounded10700basispoints-floor-after-each-hit', 'timing': 'requires-source-closed-native-AOcl-timing-provider-no-invented250ms-or-map-distance-clock', 'nativeDamageFlagsVerified': False}, 'scriptFunctions': ['HD3', 'HE3', 'HF3', 'XS1', 'CA1', 'IC1', 'CI1', 'QNI', 'IA1', 'EF1', 'ED1', 'EH1', 'RZ5', 'main']})
    native_proxy_cast_point(combat, wrath['proxy'])
    profile = {'schema': 1, 'sourceUnitId': wrath['proxy']['id'], 'delayUs': 250000, 'dataCBits': 0xbd8f5c29, 'factorBits': 0x3f88f5c2, 'packet': {'attackType': 0, 'damageType': 10, 'damageMask': 1024, 'attack': False, 'ranged': True, 'weaponType': 0}, 'countIncludesFirst': True, 'unconditionalFirst': True, 'readPhase': 'live-proxy-rank-at-each-emission-captured-current-raw', 'damageBridge': 'floor-native-raw-times100-once-then-existing-Combat', 'finalNativeLifeEquivalent': False, 'nativeRuntimeObserved': False, 'scope': 'one-cast-per-fresh-e00E-A07X-or-A0AL-before-original20second-proxy-expiry'}
    for native_id in [normal_native, enhanced_native]:
        native = abilities[native_id]
        native['nativeChainProfile'] = dict(profile)
        for level in native['levels']:
            suffix = str(level['rank'])
            if native['nativeFields']['DataC' + suffix] != '-0.07':
                raise ValueError('Prophet native chain DataC no longer matches sealed original arithmetic')
            level.update({'nativeDamageBits': native_integer_bits(integer(native['nativeFields']['DataA' + suffix])), 'nativeDataCBits': profile['dataCBits']})
    wrath['nativeChainProfile'] = dict(profile)
    wrath['simulationProfile'].update({'nativeSelection': 'source-limited-platform-visible-organic-enemy-neutral-nearest-first-enumerated-unvisited', 'damage': 'native-soft-real-bits-single-floor-hundredths-Combat-bridge-final-LIFE-pending', 'timing': 'original-proxy-castpt-then-quarter-from-effect-and-each-impact-deadline', 'nativeDamageFlagsVerified': True, 'fullNativeTargetMatrixVerified': False, 'sameAbilityRecastSupported': False, 'castStartup': 'platform-proxy-status-and-native-castpt-native-order-facing-startup-pending'})
    default_misc = string_sections(combat.read(r'Units\MiscData.txt'))['Misc']
    force['creationFacingMilliDegrees'] = integer(combat.misc.get('BuildingAngle', default_misc['BuildingAngle']), 1000) % 360000 // 90000 * 90000
    force['simulationProfile'].update({'conversion': 'native-all-accepted-trees-before-min-count-target-point-spawn', 'nativeSparseTreeQuantityVerified': True, 'nativeSpatialQuery': 'shared-fixed256-point-radius-targetMask64-alive-native-rad-and-ghost-pending', 'finalCreateUnitPathingVerified': False})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Emns' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or len(item_ids) < 2:
        raise ValueError('Prophet original tavern or Scepter items changed')
    profile = combat.func['Emns']
    definition = combat.unit('Emns')
    portrait = definition['model'][:-4] + '_portrait.mdx'
    combat.resource(portrait)
    required = [{'name': 'livingTrees/killTree', 'scope': 'Unified live static and temporary original trees, fixed256 positions, hundredths HP and per-id KillDestructable with topology, regrowth and OA1 timer ownership', 'complete': False}, {'name': 'nativeChainTiming', 'scope': 'Source-closed native AOcl first hit and per-jump deadlines, native proxy death/removal lifetime semantics; do not infer from Missileart or modern DotA', 'complete': False}, {'name': 'isHelpDisabled', 'scope': 'Original player LY[139] disable-help query; default false, serialized player state and original toggle command remain pending', 'complete': False}]
    pending = ['Native AUcs unit-or-point organic friendly/self/magic-immune admission and exact NNI versus native block ordering', 'Native CreateDestructableLoc random facing distribution, fixedRot, mask quantization, initial model sequence, replacement31 texture, tree kill/death/expiry ordering and source150collision radius', 'Native Sprout1000fog modifier vision, map-boundary create rejection and H33 recenter collision displacement', 'Native AEbl channel/start events versus500ms hero castpoint and3/2.5/2/1.5secondCast field, mana/cooldown phases, unexplored error and blocked landing', 'Native AEbl min200/max99999 zero-distance direction,330msduration, intrinsic disjoint and original FurionTeleportTarget release/particles/sounds', 'Native AEfn spatial type-to-rad and ghost reachability, final CreateUnit pathing and BEfn expiry/dispel/death crossing; local all-kill/min-count/target-point order is statically verified', 'Native AOcl primary versus secondary target admission, visibility, magic immunity, spell-block consumption, nearest/random selection and repeat exclusion', 'Native AOcl order-facing/cast startup,actual frame delta,300clock rollover,cancel/repeat and cross-queue order; quarter requests and deadline-relative local heap are statically verified; forced proxy reference removal remains pending', 'Native AOcl final raw-bit to LIFE conversion, source illusion/common native flags and full JASS action/reentry order; original negative DataC parser/raw recurrence and packet are statically verified', 'Native Ent/Malfurion/LightningBolt/Tree/Teleport original textures, animations, source/destination anchors, SND/ack and replacement textures']
    result = {'heroSpec': {'key': 'naturesProphet', 'id': 'Emns', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'definition': definition, 'portrait': portrait.lower(), 'properNames': [clean(value) for value in combat.strings['Emns']['Propernames'].split(',')], 'nativeProfile': profile, 'rawHeroAbilityOrder': raw_skills}, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'requiredSharedContracts': required, 'pendingNativeChecks': pending}
    result['requiredSharedContracts'][1]['name'] = 'castNativeChain'
    result['requiredSharedContracts'][1]['scope'] = 'Source-limited fresh-e00E A07X/A0AL castNativeChain proxy to independent native-chain service; checkpointed owner skillState and explicit raw-bit hundredths Combat bridge, final native LIFE pending'
    result['requiredSharedContracts'][0]['name'] = 'queryNativeCircle/livingTrees/killTree'
    result['explicitSounds']['prophetDisableHelp'] = interface_error_sound(combat, bodies['PZI'])
    attach_global_entry_profiles(result, build_global_entry(combat))
    result['resources'] = sorted(combat.resources - before)
    for path in result['resources']:
        combat.read(path)
    result['sourceObjects'] = {'abilityOverridesSha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest(), 'destructibleOverridesSha256': hashlib.sha256(combat.read('war3map.w3b')).hexdigest(), 'unusedForceMainReferenceCount': references}
    return result
