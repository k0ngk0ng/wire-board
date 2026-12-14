import re

from economy_data import integer, rawcode


def build_attack_passives(combat, catalog, fields, lookup, visual, charge):
    rows = combat.tables['AbilityData']
    scripts = {name: combat.function(name) for name in 'A02 ZZO Z3O BU1 B61 Z1O P6I ERO ZAO Z9O Z8O Z6O ZHO ZGO ZFO ZEO BJ1 HJO HWO HNO HTO main'.split()}

    def find(name, pattern):
        match = re.search(pattern, scripts[name])
        if not match:
            raise ValueError('Missing attack passive in ' + name + ' ' + pattern)
        return match

    def const(name, scale):
        return integer(re.search(r'(?m)^constant real ' + name + r'=([\d.]+)$', combat.jass)[1], scale)

    def register(alias, kind, names=(), ability=None, **values):
        item = catalog[lookup[alias]]
        if ability:
            item['unresolvedAbilities'] = [value for value in item['unresolvedAbilities'] if value != ability]
        attack = {'type': kind, 'effects': [], 'sourceFunctions': list(names), 'nativeRuntimeObserved': False, **values}
        if ability:
            attack['abilityId'] = ability
        item['attack'] = attack
        return attack

    def original(ability, name):
        art = fields[ability]
        return visual(art[name + 'art'], art.get(name + 'attach', 'origin'))

    cleave = next(value for value in catalog[lookup['VG0']]['passives'] if value['type'] == 'cleave')
    ability = cleave['abilityId']
    if rows[ability]['code'] != 'ANca' or rows[ability]['targs1'] != 'ground,enemy,neutral' or cleave['radius'] <= 0:
        raise ValueError('Battle Fury native target or dimensions changed')
    effect = original(ability, 'Special')
    register('VG0', 'cleave', ability=ability, effect=effect, effects=[effect['model']])

    orb = next(key for key in catalog[lookup['V30']]['abilities'] if rows[key]['code'] == 'AIsb')
    ability = rows[orb]['UnitID1']
    chain = rows[ability]
    primary, secondary = fields[ability]['LightningEffect'].split(',')
    if chain['code'] != 'AOcl' or not {primary, secondary} <= set(charge['lightning']) or chain['Cool1'] != rows[orb]['Cool1']:
        raise ValueError('Maelstrom native lightning changed')
    effect = original(ability, 'Target')
    register('V30', 'maelstrom', ability=orb, effects=[effect['model']], chain={
        'abilityId': ability, 'orb': orb, 'chanceBasisPoints': integer(rows[orb]['DataB1'], 100),
        'damageHundredths': integer(chain['DataA1'], 100), 'radius': integer(chain['Area1']),
        'speed': integer(fields[ability]['Missilespeed']), 'targets': integer(chain['DataB1']),
        'primary': primary, 'secondary': secondary, 'impact': effect, 'cooldownMs': integer(chain['Cool1'], 1000)
    })

    for melee, ranged in [('G20', 'G30'), ('WD0', 'WE0'), ('H70', 'H80'), ('X30', 'X40'), ('WV0', 'WW0')]:
        forms = {'meleeId': lookup[melee], 'rangedId': lookup[ranged]}
        for current, other in [(melee, ranged), (ranged, melee)]:
            find('ERO', r'E81==' + current + r' then(?:\n[^\n]*){2}\nset VK=UnitAddItemById\(u,FR0\[' + other + r'\]\)')
            item = catalog[lookup[current]]
            if any(value['type'] == 'damageBlock' for value in item['passives']):
                register(current, 'block', ['ERO'], **forms)
                continue
            ability = item['abilities'][0]
            row = rows[ability]
            if row['code'] != 'Aven' or row['Dur1'] != row['HeroDur1'] or row['targs1'] != 'air,enemies,ground,hero,nonhero,organic':
                raise ValueError('Unexpected native attack poison or frost profile ' + ability)
            buff = row['BuffID1'].split(',')[0]
            effect = original(buff, 'Target')
            register(current, 'poison', ['ERO'], ability, **forms, buff=buff, durationMs=integer(row['Dur1'], 1000),
                     moveBasisPoints=integer(row['DataB1'], 10000), attackBasisPoints=integer(row.get('DataC1', 0), 10000),
                     damageHundredths=integer(row.get('DataA1', 0), 100), firstTickMs=10, periodMs=1000,
                     effect=effect, effects=[effect['model']])

    ability = catalog[lookup['VF0']]['abilities'][0]
    row = rows[ability]
    if row['code'] != 'AIcb' or row['Dur1'] != row['HeroDur1'] or row['targs1'] != 'air,ground,structure,ward':
        raise ValueError('Unexpected native Orb of Corruption')
    effect, impact = original(ability, 'Target'), original(ability, 'Special')
    missile = combat.resource(fields[ability]['Missileart'])
    register('VF0', 'corruption', ability=ability, buff=row['BuffID1'], armorHundredths=-integer(row['DataB1'], 100),
             durationMs=integer(row['Dur1'], 1000), effect=effect, impact=impact, missile=missile, effects=[effect['model'], impact['model'], missile])

    book = rawcode(find('ZZO', r'IA1\(Z4O,(\d+)\)')[1])
    ability = rows[book]['DataA1']
    bash = rows[ability]
    if bash['code'] != 'AHbh' or bash['targs1'] != 'ground,organic' or bash['DataA1'] != '100' or bash['Dur1'] != bash['HeroDur1']:
        raise ValueError('Unexpected basher spellbook')
    for alias in ['V10', 'XD0']:
        find('A02', r'FR0\[' + alias + r'\][^\n]*\ncall ZZO\(')
        register(alias, 'bash', ['A02', 'ZZO'], ability, book=book, buff=bash['BuffID1'],
                 melee=integer(find('ZZO', r'local integer ZVO=(\d+)')[1]), ranged=integer(find('ZZO', r'set ZVO=(\d+)')[1]),
                 rollMax=integer(find('ZZO', r'GetRandomInt\(0,(\d+)\)<ZVO')[1]),
                 cooldownMs=integer(find('ZZO', r'SOI\+(\d+)')[1], 1000), durationMs=integer(bash['Dur1'], 1000),
                 excluded=[rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(Z4O,(\d+)\)', scripts['ZZO'])])

    damage = find('P6I', r'P9I==2 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    register('HC0', 'pierce', ['A02', 'Z3O', 'Z1O', 'B61', 'BU1', 'P6I'],
             excludedType=rawcode(find('A02', r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)[^\n]*FR0\[HC0\]')[1]),
             marker=rawcode(find('Z3O', r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)==0')[1]),
             sourceExclusions=[rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', scripts['BU1'])],
             bears=[rawcode(value) for value in re.findall(r'GetUnitTypeId\(B71\)==(\d+)', scripts['B61'])],
             maxSquared=integer(find('Z1O', r'>=(\d+)')[1]),
             chanceBasisPoints=integer(find('Z3O', r'GetRandomReal\(0,1\)<=([\d.]+)')[1], 10000),
             damageHundredths=integer(find('Z3O', r'P6I\(Z4O,GetTriggerUnit\(\),2,(\d+)\)')[1], 100),
             damageProfile={'origin': 'script', 'attackType': damage[1], 'damageType': damage[2], 'attack': True, 'ranged': True})

    for alias, start, trigger, apply, stop, duration in [('VE0', 'ZAO', 'Z9O', 'Z8O', 'Z6O', 'MC0'), ('VI0', 'ZHO', 'ZGO', 'ZFO', 'ZEO', 'ME0')]:
        find('A02', r'FR0\[' + alias + r'\][^\n]*\ncall ' + start + r'\(')
        find(trigger, r'GetEventDamageSource\(\)==P7I and GetEventDamage\(\)>0 then')
        book = rawcode(find(apply, r'IA1\(P7I,(\d+)\)')[1])
        ability = rows[book]['DataA1']
        buff = rows[ability]['BuffID1']
        art = original(buff, 'Target')
        register(alias, 'maim', ['A02', start, trigger, apply, stop, 'BJ1'], art={'maim': art}, effects=[art['model']], maim={
            'ability': ability, 'buff': buff, 'book': book, 'movement': -integer(rows[ability]['DataA1'], 10000),
            'attack': -integer(rows[ability]['DataB1'], 10000), 'excludedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', scripts['BJ1'])],
            'lockMs': integer(find(start, r'SCI\(P7I,4309,([\d.]+)\)')[1], 1000),
            'windowMs': integer(find(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
            'chanceBasisPoints': const(find(start, r'GetRandomReal\(0,100\)<(\w+) then')[1], 100),
            'durationMs': const(duration, 1000) + integer(find(apply, duration + r'\+([\d.]+)')[1], 1000)
        })

    ability = next(key for key in catalog[lookup['WA0']]['abilities'] if rows[key]['code'] == 'Aoar')
    find('HJO', r'SaveReal\(LY,\(GetHandleId\(GetTriggerUnit\(\)\)\),\(785\)')
    find('HWO', r'LoadReal\(LY,\(GetHandleId\(SFI\)\),\(785\)\)\)\+Q4I')
    find('HWO', r'FR0\[WB0\]')
    register('WA0', 'heart', ['HJO', 'HWO', 'HTO', 'HNO', 'main'], ability, disabled=lookup['WB0'],
             meleeMs=integer(find('HWO', r'local real Q4I=(\d+)')[1], 1000), rangedMs=integer(find('HWO', r'set Q4I=(\d+)')[1], 1000),
             percentBasisPoints=integer(rows[ability]['DataA1'], 10000),
             periodMs=integer(find('main', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function HTO')[1], 1000))

    modifiers = {'AUau': ('hpRegen', 'DataB1', 100), 'AHab': ('manaRegen', 'DataA1', 100), 'AHad': ('armorHundredths', 'DataA1', 100),
                 'AOac': ('damageBasisPoints', 'DataA1', 10000), 'AUav': ('lifestealBasisPoints', 'DataA1', 10000),
                 'AOae': ('attackBasisPoints', 'DataB1', 10000)}
    for alias in ['ZW0', 'WK0', 'WL0']:
        item = catalog[lookup[alias]]
        attack = register(alias, 'aura', auras={}, ownerArt=[])
        for ability in item['unresolvedAbilities']:
            row = rows[ability]
            field, column, scale = modifiers[row['code']]
            targets = row['targs1'].split(',')
            buff = row['BuffID1']
            if not {'ground', 'air'} <= set(targets) or buff in attack['auras']:
                raise ValueError('Unexpected support aura targets or buff ' + ability)
            attack['auras'][buff] = {
                'ability': ability, 'buff': buff, 'radius': integer(row['Area1']), field: integer(row[column], scale),
                'structures': 'structure' in targets, 'enemy': 'enemies' in targets, 'organic': 'organic' in targets,
                'nonancient': 'nonancient' in targets
            }
            if fields[ability].get('Targetart'):
                attack['ownerArt'].append(original(ability, 'Target'))
            if fields[buff].get('Targetart'):
                art = original(buff, 'Target')
                if attack.setdefault('art', art) != art:
                    raise ValueError('Aura receiver art differs within ' + item['id'])
            if row['code'] == 'AUav':
                attack['lifesteal'] = original(buff, 'Special')
        attack['effects'] = [art['model'] for art in [*attack['ownerArt'], attack.get('art'), attack.get('lifesteal')] if art]
        item['unresolvedAbilities'] = []
