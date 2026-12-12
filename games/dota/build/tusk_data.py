import re

from combat_data import sound_events
from combat_feedback_data import original_sequences
from earthshaker_data import destructible_data
from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero


def find(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Tuskarr original script changed: ' + pattern)
    return result


def model(combat, path, attachment='origin', sustained=False):
    path = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(path)
    sequences = {row['name']: row for row in original_sequences(body)}
    order = ['birth','stand','death'] if sustained else ['death','birth','stand']
    first = next(key for key in order if key in sequences)
    return {'model': path, 'attachment': attachment, 'sequence': first, 'nativeSequences': sequences,
            'modelDurationMs': sequences[first]['durationMs'], 'soundEvents': sorted(sound_events(body))}


def summon(combat, summons, ident):
    summons[ident] = combat.unit(ident)
    return ident


def group(bodies, spell):
    damage = find(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    spell.update({
        'excludedMarker': rawcode(find(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'damageProfile': {'origin': 'script', 'attackType': damage[1], 'damageType': damage[2], 'attack': True, 'ranged': True},
    })


def shards_data(combat, bodies, spell, summons):
    cast, step, end = bodies['T15'], bodies['T05'], bodies['SP5']
    group(bodies, spell)
    for rank in spell['levels']:
        rank['damageHundredths'] = integer(find(bodies['SU5'], r'Y8I\*(\d+)')[1], 100) * rank['rank']
    placement = find(end, r'CreateDestructable\((\d+),x,y,-1\*SQ5,([\d.]+),(\d+)\),(\d+)\)')
    wall = destructible_data(combat, rawcode(placement[1]))
    wall.update({'scaleBasisPoints': integer(placement[2], 10000), 'variation': int(placement[3]), 'durationMs': integer(placement[4], 1000),
                 'vertexColor': [int(wall['nativeFields']['color' + key]) for key in 'RGB']})
    camera = find(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = int(find(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    impacts = re.findall(r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"', bodies['SU5'])
    spell.update({
        'projectile': summon(combat, summons, rawcode(find(cast, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])),
        'periodUs': integer(find(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000),
        'stepFixed': integer(find(step, r'IV1=QXI\+(\d+)\*Cos')[1], 256),
        'radius': int(find(step, r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+)')[1]),
        'arrival': int(find(step, r'QNI\(IV1,IW1,EN4,ES4\)<(\d+)')[1]),
        'mapBounds': [integer(camera[1]) + margin, integer(camera[2]) + margin, integer(camera[3]) - margin, integer(camera[4]) - margin],
        'originOffset': int(find(end, r'QJI=QXI\+(\d+)\*Cos')[1]), 'wallRadius': int(find(end, r'x=QJI\+(\d+)\*Cos')[1]),
        'angles': [int(value or 0) for value in re.findall(r'set SQ5=a([+\-\d]*)\n', end)],
        'wall': wall, 'impacts': [model(combat, path, point) for path, point in impacts],
        'scriptFunctions': ['P11','TO5','T15','T05','SU5','SP5','CA1','CI1','P6I','OA1','O81'],
        'simulationProfile': {'motion': '20 ms steps and live rank at each hit', 'placement': 'SP5 null target from T05 with quarter-turn fixed256 bitmap'},
        'pendingNativeChecks': ['Native h0CS SetUnitPosition collision and 20 ms timing', 'Original B006 render orientation and pathing rounding', 'AHbz and hero damage timing versus description'],
    })


def snow_data(combat, bodies, snow, release, summons):
    cast, load, launch, travel, hit = [bodies[key] for key in ['TW5','TV5','TZ5','TC5','TA5']]
    group(bodies, snow)
    actors = [rawcode(value) for value in re.findall(r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)', cast)]
    missile, proxy = [summon(combat, summons, ident) for ident in actors]
    stun = rawcode(find(cast, r'IA1\(YEI,(\d+)\)')[1])
    rows = combat.tables['AbilityData'][stun]
    formula = find(hit, r',1,(\d+)\*YGI\+(\d+)\+YWI\*\((\d+)\+(\d+)\*YGI\)')
    duration = find(hit, r'DB1\(([\d.]+)\*YGI\+([\d.]+)\)')
    levels = [(integer(time, 1000), int(index)) for time, index in re.findall(r'DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    for rank in snow['levels']:
        i = rank['rank']
        ms = integer(duration[1], 1000) * i + integer(duration[2], 1000)
        level = next(index for limit, index in levels if ms >= limit)
        rank.update({'damageHundredths': (int(formula[1]) * i + int(formula[2])) * 100,
                     'passengerDamageHundredths': (int(formula[3]) + int(formula[4]) * i) * 100,
                     'stunLevel': level, 'stunMs': integer(rows['HeroDur' + str(level)], 1000)})
    speed = find(launch, r'YVI=([\d.]+)\*RMaxBJ\((\d+),GetUnitMoveSpeed\(P7I\)\)\+YWI\*(\d+)')
    scale = find(travel, r'RMinBJ\(([\d.]+)\+\(NPI\*([\d.]+)\),(\d+)\)')
    radius = find(travel, r'CY3=(\d+)\+(\d+)\*\(NPI\*')
    period = integer(find(launch, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000)
    if period != integer(scale[2], 1000000) or period != integer(find(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000):
        raise ValueError('Original Snowball timers changed')
    impacts = re.findall(r'AddSpecialEffect\("([^"]+)"', bodies['TE5'])
    if impacts != re.findall(r'AddSpecialEffect\("([^"]+)"', bodies['T95']):
        raise ValueError('Original Snowball pickup and exit effects changed')
    snow.update({
        'projectile': missile, 'proxy': proxy, 'release': release['id'], 'stun': stun, 'stunBuff': rows['BuffID1'],
        'impacts': [model(combat, path) for path in impacts],
        'loadAbility': rawcode(find(cast, r'IA1\(P7I,(\d+)\)')[1]),
        'marker': rawcode(find(bodies['TE5'], r'IA1\(TF5,(\d+)\)')[1]),
        'disableHelpKey': int(find(bodies['TH5'], r'GetOwningPlayer\(GetFilterUnit\(\)\)\)\),\((\d+)\)')[1]),
        'autoLoadRadius': sum(map(int, find(cast, r'GetUnitY\(P7I\),(\d+\+\d+)')[1].split('+'))),
        'manualRadius': int(find(load, r'QLI\(P7I,TF5\)<(\d+)')[1]), 'manualOrderId': int(find(load, r'GetIssuedOrderId\(\)==(\d+)')[1]),
        'loadEvaluations': int(find(load, r'if NPI==(\d+) then')[1]), 'travelEvaluations': int(find(travel, r'or NPI==(\d+) then')[1]),
        'scanPeriod': int(find(travel, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)')[1]),
        'stopSteps': int(find(travel, r'QNI\(x,y,QJI,QKI\)<r\*(\d+)')[1]), 'periodUs': period,
        'minimumSpeed': int(speed[2]), 'speedRatio': integer(speed[1], 10000), 'passengerSpeed': int(speed[3]),
        'scaleBase': integer(scale[1], 10000), 'scaleMax': integer(scale[3], 10000), 'scalePerSecond': integer(scale[2], 10000) * 1000000 // period,
        'timeScaleMilli': integer(find(launch, r'SetUnitTimeScale\(YFI,([\d.]+)')[1], 1000),
        'radius': int(radius[1]), 'radiusPerSecond': int(radius[2]), 'treeExtent': int(find(travel, r'UPI\(x,y,(\d+)\)')[1]),
        'scriptFunctions': ['P21','TX5','TW5','TV5','TH5','TG5','TE5','TZ5','TC5','TB5','TA5','T95','DB1','UPI'],
        'simulationProfile': {'orders': 'targeted auxiliary cast for native smart loading, untargeted auxiliary for release', 'clock': 'integer microsecond timers and fixed256 movement'},
        'pendingNativeChecks': ['Native order, pause and invulnerability overlap', 'Native SetUnitPosition on exit and displacements', 'Original nonplayer stuns, target death and blocked paths'],
    })
    release.update({'scriptFunctions': ['TV5','TZ5'], 'pendingNativeChecks': ['Native ANcl release and cooldown slot visibility']})


def sigil_data(combat, bodies, spell, summons):
    ids = [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['TK5'])]
    rows = combat.tables['AbilityData']
    for rank, ident in zip(spell['levels'], ids, strict=True):
        if spell['nativeFields']['UnitID' + str(rank['rank'])] != ident:
            raise ValueError('Original Frozen Sigil unit changed')
        summon(combat, summons, ident)
        aura = next(key for key in summons[ident]['nativeAbilityIds'] if rows.get(key, {}).get('code') == 'AOae')
        row = rows[aura]
        rank.update({'unit': ident, 'aura': aura, 'buff': row['BuffID1'], 'moveSlowBasisPoints': -integer(row['DataA1'], 10000),
                     'attackSlowBasisPoints': -integer(row['DataB1'], 10000)})
    first = spell['levels'][0]
    origin = combat.ability_func[first['aura']]
    target = combat.ability_func[first['buff']]
    skin = [rows[key] for key in summons[first['unit']]['nativeAbilityIds'] if rows.get(key, {}).get('code') == 'Assk']
    spell.update({
        'radius': int(rows[first['aura']]['Area1']), 'buff': spell['nativeFields']['BuffID1'],
        'followMs': integer(find(bodies['TJ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'fixedHitPoints': {'hero' if 'hero' in row['targs1'].split(',') else 'unit': integer(row['DataB1'], 100) for row in skin},
        'auraEffect': model(combat, origin['Targetart'], origin['Targetattach'], True),
        'buffEffect': model(combat, target['Targetart'], target['Targetattach'], True),
        'scriptFunctions': ['P31','TK5','TJ5','TY5'],
        'simulationProfile': {'spawn': 'native area in facing direction with follow after first timer', 'aura': 'in-range during active frames'},
        'pendingNativeChecks': ['ANsg spawn offsets', 'AOae linger and Hardened Skin native minimum under nonweapon damage', 'Native move target follow distance'],
    })


def punch_data(combat, bodies, spell):
    rows = combat.tables['AbilityData']
    arm, acquire, listen, uppercut, landing = [bodies[name] for name in ['T75','T65','T45','T35','T25']]
    books = []
    for value in re.findall(r'IA1\(P7I,(\d+)\)', acquire):
        ident = rawcode(value)
        nested = rows[ident]['DataA1']
        critical = rows[nested]
        if critical['code'] != 'AOcr' or critical['DataA1'] != '100':
            raise ValueError('Original Walrus Punch critical changed')
        books.append({'id': ident, 'nested': nested, 'criticalBasisPoints': integer(critical['DataB1'], 10000), 'neverMiss': critical.get('DataE1') == '1'})
    stun = rawcode(find(uppercut, r'IA1\(I01,(\d+)\)')[1])
    slow = find(landing, r'AX1\(P8I,(\d+),1,(\d+)\+SUI,(\d+)\)')
    book = rawcode(slow[1])
    nested = rows[book]['DataA1']
    for rank in spell['levels']:
        rank['slowMs'] = (int(slow[2]) + rank['rank']) * 1000
    tag = find(uppercut, r'UYI\("([^"]+)",([\d.]+),P7I,([\d.]+),([,\d]+)\)')
    velocity = find(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    impacts = re.findall(r'DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"', uppercut)
    spell.update({
        'armMs': integer(find(arm, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'targetMs': integer(find(acquire, r'TriggerRegisterTimerEvent\(t2,([1-9][\d.]*),false')[1], 1000),
        'bookMs': integer(find(listen, r'AH1\(P7I,\d+,1,([\d.]+)')[1], 1000),
        'minimumExclusive': integer(find(listen, r'GetEventDamage\(\)>(\d+)')[1], 100),
        'threshold': integer(find(acquire, r'UNIT_STATE_MAX_LIFE\)>([\d.]+)')[1], 10000),
        'books': books, 'stun': stun, 'stunBuff': rows[stun]['BuffID1'], 'stunMs': integer(rows[stun]['HeroDur1'], 1000),
        'periodUs': integer(find(uppercut, r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000),
        'apex': int(find(landing, r'if NPI<(\d+) then')[1]), 'landing': int(find(landing, r'elseif NPI<(\d+) then')[1]),
        'height': int(find(landing, r'SetUnitFlyHeight\(P8I,(\d+)\*NPI')[1]),
        'noFly': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])],
        'slowBook': book, 'slowAbility': nested, 'slowBuff': rawcode(slow[3]), 'moveSlowBasisPoints': -integer(rows[nested]['DataA1'], 10000),
        'weapon': model(combat, find(arm, r'AddSpecialEffectTarget\("([^"]+)"')[1], 'weapon', True),
        'impacts': [model(combat, path, point) for path, point in impacts],
        'lift': model(combat, find(uppercut, r'175\),\(AddSpecialEffectTarget\("([^"]+)"')[1], 'chest', True),
        'text': tag[1], 'soundKey': 'tuskPunch',
        'floatingText': {
            'lifetimeMs': integer(tag[2], 1000), 'fontSizeMillionths': integer(tag[3], 1000000),
            'colorRgba': list(map(int, tag[4].split(','))), 'velocityMillionths': [integer(value, 1000000) for value in velocity.groups()],
            'height': int(find(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'fadeMs': integer(find(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000),
            'visibility': 'source-visible-to-local-or-observer',
        },
        'scriptFunctions': ['PO1','T85','T75','T65','T45','T35','T25','UYI','AX1','AH1','IO1'],
        'simulationProfile': {'attack': 'attack start binds the target and original critical to its real weapon roll', 'lift': '10 ms evaluations batched into 50 ms combat frames'},
        'pendingNativeChecks': ['Native Fan of Knives zero-field defaults and stop or attack restart', 'AOcr modifiers and actual damage event order', 'Original airborne pathing and hidden ability expiry'],
    })
    main = bodies['main']
    path = combat.resource(find(main, r'set YF=CreateSound\("([^"]+)"')[1].replace('\\\\', '\\'))
    combat.read(path)
    distances = find(main, r'SetSoundDistances\(YF,([\d.]+),([\d.]+)\)')
    return {'paths': [path], 'source': {
        'source': r'scripts\war3map.j', 'function': 'IO1', 'is3d': True, 'stopWhenOutOfRange': True,
        'minDistance': integer(distances[1]), 'maxDistance': integer(distances[2]),
        'distanceCutoff': integer(find(main, r'SetSoundDistanceCutoff\(YF,([\d.]+)')[1]),
        'volume': integer(find(main, r'SetSoundVolume\(YF,(\d+)')[1]), 'channel': int(find(main, r'SetSoundChannel\(YF,(\d+)')[1]),
        'durationMs': int(find(main, r'SetSoundDuration\(YF,(\d+)')[1]),
    }}


def build_tusk(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common','Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'ZE1 WF1 main SP5 SU5 T05 T15 TO5 P11 T25 T35 T45 T65 T75 T85 PO1 T95 TA5 TB5 TC5 TE5 TG5 TH5 TZ5 TV5 TW5 TX5 P21 TY5 TJ5 TK5 P31'.split()
    names += 'CA1 CI1 IC1 DB1 P6I OA1 O81 RJI UPI URI PTI PUI QLI QNI RNI AX1 AW1 AH1 UYI IO1'.split()
    bodies = {name: combat.function(name) for name in names}
    index = find(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("P11"\)\ncall ExecuteFunc\("PO1"\)\ncall ExecuteFunc\("P21"\)\ncall ExecuteFunc\("P31"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = sorted([key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'Aamk'], key=lambda key: int(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    release = rawcode(find(bodies['TV5'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if ident != 'E02I' or len(taverns) != 1 or len(skills) != 4:
        raise ValueError('Tuskarr hero registration changed')
    spec = {'id': ident, 'key': 'tusk', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))),
            'abilities': skills, 'auxiliaryAbilities': [{'command': 5, 'abilityId': release, 'rankSlot': 1, 'cooldownSlot': 5, 'fixedRank': 1}]}
    build_hero(combat, spec)
    spells = {}
    for key, mode in zip([*skills, release], ['point','unit','none','none','none'], strict=True):
        row = combat.ability(key)
        row.update({'target': mode, 'kind': 'active', 'nativeRuntimeObserved': False,
                    'targetTypes': [entry for entry in row['nativeFields']['targs1'].split(',') if entry != '_']})
        spells[key] = row
    summons = {}
    shards_data(combat, bodies, spells[skills[0]], summons)
    snow_data(combat, bodies, spells[skills[1]], spells[release], summons)
    sigil_data(combat, bodies, spells[skills[2]], summons)
    sound = punch_data(combat, bodies, spells[skills[3]])
    resources = combat.resources - before
    resources.update(value['model'] for value in summons.values())
    resources.update(sound['paths'])
    resources.add(spells[release]['icon'])
    pending = [check for spell in spells.values() for check in spell['pendingNativeChecks']]
    return {'heroSpec': spec, 'abilities': spells, 'summonedUnits': summons, 'explicitSounds': {'tuskPunch': sound},
            'resources': sorted(resources), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
