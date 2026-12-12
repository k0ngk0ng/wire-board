import re

from economy_data import integer, rawcode
from extract import model_dependencies, string_sections
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def find(source, expression):
    match = re.search(expression, source)
    if not match:
        raise ValueError('Skywrath Mage script changed: ' + expression)
    return match


def scepter_data(combat, functions, hero_id, ordinary, upgraded):
    number = str(int.from_bytes(hero_id.encode('ascii'), 'big'))
    book = rawcode(find(functions['EF1'], r'EE1==' + number + r' then\nreturn (\d+)')[1])
    alias = find(functions['ED1'], r'EE1==' + number + r' then\nreturn (\w+)')[1]
    abilities = combat.tables['AbilityData']
    change = abilities[book]['DataA1']
    if abilities[change]['DataC1'] != ordinary + ',' + upgraded:
        raise ValueError('Unexpected Skywrath Scepter ability replacement')
    aliases = set(re.findall(r'E81==(\w+)', functions['EH1']))
    candidates = set()
    holder = None
    for block in functions['main'].split('set GO0=GO0+1\n')[1:]:
        declared = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if not item:
            continue
        ident = rawcode(item[1])
        if alias in declared:
            holder = ident
        if declared & aliases and combat.tables['ItemData'][ident]['class'] == 'Permanent':
            candidates.add(ident)
    if not holder or holder not in candidates:
        raise ValueError('Missing Skywrath Scepter item')
    return {'itemIds': sorted(candidates), 'holderItem': holder, 'book': book, 'upgrade': change, 'ability': upgraded}


def tracked_projectile(combat, functions, source, callback):
    launch = find(functions[source], r'IJ1\([^\n]*?,(\d+),"' + callback + r'",(\d+),(false|true)\)')
    proxy = combat.unit(rawcode(launch[1]))
    proxy['visual'] = original_effect(combat, proxy['model'])
    period = integer(find(functions['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    movement = integer(find(functions['ID1'], r'real IH1=IF1\*([\d.]+)')[1], 1000000)
    if movement != period or 'UTI(QJI,QKI,IV1,IW1)<=IH1' not in functions['ID1']:
        raise ValueError('Unexpected original homing step')
    speed = integer(launch[2])
    return {'projectile': proxy, 'speed': speed, 'periodUs': period, 'stepFixed': speed * period * 256 // 1000000, 'disjointable': launch[3] == 'true'}


def build_skywrath_mage(combat):
    for suffix, target in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, values in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                target.setdefault(ident, values)
    names = ['PY1', 'IQ6', 'IP6', 'IR6', 'PW1', 'O46', 'O36', 'OO6', 'O16', 'PJ1', 'OI6', 'O06', 'IU6', 'PX1', 'IY6', 'IX6', 'IW6', 'IV6', 'IJ1', 'ID1', 'IC1', 'CI1', 'D11', 'DO1', 'IA1', 'P6I', 'NNI', 'EF1', 'ED1', 'EH1', 'main']
    bodies = {name: combat.function(name) for name in names}
    hero_id = 'H0DO'
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = [rawcode(find(bodies[name], r'GetSpellAbilityId\(\)==(\d+)')[1]) for name in ['IQ6', 'O46', 'OI6', 'IY6']]
    if set(combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',')) != {'Aamk', *skills}:
        raise ValueError('Skywrath original learning slots changed')
    upgraded = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['IY6'])[1])
    definitions = {ident: combat.ability(ident) for ident in [*skills, upgraded]}
    bolt, shot, seal, flare = [definitions[ident] for ident in skills]
    for value, target in zip(definitions.values(), ['unit', 'none', 'unit', 'point', 'point'], strict=True):
        value['target'] = target
        value['targetTypes'] = value['nativeFields']['targs1'].split(',')
        value['animation'] = combat.ability_func[value['id']].get('Animnames', 'spell')
    damage = find(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    for skill in [bolt, flare]:
        skill['nativeDamageProfile'] = {'attack': True, 'ranged': True, 'attackType': damage[1], 'damageType': damage[2]}
    bolt.update(tracked_projectile(combat, bodies, 'IP6', 'IR6'))
    formula = find(bodies['IR6'], r'local real PAI=(\d+)\+(\d+)\*SUI\+([\d.]+)\*GetHeroInt\(P7I,true\)')
    bolt['intelligenceHundredths'] = integer(formula[3], 100)
    for level in bolt['levels']:
        level['baseDamageHundredths'] = integer(formula[1], 100) + integer(formula[2], 100) * level['rank']
    shot.update(tracked_projectile(combat, bodies, 'O36', 'O16'))
    for definition, caller, predicate in [(shot, 'O36', 'D11'), (flare, 'IW6', 'DO1')]:
        radius = find(bodies[caller], r',(\d+)\+(\d+),Condition\(function ' + predicate + r'\)')
        definition['searchRadius'] = integer(radius[1]) + integer(radius[2])
        definition['excludedMarker'] = rawcode(find(bodies[predicate], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
        definition['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
        definition['requiresVision'] = 'IsUnitVisible' in bodies[predicate]
    shot['proxyId'] = rawcode(find(bodies['O16'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    clap = rawcode(find(bodies['O16'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    shot['clap'] = combat.ability(clap)
    fields = shot['clap']['nativeFields']
    shot['buff'] = buff_data(combat, fields['BuffID1'])
    shot['effect'] = original_effect(combat, combat.ability_func[clap]['Casterart'])
    for level in shot['levels']:
        n = str(level['rank'])
        level.update(damageHundredths=integer(fields['DataA' + n], 100), moveSlowBasisPoints=integer(fields['DataC' + n], 10000), impactRadius=integer(fields['Area' + n]), slowMs=integer(fields['HeroDur' + n], 1000), unitSlowMs=integer(fields['Dur' + n], 1000))
    seal['buff'] = buff_data(combat, seal['nativeFields']['BuffID1'])
    books = re.findall(r'if SUI==\d then\nset id=(\d+)', bodies['O06'])
    for level, number in zip(seal['levels'], books, strict=True):
        book = rawcode(number)
        passive = combat.tables['AbilityData'][book]['DataA1']
        row = combat.tables['AbilityData'][passive]
        if row['code'] != 'AIdd' or 'UnitRemoveAbility(P8I,' + number + ')' not in bodies['IU6']:
            raise ValueError('Ancient Seal spellbook mismatch')
        level.update(book=book, passive=passive, damageTakenBasisPoints=integer(row['DataE1'], 10000), unitDurationMs=integer(seal['nativeFields']['Dur' + str(level['rank'])], 1000))
    flare['periodUs'] = integer(find(bodies['IX6'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    flare['pulses'] = integer(find(bodies['IW6'], r'GetTriggerEvalCount\(t\)>(\d+)')[1])
    formula = find(bodies['IV6'], r'\(\((\d+)\+(\d+)\*JXI\)/JWI\)/(\d+)')
    if integer(formula[3]) != flare['pulses'] or not all('integer ' + name + '\n' in combat.jass for name in ['JXI', 'JWI']):
        raise ValueError('Mystic Flare integer division changed')
    for definition in [flare, definitions[upgraded]]:
        for level in definition['levels']:
            level['damage'] = integer(formula[1]) + integer(formula[2]) * level['rank']
    flare['scepter'] = scepter_data(combat, bodies, hero_id, flare['id'], upgraded)
    flare['effect'] = original_effect(combat, find(bodies['IX6'], r'local string s="([^"]+)"')[1])
    flare['soundKey'] = 'skywrathFlare'
    voice = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'skywrathMage' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sound = find(bodies['PX1'], r'set JYI=CreateSound\("([^"]+)",false,true,true,(\d+),(\d+),"([^"]+)"\)')
    sounds[flare['soundKey']] = {'paths': [combat.resource(sound[1].replace('\\\\', '\\'))], 'source': {'function': 'PX1/IX6', 'label': find(bodies['PX1'], r'SetSoundParamsFromLabel\(JYI,"([^"]+)"\)')[1], 'looping': False, 'is3d': True, 'stopWhenOutOfRange': True, 'fadeInMs': integer(sound[2]), 'fadeOutMs': integer(sound[3]), 'eax': sound[4], 'durationMs': integer(find(bodies['PX1'], r'SetSoundDuration\(JYI,(\d+)\)')[1]), 'volumePercent': integer(find(bodies['IX6'], r'PlaySoundAtPointBJ\(JYI,(\d+)')[1])}}
    proxy = combat.unit(shot['proxyId'])
    resources = {hero['icon'], hero['model'], hero['projectile'], proxy['model'], bolt['projectile']['model'], shot['projectile']['model'], shot['effect']['model'], shot['buff']['model'], seal['buff']['model'], flare['effect']['model']}
    for definition in [*definitions.values(), shot['clap']]:
        resources.update([definition['icon'], definition['researchIcon'], *definition['effects']])
    resources.update(path for sound in sounds.values() for path in sound['paths'])
    resources.discard(None)
    pending = [path for path in resources if path.endswith('.mdx')]
    models = set()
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
    model_sounds = model_audio(combat, models)
    for event in model_sounds.values():
        resources.update(event['paths'])
    specification = {'key': 'skywrathMage', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(',')))}
    return {'heroSpec': specification, 'abilities': definitions, 'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': model_sounds, 'summonedUnits': {proxy['id']: proxy}, 'explicitSounds': sounds, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['IJ1 30 ms binary32 motion and native visibility sampling', 'OO6 native group order on equal distances and AHtc friendly exclusions', 'Native ANso dispel variants and AIdd stacking order with competing spellbooks', 'IV6 integer split and 100 ms timer phase on Windows', 'Native ANcl and AEfk base defaults, Scepter zero Cool3 confirmed via tooltip only']}
