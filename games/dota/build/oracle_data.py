import re

from economy_data import integer, rawcode
from extract import model_dependencies, string_sections
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect


def find(body, expression):
    match = re.search(expression, body)
    if not match:
        raise ValueError('Oracle source changed: ' + expression)
    return match


def number(body, expression, scale=1):
    return integer(find(body, expression)[1], scale)


def attached(combat, source):
    return [original_effect(combat, path, part) for path, part in re.findall(r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"', source)]


def damage_profile(source, mode):
    match = find(source, r'if P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    return {'attack': True, 'ranged': True, 'attackType': match[1], 'damageType': match[2]}


def fortune_data(combat, body, fortune):
    release = body['BQ6']
    pulse = body['BP6']
    sight = find(release, r'UnitApplyTimedLife\(C06,(\d+),([\d.]+)\)')
    radius = find(release, r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition\(function CA1')
    effect = find(pulse, r'UOI\("([^"]+)",GetEnumUnit\(\),"([^"]+)",([\d.]+)\)')
    purge = rawcode(find(release, r'UnitAddAbility\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][purge]
    if row['code'] != 'Aprg' or combat.ability_func[purge]['Order'] != find(pulse, r'IssueTargetOrder\(KXI,"([^"]+)"')[1]:
        raise ValueError('Original Oracle purge command changed')
    fortune.update(
        proxy=rawcode(find(release, r'I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        sightProxy=rawcode(find(release, r'C06=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        sightDurationMs=integer(sight[2], 1000), sightBuff=rawcode(sight[1]),
        radius=integer(radius[1]) + integer(radius[2]),
        maxMs=number(release, r'local real C54=QCI\([^\n]+,(\d+)\)', 1000),
        ranksPerSecond=number(release, r'BU6=R2I\(([\d.]+)\*C54\)'),
        purge=purge, buff=buff_data(combat, row['BuffID1']),
        purgeDurationsMs=[integer(row['HeroDur' + str(n)], 1000) for n in range(1, integer(row['levels']) + 1)],
        unitPurgeDurationsMs=[integer(row['Dur' + str(n)], 1000) for n in range(1, integer(row['levels']) + 1)],
        purgeIds=[rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', body['E41'])],
        areaEffect=original_effect(combat, find(body['C16'], r'AddSpecialEffect\("([^"]+)"')[1]),
        purgeEffect=original_effect(combat, combat.ability_func[purge]['Specialart']),
        effect=original_effect(combat, effect[1], effect[2]), effectDurationMs=integer(effect[3], 1000),
        excludedMarker=rawcode(find(body['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        allowedAncientTypes=[rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])],
        damageProfile=damage_profile(body['P6I'], 1),
    )
    for rank in fortune['levels']:
        rank['channelMs'] = integer(fortune['nativeFields']['DataA' + str(rank['rank'])], 1000)
        rank['damageHundredths'] = rank['rank'] * number(pulse, r'P6I\(KWI,GetEnumUnit\(\),1,(\d+)\*KYI', 100)


def edict_data(combat, body, edict):
    resistance = rawcode(find(body['C36'], r'IA1\(P8I,(\d+)\)')[1])
    row = combat.tables['AbilityData'][resistance]
    resistance_percent = number(combat.ability_strings[edict['id']]['Researchubertip'], r'granting them (\d+)% spell resistance')
    factor = integer(row['DataE1'], 10000) if 'DataE1' in row else 10000 - resistance_percent * 100
    base = number(body['C36'], r'TriggerRegisterTimerEvent\(t,(\d+)\+SUI,false\)', 1000)
    effects = attached(combat, body['C36'])
    edict.update(
        resistance=resistance, resistanceClass=row['code'], nativeDataEMissing='DataE1' not in row,
        damageTakenBasisPoints=factor, extraDamageBasisPoints=number(body['C26'], r'P8I,3,([\d.]+)\*GetEventDamage', 10000),
        disarm=rawcode(find(body['BT1'], r'IA1\(u,(\d+)\)')[1]),
        counterKey=number(body['BT1'], r'LoadInteger\(LY,\(S5I\),\((\d+)\)\)'),
        effect=effects[0], overhead=effects[1], damageProfile=damage_profile(body['P6I'], 3),
    )
    for rank in edict['levels']:
        rank['durationMs'] = base + rank['rank'] * 1000


def flames_data(combat, body, flames):
    cast, tick = body['C66'], body['C56']
    guard = find(cast, r'UNIT_STATE_LIFE\)/([\d.]+)-(\d+)')
    flames.update(
        effect=attached(combat, cast)[0],
        periodMs=number(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        pulses=1 + number(tick, r'NPI>(\d+) then'),
        purge=rawcode(find(tick, r'GetSpellAbilityId\(\)==(\d+)')[1]),
        heroFactorBasisPoints=number(cast, r'local real IS5=([\d.]+)', 10000),
        allyDivisorBasisPoints=integer(guard[1], 10000), allyMarginHundredths=integer(guard[2], 100),
        damageProfile=damage_profile(body['P6I'], 1),
    )
    for rank in flames['levels']:
        rank['damageHundredths'] = number(cast, r'local real PAI=SUI\*(\d+)', 100) * rank['rank']
        rank['healHundredths'] = number(tick, r'UNIT_STATE_LIFE\)\+(\d+)\*SUI', 100) * rank['rank']


def promise_data(combat, body, promise):
    cast, tick = body['CE6'], body['C86']
    invisibility = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', cast)]
    fades = {integer(combat.tables['AbilityData'][ident]['Dur1'], 1000) for ident in invisibility}
    if len(fades) != 1 or any(combat.tables['AbilityData'][ident]['code'] != 'Apiv' for ident in invisibility):
        raise ValueError('False Promise invisibility profiles changed')
    threshold = find(body['RSI'], r'return ([\d.]+)<d and d<([\d.]+)')
    count = find(tick, r'KO2>\(SUI\+(\d+)\)\*(\d+)')
    execute = body['P6I'].split('elseif P9I==6 then')[1].split('elseif P9I==7 then')[0]
    proxy = find(execute, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),0,0,0\),P8I,([\d.]+),true,false,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    index = find(body['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')[1]
    promise.update(
        effect=attached(combat, cast)[0], invisibility=invisibility, fadeMs=next(iter(fades)),
        periodUs=number(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000),
        healingFactor=number(tick, r'CC6=CC6\*(\d+)'),
        minimumDamageHundredths=integer(threshold[1], 100), maximumDamageHundredths=integer(threshold[2], 100),
        guardAboveHundredths=number(body['QGI'], r'UNIT_STATE_LIFE\)>(\d+)\)', 100),
        minimumLifeHundredths=number(execute, r'UNIT_STATE_LIFE\)-PAI,(\d+)\)', 100),
        survivalHundredths=number(execute, r'UNIT_STATE_LIFE\)<(\d+) then', 100),
        executeProxy=rawcode(proxy[1]), executeProfile={'damage': integer(proxy[2]), 'attack': True, 'ranged': False, 'attackType': proxy[3], 'damageType': proxy[4]},
        executeRemovedAbility=rawcode(find(execute, r'UnitRemoveAbility\(P8I,(\d+)\)')[1]),
        graveKey=number(tick, r'if\(LoadUnitHandle[^\n]+\(\((\d+)\)+==1'),
        noHealKey=number(tick, r'if\(\(LoadInteger[^\n]+\(\((\d+)\)+==1'),
        removedBuff=rawcode(find(cast, r'UnitRemoveAbility\(P8I,(\d+)\)')[1]),
        purgeIds=[rawcode(value) for value in re.findall(r'call EI1\((\d+)\)', body['main'])],
        dynamicIds=[rawcode(value) for value in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', body['TM1'])],
        dynamicHero=rawcode(find(body['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1]),
        dynamicBuff=rawcode(find(body['DU1'], r'call UnitRemoveAbility\(P7I,(\d+)\)')[1]),
    )
    for rank in promise['levels']:
        rank['evaluations'] = (integer(count[1]) + rank['rank']) * integer(count[2])
        rank['settlementUs'] = (rank['evaluations'] + 2) * promise['periodUs']


def build_oracle(combat):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['QE1', 'QF1', 'QG1', 'QH1', 'BP6', 'BQ6', 'CO6', 'C16', 'CI6', 'C26', 'C36', 'C46', 'C56', 'C66', 'C76', 'C86', 'CE6', 'CF6', 'QCI', 'CA1', 'CI1', 'IC1', 'NNI', 'UOI', 'U1I', 'BT1', 'BP1', 'BS1', 'P6I', 'RSI', 'QGI', 'QFI', 'QEI', 'BU1', 'E31', 'E41', 'E51', 'EI1', 'EO1', 'DU1', 'TM1', 'ZE1', 'WF1', 'main']
    body = {name: combat.function(name) for name in names}
    hero_id = 'N0MD'
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = sorted((ident for ident in combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',') if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    definitions = {ident: combat.ability(ident) for ident in skills}
    for spell, caller in zip(definitions.values(), ['CO6', 'C46', 'C76', 'CF6'], strict=True):
        if spell['id'] != rawcode(find(body[caller], r'GetSpellAbilityId\(\)==(\d+)')[1]):
            raise ValueError('Oracle original command and dispatch mismatch')
        spell.update(target='unit', animation=combat.ability_func[spell['id']]['Animnames'].replace(',', ' '))
    fortune, edict, flames, promise = definitions.values()
    fortune_data(combat, body, fortune)
    edict_data(combat, body, edict)
    flames_data(combat, body, flames)
    promise_data(combat, body, promise)
    voice = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'oracle' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    summoned = {fortune['sightProxy']: model_free_unit(combat, fortune['sightProxy']), fortune['proxy']: combat.unit(fortune['proxy'])}
    portrait = hero['model'][:-4] + '_portrait.mdx'
    resources = {hero['model'], hero['icon'], hero['projectile'], summoned[fortune['proxy']]['model']}
    if combat.store.contains(portrait):
        resources.add(combat.resource(portrait))
    for skill in definitions.values():
        resources.update([skill['icon'], skill['researchIcon'], *skill['effects']])
        resources.update(value['model'] for value in skill.values() if isinstance(value, dict) and 'model' in value)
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
    spec = {'key': 'oracle', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(',')))}
    return {'heroSpec': spec, 'abilities': definitions, 'summonedUnits': summoned, 'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': events, 'explicitSounds': sounds, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Earliest Fortune purge order rank zero treated as rank one, exact channel and native purge movement restrictions', 'A2T4 missing DataE1 uses explicit original 100% tooltip, P6I type 3 uses pure secondary damage', 'C56 starts at zero and increments before healing ten times, target death and repeated timer order', 'QGI zero-timer after overflow, Apiv visibility, 20 ms timing on 50 ms ticks and overlapping native damage listeners']}
