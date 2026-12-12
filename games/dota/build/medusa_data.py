import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from lion_data import label_sound as ability_sound
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Medusa source changed: ' + pattern)
    return result


def value(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def code(body, pattern):
    return rawcode(require(body, pattern)[1])


def damage_profile(body, mode, branch=0):
    part = body.split('if P9I==' + str(mode) + ' then\n', 1)[1].split('elseif P9I', 1)[0]
    attack, damage = re.findall(r'UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),', part)[branch]
    return {'attackType': attack, 'damageType': damage, 'attack': True, 'ranged': True, 'dispatch': mode}


def trigger_period(body):
    return value(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000)


def off_button(combat, ability):
    functions, strings = combat.ability_func[ability['id']], combat.ability_strings[ability['id']]
    return {
        'name': clean(strings['Untip']), 'description': clean(strings.get('Unubertip', strings['Untip'])),
        'icon': combat.resource(functions['Unart']), 'hotkey': clean(strings['Unhotkey']),
        'button': list(map(int, functions['Unbuttonpos'].split(','))),
    }


def split_data(combat, bodies, ability):
    rows = combat.tables['AbilityData']
    profile = combat.ability_func[ability['id']]
    hidden = [rawcode(value) for value in re.findall(r'GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),false\)', bodies['P14'])]
    descriptions = re.findall(r'into (\d+) shots\.\s+These shots deal (\d+)%', combat.ability_strings[ability['id']]['Ubertip'])
    if ability['nativeFields']['code'] != 'Abrf' or len(hidden) != len(ability['levels']) * 2:
        raise ValueError('Splitshot morph or hidden ability list changed')
    for level, (count, percent) in zip(ability['levels'], descriptions, strict=True):
        unit = combat.unit(ability['nativeFields']['UnitID' + str(level['rank'])])
        helpers = [i for i in unit['nativeAbilityIds'] if i in hidden]
        factor, = [i for i in helpers if rows[i]['code'] == 'AIdd']
        book, = [i for i in helpers if rows[i]['code'] == 'Aspb']
        barrage = rows[book]['DataA1']
        spell, functions = rows[barrage], combat.ability_func[barrage]
        damage = integer(rows[factor]['DataB1'], 10000)
        if spell['code'] != 'Aroc' or damage != integer(percent, 100):
            raise ValueError('Splitshot original barrage or percentage changed')
        attributes = ['id', 'model', 'modelScale', 'nativeAbilityIds', 'projectile', 'weaponVisual', 'attackProjectileSpeed', 'attackTargetTypes', 'weaponType']
        projectile = {
            'model': combat.resource(functions['Missileart']), 'speed': integer(functions['Missilespeed']),
            'arcBasisPoints': integer(functions['Missilearc'], 10000), 'homing': functions['MissileHoming'] == '1',
        }
        level.update({
            'form': {field: unit[field] for field in attributes}, 'damageAbility': factor,
            'damageBasisPoints': damage, 'targetCount': integer(count), 'book': book,
            'barrage': {'id': barrage, 'radius': integer(spell['Area1']), 'targets': spell['targs1'].split(','), 'projectile': projectile, 'nativeFields': spell},
        })
    ability.update({'hiddenAbilities': hidden, 'off': off_button(combat, ability), 'orderOn': profile['Order'], 'orderOff': profile['Unorder']})


def snake_data(combat, bodies, ability):
    cast, tick, select = bodies['RK4'], bodies['RV4'], bodies['RZ4']
    proxy = combat.unit(code(cast, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)'))
    proxy['nativeSequences'] = original_effect(combat, proxy['model'])['nativeSequences']
    damage = require(tick, r'P6I\(P7I,P8I,1,\((\d+)\+(\d+)\*SUI\)\+([\d.]+)\*RY4')
    drain = require(tick, r'UNIT_STATE_MANA\),\((\d+)\+(\d+)\*SUI\)\+([\d.]+)\*RX4\*\((\d+)\+(\d+)\*SUI\)')
    count = value(tick, r'RY4==\((\d+)\+SUI\)')
    divisor = require(tick, r'\)/\(([\d.]+)\+([\d.]+)\*RJ4\)')
    if 'IsUnitAlly(GetFilterUnit(),GetOwningPlayer(ZAI))==true' not in select or 'if d<ZDI then' not in select or 'IsUnitInGroup(GetFilterUnit(),ZCI)==false' not in select:
        raise ValueError('Mystic Snake nearest unvisited ally rule changed')
    if damage[3] != drain[3] or 'BU1(u)==false or IsUnitVisible(GetFilterUnit(),p)==true' not in bodies['C01']:
        raise ValueError('Mystic Snake growth or hidden unit filter changed')
    for level in ability['levels']:
        rank = level['rank']
        level.update({
            'maximumHits': count + rank, 'damageHundredths': integer(damage[1], 100) + rank * integer(damage[2], 100),
            'drainHundredths': integer(drain[1], 100) + rank * integer(drain[2], 100),
            'extraDrainHundredths': (integer(drain[4]) + rank * integer(drain[5])) * integer(drain[3], 100),
        })
    ability.update({
        'periodUs': trigger_period(cast), 'step': value(tick, r'GetUnitX\(I01\)\+(\d+)\*Cos\(a\)'),
        'impactDistance': value(tick, r'QNI\(x,y,GetUnitX\(P8I\),GetUnitY\(P8I\)\)<(\d+)'),
        'searchRadius': value(tick, r'GetUnitY\(P8I\),(\d+),Condition\(function RZ4'),
        'excludedMarker': code(select, r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0'),
        'stoneMarker': code(tick, r'GetUnitAbilityLevel\(P8I,(\d+)\)>0'),
        'stoneBaseBasisPoints': integer(divisor[1], 10000), 'stoneRankBasisPoints': integer(divisor[2], 10000),
        'invisibilityIds': [rawcode(i) for i in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['BU1'])],
        'growthBasisPoints': integer(damage[3], 10000), 'proxy': proxy,
        'ordinaryDamage': damage_profile(bodies['P6I'], 1), 'stoneDamage': damage_profile(bodies['P6I'], 3),
    })


def shield_data(combat, ability):
    row = ability['nativeFields']
    functions = combat.ability_func[ability['id']]
    if row['code'] != 'ANms':
        raise ValueError('Mana Shield native ability changed')
    for level in ability['levels']:
        suffix = str(level['rank'])
        level.update({
            'absorbBasisPoints': integer(row['DataB' + suffix], 10000),
            'damagePerManaHundredths': integer(row['DataA' + suffix], 100),
        })
    ability.update({
        'off': off_button(combat, ability), 'buff': buff_data(combat, row['BuffID1']),
        'orderOn': functions['Orderon'], 'orderOff': functions['Orderoff'],
    })


def marker(combat, ident):
    row = combat.ability_func[ident]
    points = [row['Targetattach' + (str(i) if i else '')] for i in range(integer(row['Targetattachcount']))]
    return {'id': ident, 'attachments': points, **original_effect(combat, row['Targetart'], points[0])}


def gaze_data(combat, bodies, spell):
    rows = combat.tables['AbilityData']
    cast, tick, accrue, petrify, release = [bodies[name] for name in ('P04', 'RU4', 'RR4', 'RT4', 'RS4')]
    slow, slow_art = [rawcode(i) for i in re.findall(r'IA1\(P8I,(\d+)\)', accrue)]
    book, stone_art = [rawcode(i) for i in re.findall(r'IA1\(P8I,(\d+)\)', petrify)]
    stun_id = code(petrify, r'UnitAddAbility\(I01,(\d+)\)')
    stun = rows[stun_id]
    proxy = combat.unit(code(petrify, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)'))
    resistance = rows[book]['DataA1']
    if rows[book]['code'] != 'Aspb' or rows[resistance]['code'] != 'AIdd' or rows[slow]['code'] != 'Aasl' or stun['code'] != 'AHtb':
        raise ValueError('Stone Gaze original native chain changed')
    ratio = require(release, r'GetEventDamage\(\)\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    for level in spell['levels']:
        level['bonusBasisPoints'] = integer(ratio[1], 10000) + integer(ratio[2], 10000) * level['rank']
    contact = require(cast, r'AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"\)')
    magic_pct = value(spell['description'], r'(\d+)% magic resistance', 100)
    magic_factor = integer(rows[resistance]['DataE1'], 10000) if 'DataE1' in rows[resistance] else 10000 - magic_pct
    if trigger_period(cast) != value(accrue, r'\+([\d.]+)\)\*1.0', 1000000):
        raise ValueError('Stone Gaze timer no longer matches its exposure increment')
    spell.update({
        'immediate': 'call TriggerEvaluate(t)' in cast, 'periodUs': trigger_period(cast),
        'durationMs': value(combat.jass, r'constant real ZGI=([\d.]+)', 1000),
        'thresholdMs': value(accrue, r'\)==([\d.]+) then\ncall RT4', 1000),
        'counterKey': value(accrue, r'GetHandleId\(P8I\)\),\((\d+)\)'),
        'stoneDurationMs': value(petrify, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'radius': value(tick, r'GetUnitY\(P7I\),(\d+),Condition\(function RQ4'),
        'angleDegrees': value(bodies['RP4'], r'RMaxBJ\(V53-(\d+),0\)'),
        'excludedMarker': code(bodies['RQ4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0'),
        'ancientExceptions': [rawcode(i) for i in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'moveBasisPoints': -integer(rows[slow]['DataA1'], 10000),
        'attackBasisPoints': -integer(rows[slow]['DataB1'], 10000),
        'turnBasisPoints': value(accrue, r'GetUnitDefaultTurnSpeed\(P8I\)\*([\d.]+)', 10000),
        'slowAbility': slow, 'slowBuff': buff_data(combat, rows[slow]['BuffID1']),
        'slowMarker': marker(combat, slow_art), 'stoneMarker': marker(combat, stone_art),
        'caster': original_effect(combat, contact[1], contact[2]), 'book': book,
        'stun': {'id': stun_id, 'nativeFields': stun, 'proxy': proxy, 'buff': buff_data(combat, stun['BuffID1']), 'durationMs': integer(stun['Dur1'], 1000), 'heroDurationMs': integer(stun['HeroDur1'], 1000)},
        'resistance': {'id': resistance, 'nativeFields': rows[resistance], 'damageTakenBasisPoints': magic_factor, 'usesTooltip': 'DataE1' not in rows[resistance]},
        'alternateMarkers': [rawcode(i) for i in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)>0', bodies['P6I'].split('elseif P9I==7 then')[1].split('elseif')[0])],
        'bonusDamage': damage_profile(bodies['P6I'], 7, 1), 'alternateDamage': damage_profile(bodies['P6I'], 7),
    })


def build_medusa(combat):
    names = 'main QP1 WF1 ZE1 V81 P14 L21 RZ4 RV4 RK4 RL4 L31 RM4 RN4 RS4 RT4 RR4 RP4 RQ4 RU4 P04 PI4 L41 UMI BU1 C01 CI1 IA1 IC1 IO1 NKI NSI NTI NXI NYI P6I QNI S0I UDI'.split()
    bodies = {name: combat.function(name) for name in names}
    index = require(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("L21"\)\ncall ExecuteFunc\("L31"\)\ncall ExecuteFunc\("L41"\)')[1]
    hero_id = code(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')
    hero = combat.unit(hero_id)
    for ident, row in string_sections(combat.read(r'Units\CommonAbilityFunc.txt')).items():
        combat.ability_func.setdefault(ident, row)
    declared = combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',')
    skills = sorted((i for i in declared if i != 'Aamk'), key=lambda i: integer(combat.ability_func[i]['Buttonpos'].split(',')[0]))
    triggered = [code(bodies[k], r'GetSpellAbilityId\(\)==(\d+)') for k in ('P14', 'RL4', 'PI4')]
    if [skills[0], skills[1], skills[3]] != triggered:
        raise ValueError('Medusa trigger ids drifted from original skill order')
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    spec = {'key': 'medusa', 'id': hero_id, 'button': list(map(int, combat.func[hero_id]['Buttonpos'].split(','))), 'tavern': tavern, 'abilities': skills}
    abilities = {ident: combat.ability(ident) for ident in skills}
    for slot, ident in enumerate(skills):
        abilities[ident].update(target='unit' if slot == 1 else 'none', kind='active', animation=combat.ability_func[ident].get('Animnames', ''))
    split, snake, shield, gaze = abilities.values()
    split_data(combat, bodies, split)
    snake_data(combat, bodies, snake)
    shield_data(combat, shield)
    gaze_data(combat, bodies, gaze)
    bank = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'medusa' + event: label_sound(combat, bank + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    for name, fn in [('medusaSnake', 'RK4'), ('medusaDrain', 'RV4')]:
        sounds[name] = original_sound(combat, bodies['main'], require(bodies[fn], r'IO1\((\w+),')[1])
    sounds['medusaShield'] = ability_sound(combat, combat.ability_func[shield['id']]['Effectsound'], False)
    roots = {hero['model'], hero['portrait'] if 'portrait' in hero else combat.resource(hero['model'][:-4] + '_portrait.mdx'), hero['icon'], hero['projectile'], hero['shadow']['texture']}
    for spell in abilities.values():
        roots.update([spell['icon'], spell['researchIcon'], *spell['effects']])
    for art in [split['off'], snake['proxy'], shield['off'], shield['buff'], gaze['caster'], gaze['stoneMarker'], gaze['slowBuff'], gaze['slowMarker'], gaze['stun']['proxy'], gaze['stun']['buff']]:
        roots.update(art[field] for field in ['model', 'icon'] if art.get(field))
    for level in split['levels']:
        roots.add(level['barrage']['projectile']['model'])
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for dependency in model_dependencies(combat.read(model)):
            path = combat.resource(dependency)
            if path:
                roots.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for entry in [*events.values(), *sounds.values()]:
        roots.update(entry['paths'])
    pending_native = [
        'Splitshot count uses original per-rank descriptions with Aroc fields retained. Verify native caps, selection order, damage and independent miss rolls',
        'Abrf form change delay, level-up while transformed, projectile identity on death and spell event ordering',
        'AOcl initial native lightning damage fallback and block timing, h090 30 ms homing, invisible hops, object retention and death',
        'ANms immediate order, pre-mitigation absorption, fractional mana rounding and zero-mana disablement, stand animation choice',
        'RP4 open intervals, 20 ms accumulation and float equality at two seconds, slow persistence, turn-rate and native stun admission',
        'A2S5 omitted DataE1 uses the original 100 percent tooltip. Verify the native resistance matrix and RS4 reentrant event timing',
        'Original client MDX particle timing, socket fallback, sound playback and observer visibility',
    ]
    return {'heroSpec': spec, 'abilities': abilities, 'voiceFiles': voices, 'explicitSounds': sounds, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending_native}
