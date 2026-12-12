from copy import copy
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_effect, original_buff, resource_closure
from queen_of_pain_data import label_sound
from venomancer_data import unit_data


def check(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Goblin Shredder 6.83d source mismatch ' + pattern)
    return match


def constant(combat, key):
    return integer(check(combat.jass, r'(?m)^constant real ' + key + r'=([\d.]+)$')[1])


def damage_profile(bodies, mode):
    packet = check(bodies['P6I'], r'P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    return {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': mode}


def target_art(combat, body):
    call = check(body, r'AddSpecialEffectTarget\("([^"]+)",\w+(?:\(\))?,"([^"]+)"\)')
    return original_effect(combat, call[1], call[2])


def damage_levels(spell, formula, name):
    for level in spell['levels']:
        level[name] = integer(formula[1], 100) + level['rank'] * integer(formula[2], 100)


def primary_attributes(bodies):
    names = {}
    aliases = dict(re.findall(r'set (DC0\[\d+\])=(\d+)', bodies['ZE1']))
    for array, bound, label in [('DZ0', 'DV0', 'AGI'), ('DW0', 'DX0', 'STR'), ('DY0', 'DJ0', 'INT')]:
        total = integer(check(bodies['ZE1'], r'set ' + bound + r'=(\d+)')[1])
        entries = re.findall(r'set ' + array + r'\[(\d+)\]=(\d+|DC0\[\d+\])', bodies['ZE1'])
        if len(entries) != total:
            raise ValueError('SEI original attribute index incomplete')
        for _, value in entries:
            names.setdefault(rawcode(aliases.get(value, value)), label)
    for condition, result in re.findall(r'if (id==[\d\w =]+) then\nreturn ([123])', bodies['SEI']):
        for value in re.findall(r'id==(\d+)', condition):
            names.setdefault(rawcode(value), {'1': 'INT', '2': 'AGI', '3': 'STR'}[result])
    return names


def spin_data(combat, bodies, spin):
    start, target = bodies['O76'], bodies['O66']
    key = check(start, r'UPI\(x,y,(\w+)\)>0 then')[1]
    radius = constant(combat, key)
    mode = check(start, r'set JLI=(\d+)\nelse\nset JLI=(\d+)')
    spin.update(treeHalfWidth=radius, radius=radius + integer(check(start, r'GroupEnumUnitsInRange\(g,x,y,' + key + r'\+(\d+)')[1]),
                attributeUs=integer(check(target, r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000000),
                reductionBasisPoints=integer(check(target, r'set JC3=([\d.]+)')[1], 10000),
                subtract=integer(check(target, r'GetHeroAgi\(P8I,false\)\)-(\d+)')[1]),
                primary=primary_attributes(bodies), effect=target_art(combat, start), impact=target_art(combat, target),
                treeProfile=damage_profile(bodies, integer(mode[1])), normalProfile=damage_profile(bodies, integer(mode[2])),
                scriptFunctions='PK1 O86 O76 O66 O56 SEI ZE1 C51 UPI URI RJI P6I'.split())
    damage_levels(spin, check(target, r'P6I\(P7I,P8I,JLI,(\d+)\+(\d+)\*SUI\)'), 'damageHundredths')


def chain_data(combat, bodies, chain):
    start, cast, pull = bodies['OF6'], bodies['OE6'], bodies['OB6']
    extend = check(start, r'set CT3=(\d+)\+(\d+)\*SUI\nset MKO=CT3/(\d+)')
    chain.update(head=rawcode(check(cast, r'set ID=(\d+)')[1]), link=rawcode(check(cast, r'local integer ID=(\d+)')[1]),
                 strokeUs=integer(check(start, r'TriggerRegisterTimerEvent\(t,([\d.]+)/MKO,true')[1], 1000000),
                 step=integer(extend[3]), treeHalfWidth=integer(check(cast, r'local real d=(\d+)')[1]),
                 cutHalfWidth=integer(check(pull, r'UPI\(GetUnitX\(SFI\),GetUnitY\(SFI\),(\d+)\)')[1]),
                 radius=integer(check(pull, r'GetUnitY\(SFI\),(\d+),Condition\(function CD1')[1]),
                 excludedHook=rawcode(re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)', bodies['CD1'])[-1]),
                 interruptBuffs=[rawcode(v) for v in re.findall(r'GetUnitAbilityLevel\(\(u\),\((\d+)\)\)', bodies['BG1'])],
                 interruptIntegers=[integer(v) for v in re.findall(r'GetHandleId\(\(u\)\)\),\(\((\d+)\)\)', bodies['BG1'])],
                 impact=target_art(combat, bodies['O96']), damageProfile=damage_profile(bodies, 3),
                 scriptFunctions='PL1 OG6 OF6 OE6 OD6 OB6 OA6 O96 BG1 CD1 UEI UPI URI RJI P6I'.split())
    damage_levels(chain, check(bodies['O96'], r'P6I\(P7I,P8I,3,(\d+)\+(\d+)\*SUI\)'), 'damageHundredths')
    for level in chain['levels']:
        distance = integer(extend[1]) + level['rank'] * integer(extend[2])
        if level['castRange'] != distance or distance % chain['step']:
            raise ValueError('Timber Chain distance disagrees with OF6')
        level['maximum'] = distance // chain['step']


def armor_data(combat, bodies, armor):
    rows = combat.tables['AbilityData']
    books = []
    art = None
    for index, value in re.findall(r'set JNI\[(\d+)\]=(\d+)', bodies['PM1']):
        key = rawcode(value)
        defense, healing, *effects = rows[key]['DataA1'].split(',')
        art = art or effects[0]
        if rows[key]['code'] != 'Aspb' or integer(index) != len(books) + 1 or rows[defense]['code'] != 'AIde' or rows[healing]['code'] != 'Arel' or set(effects) != {art}:
            raise ValueError('Reactive Armor native book changed')
        books.append({'book': key, 'armor': defense, 'regen': healing, 'effectCount': len(effects),
                      'armorHundredths': integer(rows[defense]['DataA1'], 100), 'regenHundredths': integer(rows[healing]['DataA1'], 100)})
    if len(books) != integer(check(bodies['OH6'], r'exitwhen i>(\d+)')[1]) or not art:
        raise ValueError('Reactive Armor JNI length mismatch')
    fields = combat.ability_func[art]
    armor.update(kind='passive', hotkey=clean(combat.ability_strings[armor['id']].get('Hotkey', '')),
                 counterKey=integer(check(bodies['OH6'], r'GetHandleId\(P7I\)\),\((\d+)\)')[1]),
                 durationUs=integer(check(bodies['OV6'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000000),
                 books=books, art=art, effect=original_effect(combat, fields['TargetArt'], fields['Targetattach']),
                 scriptFunctions='PM1 OX6 OW6 OV6 OZ6 OH6'.split())
    cap = integer(check(bodies['OH6'], r'IMinBJ\(NPI,(\d+)\*SUI\)')[1])
    for level in armor['levels']:
        level['cap'] = cap * level['rank']


def scepter_data(combat, bodies):
    alias = check(bodies['ED1'], r'EE1==1160786738 then\nreturn (\w+)')[1]
    book = rawcode(check(bodies['EF1'], r'EE1==1160786738 then\nreturn (\d+)')[1])
    ability = rawcode(check(bodies['XAO'], r'IA1\(P7I,(\d+)\)')[1])
    if 'FR0[' + alias + ']' not in bodies['X8O'] or 'call ExecuteFunc("XAO")' not in bodies['X8O'] or combat.tables['AbilityData'][book]['code'] != 'Aspb':
        raise ValueError('Timbersaw Scepter mapping changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {alias}
    items = set()
    own = None
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        labels = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        match = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if match and labels & aliases:
            ident = rawcode(match[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
                if alias in labels:
                    own = ident
    if own is None:
        raise ValueError('I0R0 replacement missing')
    return {'ability': ability, 'book': book, 'item': own, 'itemIds': sorted(items)}


def slow_data(combat, bodies):
    body = bodies['OJ6']
    carrier = rawcode(check(body, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])
    ability = rawcode(check(body, r'UnitAddAbility\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][ability]
    calculation = check(body, r'QAI\(Q9I\(R2I\(100-Z43\)/(\d+),(\d+)\),(\d+)\)')
    values = []
    for n in range(1, integer(row['levels']) + 1):
        index = str(n)
        if row['BuffID' + index] != row['BuffID1'] or row['Dur' + index] != row['HeroDur' + index] or integer(row['Dur' + index], 1000) != integer(row['Dur1'], 1000):
            raise ValueError('Original Chakram slow ranks changed')
        values.append(integer(row['DataA' + index], 10000))
    return {'proxy': carrier, 'ability': ability, 'order': combat.ability_func[ability]['Order'], 'values': values,
            'buff': original_buff(combat, row['BuffID1']), 'durationMs': integer(row['Dur1'], 1000),
            'step': integer(calculation[1]), 'max': integer(calculation[2]), 'min': integer(calculation[3]),
            'effect': original_effect(combat, combat.ability_func[ability]['Casterart'])}


def blade_data(combat, bodies, blade, recall, second):
    scripts = 'PS1 AO6 A16 AI6 A06 OU6 OQ6 OP6' if second else 'PN1 OR6 OT6 OM6 OL6 OK6 OJ6 OY6'
    start, tick, moving, steady = [bodies[name] for name in scripts.split()[2:6]]
    step, back = map(integer, re.findall(r'set x=GetUnitX\(IG1\)\+(\d+)\*Cos', tick))
    outbound, stationary, inward = re.findall(r'GroupEnumUnitsInRange\(g,x,y,(\w+)\+25,Condition', tick)
    if outbound != inward or 'ON6==2' not in tick:
        raise ValueError('Chakram travel radius or trigger changed')
    marker = check(steady, r'SCI\(GetEnumUnit\(\),(\d+),([\d.]+)\)')
    blade.update(unit=rawcode(check(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]), returnId=recall['id'],
                 periodUs=integer(check(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
                 outStep=step, backStep=back, arrival=integer(check(tick, r'QNI\(x,y,QJI,QKI\)<(\d+)')[1]),
                 markerKey=integer(marker[1]), markerUs=integer(marker[2], 1000000),
                 blockedKey=integer(check(steady, r'GetEnumUnit\(\)\)\)\),\(\((\d+)\)')[1]),
                 disarm=rawcode(check(bodies['BT1'], r'IA1\(u,(\d+)\)')[1]),
                 disarmKey=integer(check(bodies['BT1'], r'LoadInteger\(LY,\(S5I\),\((\d+)\)')[1]),
                 lockKey=integer(check(tick, r'GetHandleId\(P7I\)\),\((\d+)\)\)\)==-1')[1]),
                 nativeCode=integer(check(tick, r'GetHandleId\(P7I\)\),\(\d+\)\)\)==(\d+) then')[1]),
                 travelRadius=constant(combat, outbound) + 25, stayRadius=constant(combat, stationary) + 25,
                 cutHalfWidth=integer(check(tick, r'UPI\(x,y,(\d+)\)')[1]), pulseSteps=integer(check(tick, r'if NPI==(\d+) then')[1]),
                 withdrawDistance=integer(check(tick, r'QLI\(P7I,IG1\)>(\d+)')[1]), damageProfile=damage_profile(bodies, 3),
                 impact=target_art(combat, moving), scriptFunctions=(scripts + ' BT1 BP1 BS1 QLI SCI SBI CA1 UPI URI RJI P6I').split())
    damage_levels(blade, check(moving, r'P6I\(\w+,GetEnumUnit\(\),3,(\d+)\+(\d+)\*\w+\)'), 'travelHundredths')
    damage = check(steady, r'P6I\(\w+,GetEnumUnit\(\),3,\((\d+)\+(\d+)\*\w+\)\*([\d.]+)\)')
    cost = check(tick, r'set OS6=\((\d+)\+(\d+)\*\w+\)/(\d+)')
    for level in blade['levels']:
        level['pulseHundredths'] = (integer(damage[1]) + integer(damage[2]) * level['rank']) * integer(damage[3], 100)
        level['drainHundredths'] = (integer(cost[1]) + integer(cost[2]) * level['rank']) // integer(cost[3]) * 100
    recall['description'] = clean(combat.ability_strings[recall['id']]['Ubertip'].split('","')[0])
    recall['name'] = recall['description']
    recall['cleanupBuffs'] = [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P7I,(\d+)\)', bodies[scripts.split()[-1]])[:2]]


def build_timbersaw(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'E032'
    names = 'WF1 PK1 PL1 PM1 PN1 PS1 O86 O76 O66 O56 C51 SEI ZE1 UPI URI N1I RJI P6I OG6 OF6 OE6 OD6 OB6 OA6 O96 BG1 CD1 UEI OX6 OW6 OV6 OZ6 OH6 OR6 OT6 OM6 OL6 OK6 OJ6 OY6 AO6 A16 AI6 A06 OU6 OQ6 OP6 CA1 CI1 BP1 BT1 BS1 A26 XAO X8O SCI SBI QLI QNI QAI Q9I EF1 ED1 EH1 main'
    bodies = {name: combat.function(name) for name in names.split()}
    registered = check(bodies['WF1'], r'elseif WG1==' + combat.tables['UnitData'][ident]['points'] + r' then\n([\s\S]+?)elseif')[1]
    tavern, = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    scepter = scepter_data(combat, bodies)
    extra = [rawcode(check(bodies['OM6'], r'GetSpellAbilityId\(\)==(\d+)')[1]), scepter['ability'],
             rawcode(check(bodies['AI6'], r'GetSpellAbilityId\(\)==(\d+)')[1])]
    aux = [{'command': i, 'abilityId': code, 'rankSlot': 3, 'cooldownSlot': i} for i, code in enumerate(extra, 5)]
    aux[0].update(fixedRank=1, immediateOrder=True)
    aux[2]['fixedRank'] = 1
    spec = {'id': ident, 'key': 'timbersaw', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident]['Buttonpos'].split(',')],
            'abilities': keys, 'auxiliaryAbilities': aux}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    abilities = {key: combat.ability(key) for key in [*keys, *extra]}
    for spell, mode in zip(abilities.values(), ['none', 'point', 'passive', 'point', 'none', 'point', 'none'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update(target=mode, targetTypes=[t for t in targets if t and t != '_'], nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell').lower(), nativeRuntimeObserved=False,
                     researchHotkey=clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey'])))
    spin, chain, armor, blade, recall, second, other = abilities.values()
    spin_data(combat, bodies, spin)
    chain_data(combat, bodies, chain)
    armor_data(combat, bodies, armor)
    blade_data(combat, bodies, blade, recall, False)
    blade_data(combat, bodies, second, other, True)
    blade.update(scepter=scepter, slow=slow_data(combat, bodies))
    for spell, predicate in [(spin, 'C51'), (chain, 'CD1'), (blade, 'CA1'), (second, 'CA1')]:
        spell['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
        spell['excludedMarker'] = rawcode(check(bodies[predicate], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    units = {key: unit_data(combat, key) for key in [chain['head'], chain['link'], blade['unit'], blade['slow']['proxy']]}
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'timbersaw' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Ready', 'Ready')]}
    sounds['timbersawAttack'] = sounds['timbersawMove']
    metadata, model_sounds = resource_closure(combat, [path for path in combat.resources if path.endswith('.mdx')])
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registered), 'summonedUnits': units,
            'explicitSounds': sounds, 'modelSoundDependencies': model_sounds, 'modelDependencies': metadata,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Whirling Death native attribute minimum, derived HP changes and resistance order.',
                                    'Tree centers, fractional chain timers and BG1 ordering against native Warcraft.',
                                    'Reactive Armor repeated A2G4 visual count and death callback timing.',
                                    'Dual Chakrams, integer mana, Immolation recall, changing Scepter inventory and disarm timing.',
                                    'GoblinZeppelin lacks a separate YesAttack label. Uses its original Yes acknowledgment.']}
