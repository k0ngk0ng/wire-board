import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from natures_prophet_data import interface_error_sound
from queen_of_pain_data import label_sound
from razor_data import lightning_data
from shadow_shaman_data import label_sound as loop_sound
from venomancer_data import buff_data, model_audio, original_effect


def find(body, expression):
    match = re.search(expression, body)
    if not match:
        raise ValueError('Storm Spirit source changed: ' + expression)
    return match


def number(body, expression, scale=1):
    return integer(find(body, expression)[1], scale)


def slow_data(combat, body):
    order = find(body, r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+),[^\n]+\ncall IA1\(I01,(\d+)\)\ncall IssueTargetOrder\(I01,"slow"')
    ident = rawcode(order[2])
    profile = combat.tables['AbilityData'][ident]
    return {
        'id': ident, 'proxy': rawcode(order[1]),
        'buff': buff_data(combat, profile['BuffID1']),
        'moveBasisPoints': integer(profile.get('DataA1', '0'), 10000),
        'attackBasisPoints': integer(profile.get('DataB1', '0'), 10000),
        'durationMs': integer(profile['HeroDur1'], 1000),
        'unitDurationMs': integer(profile['Dur1'], 1000),
        'targetTypes': profile['targs1'].split(','),
    }


def build_storm_spirit(combat):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['SE1', 'DJ3', 'DK3', 'DY3', 'DV3', 'DZ3', 'SF1', 'EO3', 'E13', 'EI3', 'SG1', 'E03', 'DU3', 'DQ3', 'DP3', 'DR3', 'DT3', 'DN3', 'DM3', 'DL3', 'SH1', 'E93', 'E83', 'E73', 'E33', 'E23', 'ULI', 'CA1', 'IC1', 'CI1', 'NNI', 'P6I', 'P0I', 'PJI', 'PZI', 'QAI', 'UPI', 'URI']
    body = {name: combat.function(name) for name in names}
    hero_id = 'H00S'
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = sorted((ident for ident in combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',') if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    definitions = {ident: combat.ability(ident) for ident in skills}
    remnant, vortex, overload, ball = definitions.values()
    for definition, dispatcher, target in zip(definitions.values(), ['DK3', 'EO3', 'E03', 'E83'], ['none', 'unit', 'passive', 'unit-or-point'], strict=True):
        handler_id = rawcode(find(body[dispatcher], r'(?:GetSpellAbilityId|GetLearnedSkill)\(\)==(\d+)')[1])
        if handler_id != definition['id']:
            raise ValueError('Storm Spirit source ability no longer matches hero order')
        definition.update(target=target, animation=combat.ability_func[handler_id].get('Animnames', 'spell'))
    damage = find(body['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    for skill in [remnant, overload, ball]:
        skill['excludedMarker'] = rawcode(find(body['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
        skill['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])]
        skill['nativeDamageProfile'] = {'attack': True, 'ranged': True, 'attackType': damage[1], 'damageType': damage[2]}
    arming = re.findall(r'AddSpecialEffect\("([^"]+)"', body['DJ3'])
    pulse = find(body['DY3'], r'AddSpecialEffectTarget\("([^"]+)",DX3,"([^"]+)"')
    lifetime = find(body['DY3'], r'UnitApplyTimedLife\(DX3,(\d+),([\d.]+)\)')
    remnant.update(
        proxy=rawcode(find(body['DY3'], r'CreateUnit\(GetOwningPlayer\([^\n]+?,(\d+),x,y,NB2\)')[1]),
        opacityByte=number(body['DY3'], r'SetUnitVertexColor\(DX3,255,255,255,(\d+)\)'),
        periodMs=number(body['DJ3'], r'TriggerRegisterTimerEvent\(t1,([\d.]+),true\)', 1000),
        armTicks=number(body['DY3'], r'elseif NPI==(\d+) then'),
        durationMs=integer(lifetime[2], 1000), timedLifeBuff=rawcode(lifetime[1]),
        triggerRadius=number(body['DY3'], r'TriggerRegisterUnitInRange\(t2,DX3,(\d+)'),
        radius=number(body['DV3'], r'GetUnitY\(DX3\),(\d+),Condition\(function CA1'),
        shieldEffect=original_effect(combat, arming[0]), armEffect=original_effect(combat, arming[1]),
        pulseEffect=original_effect(combat, pulse[1], pulse[2]),
        hitEffect=original_effect(combat, find(body['DZ3'], r'AddSpecialEffect\("([^"]+)"')[1]),
        blastEffect=original_effect(combat, find(body['DV3'], r'AddSpecialEffect\("([^"]+)"')[1]),
        blastCopies=body['DV3'].count('AddSpecialEffect('),
    )
    amount = find(body['DV3'], r'set BGI=(\d+)\+(\d+)\*SUI')
    for rank in remnant['levels']:
        rank['damageHundredths'] = integer(amount[1], 100) + integer(amount[2], 100) * rank['rank']
    leash = rawcode(find(body['E13'], r'IA1\(I01,(\d+)\)\ncall SetUnitAbilityLevel')[1])
    leash_row = combat.tables['AbilityData'][leash]
    caster_buff, target_buff = leash_row['BuffID1'].split(',')
    leash_life = find(body['E13'], r'UnitApplyTimedLife\(I01,(\d+),([\d.]+)\+([\d.]+)\*SUI\)')
    vortex.update(
        proxy=rawcode(find(body['E13'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        leash=leash, timedLifeBuff=rawcode(leash_life[1]), soundKey='stormSpiritVortex',
        soundBuff=buff_data(combat, caster_buff), targetBuff=buff_data(combat, target_buff),
        lightning=lightning_data(combat, combat.ability_func[leash]['LightningEffect']),
        slow=slow_data(combat, body['E13']),
        excludedType=rawcode(find(body['EO3'], r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)!=(\d+)')[1]),
        periodMs=number(body['E13'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        stepFixed=number(body['EI3'], r'GetUnitX\(P8I\)-(\d+)\*Cos', 256),
        snapDistanceSquared=number(body['EI3'], r'\)<(\d+) then'),
    )
    steps = find(body['EI3'], r'GetTriggerEvalCount\(t\)==\((\d+)\+(\d+)\*SUI')
    for level in vortex['levels']:
        n = level['rank']
        level.update(steps=integer(steps[1]) + integer(steps[2]) * n, durationMs=integer(leash_row['HeroDur' + str(n)], 1000), unitDurationMs=integer(leash_row['Dur' + str(n)], 1000), proxyDurationMs=integer(leash_life[2], 1000) + integer(leash_life[3], 1000) * n)
    charge_fx = find(body['DP3'], r'set fx="([^"]+)"')[1]
    overload.update(
        kind='passive', animation='',
        triggers=[rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', body['DQ3'])],
        chargeKey=number(body['DQ3'], r'SaveInteger\([^\n]+\(\((\d+)\)\),\(1\)\)'),
        windowMs=number(body['DT3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        radius=number(body['DM3'], r'GetUnitY\(P8I\),(\d+),Condition\(function CA1'),
        slow=slow_data(combat, body['DL3']),
        hands=[original_effect(combat, charge_fx, part) for part in re.findall(r'AddSpecialEffectTarget\(fx,P7I,"([^"]+)"', body['DP3'])],
        clapEffect=original_effect(combat, find(body['DM3'], r'AddSpecialEffect\("([^"]+)"')[1]),
    )
    discharge = find(body['DM3'], r'GetUnitAbilityLevel\(P7I,\d+\)\*(\d+)\+(\d+)')
    for level in overload['levels']:
        level['damageHundredths'] = integer(discharge[1], 100) * level['rank'] + integer(discharge[2], 100)
    ball_id, tail_id = [rawcode(value) for value in re.findall(r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)', body['E73'])]
    initial = find(body['E73'], r'local real E53=(\d+)\+([\d.]+)\*GetUnitState')
    travel = find(body['E33'], r'local real E53=\((\d+)\+(\d+)\*SUI\)\*\((\d+)\+([\d.]+)\*GetUnitState\([^)]+\)\)/(\d+)')
    area = find(body['E33'], r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+)\+(\d+)\*SUI')
    impact = find(body['E23'], r'BYI\*\(BWI\*(\d+)\+(\d+)\)/100')
    hit_fx = find(body['E23'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"')
    tail_fx = find(body['E73'], r'AddSpecialEffectTarget\("([^"]+)",E43,"([^"]+)"')
    error = rawcode(find(body['E93'], r'GetObjectName\((\d+)\)')[1])
    ball.update(
        proxy=ball_id, tailProxy=tail_id,
        lightning=lightning_data(combat, find(body['E73'], r'AddLightning\("([^"]+)"')[1]),
        tailEffect=original_effect(combat, tail_fx[1], tail_fx[2]),
        hitEffect=original_effect(combat, hit_fx[1], hit_fx[2]),
        periodUs=number(body['E73'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000),
        tailAfter=number(body['E33'], r'GetTriggerEvalCount\(t\)>(\d+)'),
        treeRadius=number(body['E33'], r'UPI\(IV1,IW1,(\d+)\)'),
        initialHundredths=integer(initial[1], 100), initialBasisPoints=integer(initial[2], 10000),
        travelHundredths=integer(travel[3], 100), travelBasisPoints=integer(travel[4], 10000), travelDistance=integer(travel[5]),
        minRemainingHundredths=number(body['E73'], r'UNIT_STATE_MANA\)>(\d+)', 100),
        endBelowHundredths=number(body['E33'], r'UNIT_STATE_MANA\)<(\d+)', 100),
        errorText=clean(combat.strings[error]['Name']),
        errorDurationMs=number(body['PZI'], r'DisplayTimedTextToPlayer\(PVI,[\d.-]+,[\d.-]+,([\d.]+)', 1000),
    )
    for level in ball['levels']:
        n = level['rank']
        level.update(step=integer(travel[1]) + integer(travel[2]) * n, radius=integer(area[1]) + integer(area[2]) * n, damagePer100Hundredths=integer(impact[1], 100) * n + integer(impact[2], 100))
    voice = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'stormSpirit' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sounds['stormSpiritError'] = interface_error_sound(combat, body['PZI'])
    sounds[vortex['soundKey']] = loop_sound(combat, combat.ability_func[caster_buff]['Effectsoundlooped'])
    sounds[vortex['soundKey']]['source']['buff'] = caster_buff
    summoned = {ident: combat.unit(ident) for ident in [remnant['proxy'], vortex['proxy'], vortex['slow']['proxy'], overload['slow']['proxy'], ball_id, tail_id]}
    resources = {hero['model'], hero['icon'], hero['projectile'], vortex['lightning']['texture'], ball['lightning']['texture'], *[unit['model'] for unit in summoned.values()]}
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        resources.add(combat.resource(portrait))
    for skill in definitions.values():
        resources.update([skill['icon'], skill['researchIcon'], *skill['effects']])
        resources.update(value['model'] for value in skill.values() if isinstance(value, dict) and 'model' in value)
    resources.update(hand['model'] for hand in overload['hands'])
    resources.update(buff['icon'] for buff in [vortex['targetBuff'], vortex['slow']['buff'], overload['slow']['buff']] if 'icon' in buff)
    resources.update(path for item in sounds.values() for path in item['paths'])
    resources.discard(None)
    models = set()
    pending = [path for path in resources if path.endswith('.mdx')]
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for dependency in model_dependencies(combat.read(model)):
            path = combat.resource(dependency)
            if path:
                resources.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for event in events.values():
        resources.update(event['paths'])
    spec = {'key': 'stormSpirit', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(',')))}
    return {'heroSpec': spec, 'abilities': definitions, 'summonedUnits': summoned, 'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': events, 'explicitSounds': sounds, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Initial in-range event ordering on remnant arming and edge collision radii', 'Amls native pause, magic immunity and death cleanup relative to EI3', 'Overload watcher ordering for lethal or canceled attacks and spell damage', '40ms JASS grouping into 50ms simulation, mana quantization, terrain and pathing correction, overlapping Ball Lightning orders']}
