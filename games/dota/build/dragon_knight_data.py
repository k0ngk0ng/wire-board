import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Dragon Knight original source changed: ' + pattern)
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
                raise ValueError('Dragon Knight original MDX sequence is malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Dragon Knight original MDX has no sequences')
    sequence = 'birth' if 'birth' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment or 'origin', 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFunctions': row, 'nativeStrings': combat.ability_strings.get(ident, {})}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], clean(row.get('Targetattach', 'origin'))))
    return result


def sound_data(combat, forms):
    path = r'UI\SoundInfo\UnitAckSounds.slk'
    rows = slk(combat.read(path))
    result = {}
    for form in forms:
        label = combat.tables['UnitUI'][form['id']]['unitSound']
        form['soundSet'] = label
        form['soundKeys'] = {}
        for event, suffix in [('Select', 'What'), ('Move', 'Yes')]:
            row = rows.get(label + suffix)
            if row is None:
                continue
            key = 'dragonKnight' + form['id'] + event
            paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',') if name and name != '_']
            for resource in paths:
                combat.read(resource)
            result[key] = {'paths': paths, 'source': {'unit': form['id'], 'label': label + suffix, 'source': path, 'definition': row, 'nativeSpatialObserved': False}}
            form['soundKeys'][event.lower()] = key
    return result


def build_dragon_knight(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for ident, row in string_sections(combat.read('Units\\CommonAbility' + suffix + '.txt')).items():
            destination.setdefault(ident, row)
    names = ['EA3', 'EB3', 'EC3', 'ED3', 'EE3', 'N71', 'DragonsBlood_RawCode', 'DragonsBlood_ArmorCode', 'EF3', 'EG3', 'N61', 'EH3', 'EZ3', 'EV3', 'EW3', 'EX3', 'EY3', 'EJ3', 'EK3', 'EL3', 'EM3', 'N81', 'VT1', 'P6I', 'Q1I', 'IA1', 'EF1', 'H12', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Hlgr']['heroAbilList'].split(',')
    skills = ['A03F', 'A2AI', 'A0CL', 'A03G']
    if set(raw_skills) != set(skills + ['Aamk']):
        raise ValueError('Dragon Knight original skills changed')
    abilities = {ident: combat.ability(ident) for ident in [*skills, 'A0AR']}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in ability['nativeFields'].get('targs1', '').split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeStrings'] = combat.ability_strings[ident]
    fire = abilities['A03F']
    row = fire['nativeFields']
    for level in fire['levels']:
        level['damageHundredths'] = integer(row['DataA' + str(level['rank'])], 100)
    labels = dict(re.findall(r'(?m)^([A-Z0-9_]+)=([^\r\n]*)', combat.read(r'UI\WorldEditStrings.txt').decode('utf-8-sig')))
    fields = {ident: {'metadata': combat.tables['AbilityMetaData'][ident], 'label': labels[combat.tables['AbilityMetaData'][ident]['displayName']]} for ident in ['Ucs1', 'Ucs2', 'Ucs3', 'Ucs4', 'Nbf5']}
    fire.update({'target': 'point', 'kind': 'active', 'speed': integer(combat.ability_func['A03F']['Missilespeed']), 'distance': integer(row['DataC1']), 'initialRadius': integer(row['Area1']), 'finalRadius': integer(row['DataD1']), 'maximumDamageHundredths': integer(row['DataB1'], 100), 'projectile': original_effect(combat, combat.ability_func['A03F']['Missileart']), 'burnBuff': buff_data(combat, row['BuffID1']), 'fieldDefinitions': fields, 'animation': combat.ability_func['A03F']['Animnames'] or 'spell', 'simulationProfile': {'nativeObserved': False, 'stepMs': 50, 'shape': 'linearly-interpolated-radius-swept-front-maximum-center-distance500', 'selection': 'ascending-unit-id-on-first-swept-intersection', 'friendEnemy': 'enemy-only-pending-native-union', 'omittedDataE': 'no-dot-until-native-default-observed', 'maximumDamage': 'captured-raw-damage-budget'}, 'scriptFunctions': ['H12']})
    tail = abilities['A2AI']
    native_tail = abilities['A0AR']
    row = native_tail['nativeFields']
    native_levels = []
    for level in native_tail['levels']:
        rank = str(level['rank'])
        native_levels.append({**level, 'damageHundredths': integer(row['DataA' + rank], 100), 'stunMs': integer(row['HeroDur' + rank], 1000), 'unitStunMs': integer(row['Dur' + rank], 1000), 'nativeAbility': native_tail['id'], 'nativeRank': level['rank'], 'nativeData': {key: row.get(key + rank) for key in ['Cool', 'Cost', 'Rng', 'DataA', 'HeroDur', 'Dur', 'BuffID', 'targs']}})
    native_visual = combat.ability_func[native_tail['id']]
    native_tail.update({'target': 'unit', 'kind': 'active', 'levels': native_levels, 'animation': clean(native_visual['Animnames']), 'projectile': combat.resource(native_visual['Missileart']), 'projectileSpeed': integer(native_visual['Missilespeed']), 'stunBuff': buff_data(combat, row['BuffID1'])})
    normal = [{**native_levels[rank - 1], 'rank': rank} for rank in range(1, 5)]
    dragon_levels = [{**native_levels[rank + 3], 'rank': rank, 'cooldownMs': native_levels[rank + 3]['cooldownMs'] if 'Cool' + str(rank + 4) in row else normal[rank - 1]['cooldownMs']} for rank in range(1, 5)]
    defend_model = require_match(bodies['ED3'], r'AddSpecialEffectTarget\("([^"]+)",u,"origin"\)')[1]
    tail.update({'target': 'unit', 'kind': 'active', 'castAbility': native_tail['id'], 'levels': normal, 'dragonLevels': dragon_levels, 'nativeCastLevels': native_levels, 'nativeCastFields': {**row, 'Cool8': row.get('Cool8')}, 'nativeCastFunctions': combat.ability_func[native_tail['id']], 'targetTypes': row['targs1'].split(','), 'hotkey': clean(combat.ability_strings[native_tail['id']]['Hotkey']), 'order': combat.ability_func[native_tail['id']]['Order'], 'animation': 'stand defend', 'projectile': combat.resource(combat.ability_func[native_tail['id']]['Missileart']), 'projectileSpeed': integer(combat.ability_func[native_tail['id']]['Missilespeed']), 'stunBuff': buff_data(combat, row['BuffID1']), 'effect': original_effect(combat, defend_model), 'dragonAttachment': 'head', 'shapeSyncDelayUs': integer(require_match(bodies['EL3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'simulationProfile': {'nativeObserved': False, 'mapping': 'ea3-human-learned-rank-otherwise-plus-four', 'conversion': 'effect-form-immediate-and10ms-ea3-next-frame', 'missingCool8': 'retain-rank4-nine-seconds-native-default-pending', 'missingTargetBuffFieldsAboveFour': 'reuse-normal-rank-native-default-pending', 'flight': 'native9999homing-minimum-one50ms-frame-captured-rank'}, 'scriptFunctions': ['EA3', 'EB3', 'EC3', 'ED3', 'EE3', 'N71', 'EJ3', 'EK3', 'EL3', 'VT1']})
    blood = abilities['A0CL']
    row = blood['nativeFields']
    upgrade_id = rawcode(require_match(bodies['DragonsBlood_ArmorCode'], r'return (\d+)')[1])
    armor_values = [integer(value, 100) for value in re.findall(r'armor by (\d+)', combat.ability_strings['A0CL']['Researchubertip'])]
    if len(armor_values) != len(blood['levels']) or 'SetPlayerTechResearched' not in bodies['EG3']:
        raise ValueError('Dragon Knight original armor declaration changed')
    for level, armor in zip(blood['levels'], armor_values):
        level.update({'hpRegenHundredths': integer(row['DataB' + str(level['rank'])], 100), 'armorHundredths': armor})
    blood.update({'target': 'passive', 'kind': 'passive', 'buff': buff_data(combat, row['BuffID1']), 'armorUpgrade': upgrade_id, 'nativeUpgrade': combat.tables['UpgradeData'][upgrade_id], 'registeredOnRealLearnOnly': True, 'simulationProfile': {'nativeObserved': False, 'regeneration': 'flat-self-native-auau-datab', 'armor': 'original-tooltip-three-per-learn-pending-native-rarm-defaults', 'scope': 'owner-player-research-applied-to-declared-R006-hero-forms'}, 'scriptFunctions': ['DragonsBlood_RawCode', 'DragonsBlood_ArmorCode', 'EF3', 'EG3', 'N61']})
    dragon = abilities['A03G']
    forms = []
    for level in dragon['levels']:
        ident = dragon['nativeFields']['UnitID' + str(level['rank'])]
        level['unitId'] = ident
        form = combat.unit(ident)
        portrait = form['model'][:-4] + '_portrait.mdx'
        form.update({'portrait': combat.resource(portrait) if combat.store.contains(portrait) else form['model'], 'baseAttackTimeMs': form['attackTimeMs'], 'baseAttackPointMs': form['attackPointMs'], 'nativePrototypeAttributes': {key: integer(combat.tables['UnitBalance'][ident][key]) for key in ['STR', 'AGI', 'INT']}, 'nativeBalance': combat.tables['UnitBalance'][ident], 'nativeWeapons': combat.tables['UnitWeapons'][ident], 'nativeData': combat.tables['UnitData'][ident], 'nativeGraphics': combat.tables['UnitUI'][ident], 'nativeFunctions': combat.func[ident], 'nativeSequences': original_effect(combat, form['model'])['nativeSequences']})
        forms.append(form)
    corrosion_id = rawcode(require_match(bodies['EX3'], r'GetUnitAbilityLevel\(GetAttacker\(\),(\d+)\)')[1])
    corrosion_row = combat.tables['AbilityData'][corrosion_id]
    corrosion = {'ability': corrosion_id, 'nativeFields': corrosion_row, 'nativeFunctions': combat.ability_func[corrosion_id], 'nativeStrings': combat.ability_strings[corrosion_id], 'durationUs': integer(require_match(bodies['EZ3'], r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000000), 'periodUs': integer(require_match(bodies['EZ3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'watchUs': integer(require_match(bodies['EW3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'targetExpiryKey': integer(require_match(bodies['EZ3'], r'GetHandleId\(P8I\)\),\((\d+)\)')[1]), 'damageHundredths': integer(require_match(bodies['EH3'], r'local real PAI=([\d.]+)')[1], 100), 'heroDivisorBasisPoints': integer(require_match(bodies['EH3'], r'local real AB3=([\d.]+)')[1], 10000), 'nonlethalSubtractHundredths': integer(require_match(bodies['EH3'], r'UNIT_STATE_LIFE\)/AB3-(\d+)')[1], 100), 'refreshRetainsOriginalSource': 'if GW1>(TimerGetElapsed(M))then' in bodies['EZ3'], 'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'buffs': [buff_data(combat, ident) for ident in corrosion_row['BuffID1'].split(',')], 'simulationProfile': {'nativeObserved': False, 'trigger': 'attack-start-then-first-matching-source-damage-including-zero-before2500ms', 'tickOrder': 'damage-before-expiry-at-each1000000us-evaluation', 'nonlethal': 'integer-hundredths-low-life-divisor-floor-subtract-two-clamp-nonnegative', 'refresh': 'shared-target-key805-keeps-original-timer-source-and-phase', 'nativeAven': 'targs-none-script-dot-without-invented-poison-native-default'}, 'scriptFunctions': ['EX3', 'EW3', 'EV3', 'EZ3', 'EH3', 'EY3', 'EM3', 'N81', 'P6I']}
    for row in corrosion['buffs']:
        if row.get('icon'):
            combat.resource(row['icon'])
    frost_id = next(ident for ident in forms[2]['nativeAbilityIds'] if combat.tables['AbilityData'].get(ident, {}).get('code') == 'Afrb')
    frost_row = combat.tables['AbilityData'][frost_id]
    frost = {'ability': frost_id, 'nativeFields': frost_row, 'durationMs': integer(frost_row['HeroDur1'], 1000), 'unitDurationMs': integer(frost_row['Dur1'], 1000), 'moveSlowBasisPoints': integer(combat.misc['FrostMoveSpeedDecrease'], 10000), 'attackSlowBasisPoints': integer(combat.misc['FrostAttackSpeedDecrease'], 10000), 'targetTypes': frost_row['targs1'].split(','), 'buff': buff_data(combat, frost_row['BuffID1']), 'simulationProfile': {'nativeObserved': False, 'spread': 'primary-and-declared-blue-weapon-splash-eligible-organic', 'magicImmunity': 'exclude-pending-native-afrb-behavior', 'grouping': 'one-Bfro-latest-refresh-with-shared-native-slow-group'}}
    form_ids = [int.from_bytes(ident.encode('ascii'), 'big') for ident in ['Hlgr', *[form['id'] for form in forms]]]
    if any(re.search(r'EE1==' + str(ident) + r'(?:\D|$)', bodies['EF1']) for ident in form_ids):
        raise ValueError('Dragon Knight original Scepter support changed')
    checks = ['Native ANbf flight/cone-origin150to250500-center-limit collision/friend-enemy union/cap enumeration and missing DataE DOT defaults', 'Native A0AR AHtb eight-rank target/buff fields above4 and absent Cool8 engine fallback, mana/cooldown carry across form changes', 'Native EA3/EB3 0.01second activation, death and shared VT1 transform-end ordering, captured versus current native rank', 'Native AHtb9999homing/disjoint/impact stun and ED3 stand/stand-defend/head/origin exact original pixels and sound', 'Native R006 three rarm effect composition: base1=150, omitted mod1/base3/mod3, effect2base1mod1, max4 and real owner research sharing', 'Native AUau self flat2through5HP regeneration, illusion/passive/buff removal and native regeneration clock', 'Native AEme option7 field preservation, three60second forms, hero attribute retention versus native prototypesSTR21AGI17, death/end timing', 'Native H00F/H00E/H00G hover-ground collision/250height/model-scale/selection/portrait/animation and original missiles1500/900/800', 'Native red-blue100/200/250splash100/75/50percent radius/collision/air-target filters and weapon class synonyms', 'Native EX3/EW3/EV3 attacked-start watchers2.5seconds and damage-event zero/physical/spell/secondary/miss/ordering admission', 'Native shared-target-key805 five-second corrosion source handle after refresh/caster death/form loss and same-frame expiration', 'Native EH3 P6I1nonlethal0.75hero-divisor low-life fractional/negative damage rounding versus resistance/immunity/tower multipliers', 'Native AfrbBfro organic primary/splash distribution3seconds, Misc30move20attack slowing, stacking/purge/death and original frost model lifecycle', 'Native EF1absence of Hlgr and all three dragon Scepter replacement; raw rank4Edmm fields remain unreachable legacy data', 'Native transformed unit acknowledgement and MDX SND original attachment allocation, spatial playback and visual parity remain pending']
    dragon.update({'target': 'none', 'kind': 'active', 'forms': forms, 'buffs': [buff_data(combat, dragon['nativeFields']['BuffID' + str(rank)]) for rank in range(1, 4)], 'corrosion': corrosion, 'frost': frost, 'effect': original_effect(combat, combat.ability_func['A03G']['CasterArt']), 'scepter': {'supported': False, 'source': 'EF1', 'heroTypes': ['Hlgr', *[form['id'] for form in forms]]}, 'simulationProfile': {'nativeObserved': False, 'activation': 'accepted-spell-effect', 'expiration': 'exact60000ms-or-death-revert-before-ordinary-rules', 'definition': 'pure-form-physical-appearance-overrides-with-human-hero-attributes-retained', 'originalNativeOption': integer(dragon['nativeFields']['DataB1'])}, 'scriptFunctions': ['EM3', 'EL3', 'EJ3', 'EK3', 'EA3', 'EY3', 'EX3', 'EW3', 'EV3', 'EZ3', 'EH3', 'N81', 'VT1', 'EF1']})
    sounds = sound_data(combat, forms)
    original_unit = combat.unit('Hlgr')
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hlgr' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Dragon Knight original tavern changed')
    override_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'upgradeOverrides': {'member': 'war3map.w3q', 'present': combat.store.contains('war3map.w3q')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(override_bytes), 'sha256': hashlib.sha256(override_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk', 'Units\\UpgradeData.slk']}
    return {'heroSpec': {'key': 'dragonKnight', 'id': 'Hlgr', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Hlgr']['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Hlgr']['Propernames'].split(',')], 'nativeProfile': combat.func['Hlgr'], 'rawHeroAbilityOrder': raw_skills, 'sequences': original_effect(combat, original_unit['model'])['nativeSequences']}, 'explicitSounds': sounds, 'sourceObjects': source_objects, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': checks}
