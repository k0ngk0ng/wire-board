import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Original PowerUp source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path)
    body = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(body):
        kind, size = struct.unpack_from('<4sI', body, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Original PowerUp model sequence changed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = body[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin, 'nonLooping': struct.unpack_from('<I', body, offset + 92)[0]}
        cursor += size + 8
    if not sequences:
        raise ValueError('Original PowerUp model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeRuntimeObserved': False}


def buff_data(combat, ident):
    functions = combat.ability_func[ident]
    value = {'id': ident, 'nativeFunctions': functions, 'nativeStrings': combat.ability_strings.get(ident, {})}
    if functions.get('Buffart'):
        value['icon'] = combat.resource(functions['Buffart'])
    if functions.get('Targetart'):
        value['effect'] = original_effect(combat, functions['Targetart'], clean(functions.get('Targetattach', 'origin')))
    return value


def native_ability(combat, ident):
    row = combat.tables['AbilityData'][ident]
    value = {'id': ident, 'nativeFields': row, 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings.get(ident, {}), 'targetTypes': row.get('targs1', '').split(',')}
    if row['code'] == 'Aroa':
        value.update(name=clean(value['nativeStrings']['Name']), levels=[], buff=buff_data(combat, row['BuffID1']), order='roar', family='CBuffRoar', ordinaryInventory=False)
        for rank in range(1, integer(row['levels']) + 1):
            suffix = str(rank)
            value['levels'].append({'rank': rank, 'damageBasisPoints': integer(row['DataA' + suffix], 10000), 'durationMs': integer(row['Dur' + suffix], 1000), 'heroDurationMs': integer(row['HeroDur' + suffix], 1000), 'aoe': integer(row['Area' + suffix]) if 'Area' + suffix in row else None, 'buff': row['BuffID' + suffix]})
        value['damageProfile'] = {'base': 'native-weapon-base-plus-primary-average-dice-excluding-flat-item-and-skill-damage', 'rounding': 'positive-native-soft-real-average-times-DataA-plus-half-then-integer', 'stacking': 'one-CBuffRoar-class-refresh-alias-and-parameters-retains-longer-clock', 'lifecycle': 'application-refresh-snapshot', 'maximumExactTwiceProduct': 8388607, 'nativeRuntimeObserved': False}
    return value


def build_powerups(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    functions = ['XF1', 'F13', 'F23', 'FO3', 'UMI', 'ULI', 'IA1', 'AF2', 'AG2', 'C8O', 'C9O', 'N1I', 'CAO', 'CBO', 'BW2', 'IU2', 'X22', 'GOO', 'G1O', 'FQO', 'FPO', 'FUO', 'FMO', 'VTO']
    bodies = {name: combat.function(name) for name in functions}
    main = combat.function('main')
    item_ids = [rawcode(value) for value in re.findall(r'i==(\d+)', bodies['C8O'])]
    if len(item_ids) != 6 or len(set(item_ids)) != 6:
        raise ValueError('Original six-rune PowerUp inventory changed')
    abilities = {}
    items = {}
    for ident in item_ids:
        row = combat.tables['ItemData'][ident]
        ability_ids = [value for value in row['abilList'].split(',') if value and value != '_']
        for ability_id in ability_ids:
            abilities[ability_id] = native_ability(combat, ability_id)
        model = combat.resource(row['file'])
        icon = combat.resource(combat.item_func[ident]['Art'])
        items[ident] = {'id': ident, 'name': clean(combat.items[ident]['Name']), 'description': clean(combat.items[ident].get('Description', '')), 'nativeFields': row, 'nativeFunctions': combat.item_func[ident], 'nativeStrings': combat.items[ident], 'class': row['class'], 'powerup': row['powerup'] == '1', 'usable': row['usable'] == '1', 'perishable': row['perishable'] == '1', 'initialCharges': integer(row['uses']), 'abilityIds': ability_ids, 'cooldownGroup': row['cooldownID'], 'groundModel': model, 'groundEffect': original_effect(combat, row['file']), 'groundScale': row['scale'], 'groundColorExplicit': {channel: integer(row['color' + channel]) for channel in ['R', 'G', 'B'] if 'color' + channel in row}, 'groundColorMissing': [channel for channel in ['R', 'G', 'B'] if 'color' + channel not in row], 'nativeColorDefaultVerified': False, 'icon': icon, 'ordinaryInventory': False, 'reward': None, 'implemented': ident == 'I00K', 'source': ['Units\\ItemData.slk', 'Units\\ItemFunc.txt', 'Units\\ItemStrings.txt', 'scripts\\war3map.j:C8O,CBO,GOO'], 'nativeRuntimeObserved': False}
    abilities['A0DL'] = native_ability(combat, 'A0DL')
    inventory = {ident: {'id': ident, 'nativeFields': row, 'canUseItemsExplicit': row.get('DataC1') == '1', 'canGetItemsExplicit': row.get('DataD1') == '1', 'capacity': integer(row['DataA1'])} for ident, row in combat.tables['AbilityData'].items() if row.get('code') == 'AInv'}
    rune_id = rawcode(require_match(bodies['F13'], r'GetItemTypeId\(GetManipulatedItem\(\)\)==(\d+)')[1])
    hero_id = rawcode(require_match(bodies['F13'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    buff_id = rawcode(require_match(bodies['F23'], r'UnitRemoveAbility\(SFI,(\d+)\)')[1])
    proxy_id = rawcode(require_match(bodies['FO3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    ability_id = rawcode(require_match(bodies['FO3'], r'IA1\(I01,(\d+)\)')[1])
    if [rune_id, hero_id, buff_id, proxy_id, ability_id] != ['I00K', 'Otch', 'B01P', 'e00E', 'AIrr']:
        raise ValueError('Original Earthshaker PowerUp repair identity changed')
    proxy = combat.unit(proxy_id)
    global_entry = build_global_entry(combat)
    repair = {'itemId': rune_id, 'heroId': hero_id, 'removedBuff': buff_id, 'delayUs': integer(require_match(bodies['F23'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'proxy': proxy, 'ability': ability_id, 'rank': 1, 'order': require_match(bodies['FO3'], r'IssueImmediateOrder\(I01,"([^"]+)"\)')[1], 'functions': ['XF1', 'F13', 'F23', 'FO3'], 'event': 'EVENT_PLAYER_UNIT_PICKUP_ITEM', 'runtimeOwner': 'earthshaker-kit', 'nativeRuntimeObserved': False}
    rects = {name: [integer(value) for value in require_match(main, r'set ' + name + r'=Rect\(([-\d.,]+)\)')[1].split(',')] for name in ['G4', 'D4']}
    ordered_rects = [rects['G4'], rects['D4']]
    dependency_nodes = {name: {'sha256': hashlib.sha256(body.encode('latin1')).hexdigest(), 'functions': re.findall(r'(?:call |function )(\w+)', body)[1:], 'scope': 'original-source-inventory-not-runtime-implementation'} for name, body in bodies.items()}
    producer = {'enabled': False, 'periodMs': integer(require_match(bodies['IU2'], r'TriggerRegisterTimerEvent\(J20,([\d.]+),true\)')[1], 1000), 'itemIds': item_ids, 'rects': ordered_rects, 'positions': [[(left + right) // 2, (bottom + top) // 2] for left, bottom, right, top in ordered_rects], 'selection': {'powerRuneCount': 5, 'excludePrevious': 'exitwhen i!=J30' in bodies['CAO'], 'initialPrevious': integer(require_match(combat.jass, r'integer J30=(-?\d+)')[1]), 'firstSpawnDoubleBounty': require_match(combat.jass, r'boolean J40=(true|false)')[1] == 'true', 'sourceFunctions': ['CAO', 'CBO']}, 'initialization': {'trigger': 'J20', 'immediateAtGameStart': 'TriggerEvaluate(J20)' in bodies['IU2'], 'disabledBy': 'P0', 'disableFunction': 'X22', 'manualEvaluateFunction': 'BW2'}, 'retirement': {'perRect': 'last-enumerated-living-C8O-item', 'functions': ['C9O', 'N1I', 'C8O']}, 'dependencies': dependency_nodes, 'inventory': {ident: {'abilityIds': items[ident]['abilityIds'], 'pickupHandler': 'G1O' if ident == 'I007' else 'FQO/FPO' if ident == 'I008' else 'GOO-invisibility-refresh' if ident == 'I00J' else 'FUO' if ident == 'I0RC' else 'native-item-ability', 'nativeFamily': [abilities[value]['nativeFields']['code'] for value in items[ident]['abilityIds']], 'implemented': ident == 'I00K'} for ident in item_ids}, 'nativeRuntimeObserved': False, 'reasonDisabled': 'remaining-native-rune-consumers-bottle-selection-timing-and-global-clock-integration-are-inventory-only'}
    from combat_data import sound_events
    result = {'schema': 1, 'items': items, 'abilities': abilities, 'inventoryAbilities': inventory, 'earthshakerRepair': repair, 'proxies': {'repair': proxy}, 'runeProducer': producer, 'nativeConsumer': {'ignoreFullInventory': True, 'maximumAbilities': 4, 'pickupEvent': 86, 'pickupEventOrder': ['native-ability-effect', 'synchronous-pickup-event', 'perishable-remove'], 'ordinaryItemCastLifecycle': False, 'rejectIllusions': True, 'requiresCanGetAndCanUse': True, 'evidenceIds': ['ev_a96d66d6bdafc66dbf7a6bf08af564da904d1bac1cdc634e55301e9981796b21', 'ev_470f6e4d5d95074c060bd83cfa038767a993ccfcd12407a008593de419a76303', 'ev_b29777cb96e9cfd26e84be7dc99c1262dfd446357b030b5f351df217f0e1b1f0', 'ev_dde37304d63aa7629e33bb25d3863e228069909c694965ade3e4cde14839b460'], 'nativeRuntimeObserved': False}, 'sourceObjects': {'functions': {name: combat.functions[name] for name in functions}, 'abilityOverridesSha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}, 'modelSoundEvents': {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources - before) if path.endswith('.mdx')}, 'resources': sorted(combat.resources - before), 'pendingNativeChecks': ['CBuffRoar cached damage invalidation/refresh service under primary and item mutation; cast/refresh snapshot investigation', 'Native soft-real extreme/negative damage domains, secondary/nonhero weapons and Roar weapon-type mask admission', 'Absent ItemData color component getter defaults and original RuneWithoutDeath rendered colors', 'Original zero timer service quantum versus declared next50ms Match service and actual execution timestamp', 'Remaining five rune native consumers, Bottle store/use/death special modes, complete source-global producer clock/event/selection closure', 'Actual root-owned PowerUp drop render/model/audio acceptance and native original runtime observation'], 'nativeRuntimeObserved': False, 'releaseReady': False}
    return attach_global_entry_profiles(result, global_entry)
