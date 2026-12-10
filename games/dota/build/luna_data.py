import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Luna original script changed: ' + pattern)
    return match


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'attachment': clean(row.get('Targetattach', 'origin'))}
    for source, destination in [('Buffart', 'icon'), ('Targetart', 'model')]:
        if row.get(source):
            result[destination] = combat.resource(row[source])
    return result


def sequences(combat, model):
    data = combat.read(model)
    offset = 4
    result = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Luna original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                result[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    return result


def build_luna(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for ident, row in string_sections(combat.read('Units\\CommonAbility' + suffix + '.txt')).items():
            destination.setdefault(ident, row)
    names = ['XG3', 'XH3', 'XX3', 'XY3', 'XZ3', 'RKI', 'CI1', 'IC1', 'P6I', 'U4I', 'U5I', 'U6I', 'U7I', 'ED1', 'EF1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    skill_ids = ['A042', 'A041', 'A062', 'A054']
    abilities = {ident: combat.ability(ident) for ident in skill_ids}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
    beam = abilities['A042']
    row = combat.tables['AbilityData']['A042']
    functions = combat.ability_func['A042']
    for level in beam['levels']:
        level.update({'damage': integer(row['DataA' + str(level['rank'])]), 'stunMs': integer(row['HeroDur' + str(level['rank'])], 1000)})
    beam.update({'target': 'unit', 'kind': 'active', 'projectileSpeed': integer(functions['Missilespeed']), 'effect': {'model': combat.resource(functions['TargetArt']), 'attachment': clean(functions['Targetattach'])}, 'animation': clean(functions['Animnames']), 'soundLabel': functions['Effectsound'], 'stunBuff': 'BPSE', 'nativeStunBuffObserved': False, 'scriptFunctions': [], 'levelReadBy': ['XX3']})
    glaive = abilities['A041']
    attack = combat.tables['UnitWeapons']['E005']
    upgrade_id = rawcode(require_match(bodies['XG3'], r'SetPlayerTechResearched\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),6\)')[1])
    upgrade = combat.tables['UpgradeData'][upgrade_id]
    for level in glaive['levels']:
        amount = 6 if level['rank'] == 4 else level['rank']
        level.update({'additionalTargets': amount, 'totalTargets': integer(attack['targCount1']) + amount})
    loss = integer(attack['damageLoss1'], 10000)
    glaive.update({'target': 'passive', 'kind': 'passive', 'upgrade': upgrade_id, 'nativeUpgrade': upgrade, 'weaponType': attack['weapTp1'], 'radius': integer(attack['Farea1']), 'speed': integer(combat.func['E005']['Missilespeed']), 'damageLossBasisPoints': loss, 'retainedDamageBasisPoints': 10000 - loss, 'projectile': combat.resource(combat.func['E005']['Missileart']), 'weaponTargetTypes': attack['targs1'].split(','), 'nativeBounceSelectionObserved': False, 'selectionProfile': 'Deterministic nearest unvisited eligible enemy; native revisit/miss/selection behavior remains unobserved.', 'scriptFunctions': ['XG3']})
    blessing = abilities['A062']
    row = combat.tables['AbilityData']['A062']
    sight_upgrade = rawcode(require_match(bodies['XG3'], r'elseif GetLearnedSkill\(\)==1093678642 then\ncall SetPlayerTechResearched\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),1\)')[1])
    sight_row = combat.tables['UpgradeData'][sight_upgrade]
    for level in blessing['levels']:
        level['damageBonus'] = integer(row['DataA' + str(level['rank'])])
    blessing.update({'target': 'passive', 'kind': 'passive', 'affectsMelee': row['DataB1'] == '1', 'affectsRanged': row['DataC1'] == '1', 'flatBonus': row['DataD1'] == '1', 'buff': buff_data(combat, row['BuffID1']), 'ownerEffect': {'model': combat.resource(combat.ability_func['A062']['Targetart']), 'attachment': clean(combat.ability_func['A062']['Targetattach'])}, 'sightUpgrade': {'id': sight_upgrade, 'bonus': integer(sight_row['base1']), 'eligibleUnitTypes': sorted(ident for ident, unit in combat.tables['UnitBalance'].items() if sight_upgrade in unit.get('upgrades', '').split(',')), 'nativeFields': sight_row, 'nativeDaytimeEffectObserved': False}, 'nativeAuraTimingObserved': False, 'scriptFunctions': ['XG3']})
    eclipse = abilities['A054']
    normal_count = require_match(bodies['XX3'], r'set VY3=(\d+)\+(\d+)\*GetUnitAbilityLevel\(SFI,1093678388\)')
    upgraded_count = require_match(bodies['XX3'], r'set VY3=(\d+)\+(\d+)\*GetUnitAbilityLevel\(SFI,(\d+)\)\nset XW3=60')
    for level in eclipse['levels']:
        level['beams'] = integer(normal_count[1]) + integer(normal_count[2]) * level['rank']
    upgraded_id = rawcode(upgraded_count[3])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        level['beams'] = integer(upgraded_count[1]) + integer(upgraded_count[2]) * level['rank']
    hero_number = int.from_bytes(b'E005', 'big')
    upgrade_ability = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_ability]['DataA1']]
    if replacement['DataC1'] != 'A054,' + upgraded_id:
        raise ValueError('Luna original Scepter replacement changed')
    item_aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        aliases = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if aliases & item_aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    night_id = rawcode(require_match(bodies['XX3'], r'call IA1\(I01,(\d+)\)')[1])
    night_row = combat.tables['AbilityData'][night_id]
    source_effect = require_match(bodies['XZ3'], r'U5I\("([^"]+)",P8I,"([^"]+)",([\d.]+)\)')
    model = combat.resource(source_effect[1].replace('\\\\', '\\'))
    ranges = [[integer(low), integer(high)] for low, high in re.findall(r'GetRandomInt\((\d+),(\d+)\)', bodies['XZ3'])[:3]]
    if bodies['XX3'].index('call TriggerEvaluate(t)') > bodies['XX3'].index('call IssueImmediateOrderById'):
        raise ValueError('Luna original initial pulse/night order changed')
    eclipse.update({'target': 'none', 'kind': 'active', 'periodMs': integer(require_match(bodies['XX3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'initialEvaluation': True, 'perTargetLimit': integer(require_match(bodies['XX3'], r'set XW3=(\d+)')[1]), 'radius': integer(require_match(bodies['XZ3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition')[1]), 'beamDamagePerRank': integer(require_match(bodies['XZ3'], r'call P6I\(SFI,P8I,1,XV3\*(\d+)\)')[1]), 'ignoredUnitType': rawcode(require_match(bodies['XH3'], r'GetUnitTypeId\(\(GetFilterUnit\(\)\)\)==(\d+)')[1]), 'blockedAbilityIds': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])], 'blockedHashtableFlag': integer(require_match(bodies['RKI'], r'\(\((\d+)\)\)\)\)==1')[1]), 'excludedMarker': rawcode(require_match(bodies['XH3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientUnitTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'effect': {'model': model, 'attachment': source_effect[2]}, 'unitEffectMs': integer(source_effect[3], 1000), 'groundEffectMs': integer(require_match(bodies['XZ3'], r'U7I\("[^"]+",x,y,([\d.]+)\)')[1], 1000), 'groundRandomRange': [-350, 350], 'unusedRandomRanges': ranges, 'nonLunaFallbackBeamRank': 4, 'night': {'ability': night_id, 'nativeCode': night_row['code'], 'durationMs': integer(night_row['Dur1'], 1000), 'orderId': integer(require_match(bodies['XX3'], r'IssueImmediateOrderById\(I01,(\d+)\)')[1]), 'issuedAfterInitialEvaluation': True, 'nativeClockRestorationObserved': False}, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_ability, 'itemIds': sorted(set(items)), 'levels': upgraded['levels'], 'perTargetLimit': integer(require_match(bodies['XX3'], r'set XW3=(\d+)\nendif')[1]), 'replacementFields': replacement}, 'evaluationCountExpression': '(GetTriggerEvalCount(t)+1)==VY3', 'evaluationProfile': 'Immediate explicit evaluation plus one-based timer evaluations; total follows VY3.', 'nativeEvaluationCountObserved': False, 'scriptFunctions': ['XH3', 'XX3', 'XY3', 'XZ3', 'RKI', 'CI1', 'IC1', 'P6I', 'U4I', 'U5I', 'U6I', 'U7I', 'ED1', 'EF1', 'EH1', 'F9O', 'main']})
    eclipse['evaluationCounterProfile'] = {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d7744670cba5c78f3ecb8b2f931096e893a764c50341d3b990a45d9127d77311', 'ev_5370794ff3b59faff3d52475b005b2e01a928a77e05427ec10caeb39b462c61f', 'ev_3ee2199347898f8a80419a3dfd4e8b3ba79bd95edba14cdcc3e137adeb75bf95', 'ev_ed9bcb5e54ef392c43051fa535a95a15a3223950836b39f2133aefb9d252128f', 'ev_358a12c47628f284bd85eb8e27ab782f48ef341f6be4da2c56a641cb5306456b', 'ev_f52455c6dd44c4ef3bf25186ffc6f5279ba8f4978f6c55e0a3c3d24187b613e0', 'ev_fe7a69f00185be080aca231f8f3d752a2105ad424c49a137760324030ff40360']}
    eclipse['evaluationProfile'] = 'Configurable pending native counter timing; preserve the source GetTriggerEvalCount plus one expression.'
    original_sequences = sequences(combat, model)
    if 'birth' not in original_sequences or 'death' not in original_sequences:
        raise ValueError('Luna original Eclipse birth/death sequences changed')
    eclipse['effect'].update({'sequence': 'birth', 'releaseSequence': 'death', 'releaseMs': original_sequences['death']['durationMs'], 'nativeSequences': original_sequences})
    beam['effect'].update({'sequence': 'birth', 'releaseSequence': 'death', 'releaseMs': original_sequences['death']['durationMs']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E005' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Luna original tavern changed')
    return {'heroSpec': {'key': 'luna', 'id': 'E005', 'abilities': skill_ids, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['E005']['Buttonpos'].split(',')))}, 'abilities': abilities, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native ANfb stun buff selection and event ordering', 'Native mbounce target selection/revisit/miss/evasion/proc/damage-rounding behavior', 'Native AEar aura refresh/linger and rsig daytime sight/cap behavior', 'Native TriggerEvaluate versus timer GetTriggerEvalCount behavior', 'Native GroupPickRandomUnit enumeration and random consumption', 'Native AIct Moonstone clock freeze/restoration']}
