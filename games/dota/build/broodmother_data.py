import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from hero_data import build_hero
from vengeful_spirit_data import interface_error
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def required(body, pattern):
    result = re.search(pattern, body)
    if result is None:
        raise ValueError('Broodmother native map binding changed: ' + pattern)
    return result


def timer(body, repeat='true'):
    return integer(required(body, rf'TriggerRegisterTimerEvent\(t,([\d.]+),{repeat}\)')[1], 1000)


def original_ability(combat, key, target):
    data = combat.ability(key)
    profile = combat.ability_func[key]
    data.update(target=target, kind='passive' if target == 'passive' else 'active',
                animation=profile.get('Animnames', 'spell'), nativeFunctions=profile, nativeRuntimeObserved=False,
                targetTypes=[name for name in data['nativeFields']['targs1'].split(',') if name and name != '_'])
    return data


def spawn_data(combat, scripts, abilities, spawn):
    table = combat.tables['AbilityData']
    metadata = slk(combat.read(r'Units\AbilityMetaData.slk'))['Npa6']
    if metadata['field'] != 'Cast' or 'ANpa' not in metadata['useSpecific']:
        raise ValueError('ANpa Npa6 no longer names the summoned unit lifetime')
    fields = table[spawn['id']]
    for level in spawn['levels']:
        suffix = str(level['rank'])
        level.update(lifetimeMs=integer(fields[metadata['field'] + suffix], 1000), castTimeMs=0, count=integer(fields['DataE' + suffix]))
    art = combat.ability_func[spawn['id']]
    parent = fields['UnitID1']
    arrow = combat.tables['UnitAbilities'][parent]['auto']
    abilities[arrow] = original_ability(combat, arrow, 'unit')
    poison = next(key for key in combat.tables['UnitAbilities'][parent]['abilList'].split(',') if table[key]['code'] == 'Aven')
    child, sting = table[arrow], table[poison]
    buff, life = fields['BuffID1'].split(',')
    child_buff, child_life = child['BuffID1'].split(',')
    if rawcode(required(scripts['GX4'], r'GetUnitAbilityLevel\(P8I,(\d+)\)>0')[1]) != buff:
        raise ValueError('Broodmother GX4 no longer observes the ANpa marker')
    damage = required(scripts['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    spawn.update({
        'projectile': {'model': combat.resource(art['Missileart']), 'speed': integer(art['Missilespeed']), 'arcBasisPoints': integer(art['MissileArc'], 10000)},
        'pollMs': timer(scripts['GY4']), 'maxPolls': int(required(scripts['GX4'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'damagePerRank': int(required(scripts['GX4'], r'GetUnitAbilityLevel\(P7I,\d+\)\*(\d+)')[1]),
        'damageProfile': {'attack': True, 'ranged': True, 'attackType': damage[1], 'damageType': damage[2], 'p6iMode': 1},
        'summonMetadata': metadata, 'unitId': parent, 'buff': buff_data(combat, buff), 'lifeBuff': life,
        'summonEffect': original_effect(combat, combat.ability_func[life]['Effectart']),
        'child': {'ability': arrow, 'unitId': child['UnitID1'], 'durationMs': integer(child['Dur1'], 1000), 'lifetimeMs': integer(child['DataC1'], 1000),
                  'lifeBuff': child_life, 'buff': buff_data(combat, child_buff), 'count': integer(child['DataB1']), 'auto': True},
        'poison': {'ability': poison, 'durationMs': integer(sting['Dur1'], 1000), 'heroMs': integer(sting['HeroDur1'], 1000), 'damage': integer(sting['DataA1']),
                   'slowBasisPoints': integer(sting['DataB1'], 10000), 'buffs': [buff_data(combat, key) for key in sting['BuffID1'].split(',')],
                   'periodMs': 1000, 'firstPollMs': 10, 'profile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_POISON'}},
        'scriptFunctions': ['KF1', 'GJ4', 'GY4', 'GX4', 'GD4', 'P6I'],
    })


def web_data(combat, scripts, abilities, web):
    table = combat.tables['AbilityData']
    cast, periodic = scripts['G04'], scripts['G64']
    charges = []
    for index, literal in re.findall(r'set GJI\[(\d+)\]=(\d+)', scripts['KD1']):
        code = rawcode(literal)
        if len(charges) != int(index) or literal not in scripts['G24']:
            raise ValueError('Broodmother web charge binding changed')
        charges.append(code)
        action = original_ability(combat, code, 'point')
        action['description'] = clean(combat.ability_strings[code]['Ubertip'].split('","')[0])
        abilities[code] = action
    unit = rawcode(required(cast, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    bonus = rawcode(required(cast, r'SetUnitAbilityLevel\(GI4,(\d+),SUI')[1])
    aura = table[bonus]
    books = [rawcode(value) for value in re.findall(r'GB4=(\d+)', periodic)]
    for rank, book in zip(web['levels'], books, strict=True):
        suffix = str(rank['rank'])
        child = table[book]['DataA1']
        rank.update(container=book, extraAbility=child, moveBasisPoints=integer(aura['DataA' + suffix], 10000),
                    regenHundredths=integer(aura['DataB' + suffix], 100), doubleBasisPoints=integer(table[child]['DataA1'], 10000))
    powers = [rawcode(value) for value in re.findall(r'IA1\(G44,(\d+)\)', periodic)]
    hero_invis, ghost, summon_invis, other = powers
    if ghost != other or table[ghost]['code'] != 'Aeth':
        raise ValueError('Broodmother access marker changed')
    no_charges = rawcode(required(cast, r'GetObjectName\((\d+)\)')[1])
    message = required(scripts['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([\d.]+),"\|c([a-f0-9]+)"')
    error = {'object': no_charges, 'text': clean(combat.strings[no_charges]['Name']), 'sound': 'broodmotherNoCharges',
             'color': [int(message[4][i:i+2], 16) for i in range(0, 8, 2)], 'lifetimeMs': integer(message[3], 1000),
             'positionHundredths': [integer(message[1],100),integer(message[2],100)]}
    initial = required(scripts['GG4'], r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\),\((\d+)\)')
    delay = required(periodic, r'LoadReal\(LY,\(GetHandleId\(G44\)\),\((\d+)\)\)\)\+(\d+)>')
    clock = required(scripts['HJO'], r'GetEventDamage\(\)>(\d+) and.*?GetUnitTypeId\(GetEventDamageSource\(\)\)==(\d+)\)and GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)==0')
    web.update({
        'unitId': unit, 'bonus': bonus, 'buff': aura['BuffID1'], 'doubleBuff': table[web['levels'][0]['extraAbility']]['BuffID1'],
        'charges': charges, 'counter': int(initial[1]), 'initial': int(initial[2]), 'rechargeMs': timer(scripts['GG4']),
        'webCounter': int(required(cast, r'G14=\(LoadInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'rechargeCount': int(required(scripts['GF4'], r'set NPI=(\d+)')[1]), 'webLimitPerRank': int(required(cast, r'G14>SUI\*(\d+)')[1]),
        'ghost': ghost, 'heroInvis': hero_invis, 'summonInvis': summon_invis,
        'heroFadeMs': integer(table[hero_invis]['HeroDur1'],1000), 'summonFadeMs': integer(table[summon_invis]['Dur1'],1000),
        'summonAcquire': bool(integer(table[summon_invis]['DataA1'])), 'radius': integer(aura['Area1']),
        'pollMs': timer(scripts['GC4']), 'damageLockMs': int(delay[2])*1000, 'damageKey': int(delay[1]), 'minimumDamage': int(clock[1]),
        'neutralException': rawcode(clock[2]), 'damageException': rawcode(clock[3]),
        'clearRange': int(required(periodic, r'UPI\(GetUnitX\(G44\),GetUnitY\(G44\),(\d+)\)')[1]),
        'noCharges': error,
        'scriptFunctions': ['KD1', 'G04', 'G24', 'G34', 'G54', 'G64', 'GC4', 'GD4', 'GE4', 'GF4', 'GG4', 'GH4', 'HJO', 'T2I', 'O72', 'O62', 'O52', 'U83', 'PZI', 'PQI', 'QII', 'UPI', 'URI', 'RJI'],
    })


def build_broodmother(combat):
    before=set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for category in ['Common', 'Item']:
            for key, row in string_sections(combat.read('Units\\' + category + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, row)
    names = ('KF1 GJ4 GY4 GX4 P6I KD1 G04 G24 G34 G54 G64 GC4 GD4 GE4 GF4 GG4 GH4 HJO T2I O72 O62 O52 U83 PZI PQI QII UPI URI RJI '
             'KE1 GW4 GV4 GZ4 E31 IA1 IC1')
    scripts = {name: combat.function(name) for name in names.split()}
    table = combat.tables['AbilityData']
    raw = combat.tables['UnitAbilities']['U006']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    taverns = {unit['type'] for unit in combat.scene['units'] if 'U006' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if skills != ['A0BH','A2ZS','A0BK','A0WQ'] or taverns != {'n005'}:
        raise ValueError('Broodmother native skills or tavern changed')
    spec = {'id':'U006', 'key':'broodmother', 'abilities':skills, 'tavern':next(iter(taverns)), 'button':list(map(int,combat.func['U006']['Buttonpos'].split(',')))}
    hero = build_hero(combat,spec)
    abilities = {key:original_ability(combat,key,mode) for key, mode in zip(skills, ['unit','point','passive','none'])}
    spawn,web,bite,hunger = [abilities[key] for key in skills]
    for name, skill in [('GJ4',spawn),('GW4',hunger)]:
        if rawcode(required(scripts[name],r'GetSpellAbilityId\(\)==(\d+)')[1]) != skill['id']:
            raise ValueError('Broodmother spell listener changed')
    spawn_data(combat,scripts,abilities,spawn)
    web_data(combat,scripts,abilities,web)
    for level in bite['levels']:
        n = str(level['rank'])
        key = bite['nativeFields']['UnitID'+n]
        haze = table[key]
        if haze['code'] != 'ANdh' or any(integer(bite['nativeFields']['Data'+i+n]) != 100 for i in 'BCD'):
            raise ValueError('Broodmother AIsb chance or ability changed')
        level.update(ability=key,missBasisPoints=integer(haze['DataB1'],10000),slowBasisPoints=integer(haze['DataC1'],10000),
                     durationMs=integer(haze['Dur1'],1000),heroMs=integer(haze['HeroDur1'],1000),buff=haze['BuffID1'])
    bite['buff'] = buff_data(combat,bite['levels'][0]['buff'])
    book = rawcode(required(scripts['GV4'],r'IA1\(SFI,(\d+)\)')[1])
    for level in hunger['levels']:
        damage, drain = table[book]['DataA'+str(level['rank'])].split(',')
        level.update(damageAbility=damage,lifeAbility=drain,damage=integer(table[damage]['DataA1']),lifestealBasisPoints=integer(table[drain]['DataA1'],10000))
    art = required(scripts['GV4'], r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)')
    hunger.update(book=book,buff=table[hunger['levels'][0]['lifeAbility']]['BuffID1'],durationMs=timer(scripts['GV4'],'false'),
                  effect=original_effect(combat,art[1],art[2]),purges=[rawcode(value) for value in re.findall(r'IB1==(\d+)',scripts['E31'])],
                  scriptFunctions=['KE1','GW4','GV4','GZ4','E31','IC1','IA1'])
    units = {key:unit_data(combat,key) for key in [web['unitId'],spawn['unitId'],spawn['child']['unitId']]}
    sound = interface_error(combat,scripts['PZI'])
    sounds = model_audio(combat,{path for path in combat.resources-before if path.endswith('.mdx')})
    return {
        'heroSpec':spec, 'abilities':abilities, 'summonedUnits':units,
        'sourceFunctions':{name:hashlib.sha256(body.encode('latin1')).hexdigest() for name,body in scripts.items()},
        'appearance':{'sequences':original_effect(combat,hero['model'])['nativeSequences']},
        'resources':sorted(combat.resources-before), 'modelSoundEvents':sounds,
        'explicitSounds':{web['noCharges']['sound']:sound}, 'nativeRuntimeObserved':False,
        'pendingNativeChecks':[
            'ANpa first marker polling and native autocast selection, A002 black arrow and A0BJ poison orb priority',
            'G64 original AUau plus Aasl, Apiv fade, pathing recovery and 785 event clock ordering',
            'AIsb native orb and ANdh overlap priority, AUav native lifesteal and GZ4 purge timing',
        ],
    }
