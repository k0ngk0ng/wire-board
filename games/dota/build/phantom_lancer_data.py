import re

from combat_data import sound_events
from combat_feedback_data import original_sequences
from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero
from lion_data import label_sound


def find(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Phantom Lancer original source changed: ' + pattern)
    return match


def model(combat, path, attachment='origin'):
    name = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(name)
    sequences = {item['name']: item for item in original_sequences(data)}
    selected = next(key for key in ['death','birth','stand'] if key in sequences)
    return {'model': name, 'sequence': selected, 'modelDurationMs': sequences[selected]['durationMs'], 'nativeSequences': sequences,
            'attachment': attachment, 'soundEvents': sorted(sound_events(data))}


def image(combat, ident):
    row = combat.tables['AbilityData'][ident]
    if row['code'] != 'AIil' or row['levels'] != '1' or row['Dur1'] != row['HeroDur1']:
        raise ValueError('Phantom Lancer native image contract changed')
    return {
        'id': ident, 'buff': row['BuffID1'], 'durationMs': integer(row['HeroDur1'], 1000),
        'outgoing': integer(row.get('DataA1', 0), 10000), 'incoming': integer(row['DataB1'], 10000),
        'nativeOutgoingPresent': 'DataA1' in row,
    }


def lance_data(combat, bodies, spell, summons):
    damage = find(bodies['L53'], r'local real PAI=(\d+)\+(\d+)\*SUI')
    cripple = rawcode(find(bodies['L53'], r'SetUnitAbilityLevel\(I01,(\d+),SUI\)')[1])
    row = combat.tables['AbilityData'][cripple]
    buff = row['BuffID1']
    art = combat.ability_func[buff]
    spells = [rawcode(value) for value in re.findall(r'set IB1=(\d+)', bodies['L43'])]
    for level, ident in zip(spell['levels'], spells, strict=True):
        suffix = str(level['rank'])
        if row['BuffID' + suffix] != buff or row['HeroDur' + suffix] != row['Dur' + suffix]:
            raise ValueError('Phantom Lancer native Cripple changed')
        level.update({
            'damageHundredths': 100 * (int(damage[1]) + int(damage[2]) * level['rank']),
            'moveSlowBasisPoints': integer(row['DataA' + suffix], 10000), 'attackSlowBasisPoints': integer(row['DataB' + suffix], 10000),
            'slowMs': integer(row['HeroDur' + suffix], 1000), 'image': image(combat, ident),
        })
    missile = rawcode(find(bodies['L93'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    proxy = rawcode(find(bodies['L43'], r'CreateUnit\(p,(\d+)')[1])
    summons[missile] = combat.unit(missile)
    summons[proxy] = combat.unit(proxy)
    movement = find(bodies['L83'], r'local real IH1=(\d+)\*([\d.]+)')
    period = integer(find(bodies['L93'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000)
    if period != integer(movement[2], 1000000):
        raise ValueError('Spirit Lance movement and trigger period differ')
    impact = find(bodies['L53'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    dodge = find(bodies['B11'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    damage_type = find(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    spell.update({
        'speed': int(movement[1]), 'periodUs': period, 'stepFixed': int(movement[1]) * period * 256 // 1000000,
        'radius': int(find(bodies['LB3'], r'GetUnitY\(SFI\),(\d+),Condition\(function LA3')[1]),
        'projectile': missile, 'proxy': proxy, 'cripple': cripple,
        'dodgeKey': int(dodge[1]), 'dodgeDurationMs': integer(dodge[2], 1000),
        'dodgeAbilities': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['B11'])],
        'slow': {'id': buff, **model(combat, art['Targetart'], art.get('Targetattach', 'origin'))},
        'impact': model(combat, impact[1], impact[2]), 'soundKey': 'phantomLanceSlow',
        'damageProfile': {'origin': 'script', 'attackType': damage_type[1], 'damageType': damage_type[2], 'attack': True, 'ranged': True},
        'scriptFunctions': ['YH1','LF3','LE3','LD3','LB3','LA3','L93','L83','L53','L43','L33','B11','NNI','P6I'],
        'simulationProfile': {'motion': '35 ms microsecond callbacks with fixed256 homing before collision', 'damage': 'NORMAL FIRE magic'},
        'pendingNativeChecks': ['ANcl Cast plus native cast point', 'Original Cripple attack speed and movement fields', 'Native illusion defense and spell animation timing', 'Native 4422 sampling and group order'],
    })
    return {spell['soundKey']: label_sound(combat, art['Effectsoundlooped'], True)}


def doppel_data(combat, bodies, spell):
    return_body = bodies['M13']
    reveal = find(return_body, r'I41\(GetOwningPlayer\(P7I\),(\d+),x,y,(\d+)\)')
    spread = find(bodies['LU3'], r'DBI\+GetRandomInt\(0,(\d+)\)-(\d+)')
    image_spells = [image(combat, rawcode(value)) for value in re.findall(r'IA1\(I01,(\d+)\)', return_body)]
    if len(image_spells) != 2:
        raise ValueError('Doppelganger summon order changed')
    spell.update({
        'radius': int(find(bodies['M33'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'hideDelayMs': integer(find(bodies['M33'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'hiddenMs': integer(find(bodies['M23'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'visionMs': integer(reveal[1], 1000), 'visionRadius': int(reveal[2]),
        'treeExtent': int(find(return_body, r'UPI\(x,y,(\d+)\)')[1]),
        'firstOffset': int(find(bodies['MI3'], r'DBI\+GetRandomInt\(0,(\d+)\)')[1]),
        'spread': int(spread[1]), 'offset': int(spread[2]), 'images': image_spells,
        'disappear': model(combat, find(bodies['MO3'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'reappear': model(combat, find(bodies['LU3'], r'AddSpecialEffectTarget\("([^"]+)"')[1], 'chest'),
        'scriptFunctions': ['YV1','M43','M33','M23','M03','MO3','M13','MI3','LU3','I41','UPI','URI','RJI'],
        'simulationProfile': {'timers': 'first 10 ms callback and 1000 ms hide, next authority frame', 'A30D': 'absent DataA1 interpreted as zero outgoing weapon damage'},
        'pendingNativeChecks': ['A30D missing original outgoing field', 'AHbz native order, hiding and projectile response', 'Native shuffle enumeration, hidden-unit expiry and AIil placement'],
    })


def rush_data(bodies, spell):
    tracker = bodies['LM3']
    distance = find(tracker, r'local integer LS3=(\d+)\+(\d+)\*SUI')
    cooldown = find(tracker, r'PD2\+(\d+)-(\d+)\*SUI')
    for level in spell['levels']:
        level['maximum'] = int(distance[1]) + int(distance[2]) * level['rank']
        level['triggerCooldownMs'] = 1000 * (int(cooldown[1]) - int(cooldown[2]) * level['rank'])
    movement = find(bodies['LK3'], r'II3\+(\d+)\*([\d.]+)\*Cos')
    bounds = find(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = int(find(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    period = integer(movement[2], 1000000)
    for key in ['LR3','LL3']:
        if integer(find(bodies[key], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000) != period:
            raise ValueError('Phantom Rush trigger periods diverged')
    spell.update({
        'orderIds': [int(value) for value in re.findall(r'GetIssuedOrderId\(\)==(\d+)', bodies['LP3'])],
        'minimum': int(find(tracker, r'local integer LT3=(\d+)')[1]), 'periodUs': period,
        'targetKey': int(find(tracker, r'LoadUnitHandle\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]),
        'timeKey': int(find(tracker, r'LoadReal\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]),
        'stopDistance': int(find(bodies['LK3'], r'QWI<(\d+)')[1]),
        'maximumSteps': int(find(bodies['LK3'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'speed': int(movement[1]), 'stepFixed': int(movement[1]) * period * 256 // 1000000,
        'mapBounds': [integer(bounds[1]) + margin, integer(bounds[2]) + margin, integer(bounds[3]) - margin, integer(bounds[4]) - margin],
        'scriptFunctions': ['YZ1','LQ3','LP3','LR3','LM3','LL3','LK3','PTI','PUI','QLI','UDI'],
        'simulationProfile': {'order': 'compact enemy attack covers smart and explicit attack', 'clock': '20 ms native timers against match time'},
        'pendingNativeChecks': ['Native repeated order callbacks', 'Initial shared timer origin and duplicate LQ3 registrations', 'Native placement between 20 ms steps'],
    })


def juxtapose_data(combat, bodies, spell):
    action = bodies['LH3']
    cap = find(action, r'local integer LW3=(\d+)\+(\d+)\*LV3')
    chance = find(action, r'local integer LX3=(\d+)\+(\d+)\*LV3')
    for level in spell['levels']:
        level['cap'] = int(cap[1]) + int(cap[2]) * level['rank']
        level['heroChance'] = int(chance[1]) + int(chance[2]) * level['rank']
    hero, child = [image(combat, rawcode(value)) for value in re.findall(r'IA1\(I01,(\d+)\)', action)]
    buff = rawcode(find(bodies['LJ3'], r'GetUnitAbilityLevel\(GetAttacker\(\),(\d+)\)')[1])
    if buff != spell['nativeFields']['BuffID1']:
        raise ValueError('Juxtapose aura marker changed')
    spell.update({
        'buff': buff, 'blockedBy': rawcode(find(action, r'GetUnitAbilityLevel\(LZ3,(\d+)\)==0')[1]),
        'heroImage': hero, 'childImage': child, 'imageChance': int(find(action, r'local integer LY3=(\d+)')[1]),
        'orderId': int(find(action, r'IssueTargetOrderById\(I01,(\d+)')[1]),
        'spawn': model(combat, combat.ability_func[hero['id']]['Targetart']),
        'death': model(combat, combat.ability_func[hero['buff']]['Specialart']),
        'scriptFunctions': ['YG1','LJ3','LH3','LG3'],
        'simulationProfile': {'random': 'one inclusive authority integer before cap and Doom', 'damage': 'unscaled base weapon roll followed by original AIil percentages'},
        'pendingNativeChecks': ['Warcraft random sequence', 'Image passive inheritance, item effects and acquisition delay', 'Original simultaneous summon and expiration order'],
    })


def build_phantom_lancer(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common','Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'ZE1 WF1 main L33 L43 L53 L83 L93 LA3 LB3 LD3 LE3 LF3 YH1 LG3 LH3 LJ3 YG1 LK3 LL3 LM3 LR3 LP3 LQ3 YZ1 LU3 M03 MI3 M13 MO3 M23 M33 M43 YV1'.split()
    names += 'NKI NXI NYI NNI P6I B11 SCI SBI UTI UEI UDI QLI IC1 PTI PUI I41 I21 UPI URI RJI N1I'.split()
    bodies = {key: combat.function(key) for key in names}
    index = find(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("YG1"\)\ncall ExecuteFunc\("YH1"\)\ncall ExecuteFunc\("YZ1"\)\ncall ExecuteFunc\("YV1"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = [rawcode(find(bodies[key], r'GetSpellAbilityId\(\)==(\d+)')[1]) for key in ['LF3','M43']]
    skills += [rawcode(find(bodies[key], r'GetUnitAbilityLevel\(\w+,(\d+)\)')[1]) for key in ['LM3','LH3']]
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if ident != 'Ogrh' or len(taverns) != 1 or set(combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',')) != set(skills + ['Aamk']):
        raise ValueError('Phantom Lancer registration changed')
    spec = {'id': ident, 'key': 'phantomLancer', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'abilities': skills}
    build_hero(combat, spec)
    abilities = {}
    for key, mode in zip(skills, ['unit','point','passive','passive'], strict=True):
        row = combat.ability(key)
        row.update({'target': mode, 'kind': 'passive' if mode == 'passive' else 'active', 'nativeRuntimeObserved': False,
                    'targetTypes': row['nativeFields']['targs1'].split(',')})
        abilities[key] = row
    summons = {}
    sounds = lance_data(combat, bodies, abilities[skills[0]], summons)
    doppel_data(combat, bodies, abilities[skills[1]])
    rush_data(bodies, abilities[skills[2]])
    juxtapose_data(combat, bodies, abilities[skills[3]])
    resources = combat.resources - before
    resources.update(unit['model'] for unit in summons.values())
    for entry in sounds.values():
        resources.update(entry['paths'])
    pending = [value for spell in abilities.values() for value in spell['pendingNativeChecks']]
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons, 'explicitSounds': sounds, 'resources': sorted(resources),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
