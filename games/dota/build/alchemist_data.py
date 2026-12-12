import hashlib
import re

from economy_data import integer, rawcode
from extract import string_sections
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def require(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Alchemist original source changed: ' + pattern)
    return found


def number(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def text_tag(body):
    color = require(body, r'SetTextTagColor\(tt,(\d+),(\d+),(\d+),(\d+)\)')
    return {
        'fontSizeMillionths': number(body, r'SetTextTagText\(tt,.+,([\d.]+)\)', 1000000),
        'colorRgba': [integer(value) for value in color.groups()], 'height': number(body, r'SetTextTagPosUnit\(tt,\w+,(\d+)\)'),
        'velocityMillionths': [0, number(body, r'SetTextTagVelocity\(tt,0,([\d.]+)\)', 1000000)],
        'fadeMs': number(body, r'SetTextTagFadepoint\(tt,([\d.]+)\)', 1000), 'lifetimeMs': number(body, r'SetTextTagLifespan\(tt,([\d.]+)\)', 1000),
    }


def acid_spray(combat, bodies, spell):
    start, tick, check = [bodies[key] for key in ['QY2', 'QW2', 'QZ2']]
    source = rawcode(require(start, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    aura = rawcode(require(bodies['AcidSpray_EffectCode'], r'return (\d+)')[1])
    fields = combat.tables['AbilityData'][aura]
    damage = require(tick, r'set JO=(\d+)\+GetUnitAbilityLevel\(SFI,\(\d+\)\)\*(\d+)')
    if fields['code'] != 'AHad' or 'TimerStart(t,1,true,function QW2)' not in start:
        raise ValueError('Acid Spray aura changed')
    for level in spell['levels']:
        rank = str(level['rank'])
        level.update({'damageHundredths': integer(damage[1], 100) + integer(damage[2], 100) * level['rank'],
                      'armorRadius': integer(fields['Area' + rank]), 'armorHundredths': integer(fields['DataA' + rank], 100), 'lingerMs': integer(fields['HeroDur' + rank], 1000)})
    spell.update({
        'proxy': unit_data(combat, source), 'effectAbility': aura, 'buff': buff_data(combat, fields['BuffID1']), 'auraFields': fields,
        'periodMs': number(start, r'TimerStart\(t,([\d.]+),true', 1000), 'damageRadius': number(tick, r'GroupEnumUnitsInRange\(Z51,x,y,(\d+),'),
        'lastCounter': number(tick, r'if QX2>(\d+) then'), 'initialCounter': number(start, r'SaveInteger\(LY,\(S5I\),\(28\),\((\d+)\)\)'),
        'excludedType': rawcode(require(check, r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]),
        'excludedMarker': rawcode(require(check, r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
    })


def concoction(combat, bodies, spell, throw):
    start, timer, flight, explode = [bodies[name] for name in ['Q62', 'Q52', 'Q12', 'QI2']]
    dummy = rawcode(require(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1])
    projectile = rawcode(require(bodies['Q22'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    stun = rawcode(require(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    fields = combat.tables['AbilityData'][stun]
    tiers = []
    for value, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1']):
        tiers.append({'minimumMs': integer(value, 1000), 'rank': integer(rank), 'durationMs': integer(fields['Dur' + rank], 1000),
                      'heroDurationPresent': 'HeroDur' + rank in fields, 'heroDurationMs': integer(fields.get('HeroDur' + rank, fields['Dur' + rank]), 1000)})
    damage = require(explode, r'set ATI=\((\d+)\+(\d+)\*SUI\)\*UH1/([\d.]+)')
    duration = require(explode, r'set ASI=\(([\d.]+)\+([\d.]+)\*SUI\)\*UH1/([\d.]+)')
    fuse = require(timer, r'if GW1-QO2>\(([\d.]+)\+([\d.]+)\)then')
    if damage[3] != duration[3] or damage[3] != fuse[1] or 'call QI2(P7I,P8I,UH1)' not in flight:
        raise ValueError('Concoction charge and projectile formulas diverged')
    radius = require(explode, r'GroupEnumUnitsInRange\(g,GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+)\+(\d+),')
    for level in spell['levels']:
        level.update({'damageHundredths': integer(damage[1], 100) + integer(damage[2], 100) * level['rank'], 'stunMs': integer(duration[1], 1000) + integer(duration[2], 1000) * level['rank']})
    spell.update({
        'throw': throw['id'], 'periodMs': number(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000), 'immediate': 'call TriggerEvaluate(t)' in start,
        'maximumMs': integer(fuse[1], 1000), 'graceMs': integer(fuse[2], 1000),
        'marker': original_effect(combat, require(start, r'local string s="([^"]+)"')[1]),
        'text': text_tag(bodies['Q32']), 'labels': [{'greaterThanMs': integer(number, 1000), 'value': label} for number, label in re.findall(r'if DC1>([\d.]+) then\nreturn"([\d.]+)"', bodies['Q42'])],
        'colors': [[integer(x) for x in rgb] for rgb in re.findall(r'SetUnitVertexColor\(P7I,(\d+),(\d+),(\d+),255\)', timer) if rgb[1] != '255'],
        'projectile': unit_data(combat, projectile), 'proxy': unit_data(combat, dummy), 'stun': {'ability': stun, 'tiers': tiers, 'buff': buff_data(combat, fields['BuffID1'])},
        'motionUs': number(bodies['Q22'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000),
        'step': number(flight, r'GetUnitX\(IG1\)\+(\d+)\*Cos'), 'arrival': number(flight, r'GetUnitY\(P8I\)\)<=(\d+) then'),
        'radius': integer(radius[1]) + integer(radius[2]), 'explosion': original_effect(combat, require(explode, r'AddSpecialEffect\("([^"]+)"')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    })
    throw['effect'] = original_effect(combat, throw['nativeFunctions']['Casterart'], throw['nativeFunctions']['Casterattach'])


def build_alchemist(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for key, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, row)
    names = ('Q02 QI2 Q12 Q22 Q32 Q42 Q52 Q62 Q72 NA1 Q82 Q92 QA2 QG2 N91 AcidSpray_RawCode AcidSpray_EffectCode QH2 QZ2 QV2 '
             'QW2 QY2 NB1 QJ2 QK2 QL2 Register_ChemicalRage WF1 CA1 CI1 IC1 DD1 DB1 P6I QCI Q9I NNI IA1 UEI QNI').split()
    bodies = {key: combat.function(key) for key in names}
    for key in ['NA1', 'NB1', 'N91']:
        if 'call ExecuteFunc("' + key + '")' not in bodies['WF1']:
            raise ValueError('Missing original Alchemist registration ' + key)
    raw = combat.tables['UnitAbilities']['N01I']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A0IL', 'A1NI', 'A0O3', 'ANcr']:
        raise ValueError('Alchemist ability assignment changed')
    secondary = rawcode(require(bodies['Q62'], r'call IA1\(P7I,(\d+)\)')[1])
    abilities = {key: combat.ability(key) for key in [*skills, secondary]}
    for index, (key, ability) in enumerate(abilities.items()):
        functions = combat.ability_func[key]
        ability.update({'target': ['point', 'none', 'passive', 'none', 'unit'][index], 'kind': 'passive' if index == 2 else 'active',
                        'animation': functions.get('Animnames', 'spell'), 'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': functions, 'nativeRuntimeObserved': False})
    acid, brew, greed, rage, throw = [abilities[key] for key in [*skills, secondary]]
    acid_spray(combat, bodies, acid)
    concoction(combat, bodies, brew, throw)
    if 'ATTACK_TYPE_HERO,DAMAGE_TYPE_NORMAL' not in bodies['P6I']:
        raise ValueError('Alchemist physical damage type changed')
    acid['damageProfile'] = {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    cap = require(bodies['QA2'], r'local integer QD2=(\d+)\+(\d+)\*SUI')
    base = require(bodies['QA2'], r'Q9I\(QE2\+SUI\*(\d+)\+(\d+),QD2\)')
    for level in greed['levels']:
        level.update({'baseGold': integer(base[2]) + level['rank'] * integer(base[1]), 'maximumGold': integer(cap[1]) + level['rank'] * integer(cap[2])})
    greed.update({'key': number(bodies['QA2'], r'QC2=\(LoadInteger\(LY,\(S5I\),\((\d+)\)'),
                  'extraGold': number(bodies['QA2'], r'QE2=QC2\*(\d+)'), 'durationMs': number(bodies['QA2'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)', 1000), 'text': text_tag(bodies['QA2'])})
    forms = []
    for level in rage['levels']:
        rank = str(level['rank'])
        form = combat.unit(rage['nativeFields']['UnitID' + rank])
        forms.append({key: form[key] for key in ['id', 'attackTimeMs', 'attackPointMs', 'hpRegenHundredths', 'manaRegenHundredths', 'moveSpeed', 'model', 'modelScale']})
        level.update({'morphMs': integer(rage['nativeFields']['Dur' + rank], 1000)})
    rage.update({'forms': forms, 'animation': 'morph', 'buff': buff_data(combat, rage['nativeFields']['BuffID1']),
                 'manaRefreshRegistrationObserved': bool(re.search(r'call (?:Register_ChemicalRage\(\)|ExecuteFunc\("Register_ChemicalRage"\))', combat.jass))})
    hero = combat.unit('N01I')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    taverns = [key for key, row in combat.func.items() if 'N01I' in row.get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Alchemist tavern membership changed')
    events = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'alchemist', 'id': 'N01I', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['N01I']['Buttonpos'].split(',')],
                     'auxiliaryAbilities': [{'abilityId': secondary, 'command': 5, 'rankSlot': 1, 'cooldownSlot': 4, 'fixedRank': 1}]},
        'abilities': abilities, 'summonedUnits': {unit['id']: unit for unit in [acid['proxy'], brew['proxy'], brew['projectile']]}, 'explicitSounds': {}, 'modelSoundEvents': events,
        'appearance': {'nativeSequences': original_effect(combat, hero['model'])['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {key: hashlib.sha256(value.encode('latin1')).hexdigest() for key, value in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Acid Spray AHad native aura update cadence, 2s linger, center geometry and simultaneous overlap',
            'Q52 fixed timers, Q12 20ms subframes, DD1 native target eligibility, omitted HeroDur20 fallback and launch latency',
            'Original ANcr morph collision, disjoint and buff timing. Register_ChemicalRage call not observed in the provided script',
            'QG2 typed chat summaries and original text tag rendering and observer audience',
        ],
    }
