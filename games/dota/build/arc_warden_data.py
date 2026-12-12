from copy import copy
import re

from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure
from queen_of_pain_data import label_sound
from venomancer_data import unit_data


def check(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Arc Warden 6.83d source mismatch ' + pattern)
    return match


def period(body, repeat=True):
    return integer(check(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),' + ('true' if repeat else 'false') + r'\)')[1], 1000000)


def radius(body, predicate):
    return sum(map(integer, check(body, r',(\d+)\+(\d+),Condition\(function ' + predicate + r'\)').groups()))


def flux_data(combat, bodies, spell):
    start, tick = bodies['CS6'], bodies['CN6']
    rows = combat.tables['AbilityData']
    books = [rawcode(value) for value in re.findall(r'(?:integer |set )OO1=(\d+)', start)]
    debuffs = []
    for book in books:
        ability, art = rows[book]['DataA1'].split(',')
        row = rows[ability]
        if rows[book]['code'] != 'Aspb' or row['code'] != 'Aasl' or row['targs1'] != 'self':
            raise ValueError('Flux original spellbook changed')
        debuffs.append({'book': book, 'ability': ability, 'art': art, 'buff': original_buff(combat, row['BuffID1']),
                        'moveBasisPoints': -integer(row['DataA1'], 10000)})
    model = check(start, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    rate = check(tick, r'P6I\(P7I,P8I,1,SUI\*(\d+)\*([\d.]+)\)')
    spell.update(debuffs=debuffs, clone=rawcode(check(start, r'GetUnitTypeId\(P7I\)==(\d+)')[1]),
                 effect=original_effect(combat, model[1], model[2]), explicitFirst='TriggerEvaluate(t)' in start,
                 periodUs=period(start), radius=radius(tick, 'CA1'),
                 oldLimit=integer(check(tick, r'or NPI>(\d+) or')[1]),
                 pulseEvery=integer(check(tick, r'ModuloInteger\(NPI,(\d+)\)')[1]),
                 scriptFunctions='QO1 CT6 CS6 CN6 RKI NNI CA1 P6I'.split())
    for rank in spell['levels']:
        rank['tickHundredths'] = rank['rank'] * integer(rate[1]) * integer(rate[2], 100)


def field_data(combat, bodies, spell):
    start, tick, enter, leave = [bodies[k] for k in ['CL6', 'CK6', 'CJ6', 'CY6']]
    rows = combat.tables['AbilityData']
    timeout = check(start, r'TimerGetElapsed\(M\)\)\+(\d+)\+([\d.]+)\*SUI')
    evasion = rawcode(check(enter, r'UnitMakeAbilityPermanent\(GetEnumUnit\(\),true,(\d+)\)')[1])
    books = [rawcode(v) for v in re.findall(r'set KMI=(\d+)', enter)]
    removals = [rawcode(v) for v in re.findall(r'UnitRemoveAbility\(GetEnumUnit\(\),(\d+)\)', leave)]
    if books != removals[:len(books)] or rows[evasion]['code'] != 'AEev':
        raise ValueError('Magnetic Field cleanup or native evasion changed')
    spell.update(periodUs=period(start), heroRadius=radius(tick, 'CU1'), buildingRadius=radius(tick, 'CX1'),
                 evasion=evasion, evasionBasisPoints=integer(rows[evasion]['DataA1'], 10000),
                 excludedTypes=[rawcode(v) for v in re.findall(r'id==(\d+)', bodies['BJ1'])], removals=removals,
                 effect=original_effect(combat, check(start, r'AddSpecialEffect\("([^"]+)",QJI,QKI')[1]),
                 scriptFunctions='Q11 CM6 CL6 CK6 CJ6 CY6 CU1 CX1 BJ1 CI1'.split())
    for rank, book in zip(spell['levels'], books, strict=True):
        dodge, speed = rows[book]['DataA1'].split(',')
        if dodge != evasion or rows[book]['code'] != 'Aspb' or rows[speed]['code'] != 'AIas':
            raise ValueError('Magnetic Field speed or evasion component changed')
        rank.update(book=book, speed=speed, speedBasisPoints=integer(rows[speed]['DataA1'], 10000),
                    durationUs=integer(timeout[1], 1000000) + rank['rank'] * integer(timeout[2], 1000000))


def spark_data(combat, bodies, spell):
    start, arm, wait, chase, hit = [bodies[k] for k in ['CW6', 'CV6', 'CZ6', 'CH6', 'CG6']]
    ident = rawcode(check(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    unit = unit_data(combat, ident)
    sequences = list(unit['nativeSequences'])
    phases = [integer(check(body, r'SetUnitAnimationByIndex\(IG1,(\d+)\)')[1]) for body in [start, arm, chase, hit]]
    limit = check(wait, r'GetTriggerEvalCount\(t\)>(\w+)/([\d.]+)')
    if integer(limit[2], 1000000) != period(arm) or 'if d<RJ then' not in bodies['AQ1']:
        raise ValueError('Spark Wraith closest-target poll changed')
    power = check(hit, r'P6I\(IG1,P8I,1,(\d+)\+(\d+)\*SUI\)')
    spell.update(unit=ident, sequences=[sequences[i] for i in phases], armUs=period(start, False),
                 waitUs=integer(check(combat.jass, r'(?m)^constant real ' + limit[1] + r'=([\d.]+)$')[1], 1000000),
                 pollUs=period(arm), flightUs=period(chase), radius=radius(wait, 'CE1'),
                 step=integer(check(hit, r'set x=GetUnitX\(IG1\)\+(\d+)\*Cos')[1]),
                 arrival=integer(check(hit, r'QLI\(IG1,P8I\)<(\d+)')[1]),
                 opacity=integer(check(chase, r'SetUnitVertexColor\(IG1,255,255,255,(\d+)\)')[1]),
                 scriptFunctions='QI1 CX6 CW6 CV6 CZ6 CH6 CG6 CE1 AU1 AQ1 QNI QLI UEI P6I'.split())
    for rank in spell['levels']:
        rank['damageHundredths'] = integer(power[1], 100) + rank['rank'] * integer(power[2], 100)
    return unit


def copy_rules(combat, bodies, double):
    script = bodies['D06']
    excluded = re.findall(r'GetItemTypeId\(UnitItemInSlot\(P7I,i\)\)!=FR0\[(\w+)\]', script)
    locked = re.findall(r'GetItemTypeId\(BA1\)==FR0\[(\w+)\]', script)
    aliases = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        labels = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        for key in labels.intersection(excluded + locked):
            if item:
                aliases[key] = rawcode(item[1])
    if any(value not in combat.tables['ItemData'] for value in aliases.values()):
        raise ValueError('Unresolved Tempest Double inventory alias')
    double.update(excludedItems=[aliases[k] for k in excluded], nonDroppingItems=[aliases[k] for k in locked],
                  placeholders=[rawcode(v) for v in re.findall(r'(?:integer |set )DI6=(\d+)', script)],
                  copiedSkills=[rawcode(v) for v in re.findall(r'SelectHeroSkill\(CP6,(\d+)\)', script)],
                  removed=rawcode(check(script, r'UnitRemoveAbility\(CP6,(\d+)\)')[1]))


def double_data(combat, bodies, spell, spec):
    start, remove = bodies['D06'], bodies['CU6']
    ident = rawcode(check(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    clone = build_hero(combat, {**spec, 'id': ident})
    clone['unitTypes'] = list(dict.fromkeys([*clone['unitTypes'], 'hero']))
    slots = integer(check(start, r'exitwhen i>(\d+)')[1]) + 1
    native = combat.tables['AbilityData']
    inventory, = [key for key in clone['nativeAbilityIds'] if native[key]['code'] == 'AInv']
    if slots != integer(native[inventory]['DataA1']) or 'SuspendHeroXP(CP6,true)' not in start:
        raise ValueError('Tempest Double inventory or experience changed')
    cost = check(start, r'UNIT_STATE_LIFE\)\*\(1-\(([\d.]+)-([\d.]+)\*SUI\)\)')
    art = check(start, r'AddSpecialEffectTarget\("([^"]+)",CP6,"([^"]+)"')
    row = spell['nativeFields']
    spell.update(unit=ident, dummy=row['UnitID1'], dummyMs=integer(row['Dur1'], 1000), dummyBuff=row['BuffID1'],
                 addToSelection='call SelectUnitAddForPlayer(CP6,GetOwningPlayer(P7I))' in start,
                 effect=original_effect(combat, art[1], art[2]), expireEffect=original_effect(combat, check(remove, r'AddSpecialEffect\("([^"]+)"')[1]),
                 summonedEffect=original_effect(combat, spell['nativeFunctions']['Targetart']),
                 expiryUsesXTwice='GetUnitX(CP6),GetUnitX(CP6)' in remove, slots=slots,
                 periodUs=period(start), ticks=integer(check(remove, r'GetTriggerEvalCount\(t\)==(\d+)')[1]),
                 removeUs=max(integer(v, 1000000) for v in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', remove)),
                 scriptFunctions='Q21 D16 D06 CU6 CQ6 CR6 TII'.split())
    copy_rules(combat, bodies, spell)
    for rank in spell['levels']:
        rank['remainingBasisPoints'] = 10000 - integer(cost[1], 10000) + rank['rank'] * integer(cost[2], 10000)
    return clone


def build_arc_warden(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'N0MK'
    names = 'WF1 QI1 Q11 QO1 Q21 Q31 CT6 CS6 CN6 CX6 CW6 CV6 CZ6 CH6 CG6 CM6 CL6 CK6 CJ6 CY6 D16 D06 CU6 CQ6 CR6 UG5 UF5 TII AU1 AQ1 QNI QLI UEI CE1 RKI NNI CA1 CI1 CU1 CX1 BJ1 IC1 IA1 P6I main'
    bodies = {name: combat.function(name) for name in names.split()}
    registered = check(bodies['WF1'], r'elseif WG1==' + combat.tables['UnitData'][ident]['points'] + r' then\n([\s\S]+?)elseif')[1]
    tavern, = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    spec = {'id': ident, 'key': 'arcWarden', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident]['Buttonpos'].split(',')], 'abilities': keys}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    abilities = {key: combat.ability(key) for key in keys}
    for spell, mode in zip(abilities.values(), ['unit', 'point', 'point', 'none'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update(target=mode, targetTypes=[t for t in targets if t and t != '_'], nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell').split(',')[0].lower(), nativeRuntimeObserved=False,
                     researchHotkey=clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey'])))
    flux, field, spark, double = abilities.values()
    flux_data(combat, bodies, flux)
    field_data(combat, bodies, field)
    wraith = spark_data(combat, bodies, spark)
    clone = double_data(combat, bodies, double, spec)
    unused = rawcode(check(bodies['UG5'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    if unused in keys or unused in combat.tables['UnitAbilities'][clone['id']]['heroAbilList'].split(',') or flux['clone'] != clone['id']:
        raise ValueError('Arc Warden clone ability set changed')
    packet = check(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    for spell, predicate in [(flux, 'CA1'), (field, 'CU1'), (spark, 'CE1')]:
        spell['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
        spell['excludedMarker'] = rawcode(check(bodies[predicate], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
        if spell is not field:
            spell['damageProfile'] = {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1}
    units = {unit['id']: unit for unit in [clone, wraith, unit_data(combat, double['dummy'])]}
    voice = combat.tables['UnitUI'][ident]['unitSound']
    labels = slk(combat.read(r'UI\SoundInfo\UnitAckSounds.slk'))
    attack = 'YesAttack' if voice + 'YesAttack' in labels else 'Yes'
    sounds = {'arcWarden' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', attack), ('Ready', 'Ready')]}
    metadata, model_sounds = resource_closure(combat, [path for path in combat.resources if path.endswith('.mdx')])
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance, 'unavailableSkill': unused,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registered), 'summonedUnits': units,
            'explicitSounds': sounds, 'modelSoundDependencies': model_sounds, 'modelDependencies': metadata,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Native Flux first evaluation, two slow containers, simultaneous cleanup and spell block.',
                                    'Magnetic Field overlapping groups, native CA1 ally classification and ACes event ordering.',
                                    'Spark Wraith animation transition, float32 pursuit and native closest-target tie order.',
                                    'Tempest Double engine inventory flags, cooldowns, death and forced selection timing.',
                                    'Clone hero status for other abilities uses the shared summoned-unit representation.']}
