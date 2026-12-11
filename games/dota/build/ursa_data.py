import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Ursa original script changed: ' + pattern)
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
                raise ValueError('Ursa original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Ursa original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    attachments = [row.get('Targetattach', 'origin')]
    for index in range(1, integer(row.get('Targetattachcount', 1))):
        attachments.append(row['Targetattach' + str(index)])
    result = {'id': ident, 'nativeFields': row, 'attachments': attachments}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], attachments[0]))
    return result


def damage_group(combat, helper, array, bodies):
    width = integer(require_match(bodies[helper], r'set EU1=(\d+)')[1]) + 1
    rows = sorted((integer(index), rawcode(value)) for index, value in re.findall(r'(?m)^set ' + array + r'\[(\d+)\]=(\d+)$', bodies['main']))
    if len(rows) != width or [index for index, _ in rows] != list(range(width)):
        raise ValueError('Ursa original damage bit group changed')
    bits = [{'bit': index, 'id': ident, 'damage': integer(combat.tables['AbilityData'][ident]['DataA1']), 'nativeFields': combat.tables['AbilityData'][ident]} for index, ident in rows]
    if any(bit['damage'] != 2 ** bit['bit'] for bit in bits):
        raise ValueError('Ursa original damage bit values changed')
    return {'helper': helper, 'array': array, 'width': width, 'mask': 2 ** width - 1, 'bits': bits, 'encoding': 'positive-input-low-bits-only-negative-or-zero-removes-group'}


def build_ursa(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['O24', 'O34', 'O44', 'JY1', 'O54', 'O74', 'O84', 'O94', 'JJ1', 'OA4', 'OB4', 'OE4', 'OF4', 'OG4', 'OH4', 'OV4', 'OW4', 'OX4', 'OZ4', 'JK1', 'G21', 'G41', 'E31', 'SCI', 'SBI', 'EF1', 'main', 'IA1', 'Q1I', 'NKI', 'NYI']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A03Y', 'A1P9', 'A2X2', 'A0LC']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    dispels = [rawcode(value) for value in re.findall(r'IB1==(\d+)', bodies['E31'])]
    shock = abilities['A03Y']
    row = combat.tables['AbilityData']['A03Y']
    for level in shock['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'moveSlowBasisPoints': integer(row['DataC' + suffix], 10000), 'attackSlowBasisPoints': integer(row.get('DataD' + suffix, 0), 10000)})
    shock_checks = ['Native AHtc target admission, ground/organic/ancient/immunity and385area versus collision/selection geometry', 'Native Thunder Clap damage type, slow application timing, purge/stacking and original4second expiration', 'Native WarStompCaster/StasisTotemTarget model scale, origin/overhead attachment and audio lifecycle']
    shock.update({'target': 'none', 'kind': 'active', 'animation': combat.ability_func['A03Y']['Animnames'], 'effect': original_effect(combat, combat.ability_func['A03Y']['Casterart'], combat.ability_func['A03Y']['Casterattach']), 'buff': buff_data(combat, row['BuffID1']), 'simulationProfile': {'damage': 'native-ahtc-standard-magic-profile', 'area': 'unit-center-integer-fixed256-radius', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': shock_checks})
    overpower = abilities['A1P9']
    ids = [rawcode(value) for value in re.findall(r'call IA1\(P7I,(\d+)\)', bodies['O34'])]
    if len(ids) != 3:
        raise ValueError('Ursa original Overpower ability group changed')
    speed_id, book_id, aura_id = ids
    effect_id = combat.tables['AbilityData'][book_id]['DataA1']
    effect_func = combat.ability_func[effect_id]
    for level in overpower['levels']:
        level['attacks'] = integer(require_match(bodies['O24'], r'local integer MKO=(\d+)\+SUI')[1]) + level['rank']
    overpower_checks = ['Native ANcl Overpower cast/980ms follow-through, animation/order preservation and effect/ability admission', 'Native AIas400percent stacking, global attack-speed ceiling and fourth/last ATTACKED interval capture', 'Native hidden Aspb AIde overhead effect activation/release and Aasl self B0CH buff', 'Native O24 attack-start, death, E31 dispel and strict-after1second recast watcher creation ordering']
    overpower.update({'target': 'none', 'kind': 'active', 'animation': combat.ability_func['A1P9']['Animnames'], 'durationMs': integer(require_match(bodies['O34'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'abilityIds': ids, 'attackBasisPoints': integer(combat.tables['AbilityData'][speed_id]['DataA1'], 10000), 'effectAbility': effect_id, 'effect': original_effect(combat, effect_func.get('TargetArt', effect_func.get('Targetart')), effect_func['Targetattach']), 'buff': buff_data(combat, combat.tables['AbilityData'][aura_id]['BuffID1']), 'nativeAbilities': {ident: {'fields': combat.tables['AbilityData'][ident], 'functions': combat.ability_func.get(ident, {})} for ident in ids + [effect_id]}, 'recastDetachAfterMs': integer(require_match(bodies['O34'], r'TimerGetElapsed\(M\)\)\+([\d.]+)')[1], 1000), 'recastDetachStrict': '>(LoadReal(LY,(S5I),(442)))' in bodies['O24'], 'consumedAt': 'ATTACKED-start-any-target', 'dispelAbilities': dispels, 'nativeFollowThroughMs': integer(combat.tables['AbilityData']['A1P9']['DataD1'], 1000), 'scriptFunctions': ['O24', 'O34', 'O44', 'JY1', 'E31'], 'pendingNativeChecks': overpower_checks})
    fury = abilities['A2X2']
    formula = require_match(bodies['OF4'], r'IMinBJ\(\((\d+)\+(\d+)\*SUI\),(\d+)\)')
    for level in fury['levels']:
        level['damageStep'] = integer(formula[1]) + integer(formula[2]) * level['rank']
    guard = require_match(bodies['OZ4'], r'SCI\(P7I,(\d+),([\d.]+)\)')
    count_key = integer(require_match(bodies['OF4'], r'LoadInteger\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)\)')[1])
    expiry = require_match(bodies['OF4'], r'SaveReal\(LY,\(GetHandleId\(P8I\)\),\((\d+)\),\(\(\(TimerGetElapsed\(M\)\)\+([\d.]+)\)')
    wound_effect = require_match(bodies['OF4'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    fury_checks = ['Native EVENT_UNIT_DAMAGED phase versus weapon damage capture and first-hit G41 application', 'Native independent310ms OA4 resets versus attack windups/Overpower overlap and global CS bonus target bleed', 'Native200ms SCI4274 and1second damage-watch timer/death/zero-damage source event ordering', 'Native shared per-target824/825 counters, first count2,15second strict-expiry plus1second polling and current-rank changes', 'Native EVENT_WIDGET_DEATH versus reincarnation, purge-independent wound and caster-death lifecycle', 'Native AIat CS bit ability stacking with crit/cleave/orbs and original overhead effect lifecycle']
    fury.update({'target': 'passive', 'kind': 'passive', 'nativeEvasionBasisPoints': [integer(combat.tables['AbilityData']['A2X2'].get('DataA' + str(rank), 0), 10000) for rank in range(1, 5)], 'registeredOnRealFirstLearnOnly': True, 'damageWatchMs': integer(require_match(bodies['OH4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'attackGuardMs': integer(guard[2], 1000), 'attackGuardNativeInteger': integer(guard[1]), 'temporaryDamageMs': integer(require_match(bodies['OB4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'woundDurationMs': integer(expiry[2], 1000), 'woundPollMs': integer(require_match(bodies['OF4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'strictExpiry': 'OD4<(TimerGetElapsed(M))' in bodies['OB4'], 'countNativeKey': count_key, 'expiryNativeKey': integer(expiry[1]), 'firstCount': integer(require_match(bodies['OF4'], r'SaveInteger\(LY,\(GetHandleId\(P8I\)\),\(' + str(count_key) + r'\),\((\d+)\)\)')[1]), 'damageCap': integer(formula[3]), 'damageBase': integer(formula[1]), 'damagePerRank': integer(formula[2]), 'damageGroup': damage_group(combat, 'G41', 'CS', bodies), 'effect': original_effect(combat, wound_effect[1], wound_effect[2]), 'simulationProfile': {'firstApplication': 'post-damage-watch-G41-no-extra-spell-damage', 'attackDamageCapture': 'existing-common-attack-release-profile', 'timers': 'native-duration-ceiled-to50ms-independent-reset-timers', 'nativeObserved': False}, 'scriptFunctions': ['OA4', 'OB4', 'OE4', 'OF4', 'OG4', 'OH4', 'OV4', 'OW4', 'OX4', 'OZ4', 'JK1', 'G41', 'SCI', 'SBI', 'main'], 'pendingNativeChecks': fury_checks})
    enrage = abilities['A0LC']
    coefficient = require_match(bodies['O54'], r'UNIT_STATE_LIFE\)\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    for level in enrage['levels']:
        level['currentHealthBasisPoints'] = integer(coefficient[1], 10000) + integer(coefficient[2], 10000) * level['rank']
    if re.search(r'EE1==' + str(int.from_bytes(b'Huth', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Ursa original Scepter support changed')
    buff_ids = combat.tables['AbilityData']['A0LC']['BuffID1'].split(',')
    observer = bodies['O94'].partition('then\n')[2].partition('endif')[0].strip()
    enrage_checks = ['Native Absk instant/no-order-interruption behavior, buff/effect timing, purge and15second expiration', 'Native JASS float32/R2I current-life arithmetic, low-nine-bit G21 overflow and all-spell-effect trigger ordering', 'Native empty O94 attack observer versus O54250ms timer and rank/health changes', 'Native BS AIat bonus versus CS group, item/critical/base-percent stacking and source damage capture', 'Native B02H/BEia status lifetime, dual-hand BloodlustTarget lifecycle and native death/reincarnation ordering', 'Native EF1 absence of Huth Scepter replacement versus modern Enrage damage reduction/status resistance']
    enrage.update({'target': 'none', 'kind': 'active', 'pollMs': integer(require_match(bodies['O74'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'refreshOnAnySpellEffect': True, 'attackObserverBodyEmpty': not observer, 'baseCoefficientBasisPoints': integer(coefficient[1], 10000), 'perRankCoefficientBasisPoints': integer(coefficient[2], 10000), 'buff': buff_data(combat, buff_ids[0]), 'secondaryBuffs': [buff_data(combat, ident) for ident in buff_ids[1:]], 'dispelAbilities': dispels, 'damageGroup': damage_group(combat, 'G21', 'BS', bodies), 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'Huth'}, 'simulationProfile': {'damageArithmetic': 'float32-current-life-times-float32-base-plus-per-rank-then-R2I-low-nine-bits', 'nativeObserved': False}, 'scriptFunctions': ['O54', 'O74', 'O84', 'O94', 'JJ1', 'G21', 'E31', 'EF1', 'main'], 'pendingNativeChecks': enrage_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Huth' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Ursa original tavern changed')
    profile = combat.func['Huth']
    return {'heroSpec': {'key': 'ursa', 'id': 'Huth', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['Huth']['Propernames'].split(',')], 'nativeProfile': profile}, 'sourceObjects': source_objects, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': shock_checks + overpower_checks + fury_checks + enrage_checks}
