import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Tinker original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    if model.endswith('.mdl'):
        model = combat.resource(model[:-4] + '.mdx')
    data = combat.read(model)
    offset, sequences = 4, {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Tinker original model sequence record changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += size + 8
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences), 'stand')
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences.get(sequence, {}).get('durationMs', 0), 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], clean(row.get('Targetattach', 'origin'))))
    return result


def model_sounds(combat, models):
    from combat_data import sound_events
    lookups = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk'))
    definitions = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk'))
    events = {model: sorted(sound_events(combat.read(model))) for model in sorted(models)}
    dependencies = {}
    for codes in events.values():
        for code in codes:
            lookup = lookups.get(code, {})
            row = definitions.get(lookup.get('SoundLabel'), {})
            declared = [row['DirectoryBase'].rstrip('\\') + '\\' + name for name in row.get('FileNames', '').split(',') if name and name != '_']
            dependencies[code] = {'lookup': lookup, 'nativeFields': row, 'paths': [combat.resource(path) for path in declared if combat.store.contains(path)], 'missingFiles': [path for path in declared if not combat.store.contains(path)], 'nativeRuntimeObserved': False}
    return events, dependencies


def item_registrations(combat, main):
    aliases, items = {}, {}
    for block in main.split('set GO0=GO0+1\n')[1:]:
        fields = {key: rawcode(value) for key, value in re.findall(r'(?m)^set (FR0|FT0)\[GO0\]=(\d+)$', block)}
        if not fields.get('FR0'):
            continue
        ident = fields['FR0']
        native = combat.tables['ItemData'][ident]
        items.setdefault(ident, {'id': ident, 'name': clean(combat.items[ident].get('Name', ident)), 'initialCharges': integer(native.get('uses', 0)), 'cooldownGroup': native.get('cooldownID', ident), 'usable': native.get('usable') == '1', 'nativeFields': native})
        for alias in re.findall(r'(?m)^set (\w+)=GO0$', block):
            aliases[alias] = {'inventoryId': ident, 'groundId': fields.get('FT0'), 'cooldownGroup': items[ident]['cooldownGroup']}
    return aliases, items


def native_trajectory():
    return {'bands': 5, 'firstBand': 2, 'randomChannel': 39, 'withoutReplacement': True, 'bandWidthNumerator': 2, 'bandWidthDenominator': 5, 'realDrawScale': 8388608, 'firstSpawnImmediate': True, 'localStartRadiusMultiplier': -1, 'localEndRadiusMultiplier': 1, 'nativeEvidence': {'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'abilityVtable': '0x6f9289d4', 'missileVtable': '0x6f91711c', 'spawn': '0x6f1f3950', 'cast': '0x6f1fce20', 'missileTick': '0x6f1df5c0', 'missileInitialize': '0x6f1e9970', 'bandSelection': '0x6f1e9ad0', 'twoConstantInitializer': '0x6f84dec0', 'staticVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_0ddaaa37da3c68868faf3791f5b5931b1bf18b11e82081b6ede9e1867f937a77', 'ev_9d23dff9ee790b8de13d39f7e5f4028ca72da87f7f06749669da3eabeda43259', 'ev_480e050b456a2b7da1e6348b2b9d5c3aa11edf28a6b29bcd381ff6e1070c50c4', 'ev_da5bd12ea974faa7c955d9d802b0d674f0ec94dcf3c4e704ea63d1e2390f6445', 'ev_d2ae5963ea03f16845a4280b0ab6a216f4e059fc8d63d1e0bc76f6e5135b88f7', 'ev_063758ddacf77e5c54d15a5e65858ee1c258c1c38d8a4130974aed7202cc9566']}}


def build_tinker(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['U63', 'U73', 'U83', 'JH1', 'UB3', 'UC3', 'JF1', 'UD3', 'UE3', 'JG1', 'UF3', 'UG3', 'UH3', 'UZ3', 'JE1', 'IJ1', 'ID1', 'AU1', 'AQ1', 'QNI', 'UTI', 'UEI', 'NNI', 'RKI', 'IC1', 'CI1', 'P6I', 'NKI', 'NYI', 'NXI', 'NTI', 'NSI', 'IA1', 'AF2', 'AG2', 'WF1', 'EF1', 'ED1', 'EH1', 'F9O', 'F01', 'FD1', 'HKO', 'HWO', 'HJO', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Ntin']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': combat.tables['AbilityData'][ident]['targs1'].split(','), 'nativeFunctions': combat.ability_func[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    aliases, items = item_registrations(combat, bodies['main'])
    hero_number = str(int.from_bytes(b'Ntin', 'big'))
    scepter_book = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][scepter_book]['DataA1']]
    replacements = dict(replacement[field + '1'].split(',') for field in ['DataC', 'DataD', 'DataE', 'DataF'])
    if replacements != {'A049': 'A2WB', 'A05E': 'A2WA'}:
        raise ValueError('Tinker original double Scepter replacement changed')
    scepter_alias = require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]
    common_aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {scepter_alias}
    scepter_items = sorted({aliases[alias]['inventoryId'] for alias in common_aliases if alias in aliases and combat.tables['ItemData'][aliases[alias]['inventoryId']]['class'] == 'Permanent'})
    laser = abilities['A049']
    upgraded_laser = combat.ability(replacements['A049'])
    laser_projectile = original_effect(combat, combat.ability_func['A049']['Missileart'])
    laser_projectile['speed'] = integer(combat.ability_func['A049']['Missilespeed'])
    for ability in [laser, upgraded_laser]:
        for level in ability['levels']:
            rank = level['rank']
            level.update({'damageHundredths': rank * integer(require_match(bodies['UE3'], r'GetSpellAbilityId\(\)\)\*(\d+)')[1], 100), 'missBasisPoints': integer(ability['nativeFields']['DataB' + str(rank)], 10000), 'unitDurationMs': integer(ability['nativeFields']['Dur' + str(rank)], 1000)})
    laser.update({'target': 'unit', 'kind': 'active', 'buff': original_buff(combat, laser['nativeFields']['BuffID1']), 'projectile': laser_projectile, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'omittedNativeFields': [field for field in ['DataA', 'DataC', 'DataD'] if all(field + str(rank) not in laser['nativeFields'] for rank in range(1, 5))], 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': False}, 'scepter': {'ability': upgraded_laser['id'], 'levels': upgraded_laser['levels'], 'itemIds': scepter_items, 'upgradeAbility': scepter_book, 'replacementFields': replacement}, 'simulationProfile': {'damage': 'source-UE3-effect-frame80-times-current-event-rank-pure-classification-with-exact-NNI-indicator-gate', 'blind': 'shared-B02P-100percent-native-effect-frame-profile-hero3s-unit6s-native-missile-arrival-pending', 'nativeOmittedFields': 'DataA-C-D-absent-no-invented-disable-or-speed-modifiers', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['UD3', 'UE3', 'JG1', 'NNI']})
    laser['scriptDamagePerRankHundredths'] = integer(require_match(bodies['UE3'], r'GetSpellAbilityId\(\)\)\*(\d+)')[1], 100)
    missile = abilities['A05E']
    upgraded_missile = combat.ability(replacements['A05E'])
    damage_formula = require_match(bodies['UG3'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)')
    for ability in [missile, upgraded_missile]:
        for level in ability['levels']:
            level['damageHundredths'] = integer(damage_formula[1], 100) + integer(damage_formula[2], 100) * level['rank']
    missile_proxy = combat.unit(rawcode(require_match(bodies['UH3'], r'IJ1\(P7I,P8I,(\d+),')[1]))
    missile.update({'target': 'none', 'kind': 'active', 'radius': sum(integer(value) for value in require_match(bodies['UH3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)').groups()), 'normalTargets': integer(require_match(bodies['UH3'], r'local integer NPI=(\d+)')[1]), 'scepter': {'ability': upgraded_missile['id'], 'levels': upgraded_missile['levels'], 'targets': integer(require_match(bodies['UH3'], r'set NPI=(\d+)')[1]), 'itemIds': scepter_items}, 'proxy': missile_proxy, 'effect': original_effect(combat, missile_proxy['model']), 'stepUs': integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'speed': integer(require_match(bodies['UH3'], r'"UG3",(\d+),false')[1]), 'disjointable': False, 'readsCurrentRankAtImpact': 'GetUnitAbilityLevel(P7I' in bodies['UG3'], 'damageFormulaHundredths': [integer(damage_formula[1], 100), integer(damage_formula[2], 100)], 'immunityIndicators': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])], 'immunityIntegerKey': integer(require_match(bodies['RKI'], r'\(\((\d+)\)\)')[1]), 'excludedMarker': rawcode(require_match(bodies['UF3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'heroUnitIds': sorted(ident for ident, row in combat.tables['UnitBalance'].items() if row.get('Primary') in ['STR', 'AGI', 'INT']), 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'clock': 'source30ms-move-then-new-gap-less-or-equal30-no-4422-disjoint-with-false-IM1', 'selection': 'source2525-visible-RKI-marker-ancient-native-hero-filter-nearest-squared-fixed256-stable-id-ties', 'impact': 'current-A05E-level-or-A2WA-level-rank0-still50-damage', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['UF3', 'UG3', 'UH3', 'UZ3', 'JE1', 'IJ1', 'ID1', 'AU1', 'AQ1', 'RKI', 'IC1', 'CI1', 'NKI', 'NYI', 'NXI', 'P6I']})
    march = abilities['A0BQ']
    native_march_id = rawcode(require_match(bodies['UB3'], r'IA1\(I01,(\d+)\)')[1])
    native_march = combat.tables['AbilityData'][native_march_id]
    native_march_func = combat.ability_func[native_march_id]
    march_proxy = combat.unit(rawcode(require_match(bodies['UB3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]))
    for level in march['levels']:
        level['damageHundredths'] = integer(native_march['DataC' + str(level['rank'])], 100)
    march.update({'target': 'point', 'kind': 'active', 'nativeAbility': native_march_id, 'nativeFieldsEffect': native_march, 'nativeFunctionsEffect': native_march_func, 'proxy': march_proxy, 'beastsPerSecond': integer(native_march['DataA1']), 'collisionRadius': integer(native_march['DataB1']), 'damageRadius': integer(native_march['DataD1']), 'periodUs': integer(native_march['DataE1'], 1000000), 'radius': integer(native_march['Area1']), 'durationUs': integer(native_march['Dur1'], 1000000), 'speed': integer(native_march_func['Missilespeed']), 'robot': original_effect(combat, native_march_func['Missileart']), 'trajectory': native_trajectory(), 'offerRetries': {'maximumIndex': integer(require_match(bodies['UB3'], r'exitwhen i>(\d+)')[1]), 'angleStepMillionths': integer(require_match(bodies['UB3'], r'set a=a\+([\d.]+)')[1], 1000000), 'radiusStep': integer(require_match(bodies['UB3'], r'set r=r\+(\d+)')[1])}, 'nativeTargetTypes': native_march['targs1'].split(','), 'nativeCastRange': integer(native_march['Rng1']), 'simulationProfile': {'clock': 'immediate-first-then-ordinal-rational24persecond-events-strictly-before6seconds-on50ms-frames', 'trajectory': 'static-native-five-stratified-bands-no-replacement-first-band2-original400linear-no-homing-world-W3E-clipped-fixed256', 'collision': 'declared200ms-native-DataE-poll-contact50-fixed256-centers-single-explosion150-native-target-class-profile', 'random': 'declared-match-integer-selection-and-low23-fraction-profile-native39-stream-and-software-float-pending', 'nativeOrderOffer': 'source-e00E-new-A05F-original500range-and-world-point-admission-retry-spiral-native-order-acceptance-pending', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['UB3', 'UC3', 'JF1', 'IA1', 'AF2', 'AG2']})
    rearm = abilities['A065']
    for level in rearm['levels']:
        level['channelMs'] = integer(rearm['nativeFields']['DataA' + str(level['rank'])], 1000)
    excluded_aliases = re.findall(r'E81==(\w+)', bodies['U83'])
    rearm.update({'target': 'none', 'kind': 'active', 'finishEvent': require_match(bodies['JH1'], r'UMI\(t,(EVENT_\w+)\)')[1], 'damageLockKey': integer(require_match(bodies['U83'], r'SaveReal\(LY,\(GetHandleId\(GetTriggerUnit\(\)\)\),\((\d+)\)')[1]), 'excludedItemAliases': excluded_aliases, 'excludedItems': [{'alias': alias, **aliases[alias]} for alias in excluded_aliases], 'daggerRepair': {'from': aliases[require_match(bodies['U73'], r'E81==(\w+) then')[1]]['inventoryId'], 'to': aliases[require_match(bodies['U73'], r'FD1\(SFI,FR0\[(\w+)\]')[1]]['inventoryId'], 'preservesSlot': True}, 'recreateExcludedItems': 'CreateItem(U93[TGI],0,0)' in bodies['U83'], 'readdFirstEmptySlot': 'UnitAddItem(GetTriggerUnit(),FH1)' in bodies['U83'], 'nativeItemUserData': integer(require_match(bodies['U83'], r'SetItemUserData\(FH1,(\d+)\)')[1]), 'simulationProfile': {'completion': 'common-beginChannel-and-completed-spell-end-only-native-SPELL_FINISH-micro-order-pending', 'items': 'remove14-native-families-reset-current-equipped-groups-recreate-raw-types-default-charges-owner-first-empty-in-slot-order', 'damageLock': 'source785-zero-translated-to-absent-rebased-match-lastPlayerDamageAtMs-with-native-real785-zero-retained', 'nativeUnitReset': 'current-hero-command-cooldowns-and-owned-native-item-groups-clear-with-window-metadata-not-mana-hp-or-consumable-refill', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['U63', 'U73', 'U83', 'JH1', 'F01', 'FD1', 'HKO', 'HWO', 'HJO', 'main']})
    for upgraded, base in [(upgraded_laser, laser), (upgraded_missile, missile)]:
        upgraded.update({'target': base['target'], 'targetTypes': upgraded['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[upgraded['id']], 'animation': combat.ability_func[upgraded['id']].get('Animnames', 'spell'), 'nativeRuntimeObserved': False, 'simulationProfile': base['simulationProfile']})
        abilities[upgraded['id']] = upgraded
    native_march_ability = combat.ability(native_march_id)
    native_march_ability.update({'target': 'point', 'targetTypes': native_march['targs1'].split(','), 'nativeFunctions': native_march_func, 'animation': native_march_func.get('Animnames', 'spell'), 'nativeRuntimeObserved': False, 'simulationProfile': march['simulationProfile']})
    abilities[native_march_id] = native_march_ability
    hero = combat.unit('Ntin')
    models = {hero['model'], missile_proxy['model'], march_proxy['model'], laser_projectile['model'], laser['buff']['model'], march['robot']['model']}
    events, sound_dependencies = model_sounds(combat, models)
    point = integer(combat.tables['UnitData']['Ntin']['points'])
    registration = require_match(bodies['WF1'], r'elseif\(WG1==' + str(point) + r'\)then\n([\s\S]*?)elseif')[1]
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Ntin' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Tinker original tavern changed')
    pending = ['Native ANdh omitted DataA/C/D defaults and effect-versus1536missile blind arrival; actual miss/neverMiss/highground/evasion ordering', 'Native exact IJ1 timer/SetUnitX-Y/threshold and h0ET turn/death/render lifecycle versus30ms fixed256 translation', 'Native current normal-versus-upgraded ability removal and missile rank0 fallback through cooldown/Scepter transitions', 'Static-native March five-band rotation/rectangle clamp and float quantization versus original runtime capture', 'Native Stampede first/last spawn order,200ms damage polling/swept collision/target collision radii and native filtering', 'Native channel39 integer/real RNG state/stream/software-float compared with declared match RNG', 'Native e00E IssuePointOrder offer retry acceptance/castpoint/independent6second channel and20second entry lifecycle', 'Native UnitResetCooldown hidden/item ability instances and LY0 callback suppression; CreateItem handles/player owner/userdata/default charges/readded empty slots', 'Native Rearm completion/cancellation SPELL_FINISH micro-order and785 map-time zero against rebased damage-lock profile', 'Original Tinker/laser/rocket/robot/B02P native MDX/attachment/Birth-Walk-Death/SND runtime presentation']
    result = {'heroSpec': {'key': 'tinker', 'id': 'Ntin', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['Ntin']['Buttonpos'].split(',')))}, 'abilities': abilities, 'summonedUnits': {missile_proxy['id']: missile_proxy, march_proxy['id']: march_proxy}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'properNames': combat.strings['Ntin']['Propernames'].strip('"').split(','), 'nativeProfile': combat.func['Ntin']}, 'registrationOrder': re.findall(r'ExecuteFunc\("([^"]+)"\)', registration), 'rearmItemCatalog': items, 'modelSoundEvents': events, 'modelSoundDependencies': sound_dependencies, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'runtimeDependencies': ['shared-native-B02P-blind-real-miss-pipeline'], 'pendingNativeChecks': pending}
    return attach_global_entry_profiles(result, build_global_entry(combat))
