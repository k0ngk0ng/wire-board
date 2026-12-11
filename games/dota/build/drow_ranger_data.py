import hashlib
import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Drow Ranger original script changed: ' + pattern)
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
                raise ValueError('Drow Ranger original effect sequence table is malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Drow Ranger original model has no sequences')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'soundEvents': sorted(sound_events(data)), 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    functions = combat.ability_func[ident]
    result = {'id': ident, 'nativeFields': functions}
    if functions.get('Buffart'):
        result['icon'] = combat.resource(functions['Buffart'])
    if functions.get('Targetart'):
        result.update(original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin')))
    return result


def build_drow_ranger(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['DE6', 'DD6', 'DC6', 'DB6', 'DA6', 'D96', 'DF6', 'CA1', 'RKI', 'CI1', 'PTI', 'PUI', 'UPI', 'N1I', 'URI', 'RJI', 'D76', 'D46', 'D86', 'D26', 'DO6', 'D36', 'DO1', 'IC1', 'EF1', 'IA1', 'main', 'QNI', 'S0I', 'NTI', 'NSI']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A026', 'A2WF', 'A2O2', 'A0VC']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeRuntimeObserved': False})
    frost = abilities['A026']
    row = combat.tables['AbilityData']['A026']
    functions = combat.ability_func['A026']
    for level in frost['levels']:
        suffix = str(level['rank'])
        level.update({'moveSlowBasisPoints': integer(row['DataB' + suffix], 10000), 'attackSlowBasisPoints': integer(row.get('DataC' + suffix, 0), 10000), 'bonusDamage': integer(row.get('DataA' + suffix, 0)), 'unitDurationMs': integer(row['Dur' + suffix], 1000)})
    frost_checks = ['Native AHca manual versus automatic order event, attack readiness, turn/backswing, mana phase and cancellation semantics', 'Native AHca target admission, spell immunity/ethereal/invulnerable/ancient/mechanical units, orb/buff-placer priority and stack flags7', 'Native AHca missing DataA/DataC defaults, physical armor/evasion/high-ground/miss/disjoint ordering and rank read at release versus impact', 'Native BHca/Bcsd hero/nonhero durations, stacking/purge and NagaColdArrowMissile original1500speed/0.15arc pixel/audio lifecycle']
    frost.update({'target': 'unit', 'kind': 'active', 'attackModifier': True, 'order': 'coldarrowstarg', 'orderId': 852243, 'animation': functions['Animnames'], 'projectile': {**original_effect(combat, functions['Missileart']), 'speed': integer(functions['Missilespeed']), 'arcBasisPoints': integer(functions['Missilearc'], 10000), 'homing': functions['MissileHoming'] == '1'}, 'buffIds': row['BuffID1'].split(','), 'buffs': [buff_data(combat, ident) for ident in row['BuffID1'].split(',')], 'nativeStackFlags': [integer(row['DataD' + str(rank)]) for rank in range(1, 5)], 'autocast': {'onOrder': 'coldarrows', 'offOrder': 'uncoldarrows', 'onOrderId': 852244, 'offOrderId': 852245, 'activateIcon': combat.resource(functions['Art']), 'deactivateIcon': combat.resource(functions['Unart']), 'defaultEnabled': 'A026' in combat.tables['UnitAbilities']['Nbrn']['auto'].split(','), 'tooltip': clean(combat.ability_strings['A026']['Untip']), 'nativeOrderStatic': {'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'registration': ['0x6f22adaf', '0x6f22adc0', '0x6f22add1'], 'staticVerified': True, 'nativeObserved': False}}, 'simulationProfile': {'manual': 'native-attack-command-with-normal-attack-windup-and-readiness', 'automatic': 'ordinary-attack-release-modifier-with-single-mana-payment', 'slow': 'captured-release-rank-impact-only-movement-buff', 'missingNativeDefaults': 'zero-bonus-damage-and-zero-attack-slow-pending-native', 'orbPriority': 'single-selected-hero-attack-modifier-native-item-orb-priority-pending', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': frost_checks})
    gust = abilities['A2WF']
    projectile_id = rawcode(require_match(bodies['DE6'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    projectile = combat.unit(projectile_id)
    projectile.update({'height': integer(combat.tables['UnitData'][projectile_id]['moveHeight']), 'nativeSequences': original_effect(combat, projectile['model'])['nativeSequences']})
    silence_id = rawcode(require_match(bodies['D96'], r'call IA1\(I01,(\d+)\)')[1])
    silence_row = combat.tables['AbilityData'][silence_id]
    push_formula = require_match(bodies['DA6'], r'local real DC1=\(([\d.]+)\+([\d.]+)\*SUI\)/\(([\d.]+)\)')
    period = integer(require_match(bodies['DE6'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    for level in gust['levels']:
        level.update({'silenceMs': integer(silence_row['HeroDur' + str(level['rank'])], 1000), 'unitSilenceMs': integer(silence_row['Dur' + str(level['rank'])], 1000), 'pushDurationMs': integer(push_formula[1], 1000) + integer(push_formula[2], 1000) * level['rank']})
    camera = require_match(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    radius = require_match(bodies['DD6'], r'GroupEnumUnitsInRange\(g2,x,y,(\d+)\+(\d+),')
    distance = require_match(bodies['DB6'], r'local real d=RMaxBJ\((\d+),(\d+)\*\(1-IT3/(\d+)\)\)')
    marker = rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    blocked = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])]
    blocked_flag = integer(require_match(bodies['RKI'], r'\(\((\d+)\)\)\)\)==1')[1])
    gust_checks = ['Native ANcl legal point order, no-damage wave unit sight/model/lifetime,20ms timer phase and float32 direction/endpoints', 'Native CA1 enumeration geometry275, hidden/air/mechanical/organic/ancient/illusion eligibility and separate RKI gate', 'Native A2WG drunkenhaze proxy owned by victim, silence-only DataA8 defaults, cast point, channels/items/purge and exact B07V activation', 'Native DB6 wave-to-victim angle versus original-caster distance, DA6 current rank divisor, saved coordinates, overlapping SetUnitX/Y and clipping', 'Native strict snap-distance100, duplicate terminal enumeration, greater-than35 guard, victim death tree destruction and no source-death cancellation']
    gust.update({'target': 'point', 'kind': 'active', 'periodMs': period, 'stepWorld': integer(require_match(bodies['DD6'], r'set x=x\+(\d+)\*Cos')[1]), 'distanceWorld': integer(require_match(bodies['DE6'], r'GetUnitX\(P7I\)\+(\d+)\*Cos')[1]), 'snapDistanceWorld': integer(require_match(bodies['DD6'], r'QNI\(x,y,x2,y2\)<(\d+)')[1]), 'radius': integer(radius[1]) + integer(radius[2]), 'maximumEvaluations': integer(require_match(bodies['DD6'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'finalDuplicateEnumeration': bodies['DD6'].count('call ForGroup(g2,function DC6)') == 2, 'projectile': projectile, 'silence': {'ability': silence_id, 'nativeFields': silence_row, 'nativeFunctions': combat.ability_func[silence_id], 'buff': buff_data(combat, silence_row['BuffID1']), 'proxy': combat.unit(rawcode(require_match(bodies['D96'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])), 'proxyOwner': 'victim', 'order': require_match(bodies['D96'], r'IssueTargetOrder\(I01,"([^"]+)",P8I\)')[1]}, 'push': {'periodMs': integer(push_formula[3], 1000), 'baseDurationMs': integer(push_formula[1], 1000), 'perRankDurationMs': integer(push_formula[2], 1000), 'maximumDistanceWorld': integer(distance[2]), 'minimumDistanceWorld': integer(distance[1]), 'distanceDivisorWorld': integer(distance[3]), 'currentRankEachTick': 'GetUnitAbilityLevel(P7I,' in bodies['DA6'], 'directionOrigin': 'wave-at-impact', 'distanceOrigin': 'captured-caster-position', 'treeRadius': integer(require_match(bodies['DA6'], r'UPI\(GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+)\)')[1]), 'strictExpiration': 'if NPI>DC1' in bodies['DA6']}, 'excludedMarker': marker, 'allowedAncientTypes': ancient, 'blockedAbilityIds': blocked, 'blockedHashtableFlag': blocked_flag, 'clip': {'margin': integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]), 'simulationInitialPlayableArea': [integer(camera[index]) for index in range(1, 5)], 'sourceCameraBounds': [integer(camera[index]) for index in range(1, 5)], 'nativeInitialPlayableAreaObserved': False}, 'simulationProfile': {'wave': 'original20ms-timer-sampled-in50ms-frames-fixed256-after-each-step', 'enumeration': 'inclusive-unit-center-fixed256-radius', 'push': 'independent20ms-current-rank-saved-coordinates-no-orders-or-disable', 'silence': 'native-buff-timed-silence-only-hero-spells-channel-block-item-preserved', 'nativeObserved': False}, 'scriptFunctions': ['DE6', 'DD6', 'DC6', 'DB6', 'DA6', 'D96', 'DF6', 'CA1', 'RKI', 'CI1', 'PTI', 'PUI', 'UPI', 'N1I', 'URI', 'RJI'], 'pendingNativeChecks': gust_checks})
    aura = abilities['A2O2']
    formula = require_match(bodies['D46'], r'local real D56=JJ3\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    hero_aura_id = rawcode(require_match(bodies['D76'], r'call IA1\(I01,(\d+)\)')[1])
    active_id = rawcode(require_match(bodies['D46'], r'call UnitRemoveAbility\(I01,(\d+)\)')[1])
    aura_row = combat.tables['AbilityData'][hero_aura_id]
    for level in aura['levels']:
        level['agilityDamageBasisPoints'] = integer(formula[1], 10000) + integer(formula[2], 10000) * level['rank']
    aura_checks = ['Native AEfk zero damage/no projectile versus immediate D46 SPELL_EFFECT, original cooldown120seconds and no mana', 'Native global AEar ranged hero/all-unit target flags, invulnerable/structure/ward/illusion eligibility, strongest same BEar and aura linger', 'Native GetHeroAgi true truncation and JASS float32 coefficient/multiply/nearest-two R2I quantization including zero/greater-than46 native levels', 'Native D46 strict elapsed comparison,100ms phase, death removal/revive/ability removal/illusion real first learn and e01V persistent proxy ownership/lifecycle']
    aura.update({'target': 'none', 'kind': 'active', 'periodMs': integer(require_match(bodies['D76'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'activeDurationMs': integer(require_match(bodies['D46'], r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000), 'strictExpiration': 'if LVO<(TimerGetElapsed(M))' in bodies['D46'], 'roundingQuantum': 2, 'damageLevels': [integer(aura_row['DataA' + str(rank)]) for rank in range(1, integer(aura_row['levels']) + 1)], 'agilityFormula': {'baseBasisPoints': integer(formula[1], 10000), 'perRankBasisPoints': integer(formula[2], 10000), 'rounding': 'float32-each-operation-R2I-towards-zero-after-divide-by-two-plus-half', 'outOfRangeNativeLevel': 'clamp1-to46-pending-native'}, 'heroAura': {'id': hero_aura_id, 'nativeFields': aura_row}, 'activeAura': {'id': active_id, 'nativeFields': combat.tables['AbilityData'][active_id]}, 'proxy': combat.unit(rawcode(require_match(bodies['D76'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])), 'buff': buff_data(combat, aura_row['BuffID1']), 'realFirstLearnOnly': 'IsUnitIllusion(GetTriggerUnit())==false' in bodies['D86'], 'simulationProfile': {'poll': '100ms-native-phase-strict30second-expiry', 'damage': 'strongest-live-source-global-flat-native-AEar-level-clamped1-to46', 'linger': 'none-pending-native', 'nativeObserved': False}, 'scriptFunctions': ['D76', 'D46', 'D86', 'IC1', 'IA1'], 'pendingNativeChecks': aura_checks})
    marks = abilities['A0VC']
    bonus_id = rawcode(require_match(bodies['DO6'], r'call IA1\(P7I,(\d+)\)')[1])
    bonus_row = combat.tables['AbilityData'][bonus_id]
    for level in marks['levels']:
        level['agilityBonus'] = integer(bonus_row['DataA' + str(level['rank'])])
    marks_radius = require_match(bodies['DO6'], r'GroupEnumUnitsInRange\(g,GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\+(\d+),')
    if re.search(r'EE1==' + str(int.from_bytes(b'Nbrn', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Drow Ranger original Scepter support changed')
    marks_checks = ['Native A0VC/Aamk absent rank1-3 data defaults, A2NX hidden agility-only40/60/80 recomputation/illusion behavior and ability-remove ordering', 'Native DO1 exact425range/collision, invisible/illusion/ancient/structure/A04R exceptions and owner-dead condition absence', 'Native D26 every first rank learn including illusions,100ms timer phase, ability removal rank zero and applied rank update timing', 'Native Marksmanship icon states, learning grid, plain attribute ability identity and no EF1 Nbrn Scepter upgrade']
    marks.update({'target': 'passive', 'kind': 'passive', 'periodMs': integer(require_match(bodies['D26'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'radius': integer(marks_radius[1]) + integer(marks_radius[2]), 'bonusAbility': bonus_id, 'bonusNativeFields': bonus_row, 'excludedMarker': rawcode(require_match(bodies['DO1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': ancient, 'learnRegistration': 'rank-one-including-illusions', 'checksHiddenEnemies': 'IsUnitVisible' not in bodies['DO1'], 'checksOwnerAlive': 'IC1(P7I)' in bodies['DO6'], 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'Nbrn'}, 'simulationProfile': {'poll': '100ms-phase-from-first-learn-current-rank', 'attributes': 'applied-native-A2NX-agility-before-derived-damage-armor-and-IAS', 'missingA0VCDefaults': 'zero-native-base-attribute-bonus-pending-native', 'nativeObserved': False}, 'scriptFunctions': ['D26', 'DO6', 'D36', 'DO1', 'CI1', 'IC1', 'EF1', 'IA1'], 'pendingNativeChecks': marks_checks})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Nbrn' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Drow Ranger original tavern changed')
    hero = combat.unit('Nbrn')
    profile = combat.func['Nbrn']
    source_objects = {'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}, 'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    return {'heroSpec': {'key': 'drowRanger', 'id': 'Nbrn', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'appearance': {'properNames': [clean(value) for value in combat.strings['Nbrn']['Propernames'].split(',')], 'rawHeroAbilityOrder': combat.tables['UnitAbilities']['Nbrn']['heroAbilList'].split(','), 'nativeProfile': profile, 'nativeGraphics': combat.tables['UnitUI']['Nbrn'], 'sequences': original_effect(combat, hero['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'modelSoundEvents': {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources - before) if path.endswith('.mdx')}, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': frost_checks + gust_checks + aura_checks + marks_checks}
