from copy import copy
import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk, string_sections
from hero_data import build_hero
from natures_prophet_data import interface_error_sound
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect, unit_data


def required(body, expression):
    found = re.search(expression, body)
    if not found:
        raise ValueError('Admiral 6.83d source mismatch ' + expression)
    return found


def period(body, repeating=True):
    return integer(required(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),' + ('true' if repeating else 'false') + r'\)')[1], 1000000)


def attachments(combat, key):
    fields = {k.lower(): v for k, v in combat.ability_func[key].items()}
    points = ['targetattach' + (str(i) if i else '') for i in range(integer(fields.get('targetattachcount', '1')))]
    return [original_effect(combat, fields['targetart'], fields[point].replace(',', ' ')) for point in points]


def damage_ranks(spell, text, key):
    packet = required(text, r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)')
    for rank in spell['levels']:
        rank[key] = integer(packet[1], 100) + integer(packet[2], 100) * rank['rank']


def build_torrent(combat, bodies, spell):
    start, impact, launch, tick = [bodies[k] for k in ['P82', 'P72', 'P62', 'P52']]
    warning = required(start, r'set s="([^"]+)"')[1]
    offsets = re.findall(r'AddSpecialEffect\(s,x\+(\d+)\*Cos\(a/(\d+)\*360', start)
    if len(set(offsets)) != 1 or len(offsets) != integer(offsets[0][1]):
        raise ValueError('Incomplete Torrent warning ring')
    creation = required(impact, r'CreateUbersplat\(x,y,"([^"]+)",(\d+),(\d+),(\d+),(\d+),(true|false),(true|false)\)')
    path = r'Splats\UberSplatData.slk'
    row = slk(combat.read(path))[creation[1]]
    splat = {'id': creation[1], 'texture': combat.resource(row['Dir'] + '\\' + row['file'] + '.blp'), 'scale': integer(row['Scale']),
             'birthUs': integer(row['BirthTime'], 1000000), 'pauseUs': integer(row['PauseTime'], 1000000),
             'decayUs': integer(row['Decay'], 1000000), 'blendMode': integer(row['BlendMode']), 'nativeFields': row,
             'createColor': [integer(creation[i]) for i in range(2, 6)], 'forcePaused': creation[6] == 'true',
             'noBirthTime': creation[7] == 'true', 'renderAlways': 'SetUbersplatRenderAlways(AR1,true)' in impact, 'source': path}
    vision = required(impact, r'I41\(GetOwningPlayer\(SFI\),(\d+),x,y,(\d+)\)')
    arc = required(tick, r'set RT2=([\d.]+)\*\(NPI-(\d+)\)\*\(NPI-\2\)')
    slow = rawcode(required(tick, r'IA1\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][slow]
    spell.update({
        'delayUs': period(start, False), 'warning': original_effect(combat, warning),
        'warningCount': len(offsets), 'warningRadius': integer(offsets[0][0]),
        'impacts': [original_effect(combat, path) for path in re.findall(r'AddSpecialEffect\("([^"]+)",x,y\)', impact)],
        'ubersplat': splat, 'visionMs': integer(vision[1], 1000), 'visionRadius': integer(vision[2]),
        'radius': sum(map(integer, required(impact, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),').groups())),
        'periodUs': period(launch), 'apexEvaluation': integer(arc[2]), 'curveMilli': integer(arc[1], 1000),
        'apex': integer(required(tick, r'SetUnitFlyHeight\(P8I,(\d+)-RT2')[1]),
        'pulseEvery': integer(required(tick, r'ModuloInteger\(NPI,(\d+)\)')[1]),
        'cleanupEvaluation': integer(required(tick, r'if NPI<(\d+) and')[1]),
        'fixedHeightTypes': [rawcode(n) for n in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])],
        'proxy': rawcode(required(tick, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
        'slow': {'ability': slow, 'buff': buff_data(combat, row['BuffID1']), 'order': combat.ability_func[slow]['Order']},
        'scriptFunctions': 'TG1 P92 P82 P72 P62 P52 RNI CE1 CI1 I41 P6I'.split(),
    })
    damage_ranks(spell, launch, 'initialHundredths')
    damage_ranks(spell, tick, 'pulseHundredths')
    for rank in spell['levels']:
        n = str(rank['rank'])
        if row['Dur' + n] != row['HeroDur' + n] or row['BuffID' + n] != row['BuffID1']:
            raise ValueError('Torrent slow levels disagree')
        rank.update({'slowMs': integer(row['Dur' + n], 1000), 'slowBasisPoints': integer(row['DataA' + n], 10000)})


def build_tide(combat, bodies, spell):
    poll, hit = bodies['PC2'], bodies['PA2']
    rows = combat.tables['AbilityData']
    timeout = required(poll, r'QZI-PD2>(\d+)-SUI\*(\d+)')
    attack, art, *books = [rawcode(n) for n in re.findall(r'IA1\(SFI,(\d+)\)', poll)]
    children = [rows[book]['DataA1'] for book in books]
    special = combat.ability_func[children[0]]
    spell.update({
        'kind': 'passive', 'periodUs': period(bodies['PF2']), 'watchUs': period(bodies['PB2'], False),
        'thresholdHundredths': integer(required(hit, r'GetEventDamage\(\)>(\d+)')[1], 100),
        'specialTypes': [rawcode(n) for n in re.findall(r'GetUnitTypeId\(P8I\)==(\d+)', hit)],
        'bonusAbility': attack, 'artAbility': art, 'weaponEffects': attachments(combat, art),
        'impact': original_effect(combat, special['Specialart'], special['Specialattach']),
        'scriptFunctions': 'TH1 PG2 PF2 PC2 PB2 PA2'.split(),
    })
    for level, book, child in zip(spell['levels'], books, children, strict=True):
        row = rows[child]
        if rows[attack]['code'] != 'AIat' or rows[book]['code'] != 'Aspb' or row['code'] != 'ANca' or combat.ability_func[child]['Specialart'] != special['Specialart']:
            raise ValueError('Tidebringer original passive object mismatch')
        level.update({'bonusHundredths': integer(rows[attack]['DataA' + str(level['rank'])], 100),
                      'cooldownMs': integer(timeout[1], 1000) - level['rank'] * integer(timeout[2], 1000),
                      'book': book, 'cleave': child, 'aoe': integer(row['Area1']), 'damageBasisPoints': integer(row['DataA1'], 10000),
                      'cleaveTargets': row['targs1'].split(',')})


def build_mark(combat, bodies, spell, recall):
    start, finish, admit = bodies['PZ2'], bodies['PH2'], bodies['PW2']
    image = required(start, r'CreateImage\("([^"]+)",UJI,UJI,0,')
    size = integer(required(start, r'local real UJI=(\d+)')[1])
    marker = required(start, r'SCI\(P8I,(\d+),(\d+)\)')
    vision = required(start, r'UnitApplyTimedLife\(CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\),(\d+),(\d+)\)')
    ally, enemy = [integer(t, 1000000) for t in re.findall(r'TriggerRegisterTimerEvent\(t,(\d+),false\)', start)]
    error = rawcode(required(admit, r'GetObjectName\((\d+)\)')[1])
    message = required(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I\+')
    color = message[4][2:]
    texture = combat.resource(image[1].replace('\\\\', '\\'))
    art = required(start, r'set fx="([^"]+)"')
    attach = required(start, r'AddSpecialEffectTarget\(fx,P8I,"([^"]+)"\)')
    lock = required(finish, r'GetHandleId\(P7I\)\),\((\d+)\)\)\)==0')
    spell.update({
        'markerKey': integer(marker[1]), 'markerMs': integer(marker[2], 1000),
        'allyUs': ally, 'enemyUs': enemy, 'visionUnit': rawcode(vision[1]), 'visionBuff': rawcode(vision[2]), 'visionMs': integer(vision[3], 1000),
        'effect': original_effect(combat, art[1], attach[1]), 'returnLockKey': integer(lock[1]),
        'disableHelpKey': integer(required(admit, r'GetSpellTargetUnit\(\)\)\)\),\((\d+)\)')[1]),
        'disableHelpError': {'object': error, 'text': clean(combat.strings[error]['Name']), 'sound': 'kunkkaDisableHelp',
                             'lifetimeMs': integer(message[3], 1000), 'color': [int(color[i:i + 2], 16) for i in [0, 2, 4, 6]],
                             'nativePositionHundredths': [integer(message[i], 100) for i in [1, 2]]},
        'ubersplat': {'id': spell['id'] + ':image', 'texture': texture, 'scale': size // 2, 'birthUs': 0, 'pauseUs': ally,
                      'decayUs': 0, 'noBirthTime': True, 'renderAlways': 'SetImageRenderAlways(i,true)' in start, 'forcePaused': True,
                      'createColor': list(map(integer, required(start, r'SetImageColor\(i,(\d+),(\d+),(\d+),(\d+)\)').groups())),
                      'source': 'PZ2 CreateImage'},
        'scriptFunctions': 'TZ1 PV2 PW2 PZ2 PH2 SCI SBI NNI RKI PJI PZI'.split(),
    })
    recall.update({'scriptFunctions': ['PV2', 'PH2'], 'name': clean(combat.ability_strings[recall['id']]['Tip'])})


def build_ship(combat, bodies, spell):
    begin, tick, hit = bodies['PP2'], bodies['PS2'], bodies['PN2']
    rows = combat.tables['AbilityData']
    roll = required(begin, r'GetRandomInt\((\d+),(\d+)\)==(\d+)')
    code = rawcode(required(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    duration = integer(required(hit, r'DD1\(P7I,P8I,([\d.]+)\)')[1], 1000000)
    tier = next(integer(rank) for threshold, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1']) if integer(threshold, 1000000) <= duration)
    stun = rows[code]
    buff, = {value for key, value in stun.items() if key.startswith('BuffID')}
    book = rawcode(required(bodies['PL2'], r'AH1\(P8I,(\d+),1,DC1\)')[1])
    speed, art = rows[book]['DataA1'].split(',')
    seconds = integer(required(bodies['PL2'], r'local integer DC1=(\d+)')[1])
    record = integer(required(bodies['PL2'], r'TriggerRegisterTimerEvent\(t,DC1\+([\d.]+),false\)')[1], 1000000)
    opacity = required(tick, r'if NPI<(\d+) then\ncall SetUnitVertexColor\(IG1,255,255,255,(\d+)\+NPI\*(\d+)\)')
    wake_end, crash = [integer(n) for n in re.findall(r'if NPI==(\d+) then', tick)]
    if tick.index('call GroupEnumUnitsInRange') > tick.index('call SetUnitX(IG1') or rows[book]['code'] != 'Aspb':
        raise ValueError('Ghost Ship movement or Rum original changed')
    spell.update({
        'models': [rawcode(v) for v in re.findall(r'(?:integer |set )PQ2=(\d+)', begin)],
        'roll': list(map(integer, roll.groups())), 'wake': rawcode(required(begin, r'set PT2=CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]),
        'effect': original_effect(combat, required(begin, r'set s="([^"]+)"')[1]),
        'periodUs': period(begin), 'offset': integer(required(begin, r'set x1=QXI-(\d+)\*Cos')[1]),
        'stepHundredths': integer(required(tick, r'PTI\(QJI\+([\d.]+)\*NPI')[1], 100),
        'boundsMargin': integer(required(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
        'opacity': {'end': integer(opacity[1]), 'base': integer(opacity[2]), 'step': integer(opacity[3]),
                    'steady': integer(required(tick, r'SetUnitVertexColor\(IG1,255,255,255,(\d+)\)')[1])},
        'wakeEnd': wake_end, 'crash': crash,
        'radius': sum(map(integer, required(tick, r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+)\+(\d+),').groups())),
        'rumRadius': integer(required(tick, r'GetUnitY\(IG1\),(\d+),Condition')[1]),
        'proxy': rawcode(required(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1]),
        'stun': {'ability': code, 'rank': tier, 'buff': buff_data(combat, buff), 'order': combat.ability_func[code]['Order'],
                 'heroMs': integer(stun['HeroDur' + str(tier)], 1000), 'unitMs': integer(stun['Dur' + str(tier)], 1000),
                 'targetTypes': stun['targs' + str(tier)].split(',')},
        'rum': {'book': book, 'children': [speed, art], 'speedBasisPoints': integer(rows[speed]['DataA1'], 10000),
                'buff': buff_data(combat, rows[speed]['BuffID1']), 'effects': attachments(combat, art),
                'durationUs': seconds * 1000000, 'recordUs': seconds * 1000000 + record, 'installments': seconds,
                'deferBasisPoints': integer(required(bodies['PJ2'], r'\+([\d.]+)\*GetEventDamage\(\)')[1], 10000),
                'periodUs': integer(required(bodies['PJ2'], r'TriggerRegisterTimerEvent\(PK2,([\d.]+),true\)')[1], 1000000),
                'minimumHundredths': integer(required(bodies['PX2'], r'QDI\((\d+),GetUnitState')[1], 100)},
        'scriptFunctions': 'TV1 PU2 PP2 PS2 PM2 PL2 PJ2 PX2 PN2 PTI PUI CA1 CI1 DD1 DB1 AH1 AG1 P6I'.split(),
    })
    damage_ranks(spell, hit, 'damageHundredths')


def build_kunkka(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'H06S'
    names = 'WF1 TG1 TH1 TZ1 TV1 P92 P82 P72 P62 P52 CE1 RNI I41 PG2 PF2 PC2 PB2 PA2 PV2 PW2 PH2 PZ2 PU2 PP2 PS2 PM2 PL2 PJ2 PX2 PN2 DD1 DB1 CA1 AH1 AG1 PTI PUI RKI SCI SBI NNI PZI PJI IC1 IA1 P6I CI1 QDI NKI NYI NXI P0I Q1I'
    bodies = {name: combat.function(name) for name in names.split()}
    point = combat.tables['UnitData'][ident]['points']
    registrations = required(bodies['WF1'], r'elseif WG1==' + point + r' then\n([\s\S]+?)elseif')[1]
    tavern, = [k for k, v in combat.func.items() if ident in v.get('Sellunits', '').split(',')]
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    command = rawcode(required(bodies['PH2'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    spec = {'id': ident, 'key': 'kunkka', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident].get('Buttonpos', '0,0').split(',')],
            'abilities': keys, 'auxiliaryAbilities': [{'command': 5, 'abilityId': command, 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1}]}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    abilities = {key: combat.ability(key) for key in [*keys, command]}
    for spell, mode in zip(abilities.values(), ['point', 'passive', 'unit', 'point', 'none'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update({'target': mode, 'targetTypes': [t for t in targets if t and t != '_'],
                      'nativeFunctions': fields, 'animation': fields.get('Animnames', 'spell'), 'nativeRuntimeObserved': False,
                      'researchHotkey': clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey']))})
    torrent, tide, mark, ship, recall = abilities.values()
    build_torrent(combat, bodies, torrent)
    build_tide(combat, bodies, tide)
    build_mark(combat, bodies, mark, recall)
    build_ship(combat, bodies, ship)
    packet = required(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    for spell, filter_name in [(torrent, 'CE1'), (ship, 'CA1')]:
        spell['damageProfile'] = {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1}
        spell['allowedAncientTypes'] = [rawcode(v) for v in re.findall(r'C11==(\d+)', bodies['CI1'])]
        spell['excludedMarker'] = rawcode(required(bodies[filter_name], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    units = {key: unit_data(combat, key) for key in dict.fromkeys([torrent['proxy'], ship['proxy'], *ship['models'], ship['wake']])}
    units[mark['visionUnit']] = model_free_unit(combat, mark['visionUnit'])
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'kunkka' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sounds['kunkkaDisableHelp'] = interface_error_sound(combat, bodies['PZI'])
    pending = [name for name in combat.resources if name.endswith('.mdx')]
    models = set()
    while pending:
        name = pending.pop()
        if name in models:
            continue
        models.add(name)
        for dependency in model_dependencies(combat.read(name)):
            path = combat.resource(dependency)
            if path and path.endswith('.mdx') and path not in models:
                pending.append(path)
    sounds_from_models = model_audio(combat, models)
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registrations),
            'summonedUnits': units, 'explicitSounds': sounds, 'modelSoundDependencies': sounds_from_models,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Native Torrent pause overlap, fly-height, slow and THNN fade by frame.',
                                    'Native ANca geometry, armored targets, deny and same-frame event order.',
                                    'Original CreateImage registration versus terrain-projected X and hidden-target positioning.',
                                    'Native ship float32 entry bounds, 20 ms movement, opacity, wake and impact stun ordering.',
                                    'Native Aasl buff refresh, life ceiling and delayed fractional life across death and dispel.']}
