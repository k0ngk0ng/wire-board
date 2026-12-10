import re

from economy_data import clean, integer, rawcode


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Skeleton King original script changed: ' + pattern)
    return match


def script_resource(combat, value):
    return combat.resource(value.replace('\\\\', '\\'))


def buff_data(combat, ident):
    functions = combat.ability_func.get(ident, {})
    result = {'id': ident}
    for source, destination in [('Buffart', 'icon'), ('Targetart', 'model'), ('Specialart', 'specialModel')]:
        if functions.get(source):
            result[destination] = combat.resource(functions[source])
    result['attachment'] = clean(functions.get('Targetattach', 'origin'))
    result['specialAttachment'] = clean(functions.get('Specialattach', 'origin'))
    return result


def source_ids(body, pattern):
    return [rawcode(value) for value in re.findall(pattern, body)]


def build_skeleton_king(combat):
    before = set(combat.resources)
    names = ['K34', 'K44', 'K54', 'K64', 'K74', 'K84', 'K94', 'KA4', 'KB4', 'KJ4', 'KK4', 'KL4', 'KM4', 'KN4', 'KS4', 'KV4', 'KW4', 'KX4', 'KY4', 'KZ4', 'CT1', 'CI1', 'NNI', 'IC1', 'P6I', 'SCI', 'TB1', 'T81', 'RKI']
    bodies = {name: combat.function(name) for name in names}
    skills = ['AHtb', 'AUav', 'AOcr', 'A01Y']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident in skills:
        abilities[ident]['targetTypes'] = [value for value in combat.tables['AbilityData'][ident].get('targs1', '').split(',') if value and value != '_']
    blast = abilities['AHtb']
    row = combat.tables['AbilityData']['AHtb']
    functions = combat.ability_func['AHtb']
    cast_effects = [{'model': script_resource(combat, path), 'attachment': attachment} for path, attachment in re.findall(r'AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"\)', bodies['K64'])]
    if len(cast_effects) != 2:
        raise ValueError('Skeleton King cast attachments changed')
    slow_book = rawcode(require_match(bodies['K44'], r'call IA1\(P8I,(\d+)\)')[1])
    slow_ability = combat.tables['AbilityData'][slow_book]['DataA1']
    slow_row = combat.tables['AbilityData'][slow_ability]
    slow_basis = -integer(slow_row['DataA1'], 10000)
    pulses = [integer(value, 1000) for value in re.findall(r'GetTriggerEvalCount\(t\)==(\d+)', require_match(bodies['K34'], r'if GetTriggerEvalCount\(t\)==\d+ or GetTriggerEvalCount\(t\)==\d+ then')[0])]
    period = integer(require_match(bodies['K44'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    if period != 1000:
        raise ValueError('Skeleton King fire timer changed')
    damage_values = [integer(value) for value in re.findall(r'set PAI=(\d+)', bodies['K34'])]
    if len(damage_values) != len(blast['levels']):
        raise ValueError('Skeleton King fire damage ranks changed')
    blast.update({'target': 'unit', 'kind': 'active', 'projectile': combat.resource(functions['Missileart']), 'projectileSpeed': integer(functions['Missilespeed']), 'homing': functions['MissileHoming'] == '1', 'animation': clean(functions['Animnames']), 'stunBuff': row['BuffID1'], 'castEffects': cast_effects, 'fireEffect': {'model': script_resource(combat, require_match(bodies['K44'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"chest"\)')[1]), 'attachment': 'chest'}, 'slowBook': slow_book, 'slowAbility': slow_ability, 'slowBuff': buff_data(combat, slow_row['BuffID1']), 'magicImmuneBuffs': source_ids(bodies['RKI'], r'GetUnitAbilityLevel\(u,(\d+)\)'), 'scriptFunctions': ['K34', 'K44', 'K54', 'K64', 'K74', 'NNI', 'P6I', 'T81', 'RKI']})
    for level, damage in zip(blast['levels'], damage_values):
        rank = str(level['rank'])
        level.update({'damage': integer(row['DataA' + rank]), 'stunMs': integer(row['HeroDur' + rank], 1000), 'damagePerSecond': damage, 'damagePulseMs': pulses, 'moveSlowBasisPoints': slow_basis, 'slowStartMs': integer(row['HeroDur' + rank], 1000), 'slowEndMs': max(pulses), 'damageType': 'magic'})
    aura = abilities['AUav']
    row = combat.tables['AbilityData']['AUav']
    items = source_ids(bodies['TB1'], r'set HRI\[\d+\]=(\d+)')
    ranged_abilities = [combat.tables['ItemData'][ident]['abilList'] for ident in items]
    ranged_rows = [combat.tables['AbilityData'][ident] for ident in ranged_abilities]
    for index, level in enumerate(aura['levels']):
        level['lifestealBasisPoints'] = integer(row['DataA' + str(level['rank'])], 10000)
        if level['lifestealBasisPoints'] != integer(ranged_rows[index]['DataB1'], 10000):
            raise ValueError('Skeleton King ranged and melee lifesteal disagree')
    intervals = re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', bodies['KN4'])
    if len(intervals) != 2:
        raise ValueError('Skeleton King aura timers changed')
    aura.update({'target': 'passive', 'kind': 'passive', 'buff': buff_data(combat, row['BuffID1']), 'ownerEffect': {'model': combat.resource(combat.ability_func['AUav']['Targetart']), 'attachment': clean(combat.ability_func['AUav']['Targetattach'])}, 'rangedSupplement': {'periodMs': integer(intervals[1], 1000), 'illusionPeriodMs': integer(intervals[0], 1000), 'acquisitionRadius': sum(integer(value) for value in require_match(bodies['KM4'], r'GetUnitY\(P7I\),(\d+\+\d+),Condition')[1].split('+')), 'retentionRadius': integer(require_match(bodies['KY4'], r'GetUnitY\(HNI\),(\d+)\)')[1]), 'durationMs': integer(ranged_rows[0]['Dur1'], 1000), 'heroDurationMs': integer(ranged_rows[0]['HeroDur1'], 1000), 'watchMs': integer(require_match(bodies['KW4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'guardMs': integer(require_match(bodies['KX4'], r'SCI\(GetAttacker\(\),4419,([\d.]+)\)')[1], 1000), 'items': items, 'abilities': ranged_abilities, 'nativeFields': ranged_rows, 'targetTypes': ranged_rows[0]['targs1'].split(','), 'specialUnitTypes': source_ids(bodies['KZ4'], r'GetUnitTypeId\(u\)==(\d+)'), 'allowedAncientTypes': source_ids(bodies['CI1'], r'C11==(\d+)'), 'excludedMarker': rawcode(require_match(bodies['CT1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'specialBuff': buff_data(combat, 'B0GY'), 'ordinaryBuff': buff_data(combat, ranged_rows[0]['BuffID1']), 'specialAbility': rawcode(require_match(bodies['KL4'], r'call IA1\(P8I,(\d+)\)')[1])}, 'scriptFunctions': ['KJ4', 'KK4', 'KL4', 'KM4', 'KN4', 'KS4', 'KV4', 'KW4', 'KX4', 'KY4', 'KZ4', 'CT1', 'CI1', 'IC1', 'SCI', 'TB1']})
    critical = abilities['AOcr']
    row = combat.tables['AbilityData']['AOcr']
    critical.update({'target': 'passive', 'kind': 'passive', 'nativeRandomDistributionObserved': False, 'randomDistribution': 'Deterministic match rolls; native PRD distribution has not been observed.'})
    for level in critical['levels']:
        rank = str(level['rank'])
        level.update({'chanceBasisPoints': integer(row['DataA' + rank], 100), 'multiplierBasisPoints': integer(row['DataB' + rank], 10000)})
    reincarnation = abilities['A01Y']
    row = combat.tables['AbilityData']['A01Y']
    trigger_threshold = integer(require_match(bodies['K94'], r'UNIT_STATE_MANA\)>=(\d+)')[1])
    dummy_ability = rawcode(require_match(bodies['K94'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    slow_row = combat.tables['AbilityData'][dummy_ability]
    dummy_func = combat.ability_func[dummy_ability]
    slow = {'ability': dummy_ability, 'aoe': integer(slow_row['Area1']), 'durationMs': integer(slow_row['Dur1'], 1000), 'heroDurationMs': integer(slow_row['HeroDur1'], 1000), 'moveSlowBasisPoints': integer(slow_row['DataC1'], 10000), 'attackSlowBasisPoints': integer(slow_row['DataD1'], 10000), 'targetTypes': slow_row['targs1'].split(','), 'buff': buff_data(combat, slow_row['BuffID1']), 'casterEffect': {'model': combat.resource(dummy_func['Casterart']), 'attachment': clean(dummy_func['Casterattach'])}, 'nativeFields': slow_row}
    reincarnation.update({'target': 'passive', 'kind': 'passive', 'effect': {'model': combat.resource(combat.ability_func['A01Y']['Effectart']), 'attachment': 'origin'}, 'deathSlow': slow, 'selectionDelayMs': sum(integer(value, 1000) for value in require_match(bodies['K94'], r'TriggerRegisterTimerEvent\(t,([\d.+]+),false\)')[1].split('+')), 'scriptFunctions': ['K84', 'K94', 'KA4', 'KB4'], 'nativeAdmissionObserved': False, 'deathEvent': 'TriggerRegisterDeathEvent widget death; ordering relative to native AOre admission requires native observation.'})
    for level in reincarnation['levels']:
        rank = str(level['rank'])
        level.update({'reviveMs': integer(row['DataA' + rank], 1000), 'scriptSlowManaThreshold': trigger_threshold})
        expected = integer(require_match(bodies['K94'], r'local real DC1=(\d+)-(\d+)\*SUI')[1], 1000) - integer(require_match(bodies['K94'], r'local real DC1=(\d+)-(\d+)\*SUI')[2], 1000) * level['rank']
        if expected != level['cooldownMs']:
            raise ValueError('Skeleton King native and script cooldown disagree')
    taverns = {unit['type'] for unit in combat.scene['units'] if 'NC00' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Skeleton King original tavern changed')
    spec = {'key': 'skeletonKing', 'id': 'NC00', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['NC00']['Buttonpos'].split(',')))}
    return {'heroSpec': spec, 'abilities': abilities, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['AHtb zero-damage impact marker ordering relative to native initial damage and lethal damage events', 'AOcr pseudo-random distribution', 'AUav native melee aura target filters, refresh and linger', 'AUav ranged supplement ability level while its ordinary hero owner is dead', 'TriggerRegisterDeathEvent ordering relative to native AOre admission and mana deduction']}
