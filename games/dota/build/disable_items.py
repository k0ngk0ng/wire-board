import re


def build_disable_items(combat, catalog):
    from economy_data import integer, rawcode
    from extract import string_sections
    from venomancer_data import original_effect
    rows = combat.tables['AbilityData']
    common = string_sections(combat.read(r'Units\CommonAbilityFunc.txt'))
    item_profiles = string_sections(combat.read(r'Units\ItemAbilityFunc.txt'))
    abilities = {**common, **combat.ability_func, **item_profiles}
    aliases = {name: key for key, data in catalog.items() for name in data['aliases']}
    result = {}

    def extract(body, pattern):
        found = re.search(pattern, body)
        if found is None:
            raise ValueError('Missing 6.83d item rule ' + pattern)
        return found[1]

    def number(body, pattern, scale=1):
        return integer(extract(body, pattern), scale)

    def raw(body, pattern):
        return rawcode(extract(body, pattern))

    def constant(key, scale):
        return number(combat.jass, r'constant real ' + key + r'=([\d.]+)', scale)

    def control(key, kind, target, names):
        entry = catalog[key]
        code = entry['abilities'][0]
        native = rows[code]
        if not entry['usable'] or entry['nativeAbilities'][code] != native:
            raise ValueError('Invalid active item ' + key)
        scripts = {name: combat.function(name) for name in names}
        if not any(str(int.from_bytes(code.encode('ascii'), 'big')) in body for body in scripts.values()):
            raise ValueError('Missing ability registration ' + code)
        data = {'type': kind, 'target': target, 'abilityId': code, 'cooldownMs': integer(native.get('Cool1', 0), 1000),
                'castRange': integer(native.get('Rng1', 0)), 'manaCostHundredths': integer(native.get('Cost1', 0), 100),
                'durationMs': integer(native.get('HeroDur1', 0), 1000), 'targetTypes': native['targs1'].split(','),
                'blockable': 'NNI' in scripts, 'managesVisuals': True, 'sourceFunctions': names, 'effects': [], 'art': {}}
        result[key] = data
        return data, scripts

    def effect(data, name, path, point='origin'):
        art = original_effect(combat, path, point)
        data['art'][name] = art
        if art['model'] not in data['effects']:
            data['effects'].append(art['model'])

    def original(data, name, key, field='targetart'):
        native = {key.lower(): value for key, value in abilities[key].items()}
        effect(data, name, native[field], native.get('targetattach') or 'origin')

    def script_effect(data, name, body):
        path = extract(body, r'AddSpecialEffect(?:Target)?\("([^"]+)"')
        attachment = re.search(r'AddSpecialEffectTarget\("[^"]+",[^,\n]+,"([^"]+)"', body)
        effect(data, name, path, attachment[1] if attachment else 'origin')

    def attack_listener(body):
        return {'lockMs': number(body, r'SCI\(P7I,\d+,([\d.]+)\)', 1000),
                'windowMs': number(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),false', 1000)}

    def profile(body, mode):
        part = body.split('if P9I==' + str(mode) + ' then\n', 1)[1]
        attack, damage = re.search(r'UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),', part).groups()
        return {'attackType': attack, 'damageType': damage, 'attack': True, 'ranged': True}

    def ids(body):
        return [rawcode(value) for value in re.findall(r'==(\d{10})', body)]

    cyclone, scripts = control('I08Z', 'cyclone', 'anyUnit', ['VNO', 'VMO', 'VLO', 'ZTO', 'ZRO', 'RKI', 'NNI', 'P6I'])
    cast = raw(scripts['VMO'], r'UnitAddAbility\(I01,(\d+)')
    speed = raw(scripts['ZTO'], r'UnitAddAbility\(SFI,(\d+)')
    speed_items = {}
    for condition, level in re.findall(r'if ([^\n]+)then\nset SUI=(\d+)', scripts['ZTO']):
        for alias in re.findall(r'FR0\[(\w+)\]', condition):
            speed_items[aliases[alias]] = int(level)
    cyclone.update({'cycloneAbility': cast, 'buff': rows[cast]['BuffID1'].split(',')[0], 'speedAbility': speed,
                    'durationMs': integer(rows[cast]['HeroDur1'], 1000), 'unitDurationMs': integer(rows[cast]['Dur1'], 1000),
                    'impactMs': number(scripts['VMO'], r'TriggerRegisterTimerEvent\(t,([\d.]+)', 1000),
                    'landingHundredths': number(scripts['VLO'], r'P6I\(P7I,P8I,1,(\d+)', 100),
                    'damageProfile': profile(scripts['P6I'], 1), 'speedLevels': speed_items,
                    'speeds': [integer(rows[speed]['DataA' + str(index)]) for index in range(1, int(rows[speed]['levels']) + 1)]})
    original(cyclone, 'wind', cyclone['buff'], 'effectart')

    orchid, scripts = control('I012', 'soulBurn', 'unit', ['JIO', 'J0O', 'YUO', 'YQO', 'NNI', 'P6I'])
    orchid.update({'buff': raw(scripts['YQO'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)'),
                   'damageBasisPoints': number(scripts['YQO'], r'GetEventDamage\(\)\*([\d.]+)', 10000),
                   'thresholdHundredths': number(scripts['YQO'], r'GetEventDamage\(\)>(\d+)', 100),
                   'listenerMs': number(scripts['YUO'], r'TriggerRegisterTimerEvent\(t,([\d.]+)', 1000),
                   'damageProfile': profile(scripts['P6I'], 1)})
    original(orchid, 'burn', orchid['buff'])
    script_effect(orchid, 'silence', scripts['YUO'])

    atos, scripts = control('I0OL', 'cripple', 'unit', ['LXO', 'LWO', 'NNI'])
    slow = raw(scripts['LWO'], r'UnitAddAbility\(I01,(\d+)')
    atos.update({'slowAbility': slow, 'buff': rows[slow]['BuffID1'], 'durationMs': integer(rows[slow]['HeroDur1'], 1000),
                 'unitDurationMs': integer(rows[slow]['Dur1'], 1000), 'slowBasisPoints': integer(rows[slow]['DataA1'], 10000)})
    original(atos, 'slow', atos['buff'])
    original(atos, 'cast', slow, 'casterart')

    halberd, scripts = control('I0OV', 'disarm', 'unit', ['MMO', 'MLO', 'MJO', 'BT1', 'BP1', 'BS1', 'NNI', 'RKI', 'A02', 'ZHO', 'ZGO', 'ZFO', 'ZEO', 'BJ1'])
    book = raw(scripts['ZFO'], r'IA1\(P7I,(\d+)')
    maim = rows[rows[book]['DataA1']]
    halberd.update({'durationMs': number(scripts['MLO'], r'local real DC1=([\d.]+)', 1000),
                    'meleeDurationMs': number(scripts['MLO'], r'set DC1=([\d.]+)', 1000),
                    'pollMs': number(scripts['MLO'], r'TriggerRegisterTimerEvent\(t,([\d.]+)', 1000),
                    'disarmAbility': raw(scripts['BT1'], r'IA1\(u,(\d+)'),
                    'maim': {**attack_listener(scripts['ZHO']), 'book': book, 'ability': maim['alias'], 'buff': maim['BuffID1'],
                             'chanceBasisPoints': constant('MD0', 100), 'excludedTypes': ids(scripts['BJ1']),
                             'durationMs': constant('ME0', 1000) + number(scripts['ZFO'], r'ME0\+([\d.]+)', 1000),
                             'movement': -integer(maim['DataA1'], 10000), 'attack': -integer(maim['DataB1'], 10000),
                             'strongerItem': aliases['VE0']}})
    script_effect(halberd, 'disarm', scripts['MLO'])
    original(halberd, 'maim', maim['BuffID1'])

    valor, scripts = control('I0N0', 'valor', 'anyUnit', ['NOO', 'N1O', 'N0O', 'NIO'])
    penalty, bonus = [rawcode(value) for value in re.findall(r'UnitAddAbility\(GetSpellTargetUnit\(\),(\d+)', scripts['N1O'])]
    valor.update({'penaltyId': penalty, 'bonusId': bonus, 'penalty': integer(rows[penalty]['DataA1'], 100),
                  'bonus': integer(rows[bonus]['DataA1'], 100), 'durationMs': number(scripts['N1O'], r'TriggerRegisterTimerEvent\(t,([\d.]+)', 1000)})
    script_effect(valor, 'valor', scripts['N1O'])

    veil, scripts = control('I0O3', 'discord', 'point', ['LHO', 'LGO', 'LFO', 'C51', 'CI1', 'BJ1', 'AX1', 'AW1'])
    book = raw(scripts['LFO'], r'AX1\(GetEnumUnit\(\),(\d+)')
    amp, aura, visual = rows[book]['DataA1'].split(',')
    veil.update({'book': book, 'buff': rows[aura]['BuffID1'], 'amplifier': amp,
                 'durationMs': constant('NN0', 1000), 'damageTakenBasisPoints': integer(rows[amp]['DataE1'], 10000),
                 'radius': sum(map(int, re.search(r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)', scripts['LGO']).groups())),
                 'allowedAncients': ids(scripts['CI1']), 'excludedTypes': ids(scripts['BJ1']),
                 'marker': raw(scripts['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')})
    script_effect(veil, 'nova', scripts['LGO'])
    original(veil, 'debuff', visual)

    dynamic_index = extract(combat.function('WF1'), r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')
    dynamic_hero = raw(combat.function('ZE1'), r'set DC0\[' + dynamic_index + r'\]=(\d+)')
    for key, alias in [('I08R', 'V60'), ('I0J9', 'V70')]:
        purge, scripts = control(key, 'purge', 'anyUnit', ['E31', 'E51', 'E41', 'DU1', 'TM1', 'NXO', 'A02', 'ZDO', 'ZBO', 'P6I'])
        native = rows[purge['abilityId']]
        if 'FR0[' + alias + ']' not in scripts['NXO']:
            raise ValueError('Missing empty Diffusal Blade replacement')
        purge.update({'empty': aliases[alias], 'buff': native['BuffID1'], 'divisor': integer(native['DataA1']),
                      'summonedDamageHundredths': integer(native['DataC1'], 100),
                      'unitPauseMs': integer(native.get('DataD1', 0), 1000), 'heroPauseMs': integer(native.get('DataE1', 0), 1000),
                      'removeIds': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)', scripts['E41'])],
                      'dynamicHero': dynamic_hero, 'dynamicBuff': raw(scripts['DU1'], r'UnitRemoveAbility\(P7I,(\d+)'),
                      'dynamicIds': [rawcode(value) for value in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', scripts['TM1'])],
                      'feedback': {**attack_listener(scripts['ZDO']), 'damageProfile': profile(scripts['P6I'], 2),
                                   'manaHundredths': number(scripts['ZBO'], r'RMinBJ\((\d+),', 100),
                                   'excludedAbility': raw(scripts['ZBO'], r'GetUnitAbilityLevel\(P7I,(\d+)')}})
        original(purge, 'purge', purge['buff'])
        script_effect(purge, 'feedback', scripts['ZBO'])
    return result
