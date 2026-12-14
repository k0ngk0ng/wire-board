import re

from extract import string_sections


def build_attack_items(combat, catalog):
    from attack_passives import build_attack_passives
    from economy_data import integer, rawcode
    from jakiro_data import label_sound, original_effect
    from razor_data import lightning_data

    abilities = combat.tables['AbilityData']
    fields = dict(combat.ability_func)
    for category in ['Common', 'Item']:
        for ident, record in string_sections(combat.read('Units\\' + category + 'AbilityFunc.txt')).items():
            fields.setdefault(ident, record)
    lookup = {alias: ident for ident, entry in catalog.items() for alias in entry['aliases']}
    bodies = {}
    result = {}

    def find(name, pattern):
        if name not in bodies:
            bodies[name] = combat.function(name)
        match = re.search(pattern, bodies[name])
        if not match:
            raise ValueError('Attack equipment JASS declaration differs for ' + name + ' ' + pattern)
        return match

    def visual(model, attach='origin'):
        art = original_effect(combat, model, attach)
        return {key: art[key] for key in ['model', 'attachment', 'sequence', 'modelDurationMs', 'nativeSequences']}

    def attach(active, *effects):
        active['effects'] = list(dict.fromkeys(art['model'] for art in effects))

    def action(alias, kind, functions, target='self', transform=None, resolved=()):
        ident = lookup[alias]
        item = catalog[ident]
        ability = item['abilities'][0]
        row = abilities[ability]
        for name in functions:
            find(name, r'^function ')
        active = {
            'type': kind, 'abilityId': ability, 'target': target,
            'castRange': integer(row.get('Rng1', 0)), 'cooldownMs': integer(row.get('Cool1', 0), 1000),
            'manaCostHundredths': integer(row.get('Cost1', 0), 100),
            'sourceFunctions': functions, 'effects': [], 'managesVisuals': True,
            'nativeRuntimeObserved': False
        }
        if transform:
            if alias in ['WT0', 'WS0']:
                find('NJO', r'if F01\(GetManipulatedItem\(\)\)==' + alias + r' then[\s\S]*?FR0\[' + transform + r'\],FF1\)')
            else:
                find(functions[0], r'if E81==' + alias + r' then[\s\S]*?FR0\[' + transform + r'\],FF1\)')
            active['transformTo'] = lookup[transform]
        if not item['usable']:
            raise ValueError('Inactive equipment cannot be used ' + ident)
        item['unresolvedAbilities'] = [key for key in item['unresolvedAbilities'] if key not in (ability, *resolved)]
        result[ident] = active
        return active

    def pickup(alias):
        branch = bodies['ZQO'].split('if GetTriggerEventId()==EVENT_PLAYER_UNIT_PICKUP_ITEM then')[1]
        block = re.search(r'if F01\(GetManipulatedItem\(\)\)==' + alias + r'[^\n]*\n([\s\S]*?)\nendif', branch)
        if not block:
            raise ValueError('Missing attack item pickup branch ' + alias)
        return [rawcode(value) for value in re.findall(r'UnitAddAbility\(SFI,(\d+)\)', block[1])]

    for mode, other in [('W60', 'W70'), ('W70', 'W60')]:
        native = catalog[lookup[mode]]['nativeAbilities']
        bash_id = next(key for key, row in native.items() if row['code'] == 'AHbh')
        row = native[bash_id]
        active = action(mode, 'monkeyKingBar', ['NVO'], transform=other, resolved=[bash_id])
        active['trueStrike'] = any(record['code'] == 'AOcr' and record.get('DataE1') == '1' and integer(record['DataA1']) == 100 for record in native.values())
        active['bash'] = {
            'abilityId': bash_id, 'chanceBasisPoints': integer(row['DataA1'], 100),
            'damageHundredths': integer(row['DataC1'], 100), 'durationMs': integer(row['Dur1'], 1000),
            'heroDurationMs': integer(row['HeroDur1'], 1000), 'buff': row['BuffID1']
        }
    action('W90', 'radiance', ['NWO'], transform='W80')
    burn = action('W80', 'radiance', ['NWO', 'V9O', 'V8O', 'V7O', 'V6O', 'CA1', 'CI1', 'P6I', 'U5I', 'SCI'], transform='W90')
    marker = rawcode(find('CA1', r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    allowed = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    art = find('V6O', r'U5I\("([^"]+)",P8I,"([^"]+)",([\d.]+)\)')
    packet = find('P6I', r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    burn.update({
        'periodMs': integer(find('V8O', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'radius': integer(find('V7O', r'GetUnitY\(SFI\),(\d+),Condition\(function CA1')[1]),
        'lockMs': integer(find('V6O', r'SCI\(P8I,4341,([\d.]+)\)')[1], 1000),
        'damageHundredths': integer(find('V6O', r'P6I\(P7I,P8I,1,([\d.]+)\)')[1], 100),
        'damageProfile': {'origin': 'script', 'attack': packet[1] == 'true', 'ranged': packet[2] == 'true', 'attackType': packet[3], 'damageType': packet[4]},
        'effectMs': integer(art[3], 1000), 'effect': visual(art[1], art[2]), 'marker': marker, 'allowedAncients': allowed
    })
    attach(burn, burn['effect'])

    charge = action('WY0', 'staticCharge', ['J5O', 'J4O', 'J3O', 'J2O', 'J1O', 'JOO', 'CA1', 'CI1', 'SCI'], target='ally', resolved=['A0JH'])
    orb = next(key for key in catalog[lookup['WY0']]['abilities'] if abilities[key]['code'] == 'AIsb')
    chain_id = abilities[orb]['UnitID1']
    chain, chain_fields = abilities[chain_id], fields[chain_id]
    fork_id = rawcode(find('J2O', r'UnitAddAbility\(I01,(\d+)\)')[1])
    fork, fork_fields = abilities[fork_id], fields[fork_id]
    if rawcode(find('JOO', r'UnitAddAbility\(I01,(\d+)\)')[1]) != fork_id:
        raise ValueError('Mjollnir forks use different abilities')
    art = find('J4O', r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    primary, secondary = chain_fields['LightningEffect'].split(',')
    fork_type = fork_fields['LightningEffect']
    charge.update({
        'durationMs': integer(find('J4O', r'SCI\(P8I,4279,([\d.]+)\)')[1], 1000),
        'lockMs': integer(find('J2O', r'SCI\(GetTriggerUnit\(\),4257,([\d.]+)\)')[1], 1000),
        'chanceBasisPoints': (integer(find('J3O', r'GetRandomInt\(1,100\)<(\d+)')[1]) - 1) * 100,
        'thresholdHundredths': integer(find('J1O', r'return d>([\d.]+)')[1], 100),
        'radius': integer(find('J2O', r'GetUnitY\(GetTriggerUnit\(\)\),(\d+),Condition\(function CA1')[1]),
        'attackerRange': integer(find('J2O', r'QLI\(GetTriggerUnit\(\),GetEventDamageSource\(\)\)<(\d+)')[1]),
        'targets': integer(find('J2O', r'set NC0=(\d+)')[1]), 'damageAbilityId': fork_id,
        'damageHundredths': integer(fork['DataA1'], 100), 'marker': marker, 'allowedAncients': allowed,
        'effect': visual(art[1], art[2]), 'fork': fork_type, 'impact': visual(fork_fields['Specialart']),
        'lightning': {key: lightning_data(combat, key) for key in [primary, secondary, fork_type]},
        'chain': {
            'abilityId': chain_id, 'orb': orb, 'chanceBasisPoints': integer(abilities[orb]['DataB1'], 100),
            'damageHundredths': integer(chain['DataA1'], 100), 'radius': integer(chain['Area1']),
            'speed': integer(chain_fields['Missilespeed']), 'targets': integer(chain['DataB1']),
            'primary': primary, 'secondary': secondary, 'impact': visual(chain_fields['Targetart'])
        }
    })
    attach(charge, charge['effect'], charge['impact'], charge['chain']['impact'])

    flutter = action('WF0', 'flutter', ['NVO', 'MDO', 'MCO', 'MBO'], transform='WG0')
    book = rawcode(find('MCO', r'IA1\(P7I,(\d+)\)')[1])
    bonus = abilities[book]['DataA1']
    flutter.update({
        'durationMs': integer(find('MCO', r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'moveBasisPoints': integer(abilities[bonus]['DataA1'], 10000), 'buff': abilities[bonus]['BuffID1'],
        'container': book, 'moveAbility': bonus, 'restoreTo': lookup['WF0']
    })
    find('MBO', r'UnitRemoveAbility\(P7I,' + str(int.from_bytes(flutter['buff'].encode(), 'big')) + r'\)')
    find('MBO', r'FR0\[WF0\],FF1\)')

    mask = action('VA0', 'berserk', [])
    row = abilities[mask['abilityId']]
    buff, cast = fields[row['BuffID1']], fields[mask['abilityId']]
    attachments = [visual(path, buff['Targetattach' + (str(index) if index else '')]) for index, path in enumerate(buff['Targetart'].split(','))]
    mask.update({
        'soundKey': 'itemBerserk', 'explicitSounds': {'itemBerserk': label_sound(combat, cast['Effectsound'])},
        'durationMs': integer(row['HeroDur1'], 1000), 'moveBasisPoints': integer(row['DataA1'], 10000),
        'attackBasisPoints': integer(row['DataB1'], 10000), 'extraDamageBasisPoints': integer(row['DataC1'], 10000),
        'buff': row['BuffID1'], 'attachments': attachments, 'effect': visual(cast['Casterart'])
    })
    attach(mask, mask['effect'], *attachments)

    rage = action('WC0', 'unholyRage', ['YDO', 'ZQO', 'AH1', 'U5I'])
    art = find('YDO', r'U5I\("([^"]+)",GetTriggerUnit\(\),"([^"]+)",([\d.]+)\)')
    temporary = find('YDO', r'AH1\(GetTriggerUnit\(\),(\d+),1,([\d.]+)\)')
    life_steal = rawcode(temporary[1])
    rage.update({
        'durationMs': integer(temporary[2], 1000), 'lifeStealAbility': life_steal,
        'lifeStealBasisPoints': integer(abilities[life_steal]['DataA1'], 10000), 'effect': visual(art[1], art[2])
    })
    attach(rage, rage['effect'])
    catalog[lookup['WC0']]['effects'].update(combat.item_effects(pickup('WC0')))

    action('WT0', 'unholyStrength', ['NJO', 'ZQO'], transform='WS0')
    armlet = action('WS0', 'unholyStrength', ['NJO', 'ZQO', 'V4O', 'V3O', 'V2O', 'V1O', 'VIO', 'F3O', 'EUO'], transform='WT0')
    for courier, hero in [('WR0', 'WS0'), ('WP0', 'WT0')]:
        find('F3O', r'if E81==' + courier + r' then\nset F4O=' + hero)
        find('F3O', r'if E81==' + hero + r' then\nset F4O=' + courier)
    find('EUO', r'if\(E81==WT0 or E81==WS0 or E81==WP0 or E81==WR0\)and\(EM1')
    for alias in ['WT0', 'WP0']:
        catalog[lookup[alias]]['effects'].update(combat.item_effects(pickup('WT0')))
    on_pickup = pickup('WS0')
    armlet_effect = next(key for key in on_pickup if fields[key].get('TargetArt'))
    for alias in ['WS0', 'WR0']:
        catalog[lookup[alias]]['effects'].update(combat.item_effects([key for key in on_pickup if key != armlet_effect]))
    drain = find('V2O', r'UNIT_STATE_LIFE\)-MF0\*([\d.]+),(\d+)\)')
    rate = integer(re.search(r'(?m)^constant real MF0=(\d+)$', combat.jass)[1], 100)
    ramp = find('V3O', r'TriggerRegisterTimerEvent\(t,([\d.]+)/(\d+),true\)')
    bits = [rawcode(value) for value in re.findall(r'(?m)^set MG0\[\d+\]=(\d+)$', combat.jass)]
    find('V3O', r'call TriggerEvaluate\(t\)')
    find('V1O', r'NPI<' + ramp[2] + r' then')
    armlet.update({
        'periodMs': integer(find('V3O', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'drainHundredths': integer(drain[1], rate), 'lifeFloorHundredths': integer(drain[2], 100),
        'pauseKey': integer(find('V2O', r'\(\((\d+)\)\)\)\)==1')[1]),
        'strength': integer(ramp[2]), 'rampUs': integer(ramp[1], 1000000),
        'strengthBits': {ident: integer(abilities[ident]['DataC1']) for ident in bits},
        'effect': visual(fields[armlet_effect]['TargetArt'], fields[armlet_effect]['Targetattach'])
    })
    attach(armlet, armlet['effect'])
    build_attack_passives(combat, catalog, fields, lookup, visual, charge)
    return result
