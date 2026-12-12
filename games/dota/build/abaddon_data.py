import hashlib
import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Abaddon original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    blob = combat.read(model)
    sequences = {}
    offset = 4
    while offset < len(blob):
        kind, size = struct.unpack_from('<4sI', blob, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Abaddon original model sequence size changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = blob[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', blob, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Abaddon original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(blob)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def original_sounds(combat, hero, models):
    lookups = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk'))
    animations = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk'))
    acknowledgements = slk(combat.read(r'UI\SoundInfo\UnitAckSounds.slk'))
    result = {}
    labels = [(hero + suffix, 'abaddon' + key, acknowledgements, r'UI\SoundInfo\UnitAckSounds.slk', {}) for key, suffix in [('Select', 'What'), ('Move', 'Yes')]]
    for model in sorted(models):
        for event in sorted(sound_events(combat.read(model))):
            if event not in lookups:
                raise ValueError('Abaddon original model sound lookup missing: ' + event)
            labels.append((lookups[event]['SoundLabel'], 'abaddonModel' + event, animations, r'UI\SoundInfo\AnimSounds.slk', {'model': model, 'event': event}))
    for label, key, table, source, extra in labels:
        row = table[label]
        paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',') if name and name != '_']
        for path in paths:
            combat.read(path)
        result[key] = {'paths': paths, 'source': {'label': label, 'source': source, 'is3d': 'WANT3D' in row['Flags'].split(','), 'looping': 'LOOPING' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row, **extra}}
    return result


def resource_closure(combat, roots):
    pending = sorted(roots)
    visited = set()
    result = []
    while pending:
        path = pending.pop(0)
        if path in visited:
            continue
        visited.add(path)
        blob = combat.read(path)
        result.append({'path': path, 'sha256': hashlib.sha256(blob).hexdigest(), 'bytes': len(blob), 'archive': combat.members[path]['archive']})
        if path.endswith('.mdx'):
            for dependency in model_dependencies(blob):
                resolved = combat.resource(dependency)
                if resolved and resolved not in visited:
                    pending.append(resolved)
    return sorted(result, key=lambda entry: entry['path'])


def declared_resources(combat, value):
    result = set()
    if isinstance(value, dict):
        for key, entry in value.items():
            if key != 'FileNames':
                result.update(declared_resources(combat, entry))
    elif isinstance(value, list):
        for entry in value:
            result.update(declared_resources(combat, entry))
    elif isinstance(value, str):
        for path in value.split(','):
            if path.lower().endswith(('.mdx', '.mdl', '.blp', '.tga', '.wav', '.mp3')):
                resolved = combat.resource(path)
                if resolved:
                    result.add(resolved)
    return result


def build_abaddon(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['DeathCoil_AbilityCode', 'CT4', 'CP4', 'CR4', 'ML1', 'DO4', 'DI4', 'D04', 'CU4', 'C81', 'D24', 'D34', 'D44', 'MN1', 'D94', 'D84', 'D74', 'DB4', 'D61', 'D64', 'D54', 'DC4', 'MS1', 'MarkOfTheAbyss_FrostmourneCode', 'DD4', 'DE4', 'MM1', 'QGI', 'QFI', 'QEI', 'SCI', 'SBI', 'DU1', 'TM1', 'E31', 'IC1', 'NNI', 'NKI', 'NYI', 'NXI', 'QLI', 'U5I', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Udea']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A0I3', 'A0MF', 'A0MG', 'A0NS']:
        raise ValueError('Abaddon original skill order changed')
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, definition in abilities.items():
        definition.update({'target': 'unit' if ident in skills[:2] else 'passive' if ident == skills[2] else 'none', 'kind': 'passive' if ident == skills[2] else 'active', 'targetTypes': [value for value in definition['nativeFields']['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    cleanse_ids = [rawcode(value) for value in re.findall(r'(?m)^set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)$', bodies['TM1'])]
    cleanse_ids += [rawcode(require_match(bodies['DU1'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1])]
    if len(set(cleanse_ids)) != 41:
        raise ValueError('Abaddon explicit DU1 cleanup list changed')
    for name, target in [('D94', 'SFI'), ('DO4', 'P8I')]:
        if bodies[name].index(f'call UnitRemoveBuffs({target},false,true)') > bodies[name].index(f'call DU1({target},0,0)'):
            raise ValueError('Abaddon original negative purge order changed')
    cleanse = {'explicitAbilityIds': cleanse_ids, 'removePositiveBuffs': False, 'removeNegativeBuffs': True, 'clearsUnknownPrivateState': False, 'nativeNegativeDispelObserved': False, 'simulationProfile': 'negative-buff-backed-controls-and-negative-stat-modifiers-before-DU1-rawids'}
    coil = abilities['A0I3']
    formula = require_match(bodies['CP4'], r'local real PAI=(\d+)\+(\d+)\*GetUnitAbilityLevel\(SFI,\((\d+)\)\)')
    cost = require_match(bodies['CP4'], r'local real CQ4=(\d+)\+(\d+)\*GetUnitAbilityLevel\(SFI,\((\d+)\)\)')
    if rawcode(formula[3]) != coil['id'] or rawcode(cost[3]) != coil['id'] or rawcode(require_match(bodies['DeathCoil_AbilityCode'], r'return (\d+)')[1]) != coil['id']:
        raise ValueError('Abaddon original Coil rawcode changed')
    for rank in coil['levels']:
        rank.update({'damageHundredths': integer(formula[1], 100) + integer(formula[2], 100) * rank['rank'], 'healHundredths': integer(formula[1], 100) + integer(formula[2], 100) * rank['rank'], 'selfDamageHundredths': integer(cost[1], 100) + integer(cost[2], 100) * rank['rank']})
    coil_checks = ['Native ANcl notself primary admission, instant CP4 condition versus NNI three shield buffs and rejected/no-effect mana cooldown handling', 'Native CP4 target DAMAGE_TYPE_MAGIC ATTACK_TYPE_NORMAL versus CR4 self ATTACK_TYPE_HERO armor/immunity/resistance and zero-timer event order', 'Native strict LIFE greater1 allied healing, dead target branch and AnimateDeadTarget DestroyEffect actual lifetime/audio']
    coil.update({'effect': original_effect(combat, require_match(bodies['CP4'], r'AddSpecialEffectTarget\("([^"]+)"')[1]), 'healingLifeThresholdHundredths': integer(require_match(bodies['CP4'], r'UNIT_STATE_LIFE\)>([\d.]+) then')[1], 100), 'selfDamageDelayUs': integer(require_match(bodies['CP4'], r'TimerStart\(t,([\d.]+),false,function CR4\)')[1], 1000000), 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'targetDamageProfile': {'attack': False, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC'}, 'selfDamageProfile': {'attack': False, 'ranged': True, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC'}, 'simulationProfile': {'target': 'immediate-source-CP4-no-projectile', 'selfDamage': 'zero-timer-next50ms-frame-source-captured-amount-and-normal-damage-events', 'nativeObserved': False}, 'scriptFunctions': ['DeathCoil_AbilityCode', 'CT4', 'CP4', 'CR4', 'ML1', 'NNI'], 'pendingNativeChecks': coil_checks})
    shield = abilities['A0MF']
    damage_id = rawcode(require_match(bodies['CU4'], r'IA1\(I01,(\d+)\)')[1])
    damage = combat.ability(damage_id)
    damage.update({'targetTypes': damage['nativeFields']['targs1'].split(','), 'effect': original_effect(combat, combat.ability_func[damage_id]['TargetArt'], combat.ability_func[damage_id]['Targetattach'])})
    capacity = [integer(value, 100) for value in re.findall(r'(?m)^set D14=(\d+)$', bodies['DO4'])]
    if len(capacity) != 4 or 'if D14<GetEventDamage()then' not in bodies['DI4']:
        raise ValueError('Abaddon original Shield capacity or strict break changed')
    for rank in shield['levels']:
        rank.update({'capacityHundredths': capacity[rank['rank'] - 1], 'damageHundredths': integer(damage['nativeFields']['DataA' + str(rank['rank'])], 100)})
        if rank['durationMs'] != integer(require_match(bodies['DO4'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000):
            raise ValueError('Abaddon shield object and script duration disagree')
    shield_checks = ['Native AOcl absent DataA/C fields and immediate hit versus scripted shield event ordering and target BNdo CAST cancellation', 'Native QGI pre-LIFE synchronous or zero-timer deferred branches at maximum LIFE, lethal burst, multiple listeners and corpse SetUnitState behavior', 'Native shield listener registration order relative to D94 and other hero guards, exact-equal damage remaining0 lifetime and external E31 spells', 'Native700C81 center/collision visibility enumeration and per-target A0MJ ANfl organic/immunity/ancient admission, native dummy owner kill credit', 'Native Defensive Barrier big chest DestroyEffect lifetime and ANfl DeathCoilSpecialArt origin exact image/audio lifecycle']
    shield.update({'effect': original_effect(combat, require_match(bodies['DO4'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')[1], require_match(bodies['DO4'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')[2]), 'damageAbility': damage, 'scriptRadius': integer(require_match(bodies['D04'], r'GetUnitY\(P8I\),(\d+),Condition')[1]), 'excludedMarker': rawcode(require_match(bodies['C81'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'excludedMarkerLevel': 0, 'breakComparison': 'strictlyGreaterThanRemaining', 'doomBuff': rawcode(require_match(bodies['D34'], r'GetUnitAbilityLevel\(GetSpellTargetUnit\(\),(\d+)\)')[1]), 'purgeAbilityIds': [rawcode(value) for value in re.findall(r'IB1==(\d+)', bodies['E31'])], 'nativeDefaults': {'damageFieldsPresent': ['DataA' + str(rank) in shield['nativeFields'] for rank in range(1, 5)], 'nativeDamageResolved': False, 'simulationProfile': 'script-shield-only-native-omitted-chain-damage-pending'}, 'simulationProfile': {'absorption': 'source-QGI-pre-LIFE-and-QFI-zero-timer-deferred-not-incoming-damage-reduction', 'break': 'strict-event-damage-greater-remaining-or15s-or-recast-or-E31', 'death': 'no-added-death-listener-retain-until-native-trigger-condition', 'nativeObserved': False}, 'scriptFunctions': ['DO4', 'DI4', 'D04', 'CU4', 'C81', 'D24', 'D34', 'D44', 'MN1', 'E31', 'QGI', 'QFI', 'QEI'], 'pendingNativeChecks': shield_checks})
    frost = abilities['A0MG']
    haste_id = rawcode(require_match(bodies['DE4'], r'IA1\(I01,\((\d+)\)\)')[1])
    haste = combat.ability(haste_id)
    haste.update({'buff': buff_data(combat, haste['nativeFields']['BuffID1']), 'targetTypes': haste['nativeFields']['targs1'].split(',')})
    for rank in frost['levels']:
        suffix = str(rank['rank'])
        rank.update({'moveSlowBasisPoints': integer(frost['nativeFields']['DataC' + suffix], 10000), 'attackSlowBasisPoints': integer(frost['nativeFields']['DataB' + suffix], 10000), 'poisonDamageHundredthsPerSecond': integer(frost['nativeFields']['DataA' + suffix], 100)})
    for rank in haste['levels']:
        suffix = str(rank['rank'])
        rank.update({'moveBonusBasisPoints': integer(haste['nativeFields']['DataB' + suffix], 10000), 'attackBonusBasisPoints': integer(haste['nativeFields']['DataA' + suffix], 10000)})
    frost_checks = ['Native Apoi buff-placer priority, physical hit/miss target class and magic-immune poison debuff admission versus DD4 attack-start haste', 'Native Apoi0.01DPS first tick/cadence and2.5second refresh/damage resistance, B066 slow stacking/purge and retained203rank after removal', 'Native A0MH Ablo dummy1500range target organic/friend/neutral admission, absent scale fields and B0654.5second overwrite versus multiple Abaddon levels', 'Native B066 FrostDamage chest lifecycle and B065 empty Targetart with two hand attach declarations; do not fabricate attachments']
    frost.update({'haste': haste, 'buff': buff_data(combat, frost['nativeFields']['BuffID1']), 'savedRankKey': integer(require_match(bodies['DE4'], r'SaveInteger\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]), 'triggerPhase': 'EVENT_PLAYER_UNIT_ATTACKED', 'poisonPeriodUs': 1000000, 'simulationProfile': {'haste': 'DD4-DE4-attack-start-even-cancelled-or-missed-captured203rank', 'mark': 'native-Apoi-successful-hit-normalized-one-second-period-no-invented-initial-damage', 'stacking': 'latest-B066-and-B065-captured-rank-single-shared-token', 'nativeObserved': False}, 'scriptFunctions': ['MarkOfTheAbyss_FrostmourneCode', 'DD4', 'DE4', 'MM1'], 'pendingNativeChecks': frost_checks})
    borrowed = abilities['A0NS']
    hero_number = str(int.from_bytes(b'Udea', 'big'))
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    book = combat.tables['AbilityData'][book_id]
    if book['code'] != 'Aspb':
        raise ValueError('Abaddon Scepter spellbook changed')
    upgrade_id = book['DataA1']
    replacement = combat.tables['AbilityData'][upgrade_id]
    if replacement['code'] != 'ANeg' or any(replacement[field + '1'] != 'A0NS,A1DA' for field in ['DataC', 'DataD', 'DataE', 'DataF']):
        raise ValueError('Abaddon direct Scepter replacement changed')
    upgraded = combat.ability(replacement['DataC1'].split(',')[1])
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    base_duration = integer(require_match(bodies['D94'], r'local integer DC1=(\d+)\+SUI')[1])
    upgraded_duration = integer(require_match(bodies['D94'], r'set DC1=(\d+)\+1\*SUI')[1])
    for definition, base in [(borrowed, base_duration), (upgraded, upgraded_duration)]:
        for rank in definition['levels']:
            rank.update({'nativeDurationMs': rank['durationMs'], 'durationMs': (base + rank['rank']) * 1000})
    borrowed_checks = ['Native AOwk10ms invisibility/collision/speed carrier versus D94 manual/automatic order and disabled-order retry0.5s', 'Native EVENT_UNIT_DAMAGED pre-LIFE current-LIFE strict400trigger, BNdo veto, current scepter level and learned first-rank/illusion registration', 'Native QGI two calls plus QFI zero-timer callbacks versus concurrent shields/Shallow Grave synchronous LIFE guards, high-damage death and deferred SetUnitState', 'Native A1DA hero-only event registration existing nonillusion versus future enter-region illusions, strict900center distance35percent binary32 rounding and multiple-source overlap', 'Native UnitRemoveBuffs(false,true) negative polarity plus explicitDU1 cleanup and UnsummonTarget timed DestroyEffect visual/audio']
    borrowed.update({'autoLifeThresholdHundredths': integer(require_match(bodies['D94'], r'UNIT_STATE_LIFE\)<(\d+)')[1], 100), 'activeKey': integer(require_match(bodies['D94'], r'SCI\(SFI,(\d+),DC1\)')[1]), 'cooldownKey': integer(require_match(bodies['D94'], r'SCI\(SFI,(\d+),70-10\*SUI\)')[1]), 'doomBuff': shield['doomBuff'], 'cleanse': cleanse, 'effect': original_effect(combat, require_match(bodies['D94'], r'U5I\("([^"]+)",SFI,"([^"]+)"')[1], require_match(bodies['D94'], r'U5I\("([^"]+)",SFI,"([^"]+)"')[2]), 'guard': {'strictLifeThresholdHundredths': integer(require_match(bodies['QGI'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100), 'deferredDelayUs': 0, 'lifeCap': 'UNIT_STATE_MAX_LIFE', 'source': ['QGI', 'QFI', 'QEI']}, 'scepter': {'ability': upgraded['id'], 'bookAbility': book_id, 'bookFields': book, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'itemIds': sorted(set(items)), 'radius': integer(require_match(bodies['D94'], r'QLI\(SFI,P7I\)<(\d+)')[1]), 'strictRange': True, 'redirectBasisPoints': integer(require_match(bodies['D94'], r'QGI\(SFI,GetEventDamage\(\)\*([\d.]+)\)')[1], 10000), 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'variants': [upgraded], 'simulationProfile': {'damage': 'source-double-QGI-before-real-LIFE-subtraction-then-next50ms-deferred-zero-timers', 'auto': 'pre-LIFE-strict400-no-current-trigger-retroactive-conversion', 'scepter': 'current-equipment-hero-only-strict90035percent-QGI-both-not-recursive-damage', 'nativeObserved': False}, 'scriptFunctions': ['D94', 'D84', 'D74', 'DB4', 'D61', 'D64', 'D54', 'DC4', 'MS1', 'QGI', 'QFI', 'QEI', 'SCI', 'SBI', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': borrowed_checks})
    from hero_data import build_hero
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Udea' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Abaddon scene tavern changed')
    specification = {'key': 'abaddon', 'id': 'Udea', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Udea']['Buttonpos'].split(',')]}
    hero = build_hero(combat, specification)
    roots = declared_resources(combat, [hero, abilities])
    models = {value for value in roots if value.endswith('.mdx')}
    explicit_sounds = original_sounds(combat, combat.tables['UnitUI']['Udea']['unitSound'], models)
    roots.update(declared_resources(combat, explicit_sounds))
    closure = resource_closure(combat, roots)
    return {'heroSpec': specification, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Udea']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['Udea'], 'nativeGraphics': combat.tables['UnitUI']['Udea'], 'sequences': original_effect(combat, hero['model'])['nativeSequences']}, 'sourceObjects': {'unitOverridesPresent': combat.store.contains('war3map.w3u'), 'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}, 'mapSha256': combat.store.archives[0].sha256}, 'cleanse': cleanse, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'resourceClosure': closure, 'nativeRuntimeObserved': False, 'pendingNativeChecks': coil_checks + shield_checks + frost_checks + borrowed_checks}
