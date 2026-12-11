import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Shadow Fiend original source changed: ' + pattern)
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
                raise ValueError('Shadow Fiend original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Shadow Fiend original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin') or 'origin'))
    return result


def native_sound(combat, label, table, looping):
    source = 'UI\\SoundInfo\\' + table + '.slk'
    row = slk(combat.read(source))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',') if name and name != '_']
    return {'paths': paths, 'source': {'label': label, 'labelSource': source, 'labelFields': row, 'looping': looping, 'is3d': 'WANT3D' in row.get('Flags', ''), 'volume': integer(row['Volume']), 'nativeRuntimeObserved': False}}


def build_shadow_fiend(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['Shadowraze_RawCode1', 'Shadowraze_RawCode2', 'Shadowraze_RawCode3', 'QX4', 'QY4', 'QJ4', 'QK4', 'LA1', 'QL4', 'NL', 'QM4', 'QN4', 'QP4', 'LB1', 'QQ4', 'QU4', 'UI4', 'U14', 'UO4', 'U24', 'LC1', 'U34', 'U54', 'U64', 'U84', 'U94', 'L91', 'IJ1', 'ID1', 'IC1', 'NKI', 'NYI', 'NXI', 'M7I', 'EF1', 'ED1']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Nfir']['heroAbilList'].split(',')
    skills = ['A0EY', 'A0BR', 'A0FU', 'A29J']
    if set(raw_skills) != set(skills + ['A0NR']):
        raise ValueError('Shadow Fiend original learned abilities changed')
    raze_ids = [rawcode(require_match(bodies['Shadowraze_RawCode' + str(index)], r'return (\d+)')[1]) for index in range(1, 4)]
    auxiliary = [{'command': index + 4, 'abilityId': ident, 'rankSlot': 0, 'cooldownSlot': index + 4} for index, ident in enumerate(raze_ids[1:], 1)]
    abilities = {ident: combat.ability(ident) for ident in skills + raze_ids[1:]}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in ability['nativeFields']['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    raze_damage = require_match(bodies['QJ4'], r'UnitDamageTarget\(GetTriggerUnit\(\),GetEnumUnit\(\),(\d+)\+(\d+)\*GetUnitAbilityLevel')
    marker = require_match(bodies['QY4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)!=(\d+)')
    pillar_id = rawcode(require_match(bodies['QK4'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),x,y,0\)')[1])
    pillar = combat.unit(pillar_id)
    pillar['timedLifeMs'] = integer(require_match(bodies['QK4'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000)
    pillar['nativeSequences'] = original_effect(combat, pillar['model'])['nativeSequences']
    raze_checks = ['Native Aroa/ANht/ANbrnone-target10mscarriers with absent native bonus fields, current-facing670mscast point and independent three cooldowns', 'Native QK4275center/collision boundaries, current-ability damage rank and exact A04Rlevel!=1without added alive/visibility/organic/air filters', 'Native ATTACK_TYPE_NORMAL DAMAGE_TYPE_DEATH true-attack false-ranged magic admission and event/kill credit behavior versus magic immunity and true invulnerability', 'Native e006Dark Pillar2secondtimed-life/3000msdeath and AnimateDeadTarget2333msbirth-only model scale1.5/lifecycle/audio']
    for ident in raze_ids:
        spell = abilities[ident]
        for level in spell['levels']:
            level['damageHundredths'] = integer(raze_damage[1], 100) + integer(raze_damage[2], 100) * level['rank']
        number = str(int.from_bytes(ident.encode(), 'big'))
        distance = require_match(bodies['QK4'], r'GetSpellAbilityId\(\)==\(' + number + r'\)then\nset x=GetUnitX\(SFI\)\+(\d+)\*Cos')
        spell.update({'target': 'none', 'kind': 'active', 'distance': integer(distance[1]), 'scriptRadius': integer(require_match(bodies['QK4'], r'GroupEnumUnitsInRange\(Z51,x,y,\((\d+)\),QL1\)')[1]), 'excludedMarker': rawcode(marker[1]), 'excludedMarkerLevel': integer(marker[2]), 'scriptRequiresAlive': 'IsUnitAlive' in bodies['QY4'], 'scriptRequiresVisibility': 'IsUnitVisible' in bodies['QY4'], 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_DEATH', 'attack': True, 'ranged': False}, 'proxy': pillar, 'effect': original_effect(combat, pillar['model']), 'simulationProfile': {'geometry': 'current-milliradian-facing-quantized-fixed256-cartesian-offset275center', 'commands': 'three-original-abilities-common-learned-slot0-independent-cooldown-slots0-5-6', 'carrier': 'declared-no-extra-native-none-target-bonus20hz-sampled-carrier-profile', 'nativeObserved': False}, 'scriptFunctions': ['QX4', 'QY4', 'QJ4', 'QK4', 'QL4'], 'pendingNativeChecks': raze_checks})
    necromastery = abilities['A0BR']
    effect_id = rawcode(require_match(bodies['U34'], r'local integer QT4=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    effect_row = combat.tables['AbilityData'][effect_id]
    caps = [integer(value) for value in re.findall(r'set U44=(\d+)', bodies['U34'])]
    for level, maximum in zip(necromastery['levels'], caps):
        level['maximumSouls'] = maximum
    travel_call = require_match(bodies['U54'], r'IJ1\(GetTriggerUnit\(\),P7I,(\d+),"U34",(\d+),(\w+)\)')
    soul_proxy = combat.unit(rawcode(travel_call[1]))
    soul_proxy['nativeSequences'] = original_effect(combat, soul_proxy['model'])['nativeSequences']
    death_effect_path = require_match(bodies['U54'], r'DestroyEffect\(AddSpecialEffect\("([^"]+)"')[1]
    soul_checks = ['Native AIdelearnedA0BRaddsA0CQANeglevel1but710initialzero, native37levelDataBflat-attack bonus and level clamp/defaults', 'Native U84direct ability-bearing killer versus exact e00Cowner current hero, direct-only victim-illusion exclusion, denies/wards/structures and no-reward/null killing handles', 'Native IJ1h0CRvictim-owner500speed30mspost-move-step arrival, current target motion and IC1dead/removed cancellation without IM1disjoint, source corpse handle lifetime', 'Native U34current rank/current effect level at arrival, hero12versus unit1cap15-22-29-36 and concurrent flight/death ordering', 'Native U64floor-native-level-half-plus-one and old710counter lost-level Requiem geometry, first death without a710write and overlapping delayed incoming souls', 'Native AvengerMissile65height1.25scale birth333stand1600death2333 versus immediate-destroy ZigguratMissile and original engineering-tooltip37levels']
    necromastery.update({'target': 'passive', 'kind': 'passive', 'effectAbility': effect_id, 'initialNativeLevel': 1, 'initialSavedLevel': 0, 'savedLevelKey': integer(require_match(bodies['U34'], r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]), 'heroSouls': integer(re.findall(r'set QT4=QT4\+(\d+)', bodies['U34'])[-1]), 'unitSouls': integer(re.findall(r'set QT4=QT4\+(\d+)', bodies['U34'])[0]), 'statsDisplayCaps': [integer(value) for value in re.findall(r'set UB4=(\d+)', bodies['U94'])], 'nativeEffectFields': effect_row, 'nativeEffectFunctions': combat.ability_func[effect_id], 'damageBonusesHundredths': [integer(effect_row.get('DataB' + str(level), 0), 100) for level in range(1, integer(effect_row['levels']) + 1)], 'levelDescriptions': [clean(value) for value in re.findall(r'"([^"]*)"', combat.ability_strings[effect_id]['Ubertip'])], 'effectName': clean(re.findall(r'"([^"]*)"', combat.ability_strings[effect_id]['Tip'])[0]), 'ownerCreditProxyType': rawcode(require_match(bodies['U54'], r'GetUnitTypeId\(P7I\)==(\d+)')[1]), 'directVictimIllusionExcluded': 'IsUnitIllusion(GetTriggerUnit())==false' in bodies['U84'].partition('elseif')[0], 'proxyVictimIllusionExcluded': 'IsUnitIllusion' in bodies['U84'].partition('elseif')[2].partition('endif')[0], 'requiresEnemyKill': 'IsUnitEnemy' in bodies['U84'], 'deathRetention': 'floor-native-level-half-plus-one', 'travel': {'periodUs': integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'speed': integer(travel_call[2]), 'proxy': soul_proxy, 'effect': original_effect(combat, soul_proxy['model']), 'deathEffect': original_effect(combat, death_effect_path), 'proxyOwnedByVictim': 'CreateUnit(GetOwningPlayer(P7I)' in bodies['IJ1'], 'disjointable': travel_call[3] == 'true', 'movesBeforeArrivalCheck': bodies['ID1'].index('call SetUnitX') < bodies['ID1'].index('elseif UTI'), 'readsCurrentRankAtArrival': 'GetUnitAbilityLevel(P7I,' in bodies['U34']}, 'simulationProfile': {'counter': 'native-A0CQlevel-souls-plus-one-and-separate710saved-level', 'credit': 'direct-native-A0BRkiller-or-exact-e00C-ownerActor-current-hero-not-arbitrary-creditHero', 'travel': 'logical30000us-15world-unit-postmove-homing-steps-on50ms-frames-current-rank-arrival', 'death': 'retain-floor-native-level-half-plus-one-then-fire-floor-lost710levels-half-no-cripple', 'nativeObserved': False}, 'scriptFunctions': ['QL4', 'U34', 'U54', 'U64', 'U84', 'U94', 'L91', 'IJ1', 'ID1', 'IC1', 'NKI', 'NYI', 'NXI'], 'pendingNativeChecks': soul_checks})
    presence = abilities['A0FU']
    for level in presence['levels']:
        rank = str(level['rank'])
        level.update({'armorHundredths': integer(presence['nativeFields']['DataA' + rank], 100), 'heroLingerMs': integer(presence['nativeFields']['HeroDur' + rank], 1000), 'unitLingerMs': integer(presence['nativeFields']['Dur' + rank], 1000)})
    presence_checks = ['Native AHad900center/collision range and enemy air/ground/invulnerable/mechanical/ancient/hidden/magicimmune versus absent structure/ward admission', 'Native AHadHeroDur2s/Dur4sactual acquisition-refresh/linger/last-refresh/death and dispel behavior versus declared last50msmembership retention profile', 'Native same-B03Rstrongest negative armor across ranks/owners/lingering source and all-unit ordinary armor calculation', 'Native ObsidianRegenAura origin caster birth33stand1334death500 versus GeneralAuraTarget origin stand2167death334 and original audio']
    presence.update({'target': 'passive', 'kind': 'passive', 'effect': original_effect(combat, combat.ability_func['A0FU']['Targetart'], combat.ability_func['A0FU']['Targetattach']), 'buff': buff_data(combat, presence['nativeFields']['BuffID1']), 'simulationProfile': {'membership': 'declared50msfixed256-center-native-class-source-alive-refresh', 'retention': 'declared-HeroDur2seconds-or-Dur4seconds-from-last-membership-refresh-native-linger-pending', 'stacking': 'single-B03Rstrongest-active-or-retained-owner', 'immunity': 'declared-native-target-flags-no-extra-magicimmune-veto', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': presence_checks})
    requiem = abilities['A29J']
    projectile_id = rawcode(require_match(bodies['QN4'], r'UnitAddAbility\(bj_lastCreatedUnit,(\d+)\)')[1])
    projectile_row = combat.tables['AbilityData'][projectile_id]
    projectile_functions = combat.ability_func[projectile_id]
    proxy = combat.unit(rawcode(require_match(bodies['QN4'], r'CreateNUnitsAtLoc\(1,(\d+),')[1]))
    proxy['timedLifeMs'] = integer(require_match(bodies['QN4'], r'UnitApplyTimedLifeBJ\(([\d.]+),')[1], 1000)
    line_levels = [{'rank': rank, 'damageHundredths': integer(projectile_row['DataA' + str(rank)], 100), 'initialRadius': integer(projectile_row['Area' + str(rank)]), 'finalRadius': integer(projectile_row['DataD' + str(rank)])} for rank in range(1, 4)]
    cripple_ids = [rawcode(require_match(bodies[name], r'UnitAddAbility\(bj_lastCreatedUnit,(\d+)\)')[1]) for name in ['UI4', 'U14', 'UO4']]
    if len(set(cripple_ids)) != 1:
        raise ValueError('Shadow Fiend original nested Cripple abilities changed')
    cripple_id = cripple_ids[0]
    cripple_row = combat.tables['AbilityData'][cripple_id]
    cripple_marker = require_match(bodies['QU4'], r'GetUnitAbilityLevelSwapped\((\d+),GetFilterUnit\(\)\)==(\d+)')
    requiem_checks = ['Native AIha1000msdata cast plus670mshero cast point/effect/endcast/stop/stun order and UndeadDissipate audio timing', 'Native QN4base-A29J-only gate,710saved-level/2integer line count and i*(360/n)integer angle versus JASSreal trig/default zero division with zero lines', 'Native e00C2secondvictim/owner player creation, A0HGcurrent rank, fifty-unit aim, invulnerability/pathing/Aloc and exact-source soul credit', 'Native AUcs700speed900distance75-125initial400-450finalcone widths, unit collision/motion/cap99999enumeration and per-line organic/air/ward/structure/immunity filters', 'Native U24QU4nested700-400-200visible-alive-exact-marker/SpinWeb filter and three identical victim-owned A0HHrequests versus one25move50base-damageB04Qfive-second refresh', 'Native Acriabsent attack-speed default, primary spell-block/admission, dispel/overlap, green damage versus base damage and PossessionTarget overhead/BanishLoop lifecycle', 'Native deathU64free-QN4only-no-U24/cooldown/mana and after-death projectile execution, first710initialization and resurrection ordering', 'Native unused A0HE/A1MPrelated records and no NfirScepter replacement branch; original HeroFlameLord spell,slam fallback and UndeadDissipatebirth3333render lifecycle']
    requiem.update({'target': 'none', 'kind': 'active', 'lineCounterDivisor': integer(require_match(bodies['QN4'], r'set QT4=QT4/(\d+)')[1]), 'integerAngleNumeratorDegrees': integer(require_match(bodies['QN4'], r'I2R\(QR4\)\*\((\d+)/QT4\)')[1]), 'aimDistance': integer(require_match(bodies['QN4'], r'M7I\(BFO,([\d.]+),')[1]), 'projectileAbility': projectile_id, 'proxy': proxy, 'projectile': {'nativeFields': projectile_row, 'nativeFunctions': projectile_functions, 'speed': integer(projectile_functions['Missilespeed']), 'distance': integer(projectile_row['DataC1']), 'maximumDamageHundredths': integer(projectile_row['DataB1'], 100), 'targetTypes': projectile_row['targs1'].split(','), 'levels': line_levels, 'effect': original_effect(combat, projectile_functions['Missileart']), 'nativeMetadata': {key: combat.tables['AbilityMetaData'][key] for key in ['Ucs1', 'Ucs2', 'Ucs3', 'Ucs4']}}, 'cripple': {'ability': cripple_id, 'nativeFields': cripple_row, 'groupRadii': [integer(value) for value in re.findall(r'GroupEnumUnitsInRangeOfLoc\(Z51,BFO,(\d+),', bodies['U24'])], 'moveSlowBasisPoints': integer(cripple_row['DataA1'], 10000), 'damageReductionBasisPoints': integer(cripple_row['DataC1'], 10000), 'attackSlowFieldPresent': 'DataB1' in cripple_row, 'durationMs': integer(cripple_row['HeroDur1'], 1000), 'proxyOwnedByVictim': all('GetOwningPlayer(GetEnumUnit())' in bodies[name] for name in ['UI4', 'U14', 'UO4']), 'excludedMarker': rawcode(cripple_marker[1]), 'excludedMarkerLevel': integer(cripple_marker[2]), 'excludedUnitType': rawcode(require_match(bodies['QU4'], r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')[1]), 'requiresAlive': 'IsUnitAliveBJ' in bodies['QU4'], 'requiresVisibility': 'IsUnitVisible' in bodies['QU4'], 'targetTypes': cripple_row['targs1'].split(','), 'buff': buff_data(combat, cripple_row['BuffID1']), 'soundKey': 'shadowFiendCripple'}, 'deathAppliesCripple': 'U24' in bodies['U64'], 'scepterAvailable': str(int.from_bytes(b'Nfir', 'big')) in bodies['EF1'], 'recognizedLegacyAbility': 'A1MP', 'soundKey': 'shadowFiendRequiem', 'simulationProfile': {'timing': 'declared-normal-cast-pipeline670plus1000ms-no-channel-after-effect', 'geometry': 'floor-saved-native-level-half-lines-times-integer360overcount-angle-quantized-millionth-direction', 'waves': 'native-e00C-source50ms-swept-expanding-circle-front-each-line-own-hit-set-and-raw-damage-budget', 'cripple': 'literal-three-same-A0HHrequests-single-shared-B04Q2500move-minus5000base-damage5000ms-latest-token', 'death': 'QN4only-current-base-rank-no-cripple-no-normal-cost-or-cooldown', 'nativeObserved': False}, 'scriptFunctions': ['QM4', 'QN4', 'QP4', 'LB1', 'QQ4', 'QU4', 'UI4', 'U14', 'UO4', 'U24', 'LC1', 'U64'], 'pendingNativeChecks': requiem_checks})
    sounds = {'shadowFiendRequiem': native_sound(combat, combat.ability_func['A29J']['Effectsound'], 'AnimSounds', False), 'shadowFiendCripple': native_sound(combat, combat.ability_func[cripple_row['BuffID1']]['Effectsoundlooped'], 'AbilitySounds', True)}
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Nfir' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Shadow Fiend original tavern changed')
    return {'heroSpec': {'key': 'shadowFiend', 'id': 'Nfir', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Nfir']['Buttonpos'].split(',')], 'auxiliaryAbilities': auxiliary}, 'abilities': abilities, 'summonedUnits': {proxy['id']: proxy}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'properNames': [clean(value) for value in combat.strings['Nfir']['Propernames'].split(',')], 'nativeProfile': combat.func['Nfir'], 'nativeGraphics': combat.tables['UnitUI']['Nfir'], 'attributeAbility': {'id': 'A0NR', 'nativeFields': combat.tables['AbilityData']['A0NR'], 'nativeFunctions': combat.ability_func['A0NR']}, 'sequences': original_effect(combat, combat.unit('Nfir')['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'explicitSounds': sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': raze_checks + soul_checks + presence_checks + requiem_checks}
