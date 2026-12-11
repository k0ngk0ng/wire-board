import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Omniknight original source changed: ' + pattern)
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
                raise ValueError('Omniknight original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Omniknight original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    if row.get('Specialart'):
        result['retaliationEffect'] = original_effect(combat, row['Specialart'], row.get('Specialattach', 'origin'))
    return result


def build_omniknight(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['L13', 'LO3', 'L23', 'LI3', 'Purification_RawCode', 'P6I', 'RKI', 'CA1', 'CI1', 'QDI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Harf']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in ability['nativeFields']['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    purification = abilities['A08N']
    healing = require_match(bodies['L23'], r'set JO=(\d+)\*GetUnitAbilityLevel\(GetTriggerUnit\(\),\((\d+)\)\)')
    if rawcode(healing[2]) != purification['id'] or rawcode(require_match(bodies['Purification_RawCode'], r'return (\d+)')[1]) != purification['id']:
        raise ValueError('Omniknight original Purification registration changed')
    radius = require_match(bodies['L23'], r'GroupEnumUnitsInRange\(Z51,x,y,(\d+)\+(\d+),QL1\)')
    marker = require_match(bodies['L13'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)!=(\d+)')
    for level in purification['levels']:
        level.update({'healHundredths': integer(healing[1], 100) * level['rank'], 'damageHundredths': integer(healing[1], 100) * level['rank']})
    purification_checks = ['Native AUfa primary friend/self/neutral/air/mechanical/ward/structure and B014immunity admission before JASS effect', 'Native AUfa Ufa1armor-duration20ms versus HeroDur/Dur20msretaliation, absent Ufa2DataBarmor default and BUfa target/special effect lifecycle', 'Native strict current LIFEgreater1heal and maximum-LIFE clamp before285center/collision group, exact A04Rlevel!=1including2and dead/hidden/ancient/air enumeration', 'Native P6I3ATTACK_TYPE_HERO DAMAGE_TYPE_MAGIC attack/ranged true versus armor/hero-resistance/B014/true-invulnerability defenses and event ordering', 'Native ResurrectTarget2367msstand and Arthas500msnormal spell cast timing, original sound and simultaneous20mscarrier visual lifecycle']
    purification.update({'target': 'unit', 'kind': 'active', 'healingLifeThresholdHundredths': integer(require_match(bodies['L23'], r'GetUnitState\(GetSpellTargetUnit\(\),UNIT_STATE_LIFE\)>(\d+) then')[1], 100), 'healingComparison': 'strictlyGreater', 'scriptRadius': integer(radius[1]) + integer(radius[2]), 'excludedMarker': rawcode(marker[1]), 'excludedMarkerLevel': integer(marker[2]), 'scriptRequiresAlive': 'UNIT_TYPE_DEAD' in bodies['L13'], 'scriptRequiresVisibility': 'IsUnitVisible' in bodies['L13'], 'nativeDamageProfile': {'p6iMode': integer(require_match(bodies['LO3'], r'P6I\(GetTriggerUnit\(\),GetEnumUnit\(\),(\d+),JO\)')[1]), 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'nativeArmorDurationMs': integer(purification['nativeFields']['DataA1'], 1000), 'nativeArmorBonusFieldPresent': 'DataB1' in purification['nativeFields'], 'nativeArmorBonusHundredths': integer(purification['nativeFields'].get('DataB1', 0), 100), 'nativeMetadata': {key: combat.tables['AbilityMetaData'][key] for key in ['Ufa1', 'Ufa2']}, 'buff': buff_data(combat, purification['nativeFields']['BuffID1']), 'effect': original_effect(combat, combat.ability_func['A08N']['TargetArt']), 'simulationProfile': {'healing': 'strict-current-life-greater100hundredths-then-maximum-life-cap', 'collateral': 'literal-L13nonstructure-enemy-exact-marker-level-not-one285fixed256-center', 'carrier': 'DataA20ms-BUfa-no-present-DataB-armor-normalized-zero-next50ms-expiry', 'primary': 'declared-visible-friend-self-neutral-native-class-vulnerable-nonmagicimmune', 'missingArmorDefaultObserved': False, 'nativeObserved': False}, 'scriptFunctions': ['L13', 'LO3', 'L23', 'LI3', 'Purification_RawCode', 'P6I'], 'pendingNativeChecks': purification_checks})
    repel = abilities['A08V']
    repel_buffs = repel['nativeFields']['BuffID1'].split(',')
    repel_checks = ['Native Aams missing DataA/B/C/Ddefaults, B014versus Bam2variant selection, immunity activation and same-frame defensive admission', 'Native Aams friend/enemy/neutral/invulnerable and already-magicimmune target admission from air,ground,vuln,invu without affiliation flags', 'Native Aams cleanse/dispelling positive and negative effects including ANbrB00Gversus scripted private state; no broad clearing is assumed', 'Native B0146000through12000msduration, refresh/overlap, purge/death/removed-handle ordering and DivineShieldTarget origin birth900stand700death700/audio']
    repel.update({'target': 'unit', 'kind': 'active', 'buff': buff_data(combat, repel_buffs[0]), 'alternateBuff': buff_data(combat, repel_buffs[1]), 'nativeMetadata': {key: combat.tables['AbilityMetaData'][key] for key in ['Ams1', 'Ams2', 'Ams3', 'Ams4']}, 'simulationProfile': {'mode': 'declared-primary-B014-normalized-common-magic-immunity-only', 'admission': 'declared-visible-any-faction-native-class-including-invulnerable-no-extra-magicimmune-veto', 'overlap': 'single-target-B014-latest-cast-token-captured-duration', 'expiry': 'first50ms-frame-at-or-after-integer-deadline-caster-death-independent', 'cleansesPrivateState': False, 'alternateModeObserved': False, 'cleanseObserved': False, 'nativeObserved': False}, 'scriptFunctions': ['RKI'], 'pendingNativeChecks': repel_checks})
    degen = abilities['A06A']
    for level in degen['levels']:
        rank = str(level['rank'])
        level.update({'moveSlowBasisPoints': -integer(degen['nativeFields']['DataA' + rank], 10000), 'attackSlowBasisPoints': -integer(degen['nativeFields']['DataB' + rank], 10000)})
    degen_checks = ['Native AOae350center/collision range, negative movement and attack speeds and strongest same-B01Boverlap/level-change behavior', 'Native AOaetarget classification for air/ground/mechanical/ancient/hidden/magicimmune/invulnerable versus absent structure/ward flags', 'Native aura acquisition pulse/linger after range-exit or source-death, purge and reapplication deadline; normalized50msno-linger profile remains declared', 'Native DegenAura origin caster birth33stand1334death500 versus B01BGeneralAuraTarget origin stand2167death334 and original sound']
    degen.update({'target': 'passive', 'kind': 'passive', 'buff': buff_data(combat, degen['nativeFields']['BuffID1']), 'effect': original_effect(combat, combat.ability_func['A06A']['Targetart'], combat.ability_func['A06A']['Targetattach']), 'simulationProfile': {'membership': 'declared50ms-fixed256-center-source-alive-no-linger', 'stacking': 'strongest-living-in-range-same-B01Bsingle-shared-slow', 'immunity': 'declared-native-target-flags-no-extra-magicimmune-veto-native-admission-pending', 'visuals': 'separate-original-caster-aura-and-recipient-buff', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': degen_checks})
    guardian = abilities['A0ER']
    hero_number = str(int.from_bytes(b'Harf', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][upgrade_id]
    if replacement['code'] != 'ANeg' or any(replacement[key + '1'] != guardian['id'] + ',A2S8' for key in ['DataC', 'DataD', 'DataE', 'DataF']):
        raise ValueError('Omniknight original direct Scepter replacement changed')
    upgraded_id = replacement['DataC1'].split(',')[1]
    upgraded = combat.ability(upgraded_id)
    for spell in [guardian, upgraded]:
        for level in spell['levels']:
            rank = str(level['rank'])
            level.update({'armorHundredths': integer(spell['nativeFields']['DataB' + rank], 100), 'hpRegenHundredths': integer(spell['nativeFields']['DataC' + rank], 100)})
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    guardian_checks = ['Native ANbrDataB1000armor/DataC25regeneration and absent DataA1through3default versus ordinary physical armor formula, magic/pure/true-invulnerability interaction', 'Native600base versus99999Scepter captured friend/self/neutral class membership and structure/invulnerable/magicimmune/ward admission', 'Native B00Gsingle-buff overlap ranks/sources/refresh priority, purge/death/removed-target ordering and persistence after caster death or range-exit', 'Native direct A2S7ANegDataC/D/E/F1A0ER,A2S8current-rank replacement and6/7/8versus8/9/10seconds', 'Native spell,slamArthas fallback, DivineRing267msstand and ResurrectCaster4567msbirth-only persistent buff lifecycle/audio']
    guardian.update({'target': 'none', 'kind': 'active', 'buff': buff_data(combat, guardian['nativeFields']['BuffID1']), 'casterEffect': original_effect(combat, combat.ability_func['A0ER']['Casterart']), 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'targetTypes': upgraded['nativeFields']['targs1'].split(','), 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'statMechanism': 'native-plus1000armor-plus25hp-per-second', 'membership': 'declared-captured-at-cast-friendly-self-neutral-native-class-no-extra-magicimmune-veto', 'stacking': 'single-target-B00G-latest-cast-token-captured-stats-and-duration', 'lifecycle': 'target-buff-presence-deadline-death-removed-handle-independent-of-caster-life-and-distance', 'nativeObserved': False}, 'scriptFunctions': ['EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': guardian_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Harf' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Omniknight original tavern changed')
    profile = combat.func['Harf']
    graphics = combat.tables['UnitUI']['Harf']
    return {'heroSpec': {'key': 'omniknight', 'id': 'Harf', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Harf']['Propernames'].split(',')], 'vertexColor': [integer(graphics[channel]) for channel in ['red', 'green', 'blue']], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': profile, 'nativeGraphics': graphics, 'sequences': original_effect(combat, combat.unit('Harf')['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': purification_checks + repel_checks + degen_checks + guardian_checks}
