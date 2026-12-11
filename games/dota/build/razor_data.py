import re
import struct
from decimal import Decimal

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Razor original source changed: ' + pattern)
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
                raise ValueError('Razor original model sequence record changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Razor original effect has no animation')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], clean(row.get('Targetattach', 'origin'))))
    return result


def lightning_data(combat, ident):
    row = slk(combat.read(r'Splats\LightningData.slk'))[ident]
    return {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(row['TexCoordScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}


def ability_bits(combat, body, prefix, field, value_name):
    values = re.findall(r'set ' + prefix + r'\[(\d+)\]=(\d+)', body)
    return [{'index': integer(index), 'id': rawcode(value), value_name: integer(combat.tables['AbilityData'][rawcode(value)][field]), 'nativeFields': combat.tables['AbilityData'][rawcode(value)]} for index, value in values]


def native_model_sounds(combat, paths):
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
            resources = [combat.resource(path) for path in declared if combat.store.contains(path)]
            dependencies[code] = {'lookup': lookup, 'nativeFields': row, 'paths': resources, 'missingFiles': [path for path in declared if not combat.store.contains(path)], 'nativeRuntimeObserved': False}
    return events, dependencies


def build_razor(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['AK5', 'AN5', 'AS5', 'AT5', 'AR5', 'NM1', 'AP5', 'AU5', 'B05', 'BI5', 'B15', 'NN1', 'BO5', 'B25', 'B35', 'B45', 'B55', 'B65', 'B75', 'B85', 'B95', 'NS1', 'BA5', 'BB5', 'BC5', 'BD5', 'BE5', 'BF5', 'BG5', 'BH5', 'BZ5', 'BV5', 'BW5', 'BX5', 'NT1', 'CH1', 'DO1', 'NNI', 'P6I', 'PDI', 'PBI', 'RKI', 'IC1', 'IA1', 'EF1', 'ED1', 'EH1', 'F9O', 'RZ5', 'AF2', 'AG2', 'WF1', 'QNI', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = [ident for ident in combat.tables['UnitAbilities']['E002']['heroAbilList'].split(',') if ident != 'Aamk']
    skills.sort(key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['animation'] = combat.ability_func[ident].get('Animnames', 'spell')
    excluded_marker = rawcode(require_match(bodies['CH1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    field = abilities['A1E7']
    formula = require_match(bodies['AK5'], r'local real AL5=(\d+)\+(\d+)\*VOI\nlocal real AM5=(\d+)\+(\d+)\*VOI\nlocal real DH1=\(AL5\+AM5\*V3I/(\d+)\)\*([\d.]+)')
    proxy_id = rawcode(require_match(bodies['AT5'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    proxy = combat.unit(proxy_id)
    proxy['effect'] = original_effect(combat, proxy['model'])
    tail = require_match(bodies['AT5'], r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)')
    hit = require_match(bodies['AK5'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    phase = integer(require_match(bodies['AS5'], r'elseif NPI==(\d+) then')[1])
    field.update({'target': 'none', 'kind': 'active', 'periodUs': integer(require_match(bodies['AT5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'evaluations': integer(require_match(bodies['AS5'], r'if NPI==(\d+) then')[1]), 'phaseResetEvaluation': phase, 'circleDivisions': integer(require_match(bodies['AS5'], r'Cos\(360\*i/(\d+)')[1]), 'circleCenters': integer(require_match(bodies['AS5'], r'exitwhen i>(\d+)')[1]) + 1, 'radiusStep': integer(require_match(bodies['AS5'], r'set d=NPI\*(\d+)')[1]), 'searchRadius': integer(require_match(bodies['AS5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]), 'damageFormula': {'base': integer(formula[1]), 'perRank': integer(formula[2]), 'radiusBase': integer(formula[3]), 'radiusPerRank': integer(formula[4]), 'radiusDivisor': integer(formula[5]), 'divisor': integer(Decimal(1) / Decimal(formula[6]))}, 'liveRank': True, 'stopsOnCasterDeath': 'TriggerRegisterDeathEvent' in bodies['AT5'], 'excludedMarker': excluded_marker, 'proxy': proxy, 'tailEffect': original_effect(combat, tail[1], tail[2]), 'hitEffect': original_effect(combat, hit[1], hit[2]), 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'nativeRuntimeObserved': False, 'timer': 'integer-microseconds-serviced-at-first50ms-frame', 'evaluationCounter': 'increment-before-condition-from-zero-static-profile', 'geometry': '37-inclusive-fixed256-circle-centers-nearest-quantized-trigonometry', 'damageQuantization': 'floor-hundredths-before-native-resistance', 'magicImmunity': 'enumerate-but-block-fire-damage-pending-native'}, 'scriptFunctions': ['AK5', 'AN5', 'AS5', 'AT5', 'AR5', 'NM1', 'CH1', 'P6I']})
    link = abilities['A1DP']
    positive = ability_bits(combat, bodies['NS1'], 'V4I', 'DataA1', 'damage')
    negative = ability_bits(combat, bodies['NS1'], 'V5I', 'DataA1', 'damage')
    color = require_match(bodies['B85'], r'SetLightningColor\(UZI,([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    lightning = lightning_data(combat, require_match(bodies['B85'], r'AddLightning\("([^"]+)"')[1])
    lightning['colorBasisPoints'] = [integer(color[index], 10000) for index in range(1, 5)]
    link_proxy = combat.unit(rawcode(require_match(bodies['B85'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    link_proxy['effect'] = original_effect(combat, link_proxy['model'])
    link.update({'target': 'unit', 'kind': 'active', 'periodUs': integer(require_match(bodies['B65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'maximumEvaluation': integer(require_match(bodies['B55'], r'elseif NPI>(\d+) then')[1]), 'transferEveryEvaluations': integer(require_match(bodies['B55'], r'ModuloInteger\(NPI,(\d+)\)')[1]), 'damagePerRankPerSecond': integer(require_match(bodies['B55'], r'BO5\(P7I,\(SUI\*(\d+)\)')[1]), 'breakDistance': integer(require_match(bodies['B55'], r'GetUnitY\(P8I\)\)>(\d+)')[1]), 'lingerUs': integer(require_match(bodies['B45'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'positiveBits': positive, 'negativeBits': negative, 'lightning': lightning, 'proxy': link_proxy, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'pointBranchSourcePresent': 'if P8I==null then' in bodies['B85'], 'nativePointAdmissionObserved': False, 'pointBranch': {'periodUs': integer(require_match(bodies['B85'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'step': integer(require_match(bodies['B75'], r'x1\+(\d+)\*Cos')[1]), 'searchRadius': integer(require_match(bodies['B75'], r'GroupEnumUnitsInRange\(g,x1,y1,(\d+)')[1]), 'maximumEvaluation': integer(require_match(bodies['B75'], r'GetTriggerEvalCount\(t\)>(\d+)')[1])}, 'simulationProfile': {'nativeRuntimeObserved': False, 'nativeCommand': 'ANcl-DataB1-unit-only-pending-native', 'nativePhysicalFlag': integer(link['nativeFields']['DataC1']), 'timers': 'microseconds-evaluation1-and-modulo20-terminate-strictly-after160', 'stacking': 'shared-native-item-ability-bits-overwrite', 'linger': 'earlier-cleanup-removes-shared-bits-even-after-later-links'}, 'scriptFunctions': ['BO5', 'B25', 'B35', 'B45', 'B55', 'B65', 'B75', 'B85', 'B95', 'NS1', 'NNI', 'DO1']})
    current = abilities['A1E6']
    damage_id = rawcode(require_match(bodies['AU5'], r'call IA1\(I01,(\d+)\)')[1])
    purge_id = rawcode(require_match(bodies['AU5'], r'call IA1\(I01,' + str(int.from_bytes(damage_id.encode(), 'big')) + r'\)[\s\S]*?call IA1\(I01,(\d+)\)')[1])
    damage_row = combat.tables['AbilityData'][damage_id]
    purge_row = combat.tables['AbilityData'][purge_id]
    damage_func = combat.ability_func[damage_id]
    for level in current['levels']:
        suffix = str(level['rank'])
        level.update({'moveBasisPoints': integer(current['nativeFields']['DataA' + suffix], 10000), 'damageHundredths': integer(damage_row['DataA' + suffix], 100)})
    purge_levels = [{'rank': rank, 'durationUs': integer(purge_row['HeroDur' + str(rank)], 1000000), 'unitDurationUs': integer(purge_row['Dur' + str(rank)], 1000000), 'movementUpdateFrequency': integer(purge_row['DataA' + str(rank)]), 'attackUpdateFrequency': integer(purge_row['DataB' + str(rank)]), 'heroPauseUs': integer(purge_row['DataE' + str(rank)], 1000000), 'unitPauseUs': integer(purge_row['DataD' + str(rank)], 1000000)} for rank in range(1, 5)]
    current.update({'target': 'passive', 'kind': 'passive', 'registeredOnRealFirstLearnOnly': True, 'excludedAbilityIds': [rawcode(value) for value in re.findall(r'AQ5!=(\d+)', bodies['AP5'])], 'damageAbility': damage_id, 'nativeDamageFields': damage_row, 'damageSpeed': integer(damage_func['Missilespeed']), 'lightning': lightning_data(combat, damage_func['LightningEffect'].split(',')[0]), 'hitEffect': original_effect(combat, damage_func['Targetart']), 'buff': buff_data(combat, current['nativeFields']['BuffID1']), 'auraEffect': original_effect(combat, combat.ability_func['A1E6']['Targetart'], combat.ability_func['A1E6']['Targetattach']), 'purge': {'ability': purge_id, 'buff': buff_data(combat, purge_row['BuffID1']), 'levels': purge_levels, 'nativeFields': purge_row, 'nativeFunctions': combat.ability_func[purge_id]}, 'proxy': combat.unit(rawcode(require_match(bodies['AU5'], r'CreateUnit\(GetOwningPlayer\(R5I\),(\d+)')[1])), 'simulationProfile': {'nativeRuntimeObserved': False, 'damageTiming': 'distance-over-native1500-missile-speed-pending-native-AOcl', 'damageSource': 'checkpointed-original-e00E-proxy-credit-main-hero', 'purgeApplication': 'same-effect-frame-native-proxy-scheduling-pending', 'purgeCurve': 'native-static-A1-B1-initial100percent-to-zero-at-full-duration-native-runtime-pending', 'purgeDispel': 'shared-native-dispellable-buff-classification-contract-pending', 'aura': 'self-buff-B03X-additive-movement-source-pending-native-AUau-stacking'}, 'scriptFunctions': ['AP5', 'AU5', 'B05', 'BI5', 'B15', 'NN1']})
    current.update({'proxyTimedLifeUs': integer(require_match(bodies['AG2'], r'UnitApplyTimedLifeBJ\(([\d.]+),')[1], 1000000), 'proxyHidden': 'ShowUnitHide(GetEnteringUnit())' in bodies['AG2'], 'proxyInvulnerable': 'SetUnitInvulnerable(GetEnteringUnit(),true)' in bodies['AG2'], 'proxyPathing': 'SetUnitPathing(GetEnteringUnit(),false)' not in bodies['AG2']})
    for level in current['purge']['levels']:
        suffix = str(level['rank'])
        level.update({'initialMoveSlowBasisPoints': 10000 if level['movementUpdateFrequency'] else 0, 'initialAttackSlowBasisPoints': 10000 if level['attackUpdateFrequency'] else 0, 'heroPauseUs': integer(purge_row['DataE' + suffix], 1000000), 'unitPauseUs': integer(purge_row['DataD' + suffix], 1000000)})
    current['purge']['nativeStaticRecovery'] = {'staticVerified': True, 'nativeRuntimeObserved': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'initializeAddress': '0x6f0ef400', 'moveRecoveryAddress': '0x6f0d9ee0', 'attackRecoveryAddress': '0x6f0d9f80', 'evidenceIds': ['ev_bee1f9187010990ebc888033eed6bff23156688b41cac87a3362ba01547f849c', 'ev_8be701c896ede9f37f09d0bcacdb4fec2a13757fbb63751368cb189a0498db37'], 'initialSlow': 'one-if-update-frequency-nonzero', 'moveStep': 'one-over-DataA-at-duration-over-DataA', 'attackStep': 'one-over-DataB-at-duration-over-DataB'}
    current['simulationProfile']['purgeCurve'] = 'native-static-A1-B1-initial100percent-to-zero-at-full-duration-native-runtime-pending'
    current['simulationProfile']['purgeExtraPause'] = 'DataD-unit-DataE-hero-movement-controller-pause-separate-from-slow-not-full-PauseUnit-remaining-controller-semantics-pending'
    current['scriptFunctions'].extend(['AF2', 'AG2', 'main'])
    field['simulationProfile']['nativeAEfkOmittedDataA'] = 'zero-damage-carrier-native-default-and-zero-damage-missile-visibility-pending'
    for ability in abilities.values():
        ability['nativeRuntimeObserved'] = False
    storm = abilities['A1AO']
    intervals = [integer(value, 1000000) for value in re.findall(r'set JV3=([\d.]+)', bodies['BV5'])]
    if len(intervals) != 6:
        raise ValueError('Razor original storm strike rates changed')
    damage = require_match(bodies['BF5'], r'PDI\(P7I,P8I,(\d+),\((\d+)\+(\d+)\*SUI\)/([\d.]+),([\d.]+)\)')
    for level in storm['levels']:
        level.update({'damageHundredths': (integer(damage[2], 100) + integer(damage[3], 100) * level['rank']) // integer(damage[4]), 'strikeIntervalUs': intervals[level['rank'] + 2]})
    upgraded_id = rawcode(require_match(bodies['BX5'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        level.update({'damageHundredths': storm['levels'][level['rank'] - 1]['damageHundredths'], 'strikeIntervalUs': intervals[level['rank'] - 1]})
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'E002', 'big')) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A1AO,' + upgraded_id:
        raise ValueError('Razor original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    storm_proxy = combat.unit(rawcode(require_match(bodies['BW5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    storm_proxy['effect'] = original_effect(combat, storm_proxy['model'])
    visual_id = rawcode(require_match(bodies['BW5'], r'SetUnitAbilityLevel\(I01,(\d+)')[1])
    visual_func = combat.ability_func[visual_id]
    armor_bits = ability_bits(combat, bodies['NT1'], 'WN', 'DataA1', 'armor')
    storm.update({'target': 'none', 'kind': 'active', 'periodUs': integer(require_match(bodies['BW5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'durationUs': integer(require_match(bodies['BW5'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000000), 'radius': integer(require_match(bodies['BZ5'], r'GroupEnumUnitsInRange\(g,GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)')[1]), 'damageDelayUs': integer(damage[5], 1000000), 'nativeDamageProfile': {'p6iMode': integer(damage[1]), 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'excludedMarker': excluded_marker, 'excludedUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)', bodies['BG5'])], 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(item_ids)), 'replacementFields': replacement, 'liveDuringStorm': True, 'targetsStructures': 'UNIT_TYPE_STRUCTURE' not in bodies['BH5'], 'excludedUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)', bodies['BH5'])]}, 'armorBits': armor_bits, 'armorMask': sum(-bit['armor'] for bit in armor_bits), 'proxy': storm_proxy, 'visualAbility': visual_id, 'nativeVisualFields': combat.tables['AbilityData'][visual_id], 'lightning': lightning_data(combat, visual_func['LightningEffect']), 'hitEffect': original_effect(combat, visual_func['Targetart']), 'simulationProfile': {'nativeRuntimeObserved': False, 'evaluationCounter': 'increment-before-condition-from-zero-static-profile', 'selection': 'lowest-absolute-life-visible-stable-unit-id-enumeration-ties-pending-native', 'damage': 'captured-rank300ms-PDI2-physical-independent-of-storm-lifetime', 'nativeAOclOmittedDataA': 'zero-damage-visual-carrier-pending-native-default', 'armor': 'shared-five-native-item-ability-bits-mask31-unassigned-index5-ignored', 'cleanup': 'BA5-removes-all-shared-WN-bits-for-every-recorded-nonstructure', 'timedLifeBoundary': 'expire-before-same-deadline-timer-pending-native'}, 'scriptFunctions': ['BA5', 'BB5', 'BC5', 'BD5', 'BE5', 'BF5', 'BG5', 'BH5', 'BZ5', 'BV5', 'BW5', 'BX5', 'NT1', 'PDI', 'PBI', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'RZ5', 'main']})
    storm['selectionLifeUpperBoundHundredths'] = integer(require_match(bodies['BZ5'], r'set V9I=(\d+)')[1], 100)
    storm['simulationProfile']['sameFrameDamageOrder'] = 'storm-tick-before-previous-PDI-deadline-pending-native'
    hero_unit = combat.unit('E002')
    point_value = integer(combat.tables['UnitData']['E002']['points'])
    registration = require_match(bodies['WF1'], r'elseif WG1==' + str(point_value) + r' then\n([\s\S]*?)elseif')
    registration_order = re.findall(r'ExecuteFunc\("([^"]+)"\)', registration[1])
    model_paths = {hero_unit['model']} | {value for value in combat.resources - before if value.endswith('.mdx')}
    model_events, sound_dependencies = native_model_sounds(combat, model_paths)
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E002' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Razor original tavern changed')
    profile = combat.func['E002']
    return {'heroSpec': {'key': 'razor', 'id': 'E002', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'registrationOrder': registration_order, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['E002']['Propernames'].split(',')], 'nativeProfile': profile}, 'modelSoundEvents': model_events, 'modelSoundDependencies': sound_dependencies, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native trigger evaluation counter and same-frame60ms/50ms script timer service ordering', 'Native plasma circle-center coordinate precision, unit enumeration collision extent and fire immunity/default damage flags', 'Native ANcl physical-unit target admission and unreachable/null point branch admission', 'Native repeated raw item-ability stacking, shared link cleanup ordering and post-death ability retention', 'Native self AUau stacking and first-learn illusion inheritance', 'Native A1AK AOcl first-hit timing, damage source and hidden/mechanical/immune target admission', 'Native A18D Aprg dispellable-buff classification, static recovery runtime calibration and separate DataD/E movement-controller pause semantics', 'Native Eye BG5/BH5 enumeration ties, magic immune/invulnerable selection versus PDI damage admission', 'Native storm timed-life versus exact30second periodic callback and pending damage micro-order', 'Native absent A1DJ DataA zero-damage visual default and level clamp', 'Native MDX particle/lightning/attachment animation and SND dispatch lifecycle']}
