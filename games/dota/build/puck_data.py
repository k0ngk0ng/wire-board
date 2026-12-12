import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk, string_sections
from natures_prophet_data import interface_error_sound
from queen_of_pain_data import label_sound
from razor_data import lightning_data
from skywrath_mage_data import scepter_data
from venomancer_data import buff_data, model_audio, original_effect


def find(body, expression):
    match = re.search(expression, body)
    if not match:
        raise ValueError('Faerie Dragon source changed: ' + expression)
    return match


def number(body, expression, scale=1):
    return integer(find(body, expression)[1], scale)


def build_puck(combat):
    for suffix, target in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                target.setdefault(ident, row)
    names = ['SJ1', 'HI3', 'HO3', 'H13', 'GU3', 'GQ3', 'CH1', 'IO1', 'PTI', 'PUI', 'PZI', 'IllusoryOrb_Learn', 'SK1', 'GV3', 'GW3', 'GZ3', 'C61', 'SL1', 'GP3', 'GS3', 'GN3', 'GR3', 'GT3', 'SCI', 'SBI', 'SM1', 'GM3', 'GL3', 'GK3', 'GJ3', 'GX3', 'GY3', 'DD1', 'DB1', 'CC1', 'CI1', 'IC1', 'OR1', 'OS1', 'OT1', 'P6I', 'EF1', 'ED1', 'EH1', 'main']
    body = {name: combat.function(name) for name in names}
    hero_id = 'N00B'
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = sorted((ident for ident in combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',') if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    jaunt_id = rawcode(find(body['HI3'], r'call IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    upgraded = rawcode(find(body['GL3'], r'if SUI==0 then\nset SUI=GetUnitAbilityLevel\(SFI,(\d+)\)')[1])
    definitions = {ident: combat.ability(ident) for ident in [*skills, jaunt_id, upgraded]}
    orb, rift, shift, coil, jaunt, extended = definitions.values()
    for definition, target in zip(definitions.values(), ['point', 'none', 'none', 'point', 'none', 'point'], strict=True):
        definition.update(target=target, animation=combat.ability_func[definition['id']].get('Animnames', 'spell'))
    if 'call TriggerAddCondition(t,Condition(function GP3))' not in body['SL1'] or 'IssueImmediateOrder(SFI,"phaseshiftoff")' not in body['GT3']:
        raise ValueError('Original Phase Shift order dispatch changed')
    damage = find(body['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    for skill, predicate in [(orb, 'CH1'), (rift, 'C61'), (coil, 'CC1')]:
        skill['excludedMarker'] = rawcode(find(body[predicate], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
        skill['nativeDamageProfile'] = {'attack': True, 'ranged': True, 'attackType': damage[1], 'damageType': damage[2]}
    orb_id = rawcode(find(body['HI3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    orb['proxy'] = combat.unit(orb_id)
    orb['proxy']['nativeSequences'] = original_effect(combat, orb['proxy']['model'])['nativeSequences']
    orb['periodUs'] = number(body['HI3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000)
    orb['steps'] = number(body['GU3'], r'GetTriggerEvalCount\(t\)>(\d+)')
    orb['stepFixed'] = number(body['GU3'], r'PTI\(x\+(\d+)\*Cos', 256)
    orb['marginFixed'] = number(body['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)', 256)
    radius = find(body['GU3'], r'GroupEnumUnitsInRange\(H03,x,y,(\d+)\+(\d+),')
    orb['radius'] = integer(radius[1]) + integer(radius[2])
    orb['scaleMilli'] = number(body['HI3'], r'SetUnitScale\(I01,([\d.]+),', 1000)
    orb['deathScaleMilli'] = number(body['GU3'], r'SetUnitScale\(I01,([\d.]+),', 1000)
    for skill, caller in [(orb, 'GU3'), (rift, 'GV3')]:
        amount = number(body[caller], r'set AK=SUI\*(\d+)', 100)
        for level in skill['levels']:
            level['damageHundredths'] = amount * level['rank']
    error = rawcode(find(body['H13'], r'GetObjectName\((\d+)\)')[1])
    jaunt.update(errorText=clean(combat.strings[error]['Name']), errorDurationMs=number(body['PZI'], r'DisplayTimedTextToPlayer\(PVI,[\d.-]+,[\d.-]+,([\d.]+)', 1000), learnedHandlerRegistered=combat.jass.count('IllusoryOrb_Learn') > 1)
    rift['radius'] = number(body['GV3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),')
    rift['proxyId'] = rawcode(find(body['GV3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    silence = rawcode(find(body['GV3'], r'IA1\(I01,(\d+)\)')[1])
    rift['silenceId'] = silence
    fields = combat.tables['AbilityData'][silence]
    rift['buff'] = buff_data(combat, fields['BuffID1'])
    rift['casterEffect'] = original_effect(combat, find(body['GV3'], r'AddSpecialEffect\("([^"]+)"')[1])
    rift['areaEffect'] = original_effect(combat, combat.ability_func[silence]['Effectart'])
    target = find(body['GZ3'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"')
    rift['targetEffect'] = original_effect(combat, target[1], target[2])
    for level in rift['levels']:
        n = str(level['rank'])
        level.update(silenceMs=integer(fields['HeroDur' + n], 1000), unitSilenceMs=integer(fields['Dur' + n], 1000), silenceRadius=integer(fields['Area' + n]))
    shift['marker'] = rawcode(find(body['GS3'], r'IA1\(SFI,(\d+)\)')[1])
    shift['periodMs'] = number(body['GS3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000)
    shift['maxDisplacement'] = number(body['GN3'], r'QNI\([^\n]+>(\d+) then')
    lock = find(body['GS3'], r'SCI\(SFI,(\d+),([\d.]+)\)')
    shift.update(cooldownKey=integer(lock[1]), lockMs=integer(lock[2], 1000), effect=original_effect(combat, combat.ability_func[shift['id']]['Specialart']))
    multiplier = number(body['GN3'], r'set MKO=(\d+)\*SUI')
    extra = find(body['GN3'], r'if SUI==(\d+) then\nset MKO=MKO\+(\d+)')
    if 'QX2>MKO' not in body['GN3']:
        raise ValueError('Original Phase Shift timer comparison changed')
    for level in shift['levels']:
        limit = level['rank'] * multiplier + (integer(extra[2]) if level['rank'] == integer(extra[1]) else 0)
        level['invulnerableMs'] = (limit + 1) * shift['periodMs']
    coil_id = rawcode(find(body['GL3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    coil.update(proxy=combat.unit(coil_id), periodUs=number(body['GK3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000), radius=number(body['GL3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),'), breakDistance=number(body['GJ3'], r'if QNI\([^\n]+>(\d+) then'), allowedAncientTypes=[rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])])
    coil['scepter'] = scepter_data(combat, body, hero_id, coil['id'], upgraded)
    coil['lightning'] = lightning_data(combat, find(body['GK3'], r'AddLightning\("([^"]+)"')[1])
    tint = find(body['GK3'], r'SetLightningColor\(UZI,([^)]*)\)')[1].split(',')
    coil['lightning']['color'] = [(integer(value, 10000) * 255 + 5000) // 10000 for value in tint]
    initial = rawcode(find(body['GY3'], r'IA1\(I01,(\d+)\)')[1])
    normal = rawcode(find(body['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    enhanced = rawcode(find(body['GX3'], r'IA1\(I01,(\d+)\)')[1])
    db = combat.tables['AbilityData']
    base = find(body['GL3'], r'set BQI=SUI\*(\d+)\+(\d+)')
    bonus = number(body['GX3'], r'P6I\(P7I,P8I,1,SUI\*\d+\+\d+\+(\d+)\)', 100)
    stun = find(body['GX3'], r'DD1\(P7I,P8I,([\d.]+)\+([\d.]+)\*SUI\)')
    thresholds = [(integer(duration, 1000), rank) for duration, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', body['DB1'])]
    for definition, duration in [(coil, number(body['GL3'], r'local real DC1=(\d+)', 1000)), (extended, number(body['GL3'], r'set DC1=(\d+)', 1000))]:
        for level in definition['levels']:
            rank = level['rank']
            initial_damage = integer(base[1], 100) * rank + integer(base[2], 100)
            requested = integer(stun[1], 1000) + integer(stun[2], 1000) * rank
            index = next(index for threshold, index in thresholds if requested >= threshold)
            broken, n = (enhanced, str(rank)) if definition is extended else (normal, index)
            row = db[broken]
            level.update(durationMs=duration, initialHundredths=initial_damage, initialStunMs=integer(db[initial]['HeroDur1'], 1000), initialStunBuff=db[initial]['BuffID1'], initialStunAbility=initial, breakHundredths=initial_damage + (bonus if definition is extended else 0), breakStunMs=integer(row.get('HeroDur' + n, row['Dur' + n]), 1000), breakStunAbility=broken, breakStunRank=integer(n), breakStunBuff=row.get('BuffID' + n, row['BuffID1']))
    voice = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'puck' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    nc = find(body['main'], r'set NC=CreateSound\("([^"]+)",false,true,true,(\d+),(\d+),"([^"]+)"\)')
    sounds['puckOrb'] = {'paths': [combat.resource(nc[1].replace('\\\\', '\\'))], 'source': {'function': 'main/HI3/IO1', 'looping': False, 'is3d': True, 'fadeInMs': integer(nc[2]), 'fadeOutMs': integer(nc[3]), 'eax': nc[4], 'distanceCutoff': number(body['main'], r'SetSoundDistanceCutoff\(NC,([\d.]+)\)')}}
    sounds['puckError'] = interface_error_sound(combat, body['PZI'])
    table = r'UI\SoundInfo\AbilitySounds.slk'
    label = combat.ability_func[shift['id']]['Effectsound']
    sound = slk(combat.read(table))[label]
    sounds['puckShift'] = {'paths': [combat.resource(sound['DirectoryBase'].rstrip('\\') + '\\' + value) for value in sound['FileNames'].split(',')], 'source': {'source': table, 'label': label, 'looping': False, 'is3d': True}}
    dummy = combat.unit(rift['proxyId'])
    portrait = hero['model'][:-4] + '_portrait.mdx'
    resources = {hero['model'], hero['icon'], hero['projectile'], dummy['model'], orb['proxy']['model'], coil['proxy']['model'], coil['lightning']['texture'], rift['buff']['model'], rift['casterEffect']['model'], rift['areaEffect']['model'], rift['targetEffect']['model'], shift['effect']['model']}
    if combat.store.contains(portrait):
        resources.add(combat.resource(portrait))
    for ability in definitions.values():
        resources.update([ability['icon'], ability['researchIcon'], *ability['effects']])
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
    auxiliary = [{'command': 5, 'abilityId': jaunt_id, 'rankSlot': 0, 'fixedRank': 1, 'cooldownSlot': 5}]
    spec = {'key': 'puck', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(','))), 'auxiliaryAbilities': auxiliary}
    return {'heroSpec': spec, 'abilities': definitions, 'summonedUnits': {orb_id: orb['proxy'], coil_id: coil['proxy'], dummy['id']: dummy}, 'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': events, 'explicitSounds': sounds, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Apsh native/model invisibility vs scripted GN3 last 250ms guardian and zero timer order priority', 'Untested Windows unit selection after Jaunt and natural collision correction', 'Orb timer grouping and heading rounding, model scale multiplication and group order', 'Native ANsi/Blizzard/Magic immunity defaults and AHtb timing, A0X6 missing HeroDur20 uses Dur20']}
